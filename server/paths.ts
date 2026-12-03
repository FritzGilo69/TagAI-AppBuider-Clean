import fs from 'fs';
import path from 'path';

export type GuardResult =
  | { ok: true; absolute: string }
  | { ok: false; status: number; error: string };

/** Directories that hold credentials or tool-controlled execution hooks. */
const DENIED_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.azure',
  '.kube',
  '.docker',
  '.git',
]);

const DENIED_BASENAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.npmrc',
  '.netrc',
  '.git-credentials',
  'id_rsa',
  'id_ed25519',
  'id_dsa',
]);

/** First-level directories that must never be written to or executed from. */
const DENIED_ROOT_DIRECTORIES = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'system volume information',
  '$recycle.bin',
  'recovery',
]);

const WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function normalizeForCompare(value: string): string {
  return value.replace(/\//g, '\\').toLowerCase();
}

export function isInside(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  return (
    resolvedCandidate === resolvedRoot ||
    resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  );
}

/** Reject credentials, protected system directories, device names, and UNC shares. */
export function hasDeniedPathParts(absolute: string): boolean {
  if (/^\\\\/.test(absolute) || /^\/\//.test(absolute)) return true; // UNC / network share

  const segments = normalizeForCompare(absolute).split('\\').filter(Boolean);
  if (segments.some((segment) => DENIED_SEGMENTS.has(segment))) return true;

  const basename = segments[segments.length - 1] ?? '';
  if (DENIED_BASENAMES.has(basename)) return true;
  // Common project-local credential bundles are often JSON/YAML/TOML rather
  // than .env files. Keep these out of agent reads, search, and RAG indexing.
  const sensitiveName = /(^|[._-])(?:credentials?|secrets?|service[-_]?account|api[-_]?keys?|private[-_]?keys?|tokens?)([._-]|$)/i;
  if (segments.some((segment) => sensitiveName.test(segment))) return true;
  if (/\.(?:pem|key|p12|pfx|p7b|p7c|jks|keystore)$/i.test(basename)) return true;
  if (segments.some((segment) => /^\.env(?:\.|$)/i.test(segment) && segment !== '.env.example')) return true;
  if (WINDOWS_DEVICE_NAMES.test(basename.replace(/\.[^.]*$/, ''))) return true;

  // Only the first directory below the drive letter identifies a protected root.
  const firstDirectory = segments[1] ?? '';
  if (DENIED_ROOT_DIRECTORIES.has(firstDirectory)) return true;

  return false;
}

export function canonicalDirectory(input: string): GuardResult {
  const raw = String(input || '').trim();
  if (!raw) return { ok: false, status: 400, error: 'A project path is required.' };

  let absolute: string;
  try {
    absolute = fs.realpathSync.native(path.resolve(raw));
  } catch {
    return { ok: false, status: 404, error: 'The selected path does not exist.' };
  }

  try {
    if (!fs.statSync(absolute).isDirectory()) {
      return { ok: false, status: 400, error: 'The selected path is not a directory.' };
    }
  } catch {
    return { ok: false, status: 404, error: 'The selected path does not exist.' };
  }

  if (hasDeniedPathParts(absolute)) {
    return {
      ok: false,
      status: 403,
      error: 'Access to this system or credential location is not allowed.',
    };
  }

  return { ok: true, absolute };
}

// ── Write-root registry ─────────────────────────────────────────────────────
// Opening an existing project is a product feature, so reads are not root
// restricted. Mutations and process launches are.

const allowedWriteRoots = new Set<string>();

export function registerWriteRoot(input: string): GuardResult {
  const canonical = canonicalDirectory(input);
  if (!canonical.ok) return canonical;
  allowedWriteRoots.add(normalizeForCompare(path.resolve(input)));
  allowedWriteRoots.add(normalizeForCompare(canonical.absolute));
  return canonical;
}

export function seedWriteRoots(projectsDir: string): void {
  try {
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        try {
          registerWriteRoot(path.join(projectsDir, entry.name));
        } catch {
          // A single unreadable project must not block startup.
        }
      }
    }
  } catch {
    // Projects directory does not exist yet.
  }
}


/** Resolve the deepest existing ancestor so symlinks are checked even when
 * the final file/directory has not been created yet. */
function resolveThroughExistingAncestor(input: string): { absolute: string; exists: boolean } {
  const candidate = path.resolve(input);
  let cursor = candidate;
  const suffix: string[] = [];
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    suffix.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realAncestor = fs.realpathSync.native(cursor);
  return { absolute: path.resolve(realAncestor, ...suffix), exists: suffix.length === 0 };
}


/** Resolve a project-relative file target without following any symlink/junction
 * beneath the project root. Existing ancestors are canonicalized so a link in
 * any parent component cannot redirect a write, execution, or read outside.
 * The returned path is lexical only after every existing component has been
 * checked; callers should re-check immediately before mutation to narrow races.
 */
export function resolveProjectTarget(
  projectRoot: string,
  relativePath: string,
  options: { allowMissing?: boolean } = {},
): GuardResult {
  if (typeof relativePath !== 'string' || !relativePath.trim()) {
    return { ok: false, status: 400, error: 'A relative file path is required.' };
  }
  const raw = relativePath.trim();
  if (raw.includes('\0') || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw) || /^[/\\]{2}/.test(raw)) {
    return { ok: false, status: 403, error: 'Absolute and network paths are not allowed.' };
  }
  const parts = raw.split(/[\\/]+/).filter((part) => part && part !== '.');
  if (!parts.length || parts.some((part) => part === '..' || /[:<>\"|?*]/.test(part) || /[. ]$/.test(part))) {
    return { ok: false, status: 403, error: 'Path traversal is not allowed.' };
  }
  const root = path.resolve(projectRoot);
  let canonicalRoot: string;
  try { canonicalRoot = fs.realpathSync.native(root); }
  catch { return { ok: false, status: 404, error: 'The project directory does not exist.' }; }
  const target = path.resolve(canonicalRoot, ...parts);
  if (!isInside(canonicalRoot, target) || target === canonicalRoot) {
    return { ok: false, status: 403, error: 'The target must be a file inside the project.' };
  }
  if (hasDeniedPathParts(target)) {
    return { ok: false, status: 403, error: 'Access to credential, protected, or system files is not allowed.' };
  }

  let cursor = canonicalRoot;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        return { ok: false, status: 403, error: 'Symbolic links and junctions inside project paths are not allowed for this operation.' };
      }
      const real = fs.realpathSync.native(cursor);
      if (!isInside(canonicalRoot, real)) {
        return { ok: false, status: 403, error: 'The target resolves outside the project directory.' };
      }
      cursor = real;
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        return { ok: false, status: 403, error: 'The target path cannot be safely resolved.' };
      }
      if (!options.allowMissing) {
        return { ok: false, status: 404, error: 'The target file does not exist.' };
      }
      // Once a component is missing, no later component can exist safely.
      break;
    }
  }
  return { ok: true, absolute: target };
}

export function assertWriteRoot(input: string): GuardResult {
  const raw = String(input || '').trim();
  if (!raw) return { ok: false, status: 400, error: 'A project path is required.' };

  // Inspect the user-supplied path before host-platform resolution. This is
  // essential when a Windows path is validated on a non-Windows host (tests,
  // sync tooling, or imported project metadata).
  if (hasDeniedPathParts(raw)) {
    return {
      ok: false,
      status: 403,
      error: 'Access to this system or credential location is not allowed.',
    };
  }

  const resolved = path.resolve(raw);
  if (hasDeniedPathParts(resolved)) {
    return {
      ok: false,
      status: 403,
      error: 'Access to this system or credential location is not allowed.',
    };
  }

  let absolute = resolved;
  let exists = false;
  try {
    const canonical = resolveThroughExistingAncestor(resolved);
    absolute = canonical.absolute;
    exists = canonical.exists;
  } catch {
    return { ok: false, status: 403, error: 'The selected path cannot be safely resolved.' };
  }

  if (hasDeniedPathParts(absolute)) {
    return {
      ok: false,
      status: 403,
      error: 'Access to this system or credential location is not allowed.',
    };
  }

  const normalized = normalizeForCompare(absolute);
  const lexical = normalizeForCompare(resolved);
  // If the user supplied a path beneath an approved project but symlink
  // resolution moved it elsewhere, reject it before the new-folder exception.
  const lexicalInsideAllowedRoot = [...allowedWriteRoots].some(
    (root) => lexical === root || lexical.startsWith(`${root}\\`),
  );
  const canonicalInsideAllowedRoot = [...allowedWriteRoots].some(
    (root) => normalized === root || normalized.startsWith(`${root}\\`),
  );
  if (lexicalInsideAllowedRoot && !canonicalInsideAllowedRoot) {
    return { ok: false, status: 403, error: 'Symlink traversal outside the opened project is not allowed.' };
  }
  for (const root of allowedWriteRoots) {
    if (normalized === root || normalized.startsWith(`${root}\\`)) {
      return { ok: true, absolute };
    }
  }

  // Auto-allow any directory that is a TagAI project (has .tagai or tagai-project.json)
  if (
    fs.existsSync(path.join(absolute, '.tagai')) ||
    fs.existsSync(path.join(absolute, 'tagai-project.json'))
  ) {
    allowedWriteRoots.add(normalized);
    return { ok: true, absolute };
  }

  // Auto-allow any project directly under standard project roots like C:\Projects
  const parentDir = path.dirname(absolute);
  if (path.basename(parentDir).toLowerCase() === 'projects') {
    allowedWriteRoots.add(normalized);
    return { ok: true, absolute };
  }

  // A brand-new project folder may be created anywhere that is not a protected
  // location: creating a directory cannot overwrite existing user data. Once it
  // exists, writes require the folder to have been opened in TagAI (or created
  // by TagAI) so unrelated existing projects cannot be clobbered.
  if (!exists) return { ok: true, absolute };

  return {
    ok: false,
    status: 403,
    error: 'This folder has not been opened in TagAI. Re-open or create the project first.',
  };
}
