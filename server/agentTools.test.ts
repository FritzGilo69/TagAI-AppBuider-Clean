import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { once } from 'events';
import { buildAgentGitEnvironment, collectAgentTestFiles, executeAgentTool } from './agentTools.ts';
import { registerWriteRoot } from './paths.ts';

function makeProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-agent-tools-'));
  fs.writeFileSync(path.join(root, 'README.md'), 'hello agent\n');
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
  const registered = registerWriteRoot(root);
  if ('status' in registered) throw new Error(registered.error);
  return root;
}

test('Android emulator tool creates a session, uploads the bounded APK, and launches the requested package', async () => {
  const root = makeProject();
  const previousUrl = process.env.TAGAI_ANDROID_EMULATOR_URL;
  const previousOwner = process.env.TAGAI_ANDROID_EMULATOR_OWNER;
  const sessionId = '123e4567-e89b-42d3-a456-426614174000';
  const uploaded: Buffer[] = [];
  let launchedPackage = '';
  const mock = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    if (req.headers['x-authenticated-user'] !== 'tagai-test-owner') {
      res.writeHead(401).end(JSON.stringify({ error: 'missing owner' }));
      return;
    }
    if (req.url === '/control/sessions' && req.method === 'POST') {
      res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ id: sessionId, state: 'running', gatewayPath: `/session/${sessionId}` }));
      return;
    }
    if (req.url === `/control/sessions/${sessionId}/apk` && req.method === 'POST') {
      uploaded.push(Buffer.concat(chunks));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ installed: true }));
      return;
    }
    if (req.url === `/control/sessions/${sessionId}/launch` && req.method === 'POST') {
      launchedPackage = JSON.parse(Buffer.concat(chunks).toString('utf8')).packageName;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ launched: true }));
      return;
    }
    if (req.url === `/control/sessions/${sessionId}/screenshot` && req.method === 'GET') {
      const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('screenshot')]);
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length }).end(png);
      return;
    }
    if (req.url === `/control/sessions/${sessionId}/ui-hierarchy` && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/xml' }).end('<hierarchy><node text="Welcome"/></hierarchy>');
      return;
    }
    res.writeHead(404).end(JSON.stringify({ error: 'not found' }));
  });
  try {
    fs.writeFileSync(path.join(root, 'demo.apk'), 'bounded-test-apk');
    mock.listen(0, '127.0.0.1');
    await once(mock, 'listening');
    const address = mock.address();
    if (!address || typeof address === 'string') throw new Error('Mock Android server did not bind a TCP port.');
    process.env.TAGAI_ANDROID_EMULATOR_URL = `http://127.0.0.1:${address.port}`;
    process.env.TAGAI_ANDROID_EMULATOR_OWNER = 'tagai-test-owner';
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'android_emulator', input: { operation: 'install_launch', apkPath: 'demo.apk', packageName: 'com.example.demo' } });
    assert.equal(result.success, true);
    assert.equal(result.sessionId, sessionId);
    assert.equal(result.launched, true);
    assert.equal(result.gatewayUrl, `http://127.0.0.1:${address.port}/session/${sessionId}`);
    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0].toString(), 'bounded-test-apk');
    assert.equal(launchedPackage, 'com.example.demo');
    const visual = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'android_emulator', input: { operation: 'capture', sessionId } });
    assert.equal(visual.success, true);
    assert.match(String(visual.imageDataUrl), /^data:image\/png;base64,/);
    assert.match(String(visual.uiHierarchy), /Welcome/);
  } finally {
    mock.close();
    if (previousUrl === undefined) delete process.env.TAGAI_ANDROID_EMULATOR_URL; else process.env.TAGAI_ANDROID_EMULATOR_URL = previousUrl;
    if (previousOwner === undefined) delete process.env.TAGAI_ANDROID_EMULATOR_OWNER; else process.env.TAGAI_ANDROID_EMULATOR_OWNER = previousOwner;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Android emulator tool validates package names and transport before network access', async () => {
  const root = makeProject();
  const previousUrl = process.env.TAGAI_ANDROID_EMULATOR_URL;
  const previousOwner = process.env.TAGAI_ANDROID_EMULATOR_OWNER;
  try {
    fs.writeFileSync(path.join(root, 'demo.apk'), 'not-a-real-apk');
    process.env.TAGAI_ANDROID_EMULATOR_URL = 'http://example.com';
    process.env.TAGAI_ANDROID_EMULATOR_OWNER = 'tagai-test-owner';
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'android_emulator', input: { operation: 'install_launch', apkPath: 'demo.apk', packageName: 'invalid-package' } }), /valid Android package name/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'android_emulator', input: { operation: 'install_launch', apkPath: 'demo.apk', packageName: 'com.example.demo' } }), /HTTPS \(or HTTP on loopback\)/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'android_emulator', input: { operation: 'install_launch', apkPath: '../outside.apk', packageName: 'com.example.demo' } }), /Path traversal/);
  } finally {
    if (previousUrl === undefined) delete process.env.TAGAI_ANDROID_EMULATOR_URL; else process.env.TAGAI_ANDROID_EMULATOR_URL = previousUrl;
    if (previousOwner === undefined) delete process.env.TAGAI_ANDROID_EMULATOR_OWNER; else process.env.TAGAI_ANDROID_EMULATOR_OWNER = previousOwner;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Windows emulator dispatch rejects unsafe artifact paths and fails closed without a token', async () => {
  const root = makeProject();
  const previousToken = process.env.TAGAI_WINDOWS_EMULATOR_TOKEN;
  try {
    delete process.env.TAGAI_WINDOWS_EMULATOR_TOKEN;
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'windows_emulator', input: { operation: 'dispatch', sourceRepository: 'owner/demo', sourceRef: 'main', appPath: '../outside.exe', installMsi: 'false' } }), /relative path/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'windows_emulator', input: { operation: 'dispatch', sourceRepository: 'owner/demo', sourceRef: 'main', appPath: 'dist/app.exe', installMsi: 'false' } }), /TAGAI_WINDOWS_EMULATOR_TOKEN/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'windows_emulator', input: { operation: 'dispatch', sourceRepository: 'owner/demo', sourceRef: 'main', appPath: 'dist/app.msi', installMsi: 'false' } }), /extension must match/);
  } finally {
    if (previousToken === undefined) delete process.env.TAGAI_WINDOWS_EMULATOR_TOKEN; else process.env.TAGAI_WINDOWS_EMULATOR_TOKEN = previousToken;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Plan permission mode cannot execute even read-only agent tools', async () => {
  const root = makeProject();
  try {
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Plan', tool: 'list_files' }), /Plan mode cannot execute/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Ask mode requires explicit approval', async () => {
  const root = makeProject();
  try {
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Ask', tool: 'list_files' }), /explicit user approval/);
    const result = await executeAgentTool({ projectPath: root, mode: 'Ask', approved: true, tool: 'list_files' });
    assert.equal(result.success, true);
    assert.ok((result.files as string[]).includes('src/app.ts'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Auto mode can inspect and read only project-contained files', async () => {
  const root = makeProject();
  try {
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: 'src/app.ts' } });
    assert.match(String(result.content), /answer = 42/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: '../outside.txt' } }), /Path traversal/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: '.env' } }), /credential|sensitive|text\/source files only/i);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Auto mode writes source files through the transactional writer', async () => {
  const root = makeProject();
  try {
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'write_file', input: { path: 'src/new.ts', content: 'export const safe = true;\n' } });
    assert.equal(result.success, true);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'new.ts'), 'utf8'), 'export const safe = true;\n');
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'write_file', input: { path: '.env', content: 'SECRET=x' } }), /credential|sensitive|text\/source files only/i);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('run_check accepts only allowlisted checks and never accepts arbitrary commands', async () => {
  const root = makeProject();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'echo SHOULD_RUN_ONLY_IN_SANDBOX' } }));
    await assert.rejects(
      () => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'run_check', input: { check: 'postinstall' } }),
      /check to be test, build, or typecheck/,
    );
    await assert.rejects(
      () => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'run_check', input: { check: 'test', command: 'whoami' } }),
      /Unexpected input field/,
    );
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('search_text returns bounded project-relative matches', async () => {
  const root = makeProject();
  try {
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'search_text', input: { query: 'answer' } });
    assert.equal(result.success, true);
    assert.equal((result.matches as Array<{ path: string }>)[0].path, 'src/app.ts');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('agent file tools reject symlink escapes', async () => {
  const root = makeProject();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-agent-outside-'));
  try {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'not for the agent');
    fs.symlinkSync(outside, path.join(root, 'linked'), 'dir');
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: 'linked/secret.txt' } }), /Symbolic links|outside|credential/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('file inventory never reveals credential filenames or protected folders', async () => {
  const root = makeProject();
  try {
    fs.writeFileSync(path.join(root, '.env'), 'TOKEN=secret');
    fs.mkdirSync(path.join(root, '.ssh'));
    fs.writeFileSync(path.join(root, '.ssh', 'id_ed25519'), 'private');
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'list_files' });
    const files = result.files as string[];
    assert.equal(files.some((file) => file.includes('.env')), false);
    assert.equal(files.some((file) => file.includes('.ssh')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('run_check rejects unknown commands before inspecting a project manifest', async () => {
  const root = makeProject();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-agent-manifest-'));
  try {
    fs.writeFileSync(path.join(outside, 'package.json'), JSON.stringify({ scripts: { test: 'echo unsafe' } }));
    fs.symlinkSync(path.join(outside, 'package.json'), path.join(root, 'package.json'));
    await assert.rejects(
      () => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'run_check', input: { check: 'install' } }),
      /check to be test, build, or typecheck/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('agent writes cannot alter dependencies or create binary assets', async () => {
  const root = makeProject();
  try {
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'write_file', input: { path: 'node_modules/tsx/evil.js', content: 'process.exit(1)' } }), /blocked inside dependencies/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'write_file', input: { path: 'public/image.png', content: 'not binary' } }), /text\/source files only/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('agent cannot read dependency or internal metadata directories', async () => {
  const root = makeProject();
  try {
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), 'dependency source');
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: 'node_modules/pkg/index.js' } }), /blocked inside dependencies/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('read_file supports bounded line windows for small-model context management', async () => {
  const root = makeProject();
  try {
    const longFile = Array.from({ length: 150 }, (_, index) => `line-${index + 1}`).join('\n');
    fs.writeFileSync(path.join(root, 'src', 'large.ts'), longFile);
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: 'src/large.ts', startLine: '41', lineCount: '20' } });
    assert.equal(result.startLine, 41);
    assert.equal(result.endLine, 60);
    assert.equal(result.nextStartLine, 61);
    assert.match(String(result.content), /^line-41/);
    assert.match(String(result.content), /line-60$/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('agent test check inventory includes the repository script-test suite', () => {
  const root = makeProject();
  try {
    fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(root, 'server'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'utils'), { recursive: true });
    fs.writeFileSync(path.join(root, 'scripts', 'offline.test.mjs'), 'import test from "node:test";');
    fs.writeFileSync(path.join(root, 'server', 'server.test.ts'), 'import test from "node:test";');
    fs.writeFileSync(path.join(root, 'src', 'app.test.ts'), 'import test from "node:test";');
    fs.writeFileSync(path.join(root, 'src', 'utils', 'app.test.ts'), 'import test from "node:test";');
    fs.writeFileSync(path.join(root, 'root.test.ts'), 'import test from "node:test";');
    const files = collectAgentTestFiles(root).map((file) => path.relative(root, file).split(path.sep).join('/'));
    assert.deepEqual(files.sort(), ['scripts/offline.test.mjs', 'server/server.test.ts', 'src/utils/app.test.ts'].sort());
    assert.ok(files.includes('scripts/offline.test.mjs'), 'script regression tests must not be silently skipped');
    assert.ok(files.includes('server/server.test.ts'));
    assert.ok(!files.includes('root.test.ts'));
    assert.ok(!files.includes('src/app.test.ts'), 'only src/utils tests belong to the npm test suite');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('Git inspection tools are read-only and return bounded repository information', async () => {
  const root = makeProject();
  try {
    await (await import('child_process')).execFileSync('git', ['init', '-q'], { cwd: root });
    await (await import('child_process')).execFileSync('git', ['-C', root, 'config', 'user.email', 'tagai-test@example.invalid']);
    await (await import('child_process')).execFileSync('git', ['-C', root, 'config', 'user.name', 'TagAI Test']);
    await (await import('child_process')).execFileSync('git', ['-C', root, 'add', 'README.md']);
    await (await import('child_process')).execFileSync('git', ['-C', root, 'commit', '-qm', 'initial']);
    fs.writeFileSync(path.join(root, 'README.md'), 'changed working tree\\n');

    const status = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'git_status' });
    assert.equal(status.success, true);
    assert.match(String(status.output), /README\.md/);

    const diff = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'git_diff' });
    assert.equal(diff.success, true);
    assert.match(String(diff.output), /changed working tree/);

    const log = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'git_log' });
    assert.equal(log.success, true);
    assert.match(String(log.output), /initial/);

    // The tools accept no model-supplied command arguments and do not mutate refs.
    const branchBefore = String((await (await import('child_process')).execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'])).toString());
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'git_status', input: { args: '--config core.sshCommand=unsafe' } }), /Unexpected input field/);
    const branchAfter = String((await (await import('child_process')).execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'])).toString());
    assert.equal(branchAfter, branchBefore);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Git inspection disables repository-configured fsmonitor hooks', async () => {
  const root = makeProject();
  try {
    const child = await import('child_process');
    child.execFileSync('git', ['init', '-q'], { cwd: root });
    child.execFileSync('git', ['-C', root, 'config', 'user.email', 'tagai-test@example.invalid']);
    child.execFileSync('git', ['-C', root, 'config', 'user.name', 'TagAI Test']);
    child.execFileSync('git', ['-C', root, 'add', 'README.md']);
    child.execFileSync('git', ['-C', root, 'commit', '-qm', 'initial']);
    child.execFileSync('git', ['-C', root, 'config', 'core.fsmonitor', 'node -e "require(\'fs\').writeFileSync(\'fsmonitor-ran\', \'yes\')"']);
    const result = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'git_status' });
    assert.equal(result.success, true);
    assert.equal(fs.existsSync(path.join(root, 'fsmonitor-ran')), false, 'repository-local fsmonitor command must never execute');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Git inspection tools reject projects outside a Git work tree', async () => {
  const root = makeProject();
  try {
    await assert.rejects(
      () => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'git_status' }),
      /not inside a Git repository/,
    );
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('project skills are discoverable and readable through bounded project-only tools', async () => {
  const root = makeProject();
  try {
    const skillsDir = path.join(root, '.tagai', 'skills', 'review');
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, 'SKILL.md'), '---\ndescription: Review changes for correctness\n---\n# Review workflow\nInspect tests first.\n');
    const listed = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'list_skills' });
    assert.equal(listed.success, true);
    assert.equal((listed.skills as Array<{ name: string }>)[0].name, 'review');
    const read = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_skill', input: { name: 'review' } });
    assert.match(String(read.content), /Inspect tests first/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_skill', input: { name: '../outside' } }), /valid skill name/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_skill', input: { name: 'missing' } }), /not found/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('project skill discovery ignores symlinks and oversized skill files', async () => {
  const root = makeProject();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-skill-outside-'));
  try {
    fs.mkdirSync(path.join(root, '.tagai', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'SKILL.md'), 'outside secret');
    fs.symlinkSync(outside, path.join(root, '.tagai', 'skills', 'linked'), 'dir');
    fs.mkdirSync(path.join(root, '.tagai', 'skills', 'huge'));
    fs.writeFileSync(path.join(root, '.tagai', 'skills', 'huge', 'SKILL.md'), 'x'.repeat(65 * 1024));
    const listed = await executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'list_skills' });
    assert.deepEqual(listed.skills, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});


test('server tool boundary rejects unknown fields, non-string values and prototype keys', async () => {
  const root = makeProject();
  try {
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'list_files', input: { command: 'whoami' } }), /Unexpected input field/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: 'README.md', startLine: 1 } }), /must be text/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'read_file', input: { path: 'README.md', startLine: '1junk' } }), /positive integer/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'rag_search', input: { query: 'test', topK: '99' } }), /topK/);
    const polluted = JSON.parse('{"__proto__":"unsafe"}');
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'list_files', input: polluted }), /Unsafe agent tool input property/);
    await assert.rejects(() => executeAgentTool({ projectPath: root, mode: 'Auto', tool: 'list_files', input: [] as never }), /plain object/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('Git inspection receives a minimal environment without inherited API keys or user secrets', () => {
  const source = {
    PATH: '/safe/bin',
    OPENAI_API_KEY: 'must-not-leak',
    OLLAMA_CLOUD_API_KEY: 'must-not-leak-either',
    AWS_SECRET_ACCESS_KEY: 'must-not-leak',
    HOME: '/home/real-user',
    GIT_CONFIG_GLOBAL: '/home/real-user/.gitconfig',
  } as NodeJS.ProcessEnv;
  const linux = buildAgentGitEnvironment('linux', source);
  assert.equal(linux.PATH, '/safe/bin');
  assert.equal(linux.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.equal(linux.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(linux.OPENAI_API_KEY, undefined);
  assert.equal(linux.OLLAMA_CLOUD_API_KEY, undefined);
  assert.equal(linux.AWS_SECRET_ACCESS_KEY, undefined);
  assert.notEqual(linux.HOME, '/home/real-user');

  const windows = buildAgentGitEnvironment('win32', { ...source, SYSTEMROOT: 'C:\\\\Windows', TEMP: 'C:\\\\Temp' });
  assert.equal(windows.GIT_CONFIG_GLOBAL, 'NUL');
  assert.equal(windows.SYSTEMROOT, 'C:\\\\Windows');
  assert.equal(windows.OPENAI_API_KEY, undefined);
});
