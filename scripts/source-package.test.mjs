import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('source packager explicitly includes .env.example and excludes real secrets/dependencies', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/Package-Source.ps1'), 'utf8');
  assert.match(script, /Get-ChildItem[^\n]*-File -Recurse -Force/);
  assert.match(script, /\$item\.Name -ne '\.env\.example'/);
  assert.match(script, /Required \.env\.example is missing/);
  assert.match(script, /Archive validation failed: \.env\.example is missing/);
  assert.match(script, /Archive validation failed: a private \.env file was included/);
  const exclusionLine = script.split(/\r?\n/).find((line) => line.includes('$excludedDirectories =')) || '';
  for (const excluded of ['node_modules', '.git', '.tagai-npm-cache', '.tagai_storage', '.tagai', 'dist', 'build']) {
    assert.ok(exclusionLine.includes(`'${excluded}'`), `missing source-archive exclusion for ${excluded}`);
  }
  assert.match(script, /private TagAI data directory was included/);
});
