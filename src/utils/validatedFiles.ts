export interface ValidatedProjectFile {
  filename: string;
  code: string;
  language?: string;
}

export interface RepairedProjectFile {
  filename: string;
  code: string;
}

/**
 * Apply the server's validated/guarded source to the exact candidate files.
 * Reject incomplete, duplicate, or unexpected filenames instead of silently
 * falling back to code that may not be the code the validator approved.
 */
export function applyValidatedProjectFiles<T extends ValidatedProjectFile>(
  candidates: T[],
  repairedFiles: unknown,
): T[] | null {
  if (!Array.isArray(repairedFiles) || candidates.length === 0) return null;

  const repairedByPath = new Map<string, string>();
  for (const item of repairedFiles) {
    if (!item || typeof item !== 'object') return null;
    const candidate = item as Partial<RepairedProjectFile>;
    if (typeof candidate.filename !== 'string' || typeof candidate.code !== 'string') return null;
    const key = candidate.filename.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    if (!key || repairedByPath.has(key)) return null;
    repairedByPath.set(key, candidate.code);
  }

  const expected = new Set<string>();
  const result: T[] = [];
  for (const file of candidates) {
    const key = file.filename.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    if (!key || expected.has(key) || !repairedByPath.has(key)) return null;
    expected.add(key);
    result.push({ ...file, code: repairedByPath.get(key)! });
  }

  // Extra returned paths are not part of this validated write transaction.
  if (repairedByPath.size !== expected.size) return null;
  return result;
}
