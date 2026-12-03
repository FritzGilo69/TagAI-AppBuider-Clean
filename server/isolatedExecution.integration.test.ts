import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { registerWriteRoot } from './paths.ts';
import { runIsolatedProjectCommand } from './isolatedExecution.ts';

test('real bubblewrap execution enforces network, host-file, environment, dependency and write boundaries', {
  skip: process.platform !== 'linux' || process.env.TAGAI_RUN_BWRAP_INTEGRATION !== '1',
}, async (t) => {
  const bwrap = process.env.TAGAI_BWRAP_PATH || '/usr/bin/bwrap';
  const namespaceProbe = spawnSync(bwrap, ['--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--uid', '0', '--gid', '0', '--cap-drop', 'ALL', '--ro-bind', '/usr', '/usr', '--proc', '/proc', '--dev', '/dev', '--', '/usr/bin/true'], { encoding: 'utf8', timeout: 5_000 });
  if (namespaceProbe.status !== 0) {
    const reason = String(namespaceProbe.stderr || namespaceProbe.error?.message || 'namespace capability probe failed').trim();
    t.skip(`Host does not permit required Linux namespaces; real execution was not exercised: ${reason}`);
    return;
  }
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-bwrap-integration-'));
  const project = path.join(parent, 'project');
  const secret = path.join(parent, 'host-secret.txt');
  fs.mkdirSync(path.join(project, 'node_modules', 'demo'), { recursive: true });
  fs.writeFileSync(secret, 'host-only-secret');
  fs.writeFileSync(path.join(project, 'node_modules', 'demo', 'index.js'), 'module.exports = 42;');
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node probe.cjs' } }));
  const probe = `
const fs = require('node:fs');
const net = require('node:net');
if (process.cwd() !== '/workspace') process.exit(11);
if (process.env.TAGAI_HOST_SECRET) process.exit(12);
if (fs.readFileSync('node_modules/demo/index.js', 'utf8') !== 'module.exports = 42;') process.exit(13);
try { fs.writeFileSync('node_modules/demo/index.js', 'tampered'); process.exit(14); } catch {}
try { fs.readFileSync(${JSON.stringify(secret)}, 'utf8'); process.exit(15); } catch {}
fs.writeFileSync('sandbox-only.txt', 'isolated');
const socket = net.createConnection({ host: '1.1.1.1', port: 443 });
const finish = () => { socket.destroy(); process.exit(0); };
socket.once('error', finish);
socket.once('timeout', finish);
socket.once('connect', () => { socket.destroy(); process.exit(16); });
socket.setTimeout(1500);
`;
  fs.writeFileSync(path.join(project, 'probe.cjs'), probe);
  try {
    registerWriteRoot(project);
    process.env.TAGAI_HOST_SECRET = 'must-not-enter-sandbox';
    const result = await runIsolatedProjectCommand({ projectPath: project, command: 'test', timeoutMs: 15_000 });
    assert.equal(result.success, true, result.output);
    assert.equal(fs.existsSync(path.join(project, 'sandbox-only.txt')), false, 'sandbox writes must not mutate the source project');
    assert.equal(fs.readFileSync(secret, 'utf8'), 'host-only-secret');
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "setInterval(() => {}, 1000)"' } }));
    await assert.rejects(
      runIsolatedProjectCommand({ projectPath: project, command: 'test', timeoutMs: 2_000 }),
      /time limit/i,
    );

    // A detached child must not survive after the sandbox supervisor is killed.
    const childMarker = `tagai-detached-child-${process.pid}-${Date.now()}`;
    fs.writeFileSync(path.join(project, 'child-probe.cjs'), `
const { spawn } = require('node:child_process');
spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ${JSON.stringify(childMarker)}], {
  detached: true,
  stdio: 'ignore',
});
setInterval(() => {}, 1000);
`);
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node child-probe.cjs' } }));
    await assert.rejects(
      runIsolatedProjectCommand({ projectPath: project, command: 'test', timeoutMs: 2_000 }),
      /time limit/i,
    );
    const hasDetachedChild = () => {
      for (const entry of fs.readdirSync('/proc')) {
        if (!/^\\d+$/.test(entry)) continue;
        try {
          const commandLine = fs.readFileSync(path.join('/proc', entry, 'cmdline'), 'utf8');
          if (commandLine.includes(childMarker)) return true;
        } catch { /* Process exited between readdir and cmdline read. */ }
      }
      return false;
    };
    for (let attempt = 0; attempt < 20 && hasDetachedChild(); attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(hasDetachedChild(), false, 'detached sandbox children must be terminated with the sandbox');
  } finally {
    delete process.env.TAGAI_HOST_SECRET;
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
