import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectDependencies } from './check-dependencies.mjs';

const direct = { express: '^4.21.2', vite: '^8.3.0', tsx: '^4.21.0', typescript: '^6.0.3', eslint: '^9.30.0' };
const resolved = { express: '4.22.3', vite: '8.3.8', tsx: '4.23.15', typescript: '6.0.3', eslint: '9.39.5' };

function makeProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-deps-'));
  const manifest = { name: 'fixture', version: '1.0.0', dependencies: direct, devDependencies: {} };
  const packages = { '': { name: manifest.name, version: manifest.version, dependencies: direct, devDependencies: {} } };
  for (const [name, range] of Object.entries(direct)) {
    const version = resolved[name];
    packages[`node_modules/${name}`] = { version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity: 'sha512-fixture' };
    const packageDir = path.join(root, 'node_modules', name);
    fs.mkdirSync(packageDir, { recursive: true });
    fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name, version }));
  }
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ name: manifest.name, version: manifest.version, lockfileVersion: 3, packages }));
  return root;
}

test('dependency inspection accepts exact installed versions matching manifest and lockfile', () => {
  const root = makeProject();
  try {
    const result = inspectDependencies(root);
    assert.equal(result.ok, true, result.problems.join('\n'));
    assert.equal(result.lockPackageCount, 5);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('dependency inspection rejects missing packages instead of accepting partial node_modules', () => {
  const root = makeProject();
  try {
    fs.rmSync(path.join(root, 'node_modules/vite'), { recursive: true, force: true });
    const result = inspectDependencies(root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('vite: not installed')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('dependency inspection rejects installed versions that differ from the lockfile', () => {
  const root = makeProject();
  try {
    fs.writeFileSync(path.join(root, 'node_modules/express/package.json'), JSON.stringify({ name: 'express', version: '4.0.0' }));
    const result = inspectDependencies(root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('express: installed 4.0.0; lockfile requires 4.22.3')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('dependency inspection rejects manifest/lockfile range drift', () => {
  const root = makeProject();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    manifest.dependencies.express = '^4.99.0';
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest));
    const result = inspectDependencies(root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('manifest range ^4.99.0 does not match lockfile')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
