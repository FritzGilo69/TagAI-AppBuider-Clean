import fs from 'node:fs';
import path from 'node:path';

export function validateNewDirectoryName(value: unknown): string | null {
  const name = String(value ?? '').trim();
  if (!name) return 'A folder name is required.';
  // eslint-disable-next-line no-control-regex -- reject Windows-forbidden control characters.
  if (name === '.' || name === '..' || /[\\/<>:"|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name)) {
    return 'The folder name contains characters that are not valid for a Windows folder.';
  }
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(name)) {
    return 'The folder name is reserved by Windows.';
  }
  if (name.length > 255) return 'The folder name is too long.';
  return null;
}

export function createChildDirectory(parentInput: string, nameInput: string): { name: string; path: string; isDir: true } {
  const name = String(nameInput ?? '').trim();
  const validationError = validateNewDirectoryName(name);
  if (validationError) throw Object.assign(new Error(validationError), { code: 'EINVAL' });
  const parent = fs.realpathSync.native(path.resolve(parentInput));
  if (!fs.statSync(parent).isDirectory()) throw Object.assign(new Error('The selected parent is not a directory.'), { code: 'ENOTDIR' });
  const target = path.resolve(parent, name);
  if (path.dirname(target) !== parent) throw Object.assign(new Error('The folder name must be a single directory name.'), { code: 'EINVAL' });
  fs.mkdirSync(target, { recursive: false });
  const canonicalTarget = fs.realpathSync.native(target);
  const relative = path.relative(parent, canonicalTarget);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || path.dirname(canonicalTarget) !== parent) {
    try { fs.rmdirSync(canonicalTarget); } catch { /* best-effort rollback */ }
    throw Object.assign(new Error('The created folder resolved outside the selected parent.'), { code: 'EACCES' });
  }
  return { name: path.basename(canonicalTarget), path: canonicalTarget, isDir: true };
}
