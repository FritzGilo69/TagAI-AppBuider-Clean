import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const server = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
const hostApproval = fs.readFileSync(path.join(root, 'server', 'hostApproval.ts'), 'utf8');
const secretStorage = fs.readFileSync(path.join(root, 'server', 'secretStorage.ts'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

test('Ollama model selection never falls back to a different installed model', () => {
  const start = server.indexOf('function resolveInstalledOllamaModel');
  const end = server.indexOf('\nfunction isLocalOllamaEndpoint', start);
  assert.ok(start >= 0 && end > start, 'resolver should exist');
  const resolver = server.slice(start, end);
  assert.match(resolver, /selected Ollama model/);
  assert.doesNotMatch(resolver, /partialMatch|return installedModels\[0\]/);
  assert.match(resolver, /baseMatches\.length === 1/);
});

test('MCP route catches unexpected handler rejections', () => {
  const start = server.indexOf("app.post('/mcp'");
  const end = server.indexOf("app.get('/mcp'", start);
  assert.ok(start >= 0 && end > start);
  assert.match(server.slice(start, end), /try\s*\{/);
  assert.match(server.slice(start, end), /catch/);
  assert.match(server.slice(start, end), /-32603/);
});

test('agent writes require host approval and ignore client approval claims', () => {
  const start = server.indexOf("app.post('/api/agent/tool'");
  const end = server.indexOf("app.post('/mcp'", start);
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /confirmAgentWriteOnHost/);
  assert.match(route, /approved: hostApproved/);
  assert.doesNotMatch(route, /req\.body\?\.approved/);
});

test('model health sweep is observational and does not fabricate latency', () => {
  const start = server.indexOf('function startModelHealthSweep');
  const end = server.indexOf('\nfunction resolveWindowsBuildRoot', start);
  assert.ok(start >= 0 && end > start);
  const sweep = server.slice(start, end);
  assert.doesNotMatch(sweep, /ensureOllamaRunning/);
  assert.doesNotMatch(sweep, /latencyMs:\s*8/);
  assert.match(sweep, /'unknown', false/);
});

test('Pollinations health is not reported online without a live availability probe', () => {
  const start = server.indexOf("if (descriptor.provider === 'Pollinations AI')");
  const end = server.indexOf("if (descriptor.provider === 'OpenCode Zen')", start);
  assert.ok(start >= 0 && end > start, 'Pollinations health branch should exist');
  const branch = server.slice(start, end);
  assert.match(branch, /modelHealthResult\(descriptor, 'unknown', false/);
  assert.doesNotMatch(branch, /modelHealthResult\(descriptor, 'online', true/);
});

test('Ollama endpoint normalization rejects non-loopback hosts', () => {
  const start = server.indexOf('function normalizeOllamaEndpoint');
  const end = server.indexOf('\nfunction normalizeModelRequestTimeoutMs', start);
  assert.ok(start >= 0 && end > start);
  assert.match(server.slice(start, end), /hostname === 'localhost'/);
  assert.match(server.slice(start, end), /hostname === '127\.0\.0\.1'/);
  assert.match(server.slice(start, end), /hostname === '::1'/);
});

test('tsx and esbuild are runtime dependencies in both manifests', () => {
  for (const name of ['tsx', 'esbuild']) {
    assert.ok(packageJson.dependencies[name], name + ' should be a production dependency');
    assert.equal(packageJson.devDependencies[name], undefined, name + ' should not be dev-only');
    assert.equal(lock.packages[''].dependencies[name], packageJson.dependencies[name]);
    assert.ok(lock.packages['node_modules/' + name], name + ' should be locked');
    assert.equal(lock.packages['node_modules/' + name].dev, undefined);
    assert.equal(lock.packages['node_modules/' + name].devOptional, undefined);
  }
});

test('managed API keys are not written back into the project .env file', () => {
  assert.equal(server.includes('writeFileSync(envPath'), false);
  assert.match(server, /removeManagedApiKeysFromEnvFile/);
  assert.ok(server.includes('writeFileSync(tmp, encodeSecretStoreJson(JSON.stringify(providerKeyDb'));
  assert.ok(server.includes('mode: 0o600'));
  assert.ok(server.includes('fs.chmodSync(PROVIDER_KEYS_FILE, 0o600'));
});

test('native approval helper uses no shell and fails closed on cancellation', () => {
  assert.match(hostApproval, /execFileAsync/);
  assert.equal(hostApproval.includes('exec('), false);
  assert.match(hostApproval, /return false;/);
  assert.match(server, /approved: hostApproved/);
});

test('managed credentials use Windows DPAPI and Linux Secret Service encryption', () => {
  assert.ok(secretStorage.includes('DataProtectionScope]::CurrentUser'));
  assert.ok(secretStorage.includes('ProtectedData]::Protect'));
  assert.ok(secretStorage.includes('ProtectedData]::Unprotect'));
  assert.ok(secretStorage.includes('secret-tool'));
  assert.ok(secretStorage.includes('aes-256-gcm'));
  assert.ok(secretStorage.includes('SECRET_SERVICE_PREFIX'));
  assert.ok(secretStorage.includes('MAC_KEYCHAIN_PREFIX'));
  assert.ok(secretStorage.includes('keychain-secret.swift'));
  assert.ok(secretStorage.includes('getMacSecretKey'));
  assert.ok(server.includes("decodeSecretStoreJson(serialized, 'ollama-cloud')"));
  assert.ok(server.includes("decodeSecretStoreJson(serialized, 'provider-keys')"));
  assert.ok(server.includes('encodeSecretStoreJson(JSON.stringify(store'));
  assert.ok(server.includes('encodeSecretStoreJson(JSON.stringify(providerKeyDb'));
});

test('legacy .env credentials are not removed before both stores persist', () => {
  const ollamaMigration = server.indexOf('if ((migratedFromEnv || needsProtectionRewrite)');
  const providerMigration = server.indexOf('if ((migrated || needsProtectionRewrite)');
  const removeLegacy = server.indexOf('removeManagedApiKeysFromEnvFile();', providerMigration);
  assert.ok(ollamaMigration >= 0);
  assert.ok(providerMigration >= 0);
  assert.ok(removeLegacy > providerMigration);
  assert.ok(server.slice(providerMigration, removeLegacy).includes('!saveProviderKeyDb()'));
});

test('active provider and Ollama keys are restored from private stores after restart', () => {
  assert.ok(server.includes('process.env[provider] = activeKey'));
  assert.ok(server.includes('syncOllamaCloudEnvKey(activeKey)'));
});

test('credential and env writes use rollback-safe atomic replacement', () => {
  const start = server.indexOf('function atomicReplaceFile');
  const end = server.indexOf('\nfunction removeManagedApiKeysFromEnvFile', start);
  assert.ok(start >= 0 && end > start);
  const helper = server.slice(start, end);
  assert.match(helper, /fs\.renameSync\(temporaryPath, destinationPath\)/);
  assert.match(helper, /fs\.renameSync\(destinationPath, backupPath\)/);
  assert.match(helper, /fs\.renameSync\(backupPath, destinationPath\)/);
  assert.match(helper, /a recovery backup already exists/);
  assert.doesNotMatch(helper, /copyFileSync/);
  assert.match(server, /atomicReplaceFile\(temporary, envPath\)/);
  assert.match(server, /atomicReplaceFile\(temporaryFile, ollamaCloudKeysFile\(\)\)/);
  assert.match(server, /atomicReplaceFile\(tmp, PROVIDER_KEYS_FILE\)/);
});

test('Tailwind browser source import has a locked production dependency', () => {
  assert.ok(packageJson.dependencies['@tailwindcss/browser']);
  assert.equal(
    lock.packages[''].dependencies['@tailwindcss/browser'],
    packageJson.dependencies['@tailwindcss/browser'],
  );
  assert.ok(lock.packages['node_modules/@tailwindcss/browser']);
});
