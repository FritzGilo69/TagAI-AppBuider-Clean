import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import { resolveProjectTarget } from './paths.ts';

export interface ProjectWriteEntry {
  relativePath: string;
  content?: string | Buffer;
  delete?: boolean;
}

export class ProjectFileTransactionError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'ProjectFileTransactionError';
    this.status = status;
  }
}

export interface ProjectFileTransactionOptions {
  /** Test seam for deterministic commit-failure/rollback simulations. */
  renameSync?: typeof fs.renameSync;
}

/**
 * Validate, stage, and atomically replace a set of project-relative files.
 * If any commit rename fails, already-replaced files are restored from sibling
 * backups. Symlink/junction components and sensitive targets are rejected by
 * resolveProjectTarget before staging and immediately before each commit.
 */
export function writeProjectFilesTransaction(
  projectRoot: string,
  entries: ProjectWriteEntry[],
  options: ProjectFileTransactionOptions = {},
): { writtenCount: number; cleanupWarnings: string[] } {
  const rename = options.renameSync || fs.renameSync;
  const root = path.resolve(projectRoot);
  let canonicalRoot: string;
  try { canonicalRoot = fs.realpathSync.native(root); }
  catch { throw new ProjectFileTransactionError('Project directory does not exist.', 404); }
  if (!fs.lstatSync(canonicalRoot).isDirectory()) {
    throw new ProjectFileTransactionError('Project root must be a real directory.', 400);
  }
  if (!Array.isArray(entries) || entries.length > 1000) {
    throw new ProjectFileTransactionError('A project file transaction accepts at most 1000 entries.', 400);
  }

  const seen = new Set<string>();
  let totalBytes = 0;
  const preflight = entries.map((entry) => {
    if (!entry || typeof entry.relativePath !== 'string' || (!entry.delete && typeof entry.content !== 'string' && !Buffer.isBuffer(entry.content))) {
      throw new ProjectFileTransactionError('Every project write must include a relative path and string or binary content.', 400);
    }
    const key = entry.relativePath.replace(/\\/g, '/').toLowerCase();
    if (seen.has(key)) throw new ProjectFileTransactionError(`Duplicate project file target: ${entry.relativePath}`, 400);
    seen.add(key);
    if (typeof entry.content === 'string' && entry.content.includes('\0')) throw new ProjectFileTransactionError(`File contains a null byte: ${entry.relativePath}`, 400);
    const bytes = Buffer.isBuffer(entry.content) ? entry.content.byteLength : Buffer.byteLength(entry.content || '', 'utf8');
    if (bytes > 5 * 1024 * 1024) throw new ProjectFileTransactionError(`File exceeds the 5 MB limit: ${entry.relativePath}`, 413);
    totalBytes += bytes;
    const guard = resolveProjectTarget(canonicalRoot, entry.relativePath, { allowMissing: true });
    if ('status' in guard) throw new ProjectFileTransactionError(`${entry.relativePath}: ${guard.error}`, guard.status);
    return { entry, target: guard.absolute };
  });
  if (totalBytes > 50 * 1024 * 1024) throw new ProjectFileTransactionError('Project save exceeds the 50 MB total write limit.', 413);

  const transactionId = randomBytes(10).toString('hex');
  const staged: Array<{
    target: string;
    temp: string;
    backup: string;
    hadOriginal: boolean;
    originalStat?: { dev: number; ino: number; size: number; mtimeMs: number };
    committed: boolean;
    delete: boolean;
  }> = [];
  const createdDirectories = new Set<string>();
  const cleanupWarnings: string[] = [];

  try {
    for (let index = 0; index < preflight.length; index += 1) {
      const { entry, target } = preflight[index];
      let cursor = path.dirname(target);
      const missing: string[] = [];
      while (cursor !== canonicalRoot && !fs.existsSync(cursor)) {
        missing.unshift(cursor);
        const parent = path.dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
      }
      missing.forEach((dir) => createdDirectories.add(dir));
      if (!entry.delete) fs.mkdirSync(path.dirname(target), { recursive: true });
      const rechecked = resolveProjectTarget(canonicalRoot, entry.relativePath, { allowMissing: true });
      if ('status' in rechecked) throw new ProjectFileTransactionError(`${entry.relativePath}: ${rechecked.error}`, rechecked.status);
      if (fs.existsSync(target) && !fs.lstatSync(target).isFile()) {
        throw new ProjectFileTransactionError(`Target is not a regular file: ${entry.relativePath}`, 400);
      }
      const temp = path.join(path.dirname(target), `.tagai-stage-${transactionId}-${index}.tmp`);
      const backup = path.join(path.dirname(target), `.tagai-backup-${transactionId}-${index}.tmp`);
      const originalStat = fs.existsSync(target) ? fs.lstatSync(target) : undefined;
      staged.push({
        target,
        temp,
        backup,
        hadOriginal: Boolean(originalStat),
        originalStat: originalStat ? { dev: originalStat.dev, ino: originalStat.ino, size: originalStat.size, mtimeMs: originalStat.mtimeMs } : undefined,
        committed: false,
        delete: entry.delete === true,
      });
      if (!entry.delete) fs.writeFileSync(temp, entry.content as string | Buffer, { flag: 'wx' });
    }

    for (const item of staged) {
      const relative = path.relative(canonicalRoot, item.target);
      const finalGuard = resolveProjectTarget(canonicalRoot, relative, { allowMissing: true });
      if ('status' in finalGuard) throw new ProjectFileTransactionError(finalGuard.error, finalGuard.status);
      if (finalGuard.absolute !== item.target) throw new ProjectFileTransactionError('Project target changed during commit.', 409);
      const currentStat = fs.existsSync(item.target) ? fs.lstatSync(item.target) : undefined;
      if (Boolean(currentStat) !== item.hadOriginal) throw new ProjectFileTransactionError(`Project file changed while save was being staged: ${relative}`, 409);
      if (currentStat && item.originalStat && (
        currentStat.isSymbolicLink() || !currentStat.isFile() ||
        currentStat.dev !== item.originalStat.dev || currentStat.ino !== item.originalStat.ino ||
        currentStat.size !== item.originalStat.size || currentStat.mtimeMs !== item.originalStat.mtimeMs
      )) throw new ProjectFileTransactionError(`Project file changed while save was being staged: ${relative}`, 409);
      if (item.hadOriginal) rename(item.target, item.backup);
      if (!item.delete) rename(item.temp, item.target);
      item.committed = true;
    }

    for (const item of staged) {
      try { if (fs.existsSync(item.backup)) fs.unlinkSync(item.backup); }
      catch (error: any) { cleanupWarnings.push(`Could not remove backup ${path.basename(item.backup)}: ${error?.message || error}`); }
    }
    return { writtenCount: staged.length, cleanupWarnings };
  } catch (error: any) {
    for (const item of [...staged].reverse()) {
      try {
        if (item.committed && !item.delete && fs.existsSync(item.target)) fs.unlinkSync(item.target);
        if (fs.existsSync(item.backup)) rename(item.backup, item.target);
        if (fs.existsSync(item.temp)) fs.unlinkSync(item.temp);
      } catch (rollbackError: any) {
        cleanupWarnings.push(`Rollback failed for ${path.relative(canonicalRoot, item.target)}: ${rollbackError?.message || rollbackError}`);
      }
    }
    for (const dir of [...createdDirectories].sort((a, b) => b.length - a.length)) {
      try { if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir); } catch { /* keep non-empty or inaccessible folders */ }
    }
    if (error instanceof ProjectFileTransactionError) throw error;
    throw new ProjectFileTransactionError(`${error?.message || 'Project file transaction failed.'}${cleanupWarnings.length ? ` Rollback warnings: ${cleanupWarnings.join('; ')}` : ''}`, 500);
  }
}


export interface ProjectInventoryVerification {
  diskVerified: boolean;
  filesInventoried: number;
  filesVerified: number;
  missingPaths: string[];
  totalBytes: number;
}

/** Verify the supplied in-memory inventory against actual files on disk. */
export function verifyProjectInventory(
  projectRoot: string,
  files: Array<{ name?: string; path?: string; isDir?: boolean }>,
): ProjectInventoryVerification {
  const canonicalRoot = fs.realpathSync.native(path.resolve(projectRoot));
  if (!fs.lstatSync(canonicalRoot).isDirectory()) throw new ProjectFileTransactionError('Project root must be a directory.', 400);
  const fileEntries = (Array.isArray(files) ? files : []).filter((file) => file && !file.isDir);
  if (fileEntries.length > 1000) throw new ProjectFileTransactionError('Audit inventory exceeds the 1000-file limit.', 413);
  let filesVerified = 0;
  let totalBytes = 0;
  const missingPaths: string[] = [];
  for (const file of fileEntries) {
    const suppliedPath = String(file.path || '').trim();
    const fileName = String(file.name || '').trim();
    let rawPath = suppliedPath || fileName;
    if (suppliedPath && fileName) {
      const normalizedSupplied = suppliedPath.replace(/\\/g, '/').replace(/\/$/, '');
      const lastSegment = normalizedSupplied.split('/').pop() || '';
      if (lastSegment.toLowerCase() !== fileName.toLowerCase()) rawPath = path.join(suppliedPath, fileName);
    }
    if (!rawPath) { missingPaths.push('(empty path)'); continue; }
    let relativePath = rawPath;
    if (path.isAbsolute(rawPath)) {
      let absolutePath = path.resolve(rawPath);
      try { absolutePath = fs.realpathSync.native(absolutePath); } catch { /* resolver reports missing */ }
      relativePath = path.relative(canonicalRoot, absolutePath);
    }
    relativePath = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
    const segments = relativePath.split('/').filter((segment) => segment && segment !== '.');
    const rootName = path.basename(canonicalRoot).toLowerCase();
    if (['projects', 'ai-workspaces'].includes((segments[0] || '').toLowerCase()) && segments[1]?.toLowerCase() === rootName) {
      segments.splice(0, 2);
    } else if (segments[0]?.toLowerCase() === rootName) {
      segments.shift();
    }
    relativePath = segments.join('/');
    const guard = resolveProjectTarget(canonicalRoot, relativePath, { allowMissing: false });
    if ('status' in guard) { missingPaths.push(rawPath); continue; }
    try {
      const stat = fs.lstatSync(guard.absolute);
      if (!stat.isFile() || stat.isSymbolicLink()) { missingPaths.push(rawPath); continue; }
      filesVerified += 1;
      totalBytes += stat.size;
    } catch { missingPaths.push(rawPath); }
  }
  return {
    diskVerified: fileEntries.length > 0 && filesVerified === fileEntries.length,
    filesInventoried: fileEntries.length,
    filesVerified,
    missingPaths: missingPaths.slice(0, 100),
    totalBytes,
  };
}
