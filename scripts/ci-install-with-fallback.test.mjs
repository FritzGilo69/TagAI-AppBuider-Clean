import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_REGISTRIES, normalizeRegistries, installWithFallback } from './ci-install-with-fallback.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-ci-install-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"fixture"}');
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}');
  return root;
}

test('default registry list includes independent npm mirrors', () => {
  assert.equal(DEFAULT_REGISTRIES.length, 4);
  assert.equal(normalizeRegistries('').length, 4);
});

test('registry parsing normalizes and de-duplicates URLs', () => {
  assert.deepEqual(normalizeRegistries('https://registry.npmjs.org;https://registry.npmjs.org/'), ['https://registry.npmjs.org/']);
});

test('registry parsing rejects credentials and non-HTTP protocols', () => {
  assert.throws(() => normalizeRegistries('https://user:pass@example.com'), /without credentials/);
  assert.throws(() => normalizeRegistries('file:///tmp/registry'), /HTTP\(S\)/);
});

test('installer retries next registry and succeeds without deleting successful install', async () => {
  const root = fixture();
  const calls = [];
  const result = await installWithFallback({
    projectRoot: root,
    registries: ['https://bad.example/', 'https://good.example/'],
    logPath: path.join(root, 'install.log'),
    run: async (_command, args, cwd) => {
      calls.push(args);
      if (calls.length === 1) {
        fs.mkdirSync(path.join(cwd, 'node_modules'), { recursive: true });
        return { status: 1, stdout: 'network error', stderr: '', error: null };
      }
      fs.mkdirSync(path.join(cwd, 'node_modules'), { recursive: true });
      return { status: 0, stdout: 'installed', stderr: '', error: null };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.registry, 'https://good.example/');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('--replace-registry-host=always'));
  assert.ok(fs.existsSync(path.join(root, 'node_modules')));
  assert.match(fs.readFileSync(result.logPath, 'utf8'), /SUCCESS/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('installer removes partial node_modules after every registry fails', async () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
  const result = await installWithFallback({
    projectRoot: root,
    registries: ['https://bad.example/'],
    logPath: path.join(root, 'install.log'),
    run: async () => ({ status: 1, stdout: '', stderr: 'offline', error: null }),
  });
  assert.equal(result.ok, false);
  assert.equal(fs.existsSync(path.join(root, 'node_modules')), false);
  assert.match(fs.readFileSync(result.logPath, 'utf8'), /All npm registries failed/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('installer treats timed-out registry attempts as failures and continues', async () => {
  const root = fixture();
  const calls = [];
  const result = await installWithFallback({
    projectRoot: root,
    registries: ['https://slow.example/', 'https://good.example/'],
    logPath: path.join(root, 'install.log'),
    run: async (_command, _args, cwd, timeoutMs) => {
      calls.push({ cwd, timeoutMs });
      if (calls.length === 1) return { status: null, signal: 'SIGKILL', stdout: '', stderr: '', timedOut: true };
      fs.mkdirSync(path.join(cwd, 'node_modules'), { recursive: true });
      return { status: 0, stdout: 'installed', stderr: '' };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.registry, 'https://good.example/');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.timeoutMs === 300000));
  fs.rmSync(root, { recursive: true, force: true });
});
