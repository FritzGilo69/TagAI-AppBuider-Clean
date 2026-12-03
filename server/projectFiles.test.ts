import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeProjectFilesTransaction, verifyProjectInventory, ProjectFileTransactionError } from './projectFiles.ts';

function tempProject(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-project-txn-'));
}

test('project file transaction writes nested files and preserves same-named middle folders', () => {
  const root = tempProject();
  const result = writeProjectFilesTransaction(root, [
    { relativePath: 'src/MyApp/components/App.tsx', content: 'export default 1;' },
    { relativePath: 'README.md', content: '# Project' },
  ]);
  assert.equal(result.writtenCount, 2);
  assert.equal(fs.readFileSync(path.join(root, 'src', 'MyApp', 'components', 'App.tsx'), 'utf8'), 'export default 1;');
  assert.equal(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), '# Project');
});

test('project file transaction rejects traversal and sensitive paths before writing any file', () => {
  const root = tempProject();
  assert.throws(() => writeProjectFilesTransaction(root, [
    { relativePath: 'safe.txt', content: 'should not be written' },
    { relativePath: '../outside.txt', content: 'escape' },
  ]), ProjectFileTransactionError);
  assert.equal(fs.existsSync(path.join(root, 'safe.txt')), false);
  assert.equal(fs.existsSync(path.join(path.dirname(root), 'outside.txt')), false);
  assert.throws(() => writeProjectFilesTransaction(root, [{ relativePath: '.env.production', content: 'secret' }]), ProjectFileTransactionError);
});

test('project file transaction rejects symlink escapes', (t) => {
  const parent = tempProject();
  const root = path.join(parent, 'project');
  const outside = path.join(parent, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  try { fs.symlinkSync(outside, path.join(root, 'linked'), 'dir'); }
  catch (error) { t.skip(`Symlink creation unavailable: ${String(error)}`); return; }
  assert.throws(() => writeProjectFilesTransaction(root, [{ relativePath: 'linked/escape.txt', content: 'no' }]), ProjectFileTransactionError);
  assert.equal(fs.existsSync(path.join(outside, 'escape.txt')), false);
});

test('project file transaction restores all originals after an injected mid-commit failure', () => {
  const root = tempProject();
  fs.writeFileSync(path.join(root, 'first.txt'), 'original first');
  fs.writeFileSync(path.join(root, 'second.txt'), 'original second');
  let renameCalls = 0;
  const renameSync: typeof fs.renameSync = (from: fs.PathLike, to: fs.PathLike) => {
    renameCalls += 1;
    if (renameCalls === 3) throw new Error('injected rename failure');
    fs.renameSync(from, to);
  };
  assert.throws(() => writeProjectFilesTransaction(root, [
    { relativePath: 'first.txt', content: 'updated first' },
    { relativePath: 'second.txt', content: 'updated second' },
  ], { renameSync }), /injected rename failure/);
  assert.equal(fs.readFileSync(path.join(root, 'first.txt'), 'utf8'), 'original first');
  assert.equal(fs.readFileSync(path.join(root, 'second.txt'), 'utf8'), 'original second');
  assert.deepEqual(fs.readdirSync(root).sort(), ['first.txt', 'second.txt']);
});

test('project file transaction rejects duplicate targets independent of path case', () => {
  const root = tempProject();
  assert.throws(() => writeProjectFilesTransaction(root, [
    { relativePath: 'src/App.tsx', content: 'a' },
    { relativePath: 'SRC/app.tsx', content: 'b' },
  ]), /Duplicate project file target/i);
  assert.equal(fs.existsSync(path.join(root, 'src')), false);
});

test('project file transaction rolls back deletions when a later replacement fails', () => {
  const root = tempProject();
  fs.writeFileSync(path.join(root, 'remove.txt'), 'keep if rollback');
  fs.writeFileSync(path.join(root, 'update.txt'), 'original');
  let renameCalls = 0;
  const renameSync: typeof fs.renameSync = (from: fs.PathLike, to: fs.PathLike) => {
    renameCalls += 1;
    if (renameCalls === 3) throw new Error('injected replacement failure');
    fs.renameSync(from, to);
  };
  assert.throws(() => writeProjectFilesTransaction(root, [
    { relativePath: 'remove.txt', delete: true },
    { relativePath: 'update.txt', content: 'updated' },
  ], { renameSync }), /injected replacement failure/);
  assert.equal(fs.readFileSync(path.join(root, 'remove.txt'), 'utf8'), 'keep if rollback');
  assert.equal(fs.readFileSync(path.join(root, 'update.txt'), 'utf8'), 'original');
  assert.deepEqual(fs.readdirSync(root).sort(), ['remove.txt', 'update.txt']);
});

test('project inventory verification checks actual disk files rather than trusting the UI tree', () => {
  const root = tempProject();
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'App.tsx'), 'export default 1;');
  fs.writeFileSync(path.join(root, 'README.md'), '# App');
  const verified = verifyProjectInventory(root, [
    { name: 'App.tsx', path: path.join(root, 'src', 'App.tsx') },
    { name: 'README.md', path: 'README.md' },
  ]);
  assert.equal(verified.diskVerified, true);
  assert.equal(verified.filesInventoried, 2);
  assert.equal(verified.filesVerified, 2);
  assert.ok(verified.totalBytes > 0);
});

test('project inventory verification reports missing and sensitive paths without false success', () => {
  const root = tempProject();
  fs.writeFileSync(path.join(root, 'real.txt'), 'real');
  const verified = verifyProjectInventory(root, [
    { name: 'real.txt', path: 'real.txt' },
    { name: 'missing.txt', path: 'missing.txt' },
    { name: '.env', path: '.env' },
  ]);
  assert.equal(verified.diskVerified, false);
  assert.equal(verified.filesInventoried, 3);
  assert.equal(verified.filesVerified, 1);
  assert.equal(verified.missingPaths.length, 2);
});

test('project inventory verification accepts a directory path plus a separate filename', () => {
  const root = tempProject();
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'App.tsx'), 'export default 1;');
  const verified = verifyProjectInventory(root, [{ name: 'App.tsx', path: 'src' }]);
  assert.equal(verified.diskVerified, true);
  assert.equal(verified.filesVerified, 1);
});
