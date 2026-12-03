import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildBubblewrapArgs, copyIsolatedDependencies, createIsolatedProjectSnapshot, getIsolationUnavailableReason, isOutputLimitError } from './isolatedExecution.ts';

test('isolation capability fails closed outside Linux and without bubblewrap', () => {
  assert.match(getIsolationUnavailableReason('win32') || '', /No host execution fallback/);
  assert.match(getIsolationUnavailableReason('linux', null) || '', /not installed/);
  assert.equal(getIsolationUnavailableReason('linux', '/usr/bin/bwrap'), null);
});

test('bubblewrap profile isolates namespaces, removes capabilities and disables networking', () => {
  const args = buildBubblewrapArgs('/tmp/snapshot', '/tmp/dependencies', '/opt/node-runtime');
  for (const flag of ['--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--cap-drop', '--ro-bind', '--tmpfs', '--size', '--proc', '--dev', '--chdir', '--clearenv']) {
    assert.ok(args.includes(flag), `missing isolation option: ${flag}`);
  }
  assert.ok(args.includes('/workspace'));
  assert.ok(args.includes('/input'));
  assert.ok(args.includes('2147483648'), 'workspace tmpfs must have a hard aggregate size limit');
  assert.ok(args.includes('268435456'), 'temporary storage tmpfs must have a hard size limit');
  const inputIndex = args.indexOf('/input');
  assert.ok(inputIndex > 1 && args[inputIndex - 2] === '--ro-bind', 'source snapshot must be mounted read-only');
  const workspaceTmpfsIndex = args.indexOf('/workspace');
  assert.ok(workspaceTmpfsIndex > 3 && args[workspaceTmpfsIndex - 1] === '--tmpfs' && args[workspaceTmpfsIndex - 2] === '2147483648' && args[workspaceTmpfsIndex - 3] === '--size', 'writable workspace must be a size-bounded tmpfs');
  assert.ok(args.includes('/tmp/dependencies'));
  assert.ok(args.includes('/opt/node-runtime'));
  assert.ok(args.includes('/tagai-runtime'));
  assert.ok(args.includes('--clearenv'));
  const dependencyPathIndex = args.indexOf('/tmp/dependencies');
  assert.ok(dependencyPathIndex > 0 && args[dependencyPathIndex - 1] === '--ro-bind' && args[dependencyPathIndex + 1] === '/workspace/node_modules', 'dependencies must be mounted read-only');
});

test('snapshot excludes credentials, build artifacts, dependencies and symlinks', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-snapshot-test-'));
  const source = path.join(parent, 'source');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(source);
  fs.mkdirSync(path.join(source, 'src'));
  fs.mkdirSync(path.join(source, 'node_modules'));
  fs.mkdirSync(path.join(source, 'dist'));
  fs.writeFileSync(path.join(source, 'package.json'), '{"scripts":{"test":"node test.js"}}');
  fs.writeFileSync(path.join(source, '.env'), 'SECRET=value');
  fs.writeFileSync(path.join(source, '.env.example'), 'EXAMPLE=value');
  fs.writeFileSync(path.join(source, 'private.pem'), 'PRIVATE');
  fs.writeFileSync(path.join(source, 'src', 'main.ts'), 'export {};');
  fs.writeFileSync(path.join(source, 'node_modules', 'package.json'), '{}');
  fs.writeFileSync(path.join(source, 'dist', 'bundle.js'), 'bad');
  const outside = path.join(parent, 'outside.txt');
  fs.writeFileSync(outside, 'outside');
  try { fs.symlinkSync(outside, path.join(source, 'linked.txt')); } catch (error) { t.skip(String(error)); return; }
  try {
    const result = createIsolatedProjectSnapshot(source, target);
    assert.ok(result.files >= 3);
    assert.equal(fs.existsSync(path.join(target, 'package.json')), true);
    assert.equal(fs.existsSync(path.join(target, 'src', 'main.ts')), true);
    assert.equal(fs.existsSync(path.join(target, '.env.example')), true);
    for (const excluded of ['.env', 'private.pem', 'node_modules', 'dist', 'linked.txt']) assert.equal(fs.existsSync(path.join(target, excluded)), false, excluded);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('dependency snapshot copies only in-tree targets and never bind-mounts host dependencies', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-deps-test-'));
  const source = path.join(parent, 'node_modules');
  const target = path.join(parent, 'snapshot-node_modules');
  const outside = path.join(parent, 'outside-secret.txt');
  fs.mkdirSync(path.join(source, 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(source, '.bin'));
  fs.writeFileSync(path.join(source, 'pkg', 'cli.js'), '#!/usr/bin/env node\\n');
  fs.writeFileSync(path.join(source, 'pkg', '.env'), 'SECRET=leak');
  fs.writeFileSync(path.join(source, 'pkg', '.env.production'), 'SECRET=leak');
  fs.writeFileSync(path.join(source, 'pkg', '.env.example'), 'EXAMPLE=allowed');
  fs.writeFileSync(outside, 'DO_NOT_COPY');
  try {
    fs.symlinkSync('../pkg/cli.js', path.join(source, '.bin', 'pkg-cli'));
    fs.symlinkSync(outside, path.join(source, 'outside-link'));
    fs.symlinkSync(path.join(source, 'pkg'), path.join(source, 'pkg-dir-link'));
  } catch (error) { t.skip(String(error)); return; }
  try {
    const budget = { files: 0, bytes: 0, entries: 0 };
    copyIsolatedDependencies(source, target, budget);
    assert.equal(fs.readFileSync(path.join(target, 'pkg', 'cli.js'), 'utf8'), '#!/usr/bin/env node\\n');
    assert.equal(fs.readFileSync(path.join(target, '.bin', 'pkg-cli'), 'utf8'), '#!/usr/bin/env node\\n');
    assert.equal(fs.existsSync(path.join(target, 'outside-link')), false);
    assert.equal(fs.existsSync(path.join(target, 'pkg-dir-link')), false, 'symlinked directories must not be traversed');
    assert.equal(fs.existsSync(path.join(target, 'pkg', '.env')), false);
    assert.equal(fs.existsSync(path.join(target, 'pkg', '.env.production')), false);
    assert.equal(fs.existsSync(path.join(target, 'pkg', '.env.example')), true);
    assert.equal(fs.existsSync(path.join(parent, 'snapshot', 'node_modules')), false);
    assert.ok(budget.files >= 2);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});


test('project snapshot skips multiply-linked files to prevent host aliasing', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-hardlink-test-'));
  const source = path.join(parent, 'source');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'linked-secret.txt'), 'shared-host-data');
  try {
    fs.linkSync(path.join(source, 'linked-secret.txt'), path.join(parent, 'outside-hardlink.txt'));
  } catch (error) {
    fs.rmSync(parent, { recursive: true, force: true });
    t.skip(String(error));
    return;
  }
  try {
    const result = createIsolatedProjectSnapshot(source, target);
    assert.equal(fs.existsSync(path.join(target, 'linked-secret.txt')), false);
    assert.equal(result.files, 0);
    assert.equal(fs.readFileSync(path.join(parent, 'outside-hardlink.txt'), 'utf8'), 'shared-host-data');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('isolated output-buffer overflow is classified separately from timeout', () => {
  assert.equal(isOutputLimitError({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }), true);
  assert.equal(isOutputLimitError({ code: 'ETIMEDOUT', killed: true }), false);
  assert.equal(isOutputLimitError(new Error('ordinary failure')), false);
});


test('project snapshot rejects a symlinked project root', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-project-root-test-'));
  const real = path.join(parent, 'real-project');
  const alias = path.join(parent, 'project-link');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(real);
  try { fs.symlinkSync(real, alias, 'dir'); } catch (error) { fs.rmSync(parent, { recursive: true, force: true }); t.skip(String(error)); return; }
  try {
    assert.throws(() => createIsolatedProjectSnapshot(alias, target), /Project root must be a regular directory/);
    assert.equal(fs.existsSync(target), false);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('dependency snapshot rejects a symlinked node_modules root', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-deps-root-test-'));
  const real = path.join(parent, 'real-node_modules');
  const alias = path.join(parent, 'node_modules-link');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(real);
  try { fs.symlinkSync(real, alias, 'dir'); } catch (error) { fs.rmSync(parent, { recursive: true, force: true }); t.skip(String(error)); return; }
  try {
    assert.throws(() => copyIsolatedDependencies(alias, target, { files: 0, bytes: 0, entries: 0 }), /regular directory/);
    assert.equal(fs.existsSync(target), false);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('Linux project snapshot rejects a root directory swapped between validation and open', (t) => {
  if (process.platform !== 'linux') { t.skip('Linux descriptor-boundary test'); return; }
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-root-swap-test-'));
  const source = path.join(parent, 'source');
  const moved = path.join(parent, 'original');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'trusted.txt'), 'trusted');
  const originalOpen = fs.openSync;
  let swapped = false;
  try {
    (fs as any).openSync = (file: fs.PathLike, ...args: any[]) => {
      if (!swapped && file === source) {
        swapped = true;
        fs.renameSync(source, moved);
        fs.mkdirSync(source);
        fs.writeFileSync(path.join(source, 'attacker.txt'), 'replacement');
      }
      return (originalOpen as any)(file, ...args);
    };
    assert.throws(
      () => createIsolatedProjectSnapshot(source, target),
      /Project root changed while opening its isolated snapshot boundary/,
    );
    assert.equal(swapped, true);
  } finally {
    (fs as any).openSync = originalOpen;
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('Linux dependency snapshot rejects a root directory swapped between validation and open', (t) => {
  if (process.platform !== 'linux') { t.skip('Linux descriptor-boundary test'); return; }
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-deps-root-swap-test-'));
  const source = path.join(parent, 'node_modules');
  const moved = path.join(parent, 'original-node_modules');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'trusted.js'), 'module.exports = true;');
  const originalOpen = fs.openSync;
  let swapped = false;
  try {
    (fs as any).openSync = (file: fs.PathLike, ...args: any[]) => {
      if (!swapped && file === source) {
        swapped = true;
        fs.renameSync(source, moved);
        fs.mkdirSync(source);
        fs.writeFileSync(path.join(source, 'attacker.js'), 'module.exports = false;');
      }
      return (originalOpen as any)(file, ...args);
    };
    assert.throws(
      () => copyIsolatedDependencies(source, target, { files: 0, bytes: 0, entries: 0 }),
      /dependency directory changed while opening its snapshot boundary/i,
    );
    assert.equal(swapped, true);
  } finally {
    (fs as any).openSync = originalOpen;
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('snapshot rejects a file modified while its contents are being copied', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-snapshot-mutation-test-'));
  const source = path.join(parent, 'source');
  const target = path.join(parent, 'snapshot');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'changing.txt'), 'stable-content');
  const originalFstat = fs.fstatSync;
  let fileStatCalls = 0;
  try {
    (fs as any).fstatSync = (...args: Parameters<typeof fs.fstatSync>) => {
      const stat = originalFstat(...args);
      if (!stat.isFile()) return stat;
      fileStatCalls += 1;
      // On Linux the caller checks the device before copyOpenedRegularFile;
      // on other platforms the first file stat is the pre-copy snapshot.
      const finalCall = process.platform === 'linux' ? 3 : 2;
      if (fileStatCalls === finalCall) {
        return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { ctimeMs: Number(stat.ctimeMs) + 1 });
      }
      return stat;
    };
    assert.throws(() => createIsolatedProjectSnapshot(source, target), /file changed while its isolated snapshot was being copied/);
  } finally {
    (fs as any).fstatSync = originalFstat;
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
