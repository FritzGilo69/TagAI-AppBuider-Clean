import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

function directoryContainsFile(directory) {
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) return false;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isFile()) return true;
    if (entry.isDirectory() && directoryContainsFile(entryPath)) return true;
  }
  return false;
}

const SUPPORTED_INTEGRITY_ALGORITHMS = new Set(['sha1', 'sha256', 'sha384', 'sha512']);
const INTEGRITY_STRENGTH = { sha1: 1, sha256: 2, sha384: 3, sha512: 4 };

function npmCacheIndexPath(cacheDirectory, key) {
  const hash = createHash('sha256').update(key).digest('hex');
  return path.join(cacheDirectory, '_cacache', 'index-v5', hash.slice(0, 2), hash.slice(2, 4), hash.slice(4));
}

function npmCacheKeyForResolved(resolved, registry) {
  const original = new URL(resolved);
  const replacement = new URL(registry);
  // npm/pacote's replace-registry-host=always replaces the host while
  // preserving the lockfile tarball pathname and query string.
  const replayUrl = new URL(`${original.pathname}${original.search}`, replacement).href;
  return `make-fetch-happen:request-cache:${replayUrl}`;
}

function readValidCacheIndexEntry(cacheDirectory, key, expectedIntegrities) {
  const indexPath = npmCacheIndexPath(cacheDirectory, key);
  if (!fs.existsSync(indexPath)) return false;
  let lines;
  try { lines = fs.readFileSync(indexPath, 'utf8').split('\n').filter(Boolean); } catch { return false; }
  // cacache appends records; the newest matching key wins, including tombstones.
  let latest = null;
  for (const line of lines) {
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    const recordHash = line.slice(0, tab);
    const json = line.slice(tab + 1);
    if (createHash('sha1').update(json).digest('hex') !== recordHash) continue;
    try {
      const entry = JSON.parse(json);
      if (entry.key === key) latest = entry;
    } catch { /* ignore malformed historical records */ }
  }
  if (!latest?.integrity) return false;
  const actual = new Set(String(latest.integrity).split(/\s+/));
  return expectedIntegrities.some((candidate) => actual.has(`${candidate.algorithm}-${Buffer.from(candidate.digest, 'hex').toString('base64')}`));
}

function integrityContentPaths(cacheDirectory, integrity) {
  if (typeof integrity !== 'string') return [];
  const contentRoot = path.join(cacheDirectory, '_cacache', 'content-v2');
  return integrity.split(/\s+/).flatMap((token) => {
    const separator = token.indexOf('-');
    if (separator <= 0) return [];
    const algorithm = token.slice(0, separator).toLowerCase();
    if (!SUPPORTED_INTEGRITY_ALGORITHMS.has(algorithm)) return [];
    const encoded = token.slice(separator + 1).split('?')[0];
    // Reject malformed/non-canonical base64 instead of accepting Buffer's
    // permissive decoding, which can silently ignore invalid characters.
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return [];
    let digest;
    try { digest = Buffer.from(encoded, 'base64').toString('hex'); } catch { return []; }
    if (!digest || !/^[a-f0-9]+$/i.test(digest)) return [];
    const expectedBytes = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 }[algorithm];
    if (digest.length !== expectedBytes * 2) return [];
    return [{ algorithm, digest, file: path.join(contentRoot, algorithm, digest.slice(0, 2), digest.slice(2, 4), digest.slice(4)) }];
  });
}

function packageSupportsRuntime(values, current) {
  if (!Array.isArray(values) || values.length === 0) return true;
  const normalized = values.map((value) => String(value).toLowerCase());
  const denied = normalized.filter((value) => value.startsWith('!')).map((value) => value.slice(1));
  const allowed = normalized.filter((value) => !value.startsWith('!'));
  if (denied.includes(current.toLowerCase())) return false;
  return allowed.length === 0 || allowed.includes(current.toLowerCase()) || allowed.includes('*');
}

function packageSupportsPlatform(entry, platform) {
  return packageSupportsRuntime(entry?.os, platform.os) && packageSupportsRuntime(entry?.cpu, platform.arch);
}

function findMissingLockfileArtifacts(lock, cacheDirectory, manifestRegistry, platform) {
  const missing = [];
  const corrupt = [];
  const unsupported = [];
  let checked = 0;
  let skippedPlatform = 0;
  for (const [packagePath, entry] of Object.entries(lock.packages ?? {})) {
    if (!packagePath || !packagePath.startsWith('node_modules/')) continue;
    // Bundled dependencies are carried inside their parent tarball and do not
    // have independent resolved/integrity records in package-lock v3.
    if (entry?.inBundle === true || entry?.bundled === true || entry?.link === true) continue;
    // npm intentionally omits optional/native packages that cannot run on the
    // target OS or CPU. Requiring their tarballs makes a valid platform cache
    // impossible to build (e.g. Windows would need Linux/macOS esbuild bins).
    if (!packageSupportsPlatform(entry, platform)) { skippedPlatform += 1; continue; }
    if (!entry?.resolved) {
      unsupported.push(`${packagePath} (missing resolved tarball URL)`);
      continue;
    }
    if (!entry?.integrity) {
      unsupported.push(packagePath);
      continue;
    }
    const candidates = integrityContentPaths(cacheDirectory, entry.integrity);
    if (candidates.length === 0) {
      unsupported.push(packagePath);
      continue;
    }
    checked += 1;
    // npm's SRI selection prefers the strongest available hash algorithm.
    // Requiring that exact algorithm prevents a weaker alternate digest from
    // masking corruption of the digest npm will actually select.
    const strongest = Math.max(...candidates.map((candidate) => INTEGRITY_STRENGTH[candidate.algorithm]));
    const selectedCandidates = candidates.filter((candidate) => INTEGRITY_STRENGTH[candidate.algorithm] === strongest);
    let found = false;
    for (const candidate of selectedCandidates) {
      if (!fs.existsSync(candidate.file)) continue;
      let stat;
      try { stat = fs.statSync(candidate.file); } catch { continue; }
      if (!stat.isFile()) continue;
      let actual;
      try { actual = createHash(candidate.algorithm).update(fs.readFileSync(candidate.file)).digest('hex'); } catch { continue; }
      if (actual === candidate.digest) {
        found = true;
        break;
      }
      corrupt.push(packagePath);
    }
    if (!found && !corrupt.includes(packagePath)) missing.push(packagePath);
    if (found) {
      let cacheKey;
      try { cacheKey = npmCacheKeyForResolved(entry.resolved, manifestRegistry); } catch { cacheKey = null; }
      if (!cacheKey || !readValidCacheIndexEntry(cacheDirectory, cacheKey, selectedCandidates)) {
        missing.push(`${packagePath} (npm cache index entry)`);
      }
    }
  }
  return { missing, corrupt: [...new Set(corrupt)], unsupported: [...new Set(unsupported)], checked, skippedPlatform };
}

export function verifyOfflineCache(cacheDirectory, projectRoot = process.cwd(), runtimePlatform = { os: process.platform, arch: process.arch }) {
  const problems = [];
  let platformSkipped = 0;
  const manifestPath = path.join(cacheDirectory, 'TAGAI-OFFLINE-CACHE.json');
  const lockPath = path.join(projectRoot, 'package-lock.json');
  const packagePath = path.join(projectRoot, 'package.json');

  if (!fs.existsSync(manifestPath)) return { ok: false, problems: ['TAGAI-OFFLINE-CACHE.json is missing from the supplied cache directory.'] };
  for (const required of [lockPath, packagePath]) {
    if (!fs.existsSync(required)) return { ok: false, problems: [`Required project file is missing: ${path.basename(required)}.`] };
  }

  let manifest;
  let project;
  let lock;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    project = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch (error) {
    return { ok: false, problems: [`Cache manifest or project metadata is invalid JSON: ${error.message}`] };
  }

  const lockHash = createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
  if (manifest.format !== 'tagai-npm-offline-cache-v1') problems.push(`Unsupported cache format: ${manifest.format ?? 'missing'}.`);
  if (manifest.project !== project.name) problems.push(`Cache project ${manifest.project ?? '(missing)'} does not match ${project.name}.`);
  if (manifest.version !== project.version) problems.push(`Cache version ${manifest.version ?? '(missing)'} does not match ${project.version}.`);
  if (typeof manifest.lockfileSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.lockfileSha256)) {
    problems.push('Cache manifest has no valid package-lock SHA-256.');
  } else if (manifest.lockfileSha256 !== lockHash) {
    problems.push(`Cache lockfile SHA-256 mismatch (cache ${manifest.lockfileSha256}; project ${lockHash}).`);
  }
  if (typeof manifest.nodeVersion !== 'string' || !/^v?\d+\.\d+\.\d+/.test(manifest.nodeVersion)) problems.push('Cache manifest has no valid Node.js version.');
  if (typeof manifest.npmVersion !== 'string' || !/^\d+\.\d+\.\d+/.test(manifest.npmVersion)) problems.push('Cache manifest has no valid npm version.');
  const manifestPlatform = manifest.platform;
  if (!manifestPlatform || typeof manifestPlatform.os !== 'string' || typeof manifestPlatform.arch !== 'string') {
    problems.push('Cache manifest has no valid target platform (os and arch).');
  } else if (manifestPlatform.os !== runtimePlatform.os || manifestPlatform.arch !== runtimePlatform.arch) {
    problems.push(`Cache platform ${manifestPlatform.os}/${manifestPlatform.arch} does not match this runtime ${runtimePlatform.os}/${runtimePlatform.arch}. Rebuild the cache on the target platform.`);
  }
  if (typeof manifest.registry !== 'string') {
    problems.push('Cache manifest has no valid registry URL.');
  } else {
    try {
      const registry = new URL(manifest.registry);
      if (!['http:', 'https:'].includes(registry.protocol) || !registry.hostname || registry.username || registry.password || registry.search || registry.hash) {
        problems.push('Cache manifest registry URL must be an HTTP(S) URL without credentials, query, or fragment.');
      }
    } catch {
      problems.push('Cache manifest has no valid registry URL.');
    }
  }
  if (!directoryContainsFile(path.join(cacheDirectory, '_cacache'))) {
    problems.push('The supplied cache contains no npm _cacache data files.');
  } else {
    const artifactCheck = findMissingLockfileArtifacts(lock, cacheDirectory, manifest.registry, manifestPlatform ?? runtimePlatform);
    platformSkipped = artifactCheck.skippedPlatform;
    if (artifactCheck.missing.length > 0) {
      const sample = artifactCheck.missing.slice(0, 8).join(', ');
      problems.push(`The npm cache is missing ${artifactCheck.missing.length} lockfile tarball artifact(s): ${sample}${artifactCheck.missing.length > 8 ? ', ...' : ''}.`);
    }
    if (artifactCheck.corrupt.length > 0) {
      const sample = artifactCheck.corrupt.slice(0, 8).join(', ');
      problems.push(`The npm cache contains ${artifactCheck.corrupt.length} corrupted lockfile tarball artifact(s) whose bytes do not match package-lock integrity: ${sample}${artifactCheck.corrupt.length > 8 ? ', ...' : ''}.`);
    }
    if (artifactCheck.unsupported.length > 0) {
      const sample = artifactCheck.unsupported.slice(0, 8).join(', ');
      problems.push(`The lockfile has ${artifactCheck.unsupported.length} resolved package(s) with missing or unsupported resolution/integrity metadata: ${sample}${artifactCheck.unsupported.length > 8 ? ', ...' : ''}.`);
    }
    if (artifactCheck.checked === 0) problems.push('The cache verifier did not validate any lockfile tarball artifacts.');

  }

  return { ok: problems.length === 0, problems, lockfileSha256: lockHash, manifest, platformSkipped };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const cacheDirectory = process.argv[2];
  if (!cacheDirectory) {
    console.error('Usage: node scripts/verify-offline-cache.mjs <cache-directory>');
    process.exitCode = 2;
  } else {
    const result = verifyOfflineCache(path.resolve(cacheDirectory), process.cwd());
    if (!result.ok) {
      console.error(`Offline cache verification failed (${result.problems.length} issue(s)):`);
      for (const problem of result.problems) console.error(` - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log(`Offline cache matches project ${result.manifest.project}@${result.manifest.version}.`);
      console.log(`Lockfile SHA-256: ${result.lockfileSha256}`);
      if (result.platformSkipped > 0) console.log(`Skipped ${result.platformSkipped} packages incompatible with ${result.manifest.platform.os}/${result.manifest.platform.arch}.`);
    }
  }
}
