import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { assertWriteRoot, canonicalDirectory, hasDeniedPathParts, isInside, registerWriteRoot, resolveProjectTarget } from './paths.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('directories inside a root are recognized, traversal is not', () => {
  const root = makeTempDir('tagai-inside-');
  assert.equal(isInside(root, path.join(root, 'src', 'App.tsx')), true);
  assert.equal(isInside(root, path.join(root, '..', 'escape')), false);
  assert.equal(isInside(root, root), true);
});

test('credential and system locations are denied', () => {
  assert.equal(hasDeniedPathParts('C:\\Users\\me\\.ssh\\id_rsa'), true);
  assert.equal(hasDeniedPathParts('C:\\Users\\me\\.aws\\credentials'), true);
  assert.equal(hasDeniedPathParts('C:\\Windows\\System32'), true);
  assert.equal(hasDeniedPathParts('C:\\Program Files\\App'), true);
  assert.equal(hasDeniedPathParts('\\\\server\\share\\project'), true);
  assert.equal(hasDeniedPathParts('C:\\Users\\me\\.npmrc'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app'), false);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\credentials.json'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\google-service-account.json'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\secrets.yaml'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\private.pem'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\signing-key.p12'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\secrets\\keys.json'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\api-keys.json'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\.env.production\\value.json'), true);
  assert.equal(hasDeniedPathParts('C:\\Projects\\demo-app\\settings.json'), false);
});

test('canonicalDirectory resolves real directories', () => {
  const dir = makeTempDir('tagai-canon-');
  const result = canonicalDirectory(dir);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(fs.existsSync(result.absolute), true);
});

test('canonicalDirectory rejects missing paths', () => {
  const missing = path.join(os.tmpdir(), `tagai-missing-${Date.now()}`);
  const result = canonicalDirectory(missing);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 404);
});

test('existing, unopened folders cannot be written to', () => {
  const dir = makeTempDir('tagai-unregistered-');
  const result = assertWriteRoot(dir);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 403);
});

test('brand-new project folders are allowed to be created', () => {
  const parent = makeTempDir('tagai-new-parent-');
  const target = path.join(parent, 'Brand New App');
  const result = assertWriteRoot(target);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.absolute, path.join(fs.realpathSync.native(parent), 'Brand New App'));
});

test('protected locations are refused for new folders too', () => {
  const result = assertWriteRoot('C:\\Windows\\Temp\\brand-new-app');
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 403);
});


test('write guard rejects paths that traverse a symlink outside the registered root', (t) => {
  const parent = makeTempDir('tagai-symlink-');
  const root = path.join(parent, 'project');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  const link = path.join(root, 'linked');
  try { fs.symlinkSync(outside, link, 'dir'); } catch (error) {
    t.skip(`Symlink creation unavailable: ${String(error)}`);
    return;
  }
  assert.equal(registerWriteRoot(root).ok, true);
  const result = assertWriteRoot(path.join(link, 'victim.txt'));
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 403);
});


test('project target resolver rejects traversal, absolute paths, and sensitive targets', () => {
  const root = makeTempDir('tagai-target-');
  assert.equal(resolveProjectTarget(root, '../outside.txt', { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, path.join(root, 'absolute.txt'), { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, '/etc/passwd', { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, '.env', { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, '.env.development.local', { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, '.env.example', { allowMissing: true }).ok, true);
  assert.equal(resolveProjectTarget(root, 'file.txt:secret', { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, '.git/config', { allowMissing: true }).ok, false);
  const nested = resolveProjectTarget(root, 'src/components/App.tsx', { allowMissing: true });
  assert.equal(nested.ok, true);
  if (nested.ok) assert.equal(nested.absolute, path.join(fs.realpathSync.native(root), 'src', 'components', 'App.tsx'));
});

test('project target resolver rejects symlinked parent and final file', (t) => {
  const parent = makeTempDir('tagai-target-link-');
  const root = path.join(parent, 'project');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  try {
    fs.symlinkSync(outside, path.join(root, 'linked'), 'dir');
    fs.writeFileSync(path.join(outside, 'secret.ts'), 'outside');
    fs.symlinkSync(path.join(outside, 'secret.ts'), path.join(root, 'linked-file.ts'), 'file');
  } catch (error) { t.skip(`Symlink creation unavailable: ${String(error)}`); return; }
  assert.equal(resolveProjectTarget(root, 'linked/escape.ts', { allowMissing: true }).ok, false);
  assert.equal(resolveProjectTarget(root, 'linked-file.ts', { allowMissing: false }).ok, false);
});

test('project target resolver does not strip a project-name segment from the middle', () => {
  const parent = makeTempDir('tagai-target-prefix-');
  const root = path.join(parent, 'MyApp');
  fs.mkdirSync(root);
  const result = resolveProjectTarget(root, 'src/MyApp/components/App.tsx', { allowMissing: true });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.absolute, path.join(fs.realpathSync.native(root), 'src', 'MyApp', 'components', 'App.tsx'));
});
