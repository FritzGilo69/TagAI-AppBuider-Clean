import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const script = fs.readFileSync(new URL('./Prepare-Offline-Dependencies.ps1', import.meta.url), 'utf8');

test('offline cache preparation refuses unsafe cache directory targets before deletion', () => {
  assert.match(script, /CacheDirectory must be a dedicated first-level \.tagai-\* folder/);
  assert.match(script, /CacheDirectory cannot be the project root/);
  assert.match(script, /CacheDirectory cannot be a symbolic link, junction/);
  assert.match(script, /contains a symbolic link or reparse point/);
  assert.ok(script.indexOf('CacheDirectory must be a dedicated') < script.indexOf('Remove-Item -LiteralPath $cache -Recurse -Force'));
});

test('offline cache preparation rejects credential-bearing or non-HTTP registry URLs', () => {
  assert.match(script, /Registry must be a public HTTP\(S\) URL without credentials, query, or fragment/);
  assert.match(script, /\$parsedRegistry\.UserInfo/);
  assert.match(script, /\$parsedRegistry\.Query/);
  assert.match(script, /\$parsedRegistry\.Fragment/);
});

test('offline cache archive output cannot overwrite project metadata', () => {
  assert.match(script, /OutputPath must use the \.zip extension/);
  assert.match(script, /OutputPath cannot overwrite protected project file/);
});


test('offline cache preparation verifies every lockfile tarball before exporting', async () => {
  assert.match(script, /verify-offline-cache\.mjs \$cache/);
  assert.match(script, /does not contain every lockfile tarball/);
});
