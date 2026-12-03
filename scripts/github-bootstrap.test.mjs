import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const workflowPath = path.join(process.cwd(), '.github', 'workflows', 'tagai-offline-dependencies.yml');
const workflow = fs.readFileSync(workflowPath, 'utf8');

test('GitHub dependency bootstrap runs on push and supports manual dispatch on Windows', () => {
  assert.match(workflow, /\n  push:\s*\n/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /runs-on:\s*windows-latest/);
  assert.match(workflow, /node-version:\s*['"]22\.16\.0['"]/);
});

test('GitHub dependency bootstrap exercises the actual Windows offline installer and full checks', () => {
  assert.match(workflow, /Prepare-Offline-Dependencies\.ps1/);
  assert.match(workflow, /Install-Dependencies\.ps1 -Offline -CacheDirectory/);
  assert.doesNotMatch(workflow, /npm ci --include=dev --no-audit --no-fund --offline/);
  assert.match(workflow, /npm run verify:full/);
  assert.match(workflow, /Start-Transcript/);
  assert.match(workflow, /tagai-windows-verification-/);
  assert.match(workflow, /continue-on-error:\s*true/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /retention-days:\s*14/);
  assert.match(workflow, /if:\s*always\(\).*hashFiles/);
  assert.doesNotMatch(workflow, /run:\s*npm ci --include=dev/);
});


test('offline cache preparation has integrity-checked registry fallbacks', () => {
  const prep = fs.readFileSync(path.join(process.cwd(), 'scripts', 'Prepare-Offline-Dependencies.ps1'), 'utf8');
  assert.match(prep, /https:\/\/registry\.npmmirror\.com\//);
  assert.match(prep, /https:\/\/repo\.huaweicloud\.com\/repository\/npm\//);
  assert.match(prep, /https:\/\/mirrors\.cloud\.tencent\.com\/npm\//);
  assert.match(prep, /--replace-registry-host=always/);
  assert.match(prep, /--fetch-retries=1/);
  assert.match(prep, /Retaining valid cache entries/);
  assert.match(prep, /integrity hashes/);
  assert.match(prep, /if \(-not \$installed\)/);
});


test('Windows offline installer passes the manifest registry to npm after resolving it', () => {
  const installer = fs.readFileSync(path.join(process.cwd(), 'scripts', 'Install-Dependencies.ps1'), 'utf8');
  const manifestRead = installer.indexOf("$cacheManifest = Get-Content");
  const registryOverride = installer.indexOf("$Registry = [string]$cacheManifest.registry");
  const npmRegistryAppend = installer.indexOf('$npmArgs += "--registry=$Registry"');
  const npmInvoke = installer.indexOf('& npm @npmArgs');
  assert.ok(manifestRead >= 0, 'installer must read the offline cache manifest');
  assert.ok(registryOverride > manifestRead, 'installer must apply the manifest registry');
  assert.ok(npmRegistryAppend > registryOverride, 'npm registry argument must be created after the manifest override');
  assert.ok(npmInvoke > npmRegistryAppend, 'npm must run after the resolved registry is appended');
  assert.doesNotMatch(installer.slice(0, manifestRead), /"--registry=\$Registry"/, 'do not freeze the default registry into npmArgs before manifest parsing');
});


test('GitHub workflow preserves preparation failures and uploads their transcript', () => {
  const prepareStart = workflow.indexOf('id: prepare');
  const prepareEnd = workflow.indexOf('      # Prove the exported cache');
  const prepareStep = workflow.slice(prepareStart, prepareEnd);
  assert.match(prepareStep, /continue-on-error:\s*true/);
  assert.match(prepareStep, /Start-Transcript -Path 'artifacts\/verification\.log' -Force/);
  assert.match(prepareStep, /finally \{\s*Stop-Transcript/);
  assert.match(workflow, /if: steps\.prepare\.outcome == 'success'/);
  assert.match(workflow, /Start-Transcript -Path 'artifacts\/verification\.log' -Append/);
  assert.match(workflow, /always\(\) && \(steps\.prepare\.outcome != 'success' \|\| steps\.verify\.outcome != 'success'\)/);
  assert.match(workflow, /Offline cache preparation or dependency-backed verification failed/);
});

test('primary CI performs dependency-backed semantic verification on Linux and Windows with registry fallback', () => {
  const ci = fs.readFileSync(path.join(process.cwd(), '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /workflow_dispatch:/);
  assert.match(ci, /os:\\s*\\[ubuntu-24\\.04, windows-latest\\]/);
  assert.match(ci, /node-version:\s*['"]22\.16\.0['"]/);
  assert.match(ci, /node scripts\/ci-install-with-fallback\.mjs/);
  assert.match(ci, /npm run verify:full/);
  assert.match(ci, /actions\/upload-artifact@v4/);
  const installer = fs.readFileSync(path.join(process.cwd(), 'scripts', 'ci-install-with-fallback.mjs'), 'utf8');
  assert.match(installer, /registry\.npmjs\.org/);
  assert.match(installer, /registry\.npmmirror\.com/);
  assert.match(installer, /repo\.huaweicloud\.com/);
  assert.match(installer, /mirrors\.cloud\.tencent\.com/);
  assert.match(installer, /--replace-registry-host=always/);
  assert.match(installer, /No partial node_modules directory was retained/);
});
