import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProjectCheckpoint, restoreProjectCheckpoint, forkProjectCheckpoint, verifyProjectCheckpoint } from './checkpoints.ts';
import { ProjectFileTransactionError } from './projectFiles.ts';

function tempDir(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-checkpoints-')); }

test('checkpoint snapshots hash files and exclude credentials, dependencies and build output', () => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(project, 'node_modules'));
  fs.mkdirSync(path.join(project, 'dist'));
  fs.writeFileSync(path.join(project, 'src.ts'), 'export const value = 1;');
  fs.writeFileSync(path.join(project, '.env'), 'TOKEN=secret');
  fs.writeFileSync(path.join(project, 'node_modules', 'dep.js'), 'dependency');
  fs.writeFileSync(path.join(project, 'dist', 'bundle.js'), 'build');
  fs.mkdirSync(path.join(project, 'secrets'));
  fs.mkdirSync(path.join(project, '.kube'));
  fs.writeFileSync(path.join(project, 'credentials.json'), '{"token":"private"}');
  fs.writeFileSync(path.join(project, 'secrets', 'service-account.json'), '{"private_key":"private"}');
  fs.writeFileSync(path.join(project, '.kube', 'config'), 'private kube config');
  fs.writeFileSync(path.join(project, 'id_ed25519'), 'private key');
  const checkpoint = createProjectCheckpoint(storage, project, 'Project-1', 'Project One', 'Before changes');
  assert.equal(checkpoint.fileCount, 1);
  assert.ok(checkpoint.files[0].sha256.length === 64);
  assert.ok(checkpoint.excluded.some((entry) => entry === '.env'));
  for (const privatePath of ['credentials.json', 'secrets', '.kube', 'id_ed25519']) {
    assert.ok(checkpoint.excluded.some((entry) => entry === privatePath || entry.startsWith(`${privatePath}/`)), `checkpoint did not exclude ${privatePath}`);
  }
  const checkpointFiles = checkpoint.files.map((entry) => entry.path);
  assert.equal(checkpointFiles.some((entry) => /credentials|secrets|service-account|\.kube|id_ed25519/i.test(entry)), false);
  assert.equal(fs.readFileSync(path.join(storage, 'checkpoints', 'project-1', checkpoint.id, 'files', 'src.ts'), 'utf8'), 'export const value = 1;');
});

test('checkpoint restore reverts tracked files, removes later files and preserves excluded data', () => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'app.ts'), 'before');
  fs.writeFileSync(path.join(project, '.env'), 'SECRET=keep');
  const checkpoint = createProjectCheckpoint(storage, project, 'project-2', 'Project Two', 'Snapshot');
  fs.writeFileSync(path.join(project, 'app.ts'), 'after');
  fs.writeFileSync(path.join(project, 'new-file.ts'), 'remove me');
  const restored = restoreProjectCheckpoint(storage, project, 'project-2', checkpoint.id);
  assert.equal(fs.readFileSync(path.join(project, 'app.ts'), 'utf8'), 'before');
  assert.equal(fs.existsSync(path.join(project, 'new-file.ts')), false);
  assert.equal(fs.readFileSync(path.join(project, '.env'), 'utf8'), 'SECRET=keep');
  assert.equal(restored.writtenCount, 1);
  assert.equal(restored.deletedCount, 1);
});

test('checkpoint integrity mismatch blocks restore without changing project files', () => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'app.ts'), 'original');
  const checkpoint = createProjectCheckpoint(storage, project, 'project-3', 'Project Three', 'Snapshot');
  const savedFile = path.join(storage, 'checkpoints', 'project-3', checkpoint.id, 'files', 'app.ts');
  fs.writeFileSync(savedFile, 'tampered');
  fs.writeFileSync(path.join(project, 'app.ts'), 'current');
  assert.throws(() => restoreProjectCheckpoint(storage, project, 'project-3', checkpoint.id), ProjectFileTransactionError);
  assert.equal(fs.readFileSync(path.join(project, 'app.ts'), 'utf8'), 'current');
});

test('checkpoint creation rejects symlinked project content rather than silently omitting it', (t) => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const project = path.join(root, 'project');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(project);
  fs.mkdirSync(outside);
  try { fs.symlinkSync(outside, path.join(project, 'linked'), 'dir'); }
  catch (error) { t.skip(`Symlink creation unavailable: ${String(error)}`); return; }
  assert.throws(() => createProjectCheckpoint(storage, project, 'project-4', 'Project Four', 'Snapshot'), /symbolic link/i);
});

test('checkpoint fork creates a physical copy with a new project manifest', () => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const project = path.join(root, 'project');
  const fork = path.join(root, 'project-fork');
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(project, '.tagai'));
  fs.writeFileSync(path.join(project, 'app.ts'), 'source code');
  fs.writeFileSync(path.join(project, '.tagai', 'project.json'), JSON.stringify({ name: 'Original' }));
  const checkpoint = createProjectCheckpoint(storage, project, 'project-5', 'Original', 'Snapshot');
  const result = forkProjectCheckpoint(storage, 'project-5', checkpoint.id, fork, 'fork-5', 'Forked Project');
  assert.equal(fs.readFileSync(path.join(fork, 'app.ts'), 'utf8'), 'source code');
  const manifest = JSON.parse(fs.readFileSync(path.join(fork, '.tagai', 'project.json'), 'utf8'));
  assert.equal(manifest.name, 'Forked Project');
  assert.equal(result.savedPath, fs.realpathSync.native(fork));
});


test('checkpoint restore refuses to apply a snapshot to a different project path', () => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const projectA = path.join(root, 'project-a');
  const projectB = path.join(root, 'project-b');
  fs.mkdirSync(projectA);
  fs.mkdirSync(projectB);
  fs.writeFileSync(path.join(projectA, 'app.ts'), 'project A');
  const checkpoint = createProjectCheckpoint(storage, projectA, 'project-6', 'Project Six', 'Snapshot');
  assert.throws(() => restoreProjectCheckpoint(storage, projectB, 'project-6', checkpoint.id), /different project path/i);
  assert.equal(fs.readdirSync(projectB).length, 0);
});


test('agent checkpoint verification binds writes to the exact project path', () => {
  const root = tempDir();
  const storage = path.join(root, 'tagai-data');
  const project = path.join(root, 'project');
  const otherProject = path.join(root, 'other-project');
  fs.mkdirSync(project);
  fs.mkdirSync(otherProject);
  fs.writeFileSync(path.join(project, 'app.ts'), 'before');
  const checkpoint = createProjectCheckpoint(storage, project, 'agent-project', 'Agent Project', 'Before agent');
  assert.equal(verifyProjectCheckpoint(storage, project, 'agent-project', checkpoint.id).id, checkpoint.id);
  assert.throws(() => verifyProjectCheckpoint(storage, otherProject, 'agent-project', checkpoint.id), /different project path/);
});
