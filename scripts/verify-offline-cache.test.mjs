import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyOfflineCache } from './verify-offline-cache.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-offline-cache-'));
  const cache = path.join(root, 'cache');
  fs.mkdirSync(path.join(cache, '_cacache', 'content-v2'), { recursive: true });
  fs.writeFileSync(path.join(cache, '_cacache', 'content-v2', 'fixture'), 'integrity-verified-cache-fixture');
  const project = { name: 'tagai-appbuilder', version: '1.27.0' };
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(project));
  const tarball = Buffer.from('locked-package-tarball');
  const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
  const lock = { lockfileVersion: 3, packages: { '': {}, 'node_modules/fixture-package': { version: '1.0.0', resolved: 'https://registry.npmjs.org/fixture-package/-/fixture-package-1.0.0.tgz', integrity } } };
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify(lock));
  const digest = createHash('sha512').update(tarball).digest('hex');
  const tarballPath = path.join(cache, '_cacache', 'content-v2', 'sha512', digest.slice(0, 2), digest.slice(2, 4), digest.slice(4));
  fs.mkdirSync(path.dirname(tarballPath), { recursive: true });
  fs.writeFileSync(tarballPath, tarball);
  const registry = 'https://registry.npmjs.org/';
  const resolved = new URL(lock.packages['node_modules/fixture-package'].resolved);
  const cacheUrl = new URL(`${resolved.pathname}${resolved.search}`, registry).href;
  const cacheKey = `make-fetch-happen:request-cache:${cacheUrl}`;
  const indexHash = createHash('sha256').update(cacheKey).digest('hex');
  const indexPath = path.join(cache, '_cacache', 'index-v5', indexHash.slice(0, 2), indexHash.slice(2, 4), indexHash.slice(4));
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  const indexEntry = { key: cacheKey, integrity, time: Date.now(), size: tarball.length };
  const indexJson = JSON.stringify(indexEntry);
  const indexRecord = `${createHash('sha1').update(indexJson).digest('hex')}\t${indexJson}`;
  fs.writeFileSync(indexPath, `\n${indexRecord}`);
  const lockfileSha256 = createHash('sha256').update(fs.readFileSync(path.join(root, 'package-lock.json'))).digest('hex');
  const manifest = { format: 'tagai-npm-offline-cache-v1', project: project.name, version: project.version, lockfileSha256, nodeVersion: 'v22.16.0', npmVersion: '10.9.2', platform: { os: process.platform, arch: process.arch }, registry: 'https://registry.npmjs.org/', createdUtc: new Date().toISOString() };
  fs.writeFileSync(path.join(cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify(manifest));
  return { root, cache, manifest };
}

test('offline cache verifier accepts a matching project and lockfile', () => {
  const f = fixture();
  try { const result = verifyOfflineCache(f.cache, f.root); assert.equal(result.ok, true, result.problems.join('\n')); }
  finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects a different lockfile', () => {
  const f = fixture();
  try {
    fs.appendFileSync(path.join(f.root, 'package-lock.json'), ' ');
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('SHA-256 mismatch')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects project/version mismatch and malformed metadata', () => {
  const f = fixture();
  try {
    f.manifest.version = '1.26.0';
    f.manifest.nodeVersion = 'unknown';
    fs.writeFileSync(path.join(f.cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify(f.manifest));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('version')));
    assert.ok(result.problems.some((p) => p.includes('Node.js version')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects a missing cache manifest', () => {
  const f = fixture();
  try {
    fs.rmSync(path.join(f.cache, 'TAGAI-OFFLINE-CACHE.json'));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.match(result.problems[0], /is missing/);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('offline cache verifier rejects an empty cache directory even with a valid manifest', () => {
  const f = fixture();
  try {
    fs.rmSync(path.join(f.cache, '_cacache'), { recursive: true, force: true });
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('no npm _cacache data files')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects registry URLs containing credentials or query data', () => {
  const f = fixture();
  try {
    f.manifest.registry = 'https://user:secret@registry.example/npm/?token=secret';
    fs.writeFileSync(path.join(f.cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify(f.manifest));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('without credentials')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('offline cache verifier rejects a cache with missing lockfile tarball content', () => {
  const f = fixture();
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(f.root, 'package-lock.json'), 'utf8'));
    const digest = lock.packages['node_modules/fixture-package'].integrity.slice('sha512-'.length);
    const hex = Buffer.from(digest, 'base64').toString('hex');
    fs.rmSync(path.join(f.cache, '_cacache', 'content-v2', 'sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('missing 1 lockfile tarball artifact')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects tarball bytes that do not match the lockfile integrity', () => {
  const f = fixture();
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(f.root, 'package-lock.json'), 'utf8'));
    const sri = lock.packages['node_modules/fixture-package'].integrity;
    const digest = Buffer.from(sri.slice('sha512-'.length), 'base64').toString('hex');
    const tarballPath = path.join(f.cache, '_cacache', 'content-v2', 'sha512', digest.slice(0, 2), digest.slice(2, 4), digest.slice(4));
    fs.writeFileSync(tarballPath, 'tampered-package-tarball');
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('corrupted lockfile tarball')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects resolved lockfile packages without integrity metadata', () => {
  const f = fixture();
  try {
    const lockPath = path.join(f.root, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.packages['node_modules/fixture-package'].integrity = undefined;
    fs.writeFileSync(lockPath, JSON.stringify(lock));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('missing or unsupported resolution/integrity metadata')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('offline cache verifier rejects tarball blobs without npm request-cache index entries', () => {
  const f = fixture();
  try {
    const indexRoot = path.join(f.cache, '_cacache', 'index-v5');
    fs.rmSync(indexRoot, { recursive: true, force: true });
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('npm cache index entry')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects npm cache index entries with a mismatched integrity digest', () => {
  const f = fixture();
  try {
    const indexRoot = path.join(f.cache, '_cacache', 'index-v5');
    const files = [];
    const walk = (dir) => { for (const item of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, item.name); if (item.isDirectory()) walk(full); else files.push(full); } };
    walk(indexRoot);
    const indexPath = files[0];
    const record = JSON.parse(fs.readFileSync(indexPath, 'utf8').trim().split('\t').slice(1).join('\t'));
    record.integrity = 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
    const json = JSON.stringify(record);
    fs.writeFileSync(indexPath, `\n${createHash('sha1').update(json).digest('hex')}\t${json}`);
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('npm cache index entry')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects unsupported or malformed integrity strings', () => {
  const f = fixture();
  try {
    const lockPath = path.join(f.root, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.packages['node_modules/fixture-package'].integrity = 'md5-not-valid-integrity';
    fs.writeFileSync(lockPath, JSON.stringify(lock));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('missing or unsupported resolution/integrity metadata')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('offline cache verifier skips packages incompatible with the recorded platform', () => {
  const f = fixture();
  try {
    const lockPath = path.join(f.root, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const otherTarball = Buffer.from('windows-only-native-package');
    lock.packages['node_modules/windows-only-native-package'] = {
      version: '1.0.0', optional: true, os: [process.platform === 'win32' ? 'linux' : 'win32'], cpu: ['x64'],
      resolved: 'https://registry.npmjs.org/windows-only-native-package/-/windows-only-native-package-1.0.0.tgz',
      integrity: `sha512-${createHash('sha512').update(otherTarball).digest('base64')}`,
    };
    fs.writeFileSync(lockPath, JSON.stringify(lock));
    f.manifest.lockfileSha256 = createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
    fs.writeFileSync(path.join(f.cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify(f.manifest));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, true, result.problems.join('\n'));
    assert.equal(result.platformSkipped, 1);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('offline cache verifier rejects cache reuse on a different operating system or CPU', () => {
  const f = fixture();
  try {
    const otherPlatform = process.platform === 'win32' ? 'linux' : 'win32';
    const result = verifyOfflineCache(f.cache, f.root, { os: otherPlatform, arch: process.arch });
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('does not match this runtime')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('platform compatibility honors npm-style negated OS and CPU constraints', () => {
  const f = fixture();
  try {
    const lockPath = path.join(f.root, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const blockedTarball = Buffer.from('blocked-platform-package');
    lock.packages['node_modules/blocked-platform-package'] = {
      version: '1.0.0', optional: true, os: [`!${process.platform}`], cpu: [`!${process.arch}`],
      resolved: 'https://registry.npmjs.org/blocked-platform-package/-/blocked-platform-package-1.0.0.tgz',
      integrity: `sha512-${createHash('sha512').update(blockedTarball).digest('base64')}`,
    };
    fs.writeFileSync(lockPath, JSON.stringify(lock));
    f.manifest.lockfileSha256 = createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
    fs.writeFileSync(path.join(f.cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify(f.manifest));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, true, result.problems.join('\n'));
    assert.equal(result.platformSkipped, 1);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('offline cache verifier rejects non-bundled packages missing a resolved tarball URL', () => {
  const f = fixture();
  try {
    const lockPath = path.join(f.root, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.packages['node_modules/missing-resolution'] = { version: '1.0.0', integrity: 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==' };
    fs.writeFileSync(lockPath, JSON.stringify(lock));
    f.manifest.lockfileSha256 = createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
    fs.writeFileSync(path.join(f.cache, 'TAGAI-OFFLINE-CACHE.json'), JSON.stringify(f.manifest));
    const result = verifyOfflineCache(f.cache, f.root);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('missing or unsupported resolution/integrity metadata')));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
