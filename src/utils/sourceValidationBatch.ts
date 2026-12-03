export interface SourceValidationCandidate {
  filename: string;
  code: string;
}

export type SourceValidationBatchResult =
  | { ok: true; candidates: SourceValidationCandidate[] }
  | { ok: false; status: 400; error: string; issues: string[] };

/** Validate the complete source batch before any file is statically inspected. */
export function validateSourceValidationBatch(files: unknown): SourceValidationBatchResult {
  if (!Array.isArray(files) || files.length < 1 || files.length > 1000) {
    return { ok: false, status: 400, error: 'files must contain between 1 and 1000 source files.', issues: ['Provide a complete, non-empty source-file set for validation.'] };
  }

  const candidates: SourceValidationCandidate[] = [];
  const seenPaths = new Set<string>();
  for (let index = 0; index < files.length; index += 1) {
    const candidate = files[index] as Partial<SourceValidationCandidate> | null;
    if (!candidate || typeof candidate.filename !== 'string' || !candidate.filename.trim() || typeof candidate.code !== 'string') {
      return { ok: false, status: 400, error: `files[${index}] requires a non-empty relative filename and string code.`, issues: [`Source file entry ${index + 1} is malformed; no files were validated.`] };
    }

    const normalized = candidate.filename.replace(/\\/g, '/').trim();
    const segments = normalized.split('/');
    if (normalized.startsWith('/') || /^[a-z]:\//i.test(normalized) || segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      return { ok: false, status: 400, error: `files[${index}].filename must be a safe project-relative path.`, issues: [`Unsafe source path rejected: ${candidate.filename}`] };
    }

    const key = normalized.toLowerCase();
    if (seenPaths.has(key)) {
      return { ok: false, status: 400, error: `Duplicate source path: ${candidate.filename}`, issues: [`Duplicate source path rejected: ${candidate.filename}`] };
    }
    seenPaths.add(key);
    candidates.push({ filename: normalized, code: candidate.code });
  }

  return { ok: true, candidates };
}
