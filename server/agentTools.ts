import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { assertWriteRoot, hasDeniedPathParts, resolveProjectTarget } from './paths.ts';
import { writeProjectFilesTransaction } from './projectFiles.ts';
import { indexProjectKnowledge, searchProjectKnowledge } from './localRag.ts';
import { runIsolatedProjectCommand, type IsolatedCommand } from './isolatedExecution.ts';

const execFileAsync = promisify(execFile);

/** Keep repository inspection from inheriting provider keys and unrelated host secrets. */
export function buildAgentGitEnvironment(platform: NodeJS.Platform = process.platform, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: source.PATH || '',
    HOME: os.tmpdir(),
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    LC_ALL: 'C',
  };
  if (platform === 'win32') {
    for (const key of ['SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT']) {
      if (source[key]) env[key] = source[key];
    }
    env.USERPROFILE = os.tmpdir();
  }
  return env;
}

export type AgentPermissionMode = 'Ask' | 'Plan' | 'Auto';
export type AgentToolName = 'list_files' | 'read_file' | 'search_text' | 'write_file' | 'git_status' | 'git_diff' | 'git_log' | 'rag_index' | 'rag_search' | 'list_skills' | 'read_skill' | 'run_check' | 'android_emulator' | 'windows_emulator';
export interface AgentToolRequest {
  projectPath: string;
  mode: AgentPermissionMode;
  approved?: boolean;
  tool: AgentToolName;
  input?: Record<string, unknown>;
  signal?: AbortSignal;
}

const MAX_READ_BYTES = 256 * 1024;
const MAX_SEARCH_FILES = 250;
const MAX_SEARCH_RESULTS = 80;
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', '.tagai', '.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker']);
const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.css', '.html', '.py', '.yml', '.yaml', '.toml', '.txt', '.sh', '.ps1', '.bat', '.example']);

function requirePermission(mode: AgentPermissionMode, approved: boolean): void {
  if (!['Ask', 'Plan', 'Auto'].includes(mode)) throw new Error('Unknown agent permission mode.');
  if (mode === 'Plan') throw new Error('Plan mode cannot execute tools.');
  if (mode === 'Ask' && !approved) throw new Error('This tool requires explicit user approval in Ask mode.');
}

const TOOL_INPUT_KEYS: Record<AgentToolName, ReadonlySet<string>> = {
  list_files: new Set(),
  read_file: new Set(['path', 'startLine', 'lineCount']),
  search_text: new Set(['query']),
  write_file: new Set(['path', 'content']),
  git_status: new Set(),
  git_diff: new Set(),
  git_log: new Set(),
  rag_index: new Set(),
  rag_search: new Set(['query', 'topK']),
  list_skills: new Set(),
  read_skill: new Set(['name']),
  run_check: new Set(['check']),
  android_emulator: new Set(['operation', 'apkPath', 'packageName', 'sessionId']),
  windows_emulator: new Set(['operation', 'sourceRepository', 'sourceRef', 'appPath', 'installMsi', 'runId', 'requestId']),
};

/** Revalidate untrusted model/tool JSON at the server boundary, independently of the UI parser. */
export function validateAgentToolInput(tool: AgentToolName, rawInput: unknown): Record<string, string> {
  if (rawInput === undefined || rawInput === null) return {};
  if (typeof rawInput !== 'object' || Array.isArray(rawInput)) throw new Error('Agent tool input must be a plain object.');
  const prototype = Object.getPrototypeOf(rawInput);
  if (prototype !== Object.prototype && prototype !== null) throw new Error('Agent tool input must be a plain object.');
  const entries = Object.entries(rawInput as Record<string, unknown>);
  if (entries.length > 4) throw new Error('Agent tool input contains too many fields.');
  if (!Object.prototype.hasOwnProperty.call(TOOL_INPUT_KEYS, tool)) throw new Error('Unsupported agent tool.');
  const allowed = TOOL_INPUT_KEYS[tool];
  const input: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw new Error('Unsafe agent tool input property.');
    if (!allowed.has(key)) throw new Error(`Unexpected input field for ${tool}: ${key}.`);
    if (typeof value !== 'string') throw new Error(`Agent tool input ${key} must be text.`);
    const maxLength = key === 'content' ? 512 * 1024 : key === 'path' || key === 'apkPath' ? 500 : key === 'name' ? 64 : key === 'query' ? 1000 : key === 'packageName' ? 255 : key === 'sessionId' ? 36 : key === 'operation' ? 32 : key === 'sourceRepository' ? 200 : key === 'sourceRef' ? 255 : key === 'appPath' ? 500 : key === 'installMsi' ? 5 : key === 'runId' ? 20 : key === 'requestId' ? 36 : 12;
    if (value.length > maxLength) throw new Error(`Agent tool input ${key} exceeds its ${maxLength}-character limit.`);
    input[key] = value;
  }
  if (tool === 'read_file') {
    if (!input.path || !/^[1-9]\d{0,7}$/.test(input.startLine || '1') || !/^[1-9]\d{0,3}$/.test(input.lineCount || '80')) throw new Error('read_file requires a relative path and positive integer line bounds.');
  }
  if (tool === 'search_text' && !input.query?.trim()) throw new Error('search_text requires a non-empty query.');
  if (tool === 'write_file' && (!input.path || !Object.prototype.hasOwnProperty.call(input, 'content'))) throw new Error('write_file requires a relative path and string content.');
  if (tool === 'rag_search' && (!input.query?.trim() || (input.topK !== undefined && (!/^\d+$/.test(input.topK) || Number(input.topK) < 1 || Number(input.topK) > 10)))) throw new Error('rag_search requires a query and an optional topK from 1 to 10.');
  if (tool === 'read_skill' && (!input.name || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(input.name))) throw new Error('read_skill requires a valid skill name.');
  if (tool === 'run_check' && !['test', 'build', 'typecheck'].includes(input.check || '')) throw new Error('run_check requires check to be test, build, or typecheck.');
  if (tool === 'android_emulator' && input.operation === 'install_launch' && (!input.apkPath || !input.packageName)) throw new Error('android_emulator install_launch requires apkPath and packageName.');
  if (tool === 'android_emulator' && input.operation === 'capture' && !input.sessionId) throw new Error('android_emulator capture requires sessionId.');
  if (tool === 'android_emulator' && !['install_launch', 'capture'].includes(input.operation || '')) throw new Error('android_emulator operation must be install_launch or capture.');
  if (tool === 'windows_emulator' && input.operation === 'dispatch' && (!input.sourceRepository || !input.sourceRef || !input.appPath || !['true', 'false'].includes(input.installMsi || 'false'))) throw new Error('windows_emulator dispatch requires sourceRepository, sourceRef, appPath, and installMsi=true or false.');
  if (tool === 'windows_emulator' && input.operation === 'status' && !input.runId && !input.requestId) throw new Error('windows_emulator status requires runId or requestId.');
  if (tool === 'windows_emulator' && !['dispatch', 'status'].includes(input.operation || '')) throw new Error('windows_emulator operation must be dispatch or status.');
  return input;
}

const ANDROID_PACKAGE_PATTERN = /^(?:[A-Za-z_][A-Za-z0-9_]*\.)+[A-Za-z_][A-Za-z0-9_]*$/;

function getAndroidEmulatorConfig(): { baseUrl: URL; owner: string } {
  const rawUrl = process.env.TAGAI_ANDROID_EMULATOR_URL || '';
  const owner = process.env.TAGAI_ANDROID_EMULATOR_OWNER || '';
  if (!rawUrl || !owner || owner.length > 320 || /[\r\n]/.test(owner)) {
    throw new Error('Android emulator is not configured. Set TAGAI_ANDROID_EMULATOR_URL and TAGAI_ANDROID_EMULATOR_OWNER on the TagAI server.');
  }
  let baseUrl: URL;
  try { baseUrl = new URL(rawUrl); } catch { throw new Error('TAGAI_ANDROID_EMULATOR_URL must be a valid absolute URL.'); }
  const loopback = baseUrl.hostname === 'localhost' || baseUrl.hostname === '127.0.0.1' || baseUrl.hostname === '[::1]';
  if ((baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && loopback)) ||
      baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('Android emulator URL must use HTTPS (or HTTP on loopback) and must not contain credentials, query strings, or fragments.');
  }
  baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, '');
  return { baseUrl, owner };
}

/** Install and launch a project APK in the separately managed Android emulator. */
export async function runAndroidEmulatorInstallLaunch(
  projectRoot: string,
  input: { apkPath: string; packageName: string },
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!input.packageName || input.packageName.length > 255 || !ANDROID_PACKAGE_PATTERN.test(input.packageName)) {
    throw new Error('A valid Android package name is required.');
  }
  const target = resolveProjectTarget(projectRoot, input.apkPath, { allowMissing: false });
  if ('status' in target) throw new Error(target.error);
  const stat = fs.lstatSync(target.absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || path.extname(target.absolute).toLowerCase() !== '.apk') {
    throw new Error('The Android emulator accepts only a regular .apk file inside the selected project.');
  }
  const maxApkBytes = 256 * 1024 * 1024;
  if (stat.size < 1 || stat.size > maxApkBytes) throw new Error('APK size must be between 1 byte and 256 MiB.');
  const { baseUrl, owner } = getAndroidEmulatorConfig();
  const headers = { 'x-authenticated-user': owner, accept: 'application/json' };
  const request = async (url: URL, init: RequestInit, timeoutMs = 30_000) => {
    const response = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> || {}) }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
    const payload = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) throw new Error(String(payload.error || `Android emulator request failed (HTTP ${response.status}).`));
    return payload;
  };
  const session = await request(new URL('/control/sessions', baseUrl), { method: 'POST' }, 180_000);
  if (typeof session.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(session.id)) throw new Error('Android session manager returned an invalid session identifier.');
  const apk = fs.readFileSync(target.absolute);
  const upload = await request(new URL(`/control/sessions/${session.id}/apk`, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/vnd.android.package-archive', 'content-length': String(apk.byteLength) },
    body: apk,
  }, 180_000);
  if (upload.installed !== true) throw new Error('Android session manager did not confirm APK installation.');
  const launch = await request(new URL(`/control/sessions/${session.id}/launch`, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ packageName: input.packageName }),
  }, 45_000);
  if (launch.launched !== true) throw new Error('Android session manager did not confirm app launch.');
  const expectedGatewayPath = `/session/${session.id}`;
  const gatewayPath = session.gatewayPath === expectedGatewayPath ? session.gatewayPath : expectedGatewayPath;
  return {
    tool: 'android_emulator', success: true, operation: 'install_launch',
    sessionId: session.id, state: session.state || 'running',
    gatewayUrl: new URL(gatewayPath, baseUrl).toString(),
    packageName: input.packageName, apkBytes: stat.size,
    installed: true, launched: true,
  };
}

const WINDOWS_EMULATOR_REPOSITORY = 'FritzGilo69/Emulator_Windows';
const WINDOWS_EMULATOR_WORKFLOW = 'windows-app-regression.yml';
function getWindowsEmulatorToken(): string {
  const token = process.env.TAGAI_WINDOWS_EMULATOR_TOKEN || '';
  if (!token || token.length > 4096 || /[\r\n]/.test(token)) {
    throw new Error('Windows emulator dispatch is not configured. Set TAGAI_WINDOWS_EMULATOR_TOKEN on the TagAI server with Actions read/write permission.');
  }
  return token;
}
function windowsApiHeaders(token: string): Record<string, string> {
  return { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' };
}
async function windowsApiRequest(url: string, token: string, init: RequestInit = {}): Promise<any> {
  const response = await fetch(url, { ...init, headers: { ...windowsApiHeaders(token), ...(init.headers as Record<string, string> || {}) }, signal: AbortSignal.timeout(20_000) });
  if (response.status === 204) return {};
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(payload.message || `Windows emulator GitHub API request failed (HTTP ${response.status}).`));
  return payload;
}

/** Dispatch a real Windows Sandbox workflow for an EXE/MSI stored in a GitHub repository. */
export async function dispatchWindowsEmulatorRun(input: {
  sourceRepository: string; sourceRef: string; appPath: string; installMsi: string;
}): Promise<Record<string, unknown>> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.sourceRepository || '')) throw new Error('sourceRepository must be an owner/repository name.');
  if (!input.sourceRef || input.sourceRef.length > 255 || /[\\r\\n]/.test(input.sourceRef)) throw new Error('sourceRef must be a valid branch, tag, or commit reference.');
  const segments = String(input.appPath || '').split(/[\\/]+/);
  if (!input.appPath || input.appPath.length > 500 || /^[\\/]/.test(input.appPath) || /^[A-Za-z]:/.test(input.appPath) || segments.some((segment) => !segment || segment === '..' || segment === '.')) {
    throw new Error('appPath must be a relative path inside the source repository.');
  }
  const installMsi = input.installMsi === 'true';
  const extension = path.extname(input.appPath).toLowerCase();
  if (installMsi ? extension !== '.msi' : extension !== '.exe') throw new Error('The appPath extension must match installMsi (EXE launch or MSI install).');
  const token = getWindowsEmulatorToken();
  const requestId = randomUUID();
  const workflowUrl = `https://github.com/${WINDOWS_EMULATOR_REPOSITORY}/actions/workflows/${WINDOWS_EMULATOR_WORKFLOW}`;
  const dispatchUrl = `https://api.github.com/repos/${WINDOWS_EMULATOR_REPOSITORY}/actions/workflows/${WINDOWS_EMULATOR_WORKFLOW}/dispatches`;
  await windowsApiRequest(dispatchUrl, token, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main', inputs: {
      request_id: requestId, source_repository: input.sourceRepository,
      source_ref: input.sourceRef, app_path: input.appPath,
      install_msi: installMsi, include_sibling_files: true,
      enable_networking: false, timeout_seconds: 900,
    } }),
  });
  const runsUrl = `https://api.github.com/repos/${WINDOWS_EMULATOR_REPOSITORY}/actions/workflows/${WINDOWS_EMULATOR_WORKFLOW}/runs?event=workflow_dispatch&branch=main&per_page=20`;
  let run: any = null;
  for (let attempt = 0; attempt < 12 && !run; attempt += 1) {
    const listing = await windowsApiRequest(runsUrl, token);
    run = (Array.isArray(listing.workflow_runs) ? listing.workflow_runs : []).find((item: any) =>
      item.display_title === `Windows Sandbox test ${requestId}` || item.name === `Windows Sandbox test ${requestId}`,
    ) || null;
    if (!run && attempt < 11) await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  return {
    tool: 'windows_emulator', success: true, operation: 'dispatch',
    requestId, runId: run?.id || null, status: run?.status || 'queued',
    workflowUrl, runUrl: run?.html_url || workflowUrl,
    note: run ? 'Workflow dispatched to the configured interactive Windows Sandbox runner.' : 'Dispatch was accepted; the workflow run has not appeared in the GitHub run list yet.',
  };
}

/** Read only the run belonging to the fixed Windows emulator workflow. */
export async function getWindowsEmulatorRunStatus(runId: string, requestId: string): Promise<Record<string, unknown>> {
  if (runId && !/^\d{1,20}$/.test(runId)) throw new Error('runId must be a numeric GitHub Actions run ID.');
  if (!runId && !/^[0-9a-f-]{36}$/i.test(requestId || '')) throw new Error('Provide a numeric runId or a valid dispatch requestId.');
  const token = getWindowsEmulatorToken();
  let run: any;
  if (runId) {
    run = await windowsApiRequest(`https://api.github.com/repos/${WINDOWS_EMULATOR_REPOSITORY}/actions/runs/${runId}`, token);
  } else {
    const listing = await windowsApiRequest(`https://api.github.com/repos/${WINDOWS_EMULATOR_REPOSITORY}/actions/workflows/${WINDOWS_EMULATOR_WORKFLOW}/runs?event=workflow_dispatch&branch=main&per_page=20`, token);
    run = (Array.isArray(listing.workflow_runs) ? listing.workflow_runs : []).find((item: any) =>
      item.display_title === `Windows Sandbox test ${requestId}` || item.name === `Windows Sandbox test ${requestId}`,
    );
    if (!run) return { tool: 'windows_emulator', success: true, operation: 'status', requestId, status: 'queued', conclusion: null, workflowUrl: `https://github.com/${WINDOWS_EMULATOR_REPOSITORY}/actions/workflows/${WINDOWS_EMULATOR_WORKFLOW}` };
  }
  const workflow = await windowsApiRequest(`https://api.github.com/repos/${WINDOWS_EMULATOR_REPOSITORY}/actions/workflows/${WINDOWS_EMULATOR_WORKFLOW}`, token);
  if (Number(run.workflow_id) !== Number(workflow.id)) throw new Error('The supplied run ID does not belong to the Windows emulator workflow.');
  return {
    tool: 'windows_emulator', success: true, operation: 'status',
    requestId: requestId || null, runId: run.id, status: run.status, conclusion: run.conclusion || null,
    workflowUrl: run.html_url, createdAt: run.created_at, updatedAt: run.updated_at,
  };
}

/** Capture bounded screenshot and accessibility hierarchy evidence from an owned session. */
export async function captureAndroidEmulatorVisualEvidence(
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('A valid Android emulator session ID is required.');
  const { baseUrl, owner } = getAndroidEmulatorConfig();
  const headers = { 'x-authenticated-user': owner };
  const get = async (suffix: string, timeoutMs: number) => {
    const response = await fetchImpl(new URL(`/control/sessions/${sessionId}/${suffix}`, baseUrl), {
      method: 'GET', headers, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
      throw new Error(String(payload.error || `Android visual capture failed (HTTP ${response.status}).`));
    }
    return response;
  };
  const screenshotResponse = await get('screenshot', 45_000);
  const screenshot = Buffer.from(await screenshotResponse.arrayBuffer());
  if (screenshot.length < 8 || screenshot.length > 6 * 1024 * 1024 ||
      screenshot.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('Android emulator returned an invalid or oversized PNG screenshot.');
  }
  const hierarchyResponse = await get('ui-hierarchy', 45_000);
  const hierarchy = await hierarchyResponse.text();
  if (!hierarchy || hierarchy.length > 1_048_576 || !hierarchy.includes('<hierarchy')) {
    throw new Error('Android emulator returned an invalid or oversized UI hierarchy.');
  }
  return {
    tool: 'android_emulator', success: true, operation: 'capture',
    sessionId, screenshotBytes: screenshot.length,
    imageDataUrl: `data:image/png;base64,${screenshot.toString('base64')}`,
    uiHierarchy: hierarchy.slice(0, 80_000),
  };
}

function getProjectRoot(projectPath: string): string {
  const root = assertWriteRoot(projectPath);
  if ('status' in root) throw new Error(root.error);
  return root.absolute;
}

/** Collect the exact test-file families exercised by the repository's npm test script. */
export function collectAgentTestFiles(root: string): string[] {
  const output: string[] = [];
  const families = [
    { directory: 'src/utils', suffix: '.test.ts' },
    { directory: 'server', suffix: '.test.ts' },
    { directory: 'scripts', suffix: '.test.mjs' },
  ];
  for (const family of families) {
    const directory = path.join(root, family.directory);
    let directoryStat: fs.Stats;
    try { directoryStat = fs.lstatSync(directory); }
    catch (error: any) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || hasDeniedPathParts(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(family.suffix)) continue;
      const absolute = path.join(directory, entry.name);
      if (!hasDeniedPathParts(absolute)) output.push(absolute);
    }
  }
  return output.sort((left, right) => left.localeCompare(right));
}

function walkFiles(root: string, maxFiles = MAX_SEARCH_FILES): string[] {
  const output: string[] = [];
  const visit = (dir: string) => {
    if (output.length >= maxFiles) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (output.length >= maxFiles) break;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name.toLowerCase())) visit(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const absolute = path.join(dir, entry.name);
        if (hasDeniedPathParts(absolute)) continue;
        output.push(path.relative(root, absolute).split(path.sep).join('/'));
      }
    }
  };
  visit(root);
  return output;
}

export async function executeAgentTool(request: AgentToolRequest): Promise<Record<string, unknown>> {
  if (!request || typeof request.projectPath !== 'string' || !request.projectPath.trim()) throw new Error('A selected project path is required.');
  requirePermission(request.mode, request.approved === true);
  const root = getProjectRoot(request.projectPath);
  const input = validateAgentToolInput(request.tool, request.input);

  if (request.tool === 'run_check') {
    const result = await runIsolatedProjectCommand({ projectPath: root, command: input.check as IsolatedCommand, signal: request.signal });
    return { tool: request.tool, ...result };
  }

  if (request.tool === 'android_emulator') {
    if (input.operation === 'capture') return captureAndroidEmulatorVisualEvidence(input.sessionId, fetch, request.signal);
    return runAndroidEmulatorInstallLaunch(root, { apkPath: input.apkPath, packageName: input.packageName }, fetch, request.signal);
  }

  if (request.tool === 'windows_emulator') {
    if (input.operation === 'status') return getWindowsEmulatorRunStatus(input.runId, input.requestId);
    return dispatchWindowsEmulatorRun({ sourceRepository: input.sourceRepository, sourceRef: input.sourceRef, appPath: input.appPath, installMsi: input.installMsi || 'false' });
  }

  if (request.tool === 'list_skills') {
    const skillsRoot = path.join(root, '.tagai', 'skills');
    try {
      const rootStat = fs.lstatSync(skillsRoot);
      if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('The project skills directory must be a regular directory, not a symbolic link.');
    } catch (error: any) {
      if (error?.code === 'ENOENT') return { tool: request.tool, success: true, skills: [] };
      throw error;
    }
    const skills: Array<{ name: string; path: string; description: string }> = [];
    for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      if (skills.length >= 100) break;
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(entry.name) || entry.isSymbolicLink()) continue;
      const relativePath = entry.isDirectory()
        ? `.tagai/skills/${entry.name}/SKILL.md`
        : entry.isFile() && entry.name.toLowerCase().endsWith('.md')
          ? `.tagai/skills/${entry.name}`
          : '';
      if (!relativePath) continue;
      const target = resolveProjectTarget(root, relativePath, { allowMissing: false });
      if ('status' in target) continue;
      const stat = fs.lstatSync(target.absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) continue;
      const content = fs.readFileSync(target.absolute, 'utf8');
      const description = content.match(/^description:\s*(.+)$/im)?.[1]?.trim().slice(0, 240)
        || content.split(/\r?\n/).find((line) => line.trim() && !line.trim().startsWith('#'))?.trim().slice(0, 240)
        || 'Project-specific reusable workflow';
      skills.push({ name: entry.name.replace(/\.md$/i, ''), path: relativePath, description });
    }
    return { tool: request.tool, success: true, skills };
  }

  if (request.tool === 'read_skill') {
    const name = String(input.name || '');
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name)) throw new Error('read_skill requires a valid skill name.');
    const candidates = [`.tagai/skills/${name}/SKILL.md`, `.tagai/skills/${name}.md`];
    for (const relativePath of candidates) {
      const target = resolveProjectTarget(root, relativePath, { allowMissing: false });
      if ('status' in target) continue;
      const stat = fs.lstatSync(target.absolute);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Skill files must be regular files, not symbolic links.');
      if (stat.size > 64 * 1024) throw new Error('Skill files are limited to 64 KB.');
      return { tool: request.tool, success: true, name, path: relativePath, content: fs.readFileSync(target.absolute, 'utf8') };
    }
    throw new Error('The requested project skill was not found. Use list_skills to discover available skills.');
  }

  if (request.tool === 'list_files') {
    const files = walkFiles(root, 500);
    return { tool: request.tool, success: true, files, truncated: files.length >= 500 };
  }

  if (request.tool === 'read_file') {
    const relativePath = String(input.path || '');
    if (relativePath.split(/[\\/]+/).some((segment) => SKIP_DIRS.has(segment.toLowerCase()))) throw new Error('Agent reads are blocked inside dependencies, version control, build output, and internal metadata directories.');
    const target = resolveProjectTarget(root, relativePath, { allowMissing: false });
    if ('status' in target) throw new Error(target.error);
    const stat = fs.lstatSync(target.absolute);
    if (!TEXT_EXTENSIONS.has(path.extname(relativePath).toLowerCase())) throw new Error('The agent can read text/source files only.');
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) throw new Error(`Only regular files up to ${MAX_READ_BYTES} bytes can be read by the agent tool.`);
    const lines = fs.readFileSync(target.absolute, 'utf8').split(/\r?\n/);
    const startLine = Math.max(1, Math.min(lines.length || 1, Number.parseInt(String(input.startLine || '1'), 10) || 1));
    const lineCount = Math.max(1, Math.min(120, Number.parseInt(String(input.lineCount || '80'), 10) || 80));
    const content = lines.slice(startLine - 1, startLine - 1 + lineCount).join('\n');
    return { tool: request.tool, success: true, path: relativePath, startLine, endLine: Math.min(lines.length, startLine + lineCount - 1), totalLines: lines.length, nextStartLine: startLine + lineCount <= lines.length ? startLine + lineCount : null, content };
  }

  if (request.tool === 'search_text') {
    const query = String(input.query || '').trim();
    if (!query || query.length > 300) throw new Error('Search query must contain 1–300 characters.');
    const files = walkFiles(root);
    const matches: Array<{ path: string; line: number; text: string }> = [];
    for (const relativePath of files) {
      if (matches.length >= MAX_SEARCH_RESULTS) break;
      const ext = path.extname(relativePath).toLowerCase();
      if (!TEXT_EXTENSIONS.has(ext)) continue;
      const target = resolveProjectTarget(root, relativePath, { allowMissing: false });
      if ('status' in target) continue;
      const stat = fs.statSync(target.absolute);
      if (stat.size > MAX_READ_BYTES) continue;
      const lines = fs.readFileSync(target.absolute, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (matches.length < MAX_SEARCH_RESULTS && line.toLowerCase().includes(query.toLowerCase())) {
          matches.push({ path: relativePath, line: index + 1, text: line.slice(0, 500) });
        }
      });
    }
    return { tool: request.tool, success: true, matches, truncated: matches.length >= MAX_SEARCH_RESULTS || files.length >= MAX_SEARCH_FILES };
  }

  if (request.tool === 'write_file') {
    const relativePath = String(input.path || '');
    const content = input.content;
    const pathSegments = relativePath.split(/[\\/]+/).filter(Boolean).map((segment) => segment.toLowerCase());
    if (pathSegments.some((segment) => SKIP_DIRS.has(segment))) throw new Error('Agent writes are blocked inside dependencies, version control, build output, and internal metadata directories.');
    if (!TEXT_EXTENSIONS.has(path.extname(relativePath).toLowerCase())) throw new Error('The agent can write text/source files only.');
    if (typeof content !== 'string') throw new Error('write_file requires string content.');
    if (Buffer.byteLength(content, 'utf8') > 512 * 1024) throw new Error('Agent file writes are limited to 512 KB per file.');
    const result = writeProjectFilesTransaction(root, [{ relativePath, content }]);
    return { tool: request.tool, success: true, path: relativePath, writtenCount: result.writtenCount, cleanupWarnings: result.cleanupWarnings };
  }

  if (request.tool === 'git_status' || request.tool === 'git_diff' || request.tool === 'git_log') {
    // Git access is deliberately read-only. Never pass model-controlled arguments
    // to Git; each operation has a fixed argument vector and no shell is involved.
    const gitArgs: Record<'git_status' | 'git_diff' | 'git_log', string[]> = {
      git_status: ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--no-optional-locks', 'status', '--short', '--branch'],
      git_diff: ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--no-pager', 'diff', '--no-ext-diff', '--no-textconv', '--unified=3', '--'],
      git_log: ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--no-pager', 'log', '--oneline', '--decorate', '-n', '20'],
    };
    try {
      const result = await execFileAsync('git', ['-C', root, ...gitArgs[request.tool]], {
        cwd: root, timeout: 15_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
        env: buildAgentGitEnvironment(),
        signal: request.signal,
      });
      return {
        tool: request.tool,
        success: true,
        output: String(result.stdout || '').slice(0, 30_000),
        truncated: String(result.stdout || '').length > 30_000,
      };
    } catch (error: any) {
      const message = String(error?.stderr || error?.message || 'Git inspection failed.');
      if (/not a git repository/i.test(message)) throw new Error('The selected project is not inside a Git repository.');
      if (error?.code === 'ENOENT') throw new Error('Git is not installed or is not available on PATH.');
      return {
        tool: request.tool,
        success: false,
        exitCode: typeof error?.code === 'number' ? error.code : null,
        output: String(error?.stdout || '').slice(0, 30_000),
        error: message.slice(0, 4000),
      };
    }
  }

  if (request.tool === 'rag_index') return { tool: request.tool, ...(await indexProjectKnowledge(root)) };
  if (request.tool === 'rag_search') return { tool: request.tool, ...(await searchProjectKnowledge(root, String(input.query || ''), { topK: Number(input.topK) || 5 })) };


  throw new Error('Unsupported agent tool.');
}
