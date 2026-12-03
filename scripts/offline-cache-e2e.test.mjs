import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { verifyOfflineCache } from './verify-offline-cache.mjs';

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, shell: process.platform === 'win32' });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('real npm cache passes verifier and supports npm ci with network unavailable', { timeout: 90000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-offline-e2e-'));
  let registryServer;
  try {
    const fixturePackage = path.join(root, 'fixture-package');
    fs.mkdirSync(fixturePackage);
    fs.writeFileSync(path.join(fixturePackage, 'package.json'), JSON.stringify({
      name: 'tagai-offline-e2e-fixture', version: '1.0.0', main: 'index.js',
    }));
    fs.writeFileSync(path.join(fixturePackage, 'index.js'), 'module.exports = "offline-cache-ok";\n');

    const packed = await run('npm', ['pack', '--silent'], { cwd: fixturePackage });
    assert.equal(packed.status, 0, `npm pack failed: ${packed.stderr}`);
    const tarballName = packed.stdout.trim();
    const tarball = fs.readFileSync(path.join(fixturePackage, tarballName));
    const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;

    registryServer = http.createServer((request, response) => {
      if (request.url === '/tagai-offline-e2e-fixture') {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({
          name: 'tagai-offline-e2e-fixture',
          'dist-tags': { latest: '1.0.0' },
          versions: {
            '1.0.0': {
              name: 'tagai-offline-e2e-fixture',
              version: '1.0.0',
              dist: {
                tarball: `http://127.0.0.1:${registryServer.address().port}/tagai-offline-e2e-fixture/-/tagai-offline-e2e-fixture-1.0.0.tgz`,
                integrity,
              },
            },
          },
        }));
      } else if (request.url === '/tagai-offline-e2e-fixture/-/tagai-offline-e2e-fixture-1.0.0.tgz') {
        response.end(tarball);
      } else {
        response.statusCode = 404;
        response.end('not found');
      }
    });
    await new Promise((resolve, reject) => {
      registryServer.once('error', reject);
      registryServer.listen(0, '127.0.0.1', resolve);
    });

    const registry = `http://127.0.0.1:${registryServer.address().port}/`;
    const project = path.join(root, 'project');
    const cache = path.join(root, 'npm-cache');
    fs.mkdirSync(project);
    fs.mkdirSync(cache);
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({
      name: 'tagai-offline-e2e-project',
      version: '1.0.0',
      private: true,
      dependencies: { 'tagai-offline-e2e-fixture': '1.0.0' },
    }));

    const onlineInstall = await run('npm', [
      'install', '--include=prod', '--no-audit', '--no-fund',
      `--registry=${registry}`, `--cache=${cache}`,
    ], { cwd: project });
    assert.equal(onlineInstall.status, 0, `Local-registry install failed: ${onlineInstall.stderr}`);

    const lockPath = path.join(project, 'package-lock.json');
    // Simulate a normal lockfile created against registry.npmjs.org while the
    // cache was populated through a fallback mirror. npm's
    // replace-registry-host=always must map the lockfile host back to the
    // manifest registry without changing the tarball path.
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    for (const entry of Object.values(lock.packages ?? {})) {
      if (typeof entry.resolved !== 'string') continue;
      const resolved = new URL(entry.resolved);
      const localRegistry = new URL(registry);
      if (resolved.host === localRegistry.host) {
        resolved.protocol = 'https:';
        resolved.host = 'registry.npmjs.org';
        entry.resolved = resolved.href;
      }
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
    const lockfileSha256 = createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
    const npmVersionResult = await run('npm', ['--version']);
    assert.equal(npmVersionResult.status, 0);
    fs.writeFileSync(path.join(cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify({
      format: 'tagai-npm-offline-cache-v1',
      project: 'tagai-offline-e2e-project',
      version: '1.0.0',
      lockfileSha256,
      nodeVersion: process.version,
      npmVersion: npmVersionResult.stdout.trim(),
      platform: { os: process.platform, arch: process.arch },
      registry,
      createdUtc: new Date().toISOString(),
    }));

    const verification = verifyOfflineCache(cache, project);
    assert.equal(verification.ok, true, verification.problems.join('\n'));

    fs.rmSync(path.join(project, 'node_modules'), { recursive: true, force: true });
    await new Promise((resolve) => registryServer.close(resolve));
    registryServer = null;

    const offlineInstall = await run('npm', [
      'ci', '--include=dev', '--no-audit', '--no-fund', '--offline',
      '--replace-registry-host=always', `--registry=${registry}`, `--cache=${cache}`,
    ], { cwd: project });
    assert.equal(offlineInstall.status, 0, `Offline npm ci failed: ${offlineInstall.stderr}\n${offlineInstall.stdout}`);
    assert.equal(fs.readFileSync(path.join(project, 'node_modules', 'tagai-offline-e2e-fixture', 'index.js'), 'utf8'), 'module.exports = "offline-cache-ok";\n');
  } finally {
    if (registryServer) await new Promise((resolve) => registryServer.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
