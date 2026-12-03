import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertWriteRoot } from './paths.ts';

const execFileAsync = promisify(execFile);
const MAX_SNAPSHOT_FILES = 20_000;
const MAX_SNAPSHOT_BYTES = 512 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const BLOCKED_DIRS = new Set([
  '.git', '.ssh', '.aws', '.azure', '.kube', '.docker', '.gnupg',
  '.next', '.tagai', 'coverage', 'dist', 'build', 'release',
]);
const BLOCKED_FILES = new Set(['.npmrc', '.netrc', '.git-credentials']);
const BLOCKED_SECRET_NAME = /(?:^|[._-])(?:secret|secrets|credential|credentials|token|api[-_.]?key|private[-_.]?key|service[-_.]?account)(?:[._-]|$)/i;
const BLOCKED_KEY_EXT = /\.(?:pem|key|p12|pfx|p7b|p7c|jks|keystore)$/i;

export type IsolatedCommand = 'test' | 'build' | 'typecheck';
export interface IsolatedExecutionRequest {
  projectPath: string;
  command: IsolatedCommand;
  timeoutMs?: number;
  signal?: AbortSignal;
}
export interface IsolatedExecutionResult {
  success: boolean;
  command: IsolatedCommand;
  exitCode: number | null;
  output: string;
  truncated: boolean;
  durationMs: number;
  backend: 'linux-bubblewrap';
}

export function getIsolationUnavailableReason(platform = process.platform, bwrapPath?: string | null): string | null {
  if (platform !== 'linux') return 'OS-level project execution is unavailable on this platform. No host execution fallback is permitted.';
  if (bwrapPath === null) return 'bubblewrap (bwrap) is not installed. Install and configure it before running project code.';
  return null;
}

export function buildBubblewrapArgs(snapshotPath: string, nodeModulesPath: string | null, nodePath = '/usr/local/bin:/usr/bin:/bin'): string[] {
  const args = [
    '--die-with-parent', '--new-session',
    '--unshare-user', '--uid', '0', '--gid', '0', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts',
    '--cap-drop', 'ALL',
    '--ro-bind', '/usr', '/usr',
  ];
  for (const dir of ['/bin', '/lib', '/lib64']) {
    if (!fs.existsSync(dir)) continue;
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink()) args.push('--symlink', fs.realpathSync.native(dir), dir);
    else if (stat.isDirectory()) args.push('--ro-bind', dir, dir);
  }
  args.push(
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--dir', '/home',
    '--dir', '/home/tagai',
    '--setenv', 'HOME', '/home/tagai',
    '--setenv', 'TMPDIR', '/tmp',
    '--setenv', 'PATH', nodePath,
    '--setenv', 'CI', '1',
    '--setenv', 'npm_config_cache', '/tmp/npm-cache',
    '--bind', snapshotPath, '/workspace',
    '--chdir', '/workspace',
  );
  if (nodeModulesPath) args.push('--dir', '/workspace/node_modules', '--ro-bind', nodeModulesPath, '/workspace/node_modules');
  return args;
}

function isExcluded(relativePath: string, name: string, isDirectory: boolean): boolean {
  const normalized = relativePath.split(path.sep).join('/');
  const parts = normalized.split('/');
  if (parts.some((part) => BLOCKED_DIRS.has(part.toLowerCase()))) return true;
  if (BLOCKED_FILES.has(name.toLowerCase())) return true;
  if (/(^|\/)\.env(?:\..*)?$/.test(normalized) && name !== '.env.example') return true;
  if (BLOCKED_SECRET_NAME.test(name) || BLOCKED_KEY_EXT.test(name)) return true;
  if (isDirectory && name.toLowerCase() === 'node_modules') return true;
  return false;
}

/** Copy only regular files/directories. Symlinks, sockets, devices and FIFOs are never staged. */
export function createIsolatedProjectSnapshot(sourceRoot: string, destinationRoot: string): { files: number; bytes: number } {
  const root = fs.realpathSync.native(sourceRoot);
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Project root must be a regular directory.');
  fs.mkdirSync(destinationRoot, { recursive: false, mode: 0o700 });
  let files = 0;
  let bytes = 0;
  const visit = (sourceDir: string, destinationDir: string, relativeDir = '') => {
    for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
      const relative = relativeDir ? path.join(relativeDir, entry.name) : entry.name;
      if (entry.isSymbolicLink() || isExcluded(relative, entry.name, entry.isDirectory())) continue;
      const source = path.join(sourceDir, entry.name);
      const destination = path.join(destinationDir, entry.name);
      const stat = fs.lstatSync(source);
      if (stat.isDirectory()) {
        fs.mkdirSync(destination, { mode: 0o700 });
        visit(source, destination, relative);
      } else if (stat.isFile()) {
        if (++files > MAX_SNAPSHOT_FILES || (bytes += stat.size) > MAX_SNAPSHOT_BYTES) {
          throw new Error('Project snapshot exceeds the configured file or size limit.');
        }
        fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(destination, stat.mode & 0o111 ? 0o700 : 0o600);
      }
    }
  };
  visit(root, destinationRoot);
  return { files, bytes };
}

function commandArgs(command: IsolatedCommand): string[] {
  if (command === 'test') return ['run', 'test'];
  if (command === 'build') return ['run', 'build'];
  if (command === 'typecheck') return ['run', 'typecheck'];
  throw new Error('Unsupported isolated project command.');
}

export async function runIsolatedProjectCommand(request: IsolatedExecutionRequest): Promise<IsolatedExecutionResult> {
  if (!request || !['test', 'build', 'typecheck'].includes(request.command)) throw new Error('Only allowlisted project commands can run.');
  if (process.platform !== 'linux') throw new Error(getIsolationUnavailableReason(process.platform) || 'Isolation unavailable.');
  const bwrap = process.env.TAGAI_BWRAP_PATH || '/usr/bin/bwrap';
  if (!fs.existsSync(bwrap)) throw new Error(getIsolationUnavailableReason('linux', null) || 'Isolation unavailable.');
  const rootGuard = assertWriteRoot(request.projectPath);
  if ('status' in rootGuard) throw new Error(rootGuard.error);
  const projectRoot = fs.realpathSync.native(rootGuard.absolute);
  const projectStat = fs.lstatSync(projectRoot);
  if (!projectStat.isDirectory() || projectStat.isSymbolicLink()) throw new Error('Project root must be a regular directory.');
  const nodeModules = path.join(projectRoot, 'node_modules');
  let nodeModulesPath: string | null = null;
  try {
    const stat = fs.lstatSync(nodeModules);
    if (stat.isDirectory() && !stat.isSymbolicLink()) nodeModulesPath = nodeModules;
  } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-isolated-'));
  const snapshotPath = path.join(tempRoot, 'workspace');
  const started = Date.now();
  try {
    createIsolatedProjectSnapshot(projectRoot, snapshotPath);
    const npmPath = process.env.TAGAI_NPM_PATH || '/usr/bin/npm';
    const prlimitPath = '/usr/bin/prlimit';
    if (!fs.existsSync(npmPath) || !fs.existsSync(prlimitPath)) throw new Error('The isolated Node/npm runtime or Linux resource-limit utility is unavailable. No host fallback was attempted.');
    const sandboxArgs = [...buildBubblewrapArgs(snapshotPath, nodeModulesPath), '--', npmPath, ...commandArgs(request.command)];
    const args = ['--as=4294967296', '--nproc=64', '--fsize=268435456', '--cpu=180', '--', bwrap, ...sandboxArgs];
    const timeoutMs = Math.max(1_000, Math.min(180_000, request.timeoutMs ?? 120_000));
    try {
      const result = await execFileAsync(prlimitPath, args, {
        cwd: tempRoot,
        env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' },
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        killSignal: 'SIGKILL',
        windowsHide: true,
        signal: request.signal,
      });
      const output = String(result.stdout || '') + String(result.stderr || '');
      return { success: true, command: request.command, exitCode: 0, output: output.slice(0, MAX_OUTPUT_BYTES), truncated: output.length > MAX_OUTPUT_BYTES, durationMs: Date.now() - started, backend: 'linux-bubblewrap' };
    } catch (error: any) {
      const output = String(error?.stdout || '') + String(error?.stderr || '');
      if (error?.code === 'ENOENT') throw new Error('The Linux isolation runtime could not be started. No host fallback was attempted.');
      if (error?.killed || error?.signal === 'SIGKILL') throw new Error(`Isolated project command exceeded its ${timeoutMs} ms time limit or was terminated.`);
      return { success: false, command: request.command, exitCode: typeof error?.code === 'number' ? error.code : null, output: output.slice(0, MAX_OUTPUT_BYTES), truncated: output.length > MAX_OUTPUT_BYTES, durationMs: Date.now() - started, backend: 'linux-bubblewrap' };
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
