import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChildDirectory, validateNewDirectoryName } from './fsBrowser.ts';

test('folder-name validation rejects traversal, separators, reserved names and invalid suffixes', () => {
  for (const name of ['', '.', '..', '../escape', 'a/b', 'a\\b', 'CON', 'nul.txt', 'trailing.']) {
    assert.ok(validateNewDirectoryName(name), `expected rejection for ${JSON.stringify(name)}`);
  }
  assert.equal(validateNewDirectoryName('My Project_01'), null);
});

test('createChildDirectory creates a real directory beneath the selected parent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-fs-browser-'));
  try {
    const created = createChildDirectory(root, 'New Project');
    assert.equal(created.name, 'New Project');
    assert.equal(created.path, fs.realpathSync.native(path.join(root, 'New Project')));
    assert.equal(fs.statSync(created.path).isDirectory(), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('createChildDirectory rejects duplicate names without overwriting existing content', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-fs-browser-'));
  try {
    const existing = path.join(root, 'Already Here');
    fs.mkdirSync(existing);
    assert.throws(() => createChildDirectory(root, 'Already Here'), (error: NodeJS.ErrnoException) => error.code === 'EEXIST');
    assert.equal(fs.statSync(existing).isDirectory(), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
