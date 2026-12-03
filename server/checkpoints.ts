import fs from 'fs';
import path from 'path';
import { createHash, randomBytes } from 'crypto';
import { hasDeniedPathParts, isInside, resolveProjectTarget } from './paths.ts';
import { ProjectFileTransactionError, writeProjectFilesTransaction, type ProjectWriteEntry } from './projectFiles.ts';

const MAX_FILES = 500;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'release', '.next', '.cache', 'coverage', '.venv', 'venv', '__pycache__', '.idea', '.vscode']);
const EXCLUDED_SECRET_DIRS = new Set(['.ssh', '.aws', '.azure', '.gnupg']);

export interface CheckpointFileRecord {
  path: string;
  sizeBytes: number;
  sha256: string;
}

export interface CheckpointManifest {
  id: string;
  projectId: string;
  projectName: string;
  projectPath: string;
  appType?: string;
  label: string;
  createdAt: string;
  fileCount: number;
  totalBytes: number;
  files: CheckpointFileRecord[];
  excluded: string[];
}

function safeKey(value: string): string {
  const key = String(value || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if (!key) throw new ProjectFileTransactionError('A valid project identifier is required.', 400);
  return key;
}

function hash(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function canonicalProjectRoot(projectPath: string): string {
  let root: string;
  try { root = fs.realpathSync.native(path.resolve(projectPath)); }
  catch { throw new ProjectFileTransactionError('Project directory does not exist.', 404); }
  if (!fs.lstatSync(root).isDirectory()) throw new ProjectFileTransactionError('Project path is not a directory.', 400);
  return root;
}

function collectProjectFiles(projectRoot: string): { entries: ProjectWriteEntry[]; records: CheckpointFileRecord[]; excluded: string[]; totalBytes: number } {
  const entries: ProjectWriteEntry[] = [];
  const records: CheckpointFileRecord[] = [];
  const excluded: string[] = [];
  let totalBytes = 0;

  const walk = (directory: string, relativeDirectory = '') => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const relativePath = relativeDirectory ? `${relativeDirectory}/${item.name}` : item.name;
      const segments = relativePath.split('/').map((segment) => segment.toLowerCase());
      const basename = item.name.toLowerCase();
      const absolutePath = path.join(directory, item.name);
      if (segments.some((segment) => EXCLUDED_DIRS.has(segment) || EXCLUDED_SECRET_DIRS.has(segment)) || hasDeniedPathParts(absolutePath)) {
        excluded.push(relativePath);
        continue;
      }
      if (/^\\.env(?:\\.|$)/i.test(basename) && basename !== '.env.example') {
        excluded.push(relativePath);
        continue;
      }
      const stat = fs.lstatSync(absolutePath);
      if (stat.isSymbolicLink()) {
        throw new ProjectFileTransactionError(`Checkpoint stopped: symbolic link found at ${relativePath}. Remove or replace it before creating a checkpoint.`, 403);
      }
      if (stat.isDirectory()) {
        walk(absolutePath, relativePath);
        continue;
      }
      if (!stat.isFile()) {
        excluded.push(relativePath);
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) {
        throw new ProjectFileTransactionError(`Checkpoint file exceeds 5 MB: ${relativePath}`, 413);
      }
      totalBytes += stat.size;
      if (totalBytes > MAX_TOTAL_BYTES) throw new ProjectFileTransactionError('Checkpoint exceeds the 50 MB total size limit.', 413);
      const data = fs.readFileSync(absolutePath);
      entries.push({ relativePath, content: data });
      records.push({ path: relativePath, sizeBytes: stat.size, sha256: hash(data) });
      if (entries.length > MAX_FILES) throw new ProjectFileTransactionError('Checkpoint exceeds the 500-file limit.', 413);
    }
  };

  walk(projectRoot);
  return { entries, records, excluded, totalBytes };
}

function checkpointDirectory(storageRoot: string, projectId: string, checkpointId: string): string {
  if (!/^cp-[a-z0-9-]{8,80}$/i.test(checkpointId)) throw new ProjectFileTransactionError('Invalid checkpoint identifier.', 400);
  return path.join(path.resolve(storageRoot), 'checkpoints', safeKey(projectId), checkpointId);
}

function readManifest(storageRoot: string, projectId: string, checkpointId: string): { directory: string; filesRoot: string; manifest: CheckpointManifest } {
  const directory = checkpointDirectory(storageRoot, projectId, checkpointId);
  const projectSnapshotsRoot = path.dirname(directory);
  if (!fs.existsSync(directory) || fs.lstatSync(directory).isSymbolicLink()) throw new ProjectFileTransactionError('Checkpoint was not found or is not a real directory.', 404);
  if (!fs.existsSync(projectSnapshotsRoot) || fs.lstatSync(projectSnapshotsRoot).isSymbolicLink()) throw new ProjectFileTransactionError('Checkpoint storage root is invalid.', 403);
  const manifestPath = path.join(directory, 'checkpoint.json');
  if (!fs.existsSync(manifestPath)) throw new ProjectFileTransactionError('Checkpoint was not found.', 404);
  if (fs.lstatSync(manifestPath).isSymbolicLink() || !fs.lstatSync(manifestPath).isFile()) {
    throw new ProjectFileTransactionError('Checkpoint metadata is not a regular file.', 403);
  }
  let manifest: CheckpointManifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch { throw new ProjectFileTransactionError('Checkpoint metadata is corrupted.', 500); }
  if (manifest.id !== checkpointId || safeKey(manifest.projectId) !== safeKey(projectId) || !Array.isArray(manifest.files)) {
    throw new ProjectFileTransactionError('Checkpoint metadata does not match the requested project.', 403);
  }
  const filesRoot = path.join(directory, 'files');
  if (!fs.existsSync(filesRoot) || fs.lstatSync(filesRoot).isSymbolicLink()) throw new ProjectFileTransactionError('Checkpoint files folder is invalid.', 403);
  let canonicalDirectory: string;
  let canonicalFilesRoot: string;
  try {
    canonicalDirectory = fs.realpathSync.native(directory);
    canonicalFilesRoot = fs.realpathSync.native(filesRoot);
    const canonicalSnapshotsRoot = fs.realpathSync.native(projectSnapshotsRoot);
    if (!isInside(canonicalSnapshotsRoot, canonicalDirectory)) throw new ProjectFileTransactionError('Checkpoint directory resolves outside its project snapshot root.', 403);
  } catch (error) {
    if (error instanceof ProjectFileTransactionError) throw error;
    throw new ProjectFileTransactionError('Checkpoint file storage is missing.', 404);
  }
  if (!isInside(canonicalDirectory, canonicalFilesRoot) || canonicalFilesRoot === canonicalDirectory) {
    throw new ProjectFileTransactionError('Checkpoint file storage resolves outside its snapshot directory.', 403);
  }
  return { directory: canonicalDirectory, filesRoot: canonicalFilesRoot, manifest };
}

function readVerifiedEntries(filesRoot: string, manifest: CheckpointManifest): ProjectWriteEntry[] {
  if (manifest.files.length > MAX_FILES) throw new ProjectFileTransactionError('Checkpoint metadata exceeds the file limit.', 413);
  const entries: ProjectWriteEntry[] = [];
  let totalBytes = 0;
  for (const file of manifest.files) {
    const guarded = resolveProjectTarget(filesRoot, file.path, { allowMissing: false });
    if ('status' in guarded) throw new ProjectFileTransactionError(`Checkpoint file ${file.path}: ${guarded.error}`, guarded.status);
    const data = fs.readFileSync(guarded.absolute);
    if (data.byteLength !== file.sizeBytes || hash(data) !== file.sha256) {
      throw new ProjectFileTransactionError(`Checkpoint integrity verification failed for ${file.path}.`, 409);
    }
    totalBytes += data.byteLength;
    if (data.byteLength > MAX_FILE_BYTES || totalBytes > MAX_TOTAL_BYTES) throw new ProjectFileTransactionError('Checkpoint exceeds supported restore limits.', 413);
    entries.push({ relativePath: file.path, content: data });
  }
  return entries;
}

export function createProjectCheckpoint(
  storageRoot: string,
  projectPath: string,
  projectId: string,
  projectName: string,
  label: string,
  appType = 'generic',
): CheckpointManifest {
  const root = canonicalProjectRoot(projectPath);
  const collected = collectProjectFiles(root);
  const id = `cp-${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const directory = checkpointDirectory(storageRoot, projectId, id);
  const filesRoot = path.join(directory, 'files');
  fs.mkdirSync(filesRoot, { recursive: true });
  try {
    writeProjectFilesTransaction(filesRoot, collected.entries);
    const manifest: CheckpointManifest = {
      id,
      projectId: safeKey(projectId),
      projectName: String(projectName || path.basename(root)).slice(0, 120),
      projectPath: root,
      appType: String(appType || 'generic').slice(0, 60),
      label: String(label || 'Manual checkpoint').slice(0, 180),
      createdAt,
      fileCount: collected.records.length,
      totalBytes: collected.totalBytes,
      files: collected.records,
      excluded: collected.excluded.slice(0, 100),
    };
    const temp = path.join(directory, `.checkpoint-${randomBytes(6).toString('hex')}.tmp`);
    fs.writeFileSync(temp, JSON.stringify(manifest, null, 2), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temp, path.join(directory, 'checkpoint.json'));
    // Keep at most 24 disk snapshots per project, matching the UI history cap.
    const projectSnapshotsRoot = path.dirname(directory);
    const existingSnapshots = fs.readdirSync(projectSnapshotsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^cp-[a-z0-9-]{8,80}$/i.test(entry.name))
      .map((entry) => {
        const snapshotPath = path.join(projectSnapshotsRoot, entry.name);
        try {
          const metadataPath = path.join(snapshotPath, 'checkpoint.json');
          if (fs.lstatSync(metadataPath).isSymbolicLink()) return null;
          const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8')) as CheckpointManifest;
          return { path: snapshotPath, createdAt: metadata.createdAt || '' };
        } catch { return null; }
      })
      .filter((entry): entry is { path: string; createdAt: string } => Boolean(entry))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const oldSnapshot of existingSnapshots.slice(24)) {
      try { fs.rmSync(oldSnapshot.path, { recursive: true, force: true }); } catch { /* retention is best-effort */ }
    }
    return manifest;
  } catch (error) {
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* best effort */ }
    throw error;
  }
}


/** Validate that a checkpoint exists and belongs to the exact canonical project root. */
export function verifyProjectCheckpoint(
  storageRoot: string,
  projectPath: string,
  projectId: string,
  checkpointId: string,
): CheckpointManifest {
  const canonicalRoot = canonicalProjectRoot(projectPath);
  const { manifest } = readManifest(storageRoot, projectId, checkpointId);
  if (path.resolve(manifest.projectPath) !== canonicalRoot) {
    throw new ProjectFileTransactionError('The supplied checkpoint belongs to a different project path.', 403);
  }
  return manifest;
}

export function restoreProjectCheckpoint(
  storageRoot: string,
  projectPath: string,
  projectId: string,
  checkpointId: string,
): { manifest: CheckpointManifest; writtenCount: number; deletedCount: number; cleanupWarnings: string[] } {
  const root = canonicalProjectRoot(projectPath);
  const { filesRoot, manifest } = readManifest(storageRoot, projectId, checkpointId);
  const snapshotProjectRoot = canonicalProjectRoot(manifest.projectPath);
  if (snapshotProjectRoot !== root) throw new ProjectFileTransactionError('Checkpoint belongs to a different project path.', 403);
  const writes = readVerifiedEntries(filesRoot, manifest);
  const expected = new Set(manifest.files.map((file) => file.path.replace(/\\/g, '/').toLowerCase()));
  const current = collectProjectFiles(root);
  const deletes: ProjectWriteEntry[] = current.records
    .filter((file) => !expected.has(file.path.replace(/\\/g, '/').toLowerCase()))
    .map((file) => ({ relativePath: file.path, delete: true }));
  const result = writeProjectFilesTransaction(root, [...writes, ...deletes]);
  return { manifest, writtenCount: writes.length, deletedCount: deletes.length, cleanupWarnings: result.cleanupWarnings };
}

export function forkProjectCheckpoint(
  storageRoot: string,
  projectId: string,
  checkpointId: string,
  forkPath: string,
  forkId: string,
  forkName: string,
): { manifest: CheckpointManifest; savedPath: string; filesWritten: number; cleanupWarnings: string[] } {
  const { filesRoot, manifest } = readManifest(storageRoot, projectId, checkpointId);
  const entries = readVerifiedEntries(filesRoot, manifest);
  const absoluteForkPath = path.resolve(forkPath);
  if (fs.existsSync(absoluteForkPath)) throw new ProjectFileTransactionError('Fork destination already exists.', 409);
  fs.mkdirSync(absoluteForkPath, { recursive: true });
  try {
    const newManifest = {
      id: forkId,
      name: forkName,
      slug: safeKey(forkName),
      projectPath: absoluteForkPath,
      projectOrigin: 'fork',
      version: 1,
      savedAt: new Date().toISOString(),
    };
    const forkEntries = entries.filter((entry) => entry.relativePath.replace(/\\/g, '/') !== '.tagai/project.json');
    forkEntries.push({ relativePath: '.tagai/project.json', content: JSON.stringify(newManifest, null, 2) });
    const result = writeProjectFilesTransaction(absoluteForkPath, forkEntries);
    return { manifest, savedPath: fs.realpathSync.native(absoluteForkPath), filesWritten: result.writtenCount, cleanupWarnings: result.cleanupWarnings };
  } catch (error) {
    try { if (fs.existsSync(absoluteForkPath) && fs.readdirSync(absoluteForkPath).length === 0) fs.rmdirSync(absoluteForkPath); } catch { /* best effort */ }
    throw error;
  }
}
