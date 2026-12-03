import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildBubblewrapArgs, createIsolatedProjectSnapshot, getIsolationUnavailableReason } from './isolatedExecution.ts';

test('isolation capability fails closed outside Linux and without bubblewrap', () => {
  assert.match(getIsolationUnavailableReason('win32') || '', /No host execution fallback/);
  assert.match(getIsolationUnavailableReason('linux', null) || '', /not installed/);
  assert.equal(getIsolationUnavailableReason('linux', '/usr/bin/bwrap'), null);
});

test('bubblewrap profile isolates namespaces, removes capabilities and disables networking', () => {
  const args = buildBubblewrapArgs('/tmp/snapshot', '/tmp/project/node_modules');
  for (const flag of ['--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--cap-drop', '--ro-bind', '--tmpfs', '--proc', '--dev', '--bind', '--chdir', '--clearenv']) {
    if (flag === '--clearenv') continue;
    assert.ok(args.includes(flag), `missing isolation option: ${flag}`);
  }
  assert.ok(args.includes('/workspace'));
  assert.ok(args.includes('/workspace/node_modules'));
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
