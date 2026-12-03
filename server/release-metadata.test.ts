import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';

const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const metadata = JSON.parse(fs.readFileSync(new URL('../metadata.json', import.meta.url), 'utf8'));
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

test('release version is consistent across package, lockfile, metadata, and README', () => {
  const version = packageJson.version;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(metadata.version, version);
  assert.ok(readme.includes(`**Version ${version}**`), 'README version banner must match release metadata');
});

test('README release-status link points to the maintained verification record', () => {
  assert.match(readme, /\[docs\/UNVERIFIED\.md\]\(\.\/docs\/UNVERIFIED\.md\)/);
  assert.equal(fs.existsSync(new URL('../docs/UNVERIFIED.md', import.meta.url)), true);
});

test('shipped environment template is secret-free and documented', () => {
  const env = fs.readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.match(readme, /Copy `\.env\.example` to `\.env`/);
  for (const key of ['TAGAI_SESSION_TOKEN', 'OLLAMA_API_KEY', 'TAGAI_INVOKE_TOKEN', 'TAGAI_SDNEXT_PASSWORD', 'OPENROUTER_API_KEY']) {
    const line = env.split(/\r?\n/).find((entry) => entry.startsWith(`${key}=`));
    assert.ok(line, `missing ${key} in .env.example`);
    assert.equal(line.slice(key.length + 1), '', `${key} must remain blank in the template`);
  }
});

test('in-app local-generation setup guide matches its public runtime copy', () => {
  const sourcePath = new URL(`../docs/LOCAL_GENERATION_SETUP_GUIDE_${packageJson.version}.md`, import.meta.url);
  const runtimePath = new URL(`../public/docs/LOCAL_GENERATION_SETUP_GUIDE_${packageJson.version}.md`, import.meta.url);
  assert.equal(fs.existsSync(sourcePath), true, 'current-version source setup guide must exist');
  assert.equal(fs.existsSync(runtimePath), true, 'current-version runtime setup guide must exist');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const runtime = fs.readFileSync(runtimePath, 'utf8');
  assert.equal(runtime, source);
  assert.ok(source.includes(`v${packageJson.version}`), 'current setup guide must identify the active release');
  assert.ok(source.includes(`LOCAL_GENERATION_SETUP_GUIDE_${packageJson.version}.md`), 'current setup guide must not link to an obsolete version');
});


test('package start and clean scripts are cross-platform and use supported runtimes', () => {
  assert.equal(packageJson.scripts.start, 'tsx server.ts', 'Node must execute TypeScript through tsx on supported Node 22 LTS versions');
  assert.equal(packageJson.scripts.clean, 'node scripts/clean.js', 'clean must not depend on POSIX rm on Windows');
  assert.equal(fs.existsSync(new URL('../scripts/clean.js', import.meta.url)), true);
});


test('portable Windows preview package includes the Vite 8 native x64 binding', async () => {
  const { WINDOWS_PREVIEW_ROOTS, resolveWindowsPreviewDependencies } = await import('../scripts/windows-preview-dependencies.js');
  const resolved = new Set(resolveWindowsPreviewDependencies(lock));
  const nativePackage = 'node_modules/@rolldown/binding-win32-x64-msvc';
  assert.ok(lock.packages[nativePackage], 'the Windows x64 Rolldown binding must be pinned in the lockfile');
  assert.ok(WINDOWS_PREVIEW_ROOTS.includes('@rolldown/binding-win32-x64-msvc'));
  assert.ok(resolved.has(nativePackage), 'the Windows packager must copy the native Vite binding');
  assert.deepEqual(lock.packages[nativePackage].os, ['win32']);
  assert.deepEqual(lock.packages[nativePackage].cpu, ['x64']);
});


test('portable Windows preview package includes Vite config plugin runtime dependencies', async () => {
  const { resolveWindowsPreviewDependencies } = await import('../scripts/windows-preview-dependencies.js');
  const resolved = new Set(resolveWindowsPreviewDependencies(lock));
  const requiredPackages = [
    '@vitejs/plugin-react',
    '@tailwindcss/vite',
    '@tailwindcss/node',
    '@tailwindcss/oxide',
    '@tailwindcss/oxide-win32-x64-msvc',
    '@jridgewell/remapping',
    '@jridgewell/gen-mapping',
    '@jridgewell/trace-mapping',
    '@jridgewell/sourcemap-codec',
    'enhanced-resolve',
    'graceful-fs',
    'tapable',
    'jiti',
    'magic-string',
    'tailwindcss',
  ];
  for (const packageName of requiredPackages) {
    assert.ok(lock.packages[`node_modules/${packageName}`], `${packageName} must be pinned in the lockfile`);
    assert.ok(resolved.has(`node_modules/${packageName}`), `${packageName} must be included in the portable package`);
  }
  const packager = fs.readFileSync(new URL('../scripts/package-exe.js', import.meta.url), 'utf8');
  assert.match(packager, /resolveWindowsPreviewDependencies\(lockfile\)/);
  assert.match(packager, /Required Windows preview dependency is missing/);
});


test('Windows build script stops on every failed stage and validates final artifacts', () => {
  const batch = fs.readFileSync(new URL('../scripts/build-windows-exe.bat', import.meta.url), 'utf8');
  for (const command of [
    'call npm run build',
    'call npx esbuild',
    'node scripts\\copy-windows-assets.js',
    'copy /Y "dist\\index.html"',
    'copy /Y "native\\windows-launcher.cjs"',
    'copy /Y "native\\launcher-health.cjs"',
    'copy /Y "scripts\\run-tagai-windows.bat"',
    'copy /Y "Start-TagAI-Browser.bat"',
    'node scripts\\package-exe.js',
  ]) {
    const at = batch.indexOf(command);
    assert.notEqual(at, -1, `missing build stage: ${command}`);
    assert.match(batch.slice(at, at + 700), /if errorlevel 1/i, `build stage lacks an immediate failure check: ${command}`);
  }
  assert.match(batch, /Required package artifact is missing/);
  assert.match(batch, /BUILD COMPLETE!/);
  assert.ok(batch.includes(':failed'));
  assert.ok(batch.includes('exit /b %BUILD_ERROR%'));
});

test('Windows asset copier rejects missing and empty build output and verifies copied bytes', () => {
  const copier = fs.readFileSync(new URL('../scripts/copy-windows-assets.js', import.meta.url), 'utf8');
  assert.match(copier, /Vite asset directory is missing/);
  assert.match(copier, /Vite asset directory is empty/);
  assert.match(copier, /createHash\('sha256'\)/);
  assert.match(copier, /Frontend asset copy verification failed/);
});

test('Windows packager preflights build outputs and verifies bundled Node runtime by content', () => {
  const packager = fs.readFileSync(new URL('../scripts/package-exe.js', import.meta.url), 'utf8');
  assert.match(packager, /Required Windows build artifact is missing or empty/);
  assert.match(packager, /'launcher-health\.cjs'/);
  assert.match(packager, /Packaged frontend assets are missing or empty/);
  assert.match(packager, /createHash\('sha256'\)/);
  assert.match(packager, /Bundled Node\.js runtime verification failed/);
  assert.doesNotMatch(packager, /sourceSize === targetSize|sourceSize !== targetSize/);
});


test('in-app Windows packaging instructions use the canonical build command without generating a recursive duplicate script', () => {
  const appContext = fs.readFileSync(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
  const marker = "if (isExeQuery) {";
  const start = appContext.indexOf(marker);
  assert.notEqual(start, -1, 'in-app Windows packaging response must exist');
  const block = appContext.slice(start, start + 5200);
  assert.match(block, /npm run build:windows/);
  assert.match(block, /does not automatically package an arbitrary imported project/);
  assert.match(block, /done: false/);
  assert.doesNotMatch(block, /fileChanges:\s*\[/);
  assert.equal(packageJson.scripts['build:windows'], 'scripts\\build-windows-exe.bat');
  assert.doesNotMatch(block, /codeBlock:\s*\{[\s\S]{0,1000}filename:\s*'scripts\/build-windows-exe\.bat'/);
  assert.doesNotMatch(block, /call scripts\\build-windows-exe\.bat/);
});

test('Windows launcher does not terminate other TagAI installations and rejects spawn errors immediately', () => {
  const launcher = fs.readFileSync(new URL('../native/windows-launcher.cjs', import.meta.url), 'utf8');
  assert.doesNotMatch(launcher, /killStaleTagAIServers|taskkill\.exe|Get-CimInstance Win32_Process/);
  assert.match(launcher, /serverProcess\.once\('error', \(error\) => \{/);
  assert.match(launcher, /bundled server process could not be started/);
  assert.match(launcher, /Microsoft Edge browser mode exited with code/);
});

test('portable Windows preview dependencies are resolved from the complete lockfile closure', async () => {
  const { WINDOWS_PREVIEW_ROOTS, resolveWindowsPreviewDependencies } = await import('../scripts/windows-preview-dependencies.js');
  const resolved = resolveWindowsPreviewDependencies(lock);
  const resolvedNames = new Set(resolved.map((key) => key.slice('node_modules/'.length)));
  for (const root of WINDOWS_PREVIEW_ROOTS) {
    assert.ok(resolvedNames.has(root), `missing direct preview root ${root}`);
  }
  for (const key of resolved) {
    assert.ok(lock.packages[key], `resolved package is not in lockfile: ${key}`);
  }
  assert.ok(resolvedNames.has('@jridgewell/resolve-uri'), 'transitive source-map dependency must be included');
  assert.ok(resolvedNames.has('scheduler'), 'React DOM scheduler dependency must be included');
  assert.ok(!resolvedNames.has('clsx'), 'do not require an undeclared, unused package');
  assert.ok(!resolvedNames.has('tailwind-merge'), 'do not require an undeclared, unused package');
});

test('portable dependency resolver fails closed for missing required lockfile dependencies', async () => {
  const { resolveWindowsPreviewDependencies } = await import('../scripts/windows-preview-dependencies.js');
  const { WINDOWS_PREVIEW_ROOTS } = await import('../scripts/windows-preview-dependencies.js');
  const lockFixture: { packages: Record<string, { dependencies?: Record<string, string> }> } = { packages: {} };
  for (const root of WINDOWS_PREVIEW_ROOTS) lockFixture.packages[`node_modules/${root}`] = {};
  lockFixture.packages['node_modules/vite'] = { dependencies: { missing: '1.0.0' } };
  assert.throws(() => resolveWindowsPreviewDependencies(lockFixture), /Lockfile dependency is missing/);
});

test('launcher health polling has a finite retry limit for non-200 responses', () => {
  const launcher = fs.readFileSync(new URL('../native/windows-launcher.cjs', import.meta.url), 'utf8');
  assert.ok(launcher.includes("require('./launcher-health.cjs')"));
  assert.ok(fs.existsSync(new URL('../native/launcher-health.cjs', import.meta.url)));
  const build = fs.readFileSync(new URL('../scripts/build-windows-exe.bat', import.meta.url), 'utf8');
  assert.match(build, /launcher-health\.cjs/);
});

test('portable dependency closure excludes incompatible Windows architectures and Unix-only native packages', async () => {
  const { resolveWindowsPreviewDependencies } = await import('../scripts/windows-preview-dependencies.js');
  const resolved = resolveWindowsPreviewDependencies(lock);
  assert.ok(!resolved.some((key) => /win32-arm64|linux-|darwin-|freebsd-/.test(key)));
  assert.ok(resolved.includes('node_modules/@rolldown/binding-win32-x64-msvc'));
  assert.ok(resolved.includes('node_modules/@tailwindcss/oxide-win32-x64-msvc'));
});


test('launcher health polling retries transient failures and stops after the configured attempt budget', async () => {
  const { waitForServer } = require('../native/launcher-health.cjs');
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.statusCode = requests < 3 ? 503 : 200;
    response.end('health');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    await waitForServer(`http://127.0.0.1:${address.port}`, { maxAttempts: 4, retryDelayMs: 1, requestTimeoutMs: 100 });
    assert.equal(requests, 3, 'health polling should recover when the endpoint becomes ready');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  requests = 0;
  const unavailable = createServer((_request, response) => { requests += 1; response.statusCode = 503; response.end('not ready'); });
  await new Promise<void>((resolve) => unavailable.listen(0, '127.0.0.1', resolve));
  const unavailableAddress = unavailable.address();
  assert.ok(unavailableAddress && typeof unavailableAddress === 'object');
  try {
    await assert.rejects(
      waitForServer(`http://127.0.0.1:${unavailableAddress.port}`, { maxAttempts: 3, retryDelayMs: 1, requestTimeoutMs: 100 }),
      /HTTP 503.*attempt 3\/3/,
    );
    assert.equal(requests, 3, 'health polling must not continue after its retry budget');
  } finally {
    await new Promise<void>((resolve) => unavailable.close(() => resolve()));
  }
});
