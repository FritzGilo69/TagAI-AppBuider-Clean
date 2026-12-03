import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function inspectDependencies(projectRoot = process.cwd()) {
  const manifestPath = path.join(projectRoot, 'package.json');
  const lockPath = path.join(projectRoot, 'package-lock.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const rootLock = lock.packages?.[''];
  const problems = [];

  if (lock.lockfileVersion !== 3) problems.push(`Expected lockfileVersion 3; found ${lock.lockfileVersion}.`);
  if (!rootLock) problems.push('package-lock.json has no root package entry.');
  if (rootLock && (rootLock.name !== manifest.name || rootLock.version !== manifest.version)) {
    problems.push('package.json name/version do not match the package-lock root entry.');
  }

  for (const section of ['dependencies', 'devDependencies']) {
    const declared = manifest[section] ?? {};
    const locked = rootLock?.[section] ?? {};
    for (const [name, range] of Object.entries(declared)) {
      if (locked[name] !== range) problems.push(`${section}.${name}: manifest range ${range} does not match lockfile (${locked[name] ?? 'missing'}).`);
      const lockEntry = lock.packages?.[`node_modules/${name}`];
      if (!lockEntry?.version) {
        problems.push(`${name}: missing resolved package entry in package-lock.json.`);
        continue;
      }
      const installedPath = path.join(projectRoot, 'node_modules', ...name.split('/'), 'package.json');
      if (!fs.existsSync(installedPath)) {
        problems.push(`${name}: not installed (expected ${lockEntry.version}).`);
        continue;
      }
      try {
        const installed = JSON.parse(fs.readFileSync(installedPath, 'utf8'));
        if (installed.version !== lockEntry.version) {
          problems.push(`${name}: installed ${installed.version}; lockfile requires ${lockEntry.version}.`);
        }
      } catch (error) {
        problems.push(`${name}: cannot read installed package metadata (${error.message}).`);
      }
    }
    for (const name of Object.keys(locked)) {
      if (!(name in declared)) problems.push(`${section}.${name}: lockfile root entry is not declared in package.json.`);
    }
  }

  for (const [packagePath, entry] of Object.entries(lock.packages ?? {})) {
    if (!packagePath || !packagePath.startsWith('node_modules/')) continue;
    // Nested entries can be peer-dependency placement records and legitimately omit
    // resolved/integrity metadata. Validate source metadata only for top-level entries.
    if (packagePath.slice('node_modules/'.length).includes('/node_modules/')) continue;
    if (!entry?.version) problems.push(`${packagePath}: lockfile package entry has no version.`);
    if (entry?.version && !entry.link && !entry.resolved) problems.push(`${packagePath}: lockfile package entry has no resolved source.`);
    if (entry?.version && !entry.link && !entry.integrity && !entry.dev && !entry.optional) {
      problems.push(`${packagePath}: lockfile package entry has no integrity hash.`);
    }
  }

  for (const required of ['express', 'vite', 'tsx', 'typescript', 'eslint']) {
    if (!manifest.dependencies?.[required] && !manifest.devDependencies?.[required]) {
      problems.push(`Required verification tool ${required} is not declared.`);
    }
  }

  return { ok: problems.length === 0, problems, lockPackageCount: Object.keys(lock.packages ?? {}).length - 1 };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  let result;
  try {
    result = inspectDependencies(process.cwd());
  } catch (error) {
    console.error(`Dependency inspection failed: ${error.message}`);
    process.exitCode = 2;
  }
  if (result) {
    console.log(`Lockfile packages: ${result.lockPackageCount}`);
    if (result.ok) {
      console.log('Dependency installation matches package.json and package-lock.json.');
    } else {
      console.error(`Dependency verification found ${result.problems.length} issue(s):`);
      for (const problem of result.problems) console.error(` - ${problem}`);
      process.exitCode = 1;
    }
  }
}
