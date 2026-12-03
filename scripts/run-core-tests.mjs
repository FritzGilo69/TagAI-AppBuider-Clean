import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testRoots = ['src/utils', 'server'];
// These two suites import packages that are deliberately not bundled with the
// source archive. They run in the full `npm test` suite after `npm ci` installs
// Express and Vite. Keep the core runner honest and explicit about that boundary.
const dependencyBackedSuites = new Set([
  'server/local-generation-http.test.ts',
  'server/preview-smoke.test.ts',
]);
const typescriptTests = testRoots.flatMap((root) => {
  const absoluteRoot = path.join(projectRoot, root);
  return fs.readdirSync(absoluteRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.test.ts'))
    .map((entry) => path.posix.join(root, entry.name));
}).filter((relativePath) => !dependencyBackedSuites.has(relativePath)).sort();
const scriptTests = fs.readdirSync(path.join(projectRoot, 'scripts'), { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.test.mjs'))
  .map((entry) => path.posix.join('scripts', entry.name)).sort();

if (typescriptTests.length === 0 || scriptTests.length === 0) {
  console.error('Core test discovery failed: expected TypeScript and script test files.');
  process.exit(2);
}

console.log(`Running ${typescriptTests.length} dependency-independent TypeScript suites and ${scriptTests.length} Node.js script suites.`);
console.log('Excluded from this core-only run (require installed Express/Vite):');
for (const suite of [...dependencyBackedSuites].sort()) console.log(` - ${suite}`);
console.log('These exclusions are not considered full verification; run `npm test` after `npm ci`.');

const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', ...typescriptTests, ...scriptTests], {
  cwd: projectRoot,
  stdio: 'inherit',
  env: process.env,
});
if (result.error) {
  console.error(`Unable to start Node.js core tests: ${result.error.message}`);
  process.exit(2);
}
process.exit(result.status ?? 1);
