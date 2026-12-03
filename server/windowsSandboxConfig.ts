/**
 * Generates a restrictive Windows Sandbox configuration for a disposable,
 * sanitized project snapshot. This module does not launch Windows Sandbox.
 *
 * Host paths passed here must already be validated snapshot directories. Never
 * map a user's original project or credential-bearing host directory.
 */
export interface WindowsSandboxMappedFolder {
  hostFolder: string;
  sandboxFolder: string;
  readOnly: boolean;
}

export interface WindowsSandboxConfigOptions {
  workspaceSnapshot: string;
  dependencySnapshot?: string;
  runtimeSnapshot?: string;
  runnerSnapshot?: string;
  memoryInMB?: number;
}

const GUEST_PATHS = {
  workspace: 'C:\\TagAI\\workspace',
  dependencies: 'C:\\TagAI\\dependencies',
  runtime: 'C:\\TagAI\\runtime',
  runner: 'C:\\TagAI\\runner',
} as const;

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Reject UNC/device paths and ambiguous or relative host paths before XML emission. */
export function validateWindowsHostFolder(input: string): string {
  const value = input.trim();
  if (!/^[A-Za-z]:\\(?:[^<>:"|?*\r\n]+\\?)*$/.test(value) || value.startsWith('\\\\') || value.includes('..')) {
    throw new Error('Windows Sandbox host folders must be normalized absolute drive paths without traversal or device namespaces.');
  }
  const normalized = value.replace(/\\+$/, '');
  return /^[A-Za-z]:$/.test(normalized) ? `${normalized}\\` : normalized;
}

function normalizeHostMappingPath(path: string): string {
  // Strip trailing separators without altering the drive-root separator.
  let normalized = path.toLowerCase();
  while (normalized.length > 3 && normalized.endsWith('\\')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function hostPathsOverlap(left: string, right: string): boolean {
  const a = normalizeHostMappingPath(left);
  const b = normalizeHostMappingPath(right);
  // The separator boundary avoids treating C:\\cache-old as a child of C:\\cache.
  return a === b || a.startsWith(`${b}\\`) || b.startsWith(`${a}\\`);
}

export function buildWindowsSandboxConfig(options: WindowsSandboxConfigOptions): string {
  const memory = options.memoryInMB ?? 4096;
  if (!Number.isInteger(memory) || memory < 2048 || memory > 16384) {
    throw new Error('Windows Sandbox memory must be an integer between 2048 and 16384 MB.');
  }
  const folders: WindowsSandboxMappedFolder[] = [
    { hostFolder: validateWindowsHostFolder(options.workspaceSnapshot), sandboxFolder: GUEST_PATHS.workspace, readOnly: false },
  ];
  if (options.dependencySnapshot) folders.push({ hostFolder: validateWindowsHostFolder(options.dependencySnapshot), sandboxFolder: GUEST_PATHS.dependencies, readOnly: true });
  if (options.runtimeSnapshot) folders.push({ hostFolder: validateWindowsHostFolder(options.runtimeSnapshot), sandboxFolder: GUEST_PATHS.runtime, readOnly: true });
  if (options.runnerSnapshot) folders.push({ hostFolder: validateWindowsHostFolder(options.runnerSnapshot), sandboxFolder: GUEST_PATHS.runner, readOnly: true });

  // A writable parent mapping would silently make any nested read-only mapping
  // writable too. Reject all overlapping host mappings, case-insensitively.
  for (let left = 0; left < folders.length; left += 1) {
    for (let right = left + 1; right < folders.length; right += 1) {
      if (hostPathsOverlap(folders[left].hostFolder, folders[right].hostFolder)) {
        throw new Error('Windows Sandbox host folder mappings must not overlap.');
      }
    }
  }

  const mappedFolders = folders.map(({ hostFolder, sandboxFolder, readOnly }) => [
    '    <MappedFolder>',
    `      <HostFolder>${escapeXml(hostFolder)}</HostFolder>`,
    `      <SandboxFolder>${escapeXml(sandboxFolder)}</SandboxFolder>`,
    `      <ReadOnly>${readOnly ? 'true' : 'false'}</ReadOnly>`,
    '    </MappedFolder>',
  ].join('\n')).join('\n');

  return [
    '<Configuration>',
    '  <Networking>Disable</Networking>',
    '  <ClipboardRedirection>Disable</ClipboardRedirection>',
    '  <PrinterRedirection>Disable</PrinterRedirection>',
    '  <AudioInput>Disable</AudioInput>',
    '  <VideoInput>Disable</VideoInput>',
    '  <VGpu>Disable</VGpu>',
    '  <ProtectedClient>Enable</ProtectedClient>',
    `  <MemoryInMB>${memory}</MemoryInMB>`,
    '  <MappedFolders>',
    mappedFolders,
    '  </MappedFolders>',
    '</Configuration>',
    '',
  ].join('\n');
}

export function getWindowsSandboxUnavailableReason(platform = process.platform): string | null {
  if (platform !== 'win32') return 'Windows Sandbox is available only on Windows. No host execution fallback is permitted.';
  return 'Windows Sandbox execution is not implemented: configuration generation alone does not verify host readiness, enforce aggregate storage limits, or safely supervise guest execution.';
}
