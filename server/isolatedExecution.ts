import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertWriteRoot } from './paths.ts';

const execFileAsync = promisify(execFile);
const MAX_SNAPSHOT_FILES = 20_000;
const MAX_SNAPSHOT_BYTES = 512 * 1024 * 1024;
const MAX_SNAPSHOT_ENTRIES = 50_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const BLOCKED_DIRS = new Set([
  '.git', '.ssh', '.aws', '.azure', '.kube', '.docker', '.gnupg',
  '.next', '.tagai', 'coverage', 'dist', 'build', 'release',
]);
const BLOCKED_FILES = new Set(['.npmrc', '.netrc', '.git-credentials']);
const BLOCKED_SECRET_NAME = /(?:^|[._-])(?:secret|secrets|credential|credentials|token|api[-_.]?key|private[-_.]?key|service[-_.]?account)(?:[._-]|$)/i;
const BLOCKED_KEY_EXT = /\.(?:pem|key|p12|pfx|p7b|p7c|jks|keystore)$/i;

export type IsolatedCommand = 'test' | 'build' | 'typecheck';
export interface IsolatedExecutionRequest {
  projectPath: string;
  command: IsolatedCommand;
  timeoutMs?: number;
  signal?: AbortSignal;
}
export interface IsolatedExecutionResult {
  success: boolean;
  command: IsolatedCommand;
  exitCode: number | null;
  output: string;
  truncated: boolean;
  durationMs: number;
  backend: 'linux-bubblewrap';
}

export function getIsolationUnavailableReason(platform = process.platform, bwrapPath?: string | null): string | null {
  if (platform !== 'linux') return 'OS-level project execution is unavailable on this platform. No host execution fallback is permitted.';
  if (bwrapPath === null) return 'bubblewrap (bwrap) is not installed. Install and configure it before running project code.';
  return null;
}

export function buildBubblewrapArgs(snapshotPath: string, dependencySnapshotPath: string | null = null, runtimeRoot = '/usr'): string[] {
  const runtimeMountPath = runtimeRoot === '/usr' || runtimeRoot.startsWith('/usr/') ? runtimeRoot : '/tagai-runtime';
  const nodePath = `${runtimeMountPath}/bin:/usr/local/bin:/usr/bin:/bin`;
  const args = [
    '--die-with-parent', '--new-session',
    '--unshare-user', '--uid', '0', '--gid', '0', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts',
    '--cap-drop', 'ALL',
    '--ro-bind', '/usr', '/usr',
  ];
  if (runtimeMountPath === '/tagai-runtime') args.push('--dir', runtimeMountPath, '--ro-bind', runtimeRoot, runtimeMountPath);
  for (const dir of ['/bin', '/lib', '/lib64']) {
    if (!fs.existsSync(dir)) continue;
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink()) args.push('--symlink', fs.realpathSync.native(dir), dir);
    else if (stat.isDirectory()) args.push('--ro-bind', dir, dir);
  }
  args.push(
    '--clearenv',
    '--proc', '/proc',
    '--dev', '/dev',
    '--size', '268435456', '--tmpfs', '/tmp',
    '--dir', '/home',
    '--dir', '/home/tagai',
    '--setenv', 'HOME', '/home/tagai',
    '--setenv', 'TMPDIR', '/tmp',
    '--setenv', 'PATH', nodePath,
    '--setenv', 'CI', '1',
    '--setenv', 'npm_config_cache', '/tmp/npm-cache',
    '--ro-bind', snapshotPath, '/input',
    '--size', '2147483648', '--tmpfs', '/workspace',
  );
  if (dependencySnapshotPath) args.push('--dir', '/workspace/node_modules', '--ro-bind', dependencySnapshotPath, '/workspace/node_modules');
  args.push('--chdir', '/workspace');
  return args;
}

function isExcluded(relativePath: string, name: string, isDirectory: boolean): boolean {
  const normalized = relativePath.split(path.sep).join('/');
  const parts = normalized.split('/');
  if (parts.some((part) => BLOCKED_DIRS.has(part.toLowerCase()))) return true;
  if (BLOCKED_FILES.has(name.toLowerCase())) return true;
  if (/(^|\/)\.env(?:\..*)?$/.test(normalized) && name !== '.env.example') return true;
  if (BLOCKED_SECRET_NAME.test(name) || BLOCKED_KEY_EXT.test(name)) return true;
  if (isDirectory && name.toLowerCase() === 'node_modules') return true;
  return false;
}

interface CopyBudget { files: number; bytes: number; entries: number; }
function withinDirectory(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function getLinuxMountId(fd: number): number {
  if (process.platform !== 'linux') throw new Error('Linux mount identity is unavailable on this platform.');
  let info: string;
  try { info = fs.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8'); }
  catch { throw new Error('Unable to verify Linux mount boundary for isolated snapshot.'); }
  const match = /^mnt_id:\s*(\d+)$/m.exec(info);
  const mountId = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(mountId) || mountId <= 0) throw new Error('Unable to verify Linux mount boundary for isolated snapshot.');
  return mountId;
}

function copyOpenedRegularFile(input: number, destination: string, budget: CopyBudget, expectedMountId?: number): void {
  let output: number | undefined;
  try {
    const stat = fs.fstatSync(input);
    if (expectedMountId !== undefined && getLinuxMountId(input) !== expectedMountId) return;
    if (!stat.isFile() || stat.nlink > 1) return;
    if (++budget.files > MAX_SNAPSHOT_FILES || (budget.bytes += stat.size) > MAX_SNAPSHOT_BYTES) throw new Error('Project and dependency snapshot exceeds the configured file or size limit.');
    output = fs.openSync(destination, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    while (position < stat.size) {
      const count = fs.readSync(input, buffer, 0, Math.min(buffer.length, stat.size - position), position);
      if (count === 0) throw new Error('A project file changed while its isolated snapshot was being copied.');
      let written = 0;
      while (written < count) written += fs.writeSync(output, buffer, written, count - written);
      position += count;
    }
    const finalStat = fs.fstatSync(input);
    if (finalStat.size !== stat.size || finalStat.mtimeMs !== stat.mtimeMs ||
        finalStat.ctimeMs !== stat.ctimeMs || finalStat.ino !== stat.ino || finalStat.dev !== stat.dev) {
      throw new Error('A project file changed while its isolated snapshot was being copied.');
    }
    fs.fchmodSync(output, stat.mode & 0o111 ? 0o700 : 0o600);
  } finally { if (output !== undefined) fs.closeSync(output); }
}
function copyRegularFileNoFollow(source: string, destination: string, budget: CopyBudget, expectedDevice?: number, expectedMountId?: number): void {
  const input = fs.openSync(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    if (expectedDevice !== undefined && fs.fstatSync(input).dev !== expectedDevice) return;
    copyOpenedRegularFile(input, destination, budget, expectedMountId);
  } finally { fs.closeSync(input); }
}
function openRegularFileUnderRoot(rootFd: number, relativePath: string, rootDevice: number, rootMountId: number): number | null {
  const parts = relativePath.split(path.sep).filter(Boolean);
  if (!parts.length || parts.some(part => part === '.' || part === '..')) return null;
  const directoryFlags = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0) | (fs.constants.O_NOFOLLOW || 0);
  let currentFd = fs.openSync(`/proc/self/fd/${rootFd}`, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0));
  try {
    for (const part of parts.slice(0, -1)) {
      const nextFd = fs.openSync(`/proc/self/fd/${currentFd}/${part}`, directoryFlags);
      const stat = fs.fstatSync(nextFd);
      fs.closeSync(currentFd); currentFd = nextFd;
      if (!stat.isDirectory() || stat.dev !== rootDevice || getLinuxMountId(currentFd) !== rootMountId) return null;
    }
    const fileFd = fs.openSync(`/proc/self/fd/${currentFd}/${parts[parts.length - 1]}`, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(fileFd);
    if (!stat.isFile() || stat.dev !== rootDevice || getLinuxMountId(fileFd) !== rootMountId || stat.nlink > 1) { fs.closeSync(fileFd); return null; }
    return fileFd;
  } catch (error: any) {
    if (['ELOOP', 'ENOTDIR', 'ENOENT', 'EISDIR'].includes(error?.code)) return null;
    throw error;
  } finally { fs.closeSync(currentFd); }
}

/** Copy a project tree. Linux traversal is anchored to open directory descriptors
 * so directory swaps and symlink races cannot redirect traversal outside the root.
 */
export function createIsolatedProjectSnapshot(sourceRoot: string, destinationRoot: string): CopyBudget {
  const suppliedRootStat = fs.lstatSync(sourceRoot);
  if (!suppliedRootStat.isDirectory() || suppliedRootStat.isSymbolicLink()) throw new Error('Project root must be a regular directory.');
  fs.mkdirSync(destinationRoot, { recursive: false, mode: 0o700 });
  const budget: CopyBudget = { files: 0, bytes: 0, entries: 0 };

  if (process.platform === 'linux') {
    const directoryFlags = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0) | (fs.constants.O_NOFOLLOW || 0);
    // Open the supplied root itself without following a final-component symlink.
    // Traversal remains anchored to this descriptor even if the path is renamed.
    const rootFd = fs.openSync(sourceRoot, directoryFlags);
    try {
      const rootStat = fs.fstatSync(rootFd);
      if (!rootStat.isDirectory() || rootStat.dev !== suppliedRootStat.dev || rootStat.ino !== suppliedRootStat.ino) {
        throw new Error('Project root changed while opening its isolated snapshot boundary.');
      }
      const rootDevice = rootStat.dev;
      const rootMountId = getLinuxMountId(rootFd);
      const visitFd = (directoryFd: number, destinationDir: string, relativeDir = '') => {
        const anchoredPath = `/proc/self/fd/${directoryFd}`;
        for (const entry of fs.readdirSync(anchoredPath, { withFileTypes: true })) {
          if (++budget.entries > MAX_SNAPSHOT_ENTRIES) throw new Error('Project snapshot exceeds the configured entry limit.');
          const relative = relativeDir ? path.join(relativeDir, entry.name) : entry.name;
          if (entry.isSymbolicLink() || isExcluded(relative, entry.name, entry.isDirectory())) continue;
          const source = path.join(anchoredPath, entry.name);
          const destination = path.join(destinationDir, entry.name);
          if (entry.isDirectory()) {
            let childFd: number;
            try { childFd = fs.openSync(source, directoryFlags); }
            catch (error: any) {
              if (error?.code === 'ELOOP' || error?.code === 'ENOTDIR' || error?.code === 'ENOENT') continue;
              throw error;
            }
            try {
              const childStat = fs.fstatSync(childFd);
              if (!childStat.isDirectory() || childStat.dev !== rootDevice || getLinuxMountId(childFd) !== rootMountId) continue;
              fs.mkdirSync(destination, { mode: 0o700 });
              visitFd(childFd, destination, relative);
            } finally { fs.closeSync(childFd); }
          } else if (entry.isFile()) {
            copyRegularFileNoFollow(source, destination, budget, rootDevice, rootMountId);
          }
        }
      };
      visitFd(rootFd, destinationRoot);
      return budget;
    } finally { fs.closeSync(rootFd); }
  }

  // Non-Linux fallback is retained for cross-platform unit tests only. The
  // execution entry point is Linux-only and never uses this traversal on Windows.
  const root = fs.realpathSync.native(sourceRoot);
  const visit = (sourceDir: string, destinationDir: string, relativeDir = '') => {
    const currentReal = fs.realpathSync.native(sourceDir);
    if (!withinDirectory(root, currentReal) || fs.lstatSync(sourceDir).isSymbolicLink()) {
      throw new Error('Project directory changed or escaped its root while snapshotting.');
    }
    for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
      if (++budget.entries > MAX_SNAPSHOT_ENTRIES) throw new Error('Project snapshot exceeds the configured entry limit.');
      const relative = relativeDir ? path.join(relativeDir, entry.name) : entry.name;
      if (entry.isSymbolicLink() || isExcluded(relative, entry.name, entry.isDirectory())) continue;
      const source = path.join(sourceDir, entry.name);
      const destination = path.join(destinationDir, entry.name);
      const stat = fs.lstatSync(source);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        fs.mkdirSync(destination, { mode: 0o700 });
        visit(source, destination, relative);
      } else if (stat.isFile() && !stat.isSymbolicLink()) {
        copyRegularFileNoFollow(source, destination, budget);
      }
    }
  };
  visit(root, destinationRoot);
  return budget;
}

/** Copy dependencies from an FD-anchored tree. Symlinked files are materialized
 * only when their canonical target is an in-tree regular file. Symlinked directories
 * and mount-boundary crossings are never traversed.
 */
export function copyIsolatedDependencies(sourceRoot: string, destinationRoot: string, budget: CopyBudget): void {
  let root: string;
  try { root = fs.realpathSync.native(sourceRoot); } catch (error: any) { if (error?.code === 'ENOENT') return; throw error; }
  const inputStat = fs.lstatSync(sourceRoot);
  if (!inputStat.isDirectory() || inputStat.isSymbolicLink()) throw new Error('The project dependency directory must be a regular directory.');

  // The production execution backend is Linux-only. Keep the Windows/macOS
  // path traversal for cross-platform verification, while never using it to
  // launch untrusted project code.
  if (process.platform !== 'linux') {
    const visitPortable = (sourceDir: string, destinationDir: string) => {
      const canonicalDir = fs.realpathSync.native(sourceDir);
      if (!withinDirectory(root, canonicalDir) || fs.lstatSync(sourceDir).isSymbolicLink()) {
        throw new Error('Dependency directory changed or escaped its root while snapshotting.');
      }
      fs.mkdirSync(destinationDir, { recursive: false, mode: 0o700 });
      for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
        if (++budget.entries > MAX_SNAPSHOT_ENTRIES) throw new Error('Project and dependency snapshot exceeds the configured entry limit.');
        const name = entry.name, lowerName = name.toLowerCase();
        const isEnvironmentFile = lowerName === '.env' || (lowerName.startsWith('.env.') && lowerName !== '.env.example');
        if (BLOCKED_DIRS.has(lowerName) || BLOCKED_FILES.has(lowerName) || BLOCKED_SECRET_NAME.test(name) || BLOCKED_KEY_EXT.test(name) || isEnvironmentFile) continue;
        const itemPath = path.join(sourceDir, name), destination = path.join(destinationDir, name);
        const itemStat = fs.lstatSync(itemPath);
        if (itemStat.isSymbolicLink()) {
          let canonical: string;
          try { canonical = fs.realpathSync.native(itemPath); } catch { continue; }
          if (!withinDirectory(root, canonical)) continue;
          const targetStat = fs.statSync(canonical);
          if (targetStat.isFile()) copyRegularFileNoFollow(canonical, destination, budget);
        } else if (itemStat.isDirectory()) {
          visitPortable(itemPath, destination);
        } else if (itemStat.isFile()) {
          copyRegularFileNoFollow(itemPath, destination, budget);
        }
      }
    };
    visitPortable(root, destinationRoot);
    return;
  }

  const directoryFlags = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0) | (fs.constants.O_NOFOLLOW || 0);
  const rootFd = fs.openSync(sourceRoot, directoryFlags);
  try {
    const rootStat = fs.fstatSync(rootFd);
    if (!rootStat.isDirectory() || rootStat.dev !== inputStat.dev || rootStat.ino !== inputStat.ino) {
      throw new Error('The project dependency directory changed while opening its snapshot boundary.');
    }
    const rootDevice = rootStat.dev;
    const rootMountId = getLinuxMountId(rootFd);
    const anchoredRoot = fs.realpathSync.native(`/proc/self/fd/${rootFd}`);
    if (anchoredRoot !== root) throw new Error('The project dependency directory changed while opening its snapshot boundary.');
    root = anchoredRoot;
    const visit = (directoryFd: number, destinationDir: string) => {
    const anchored = `/proc/self/fd/${directoryFd}`;
    fs.mkdirSync(destinationDir, { recursive: false, mode: 0o700 });
    for (const entry of fs.readdirSync(anchored, { withFileTypes: true })) {
      if (++budget.entries > MAX_SNAPSHOT_ENTRIES) throw new Error('Project and dependency snapshot exceeds the configured entry limit.');
      const name = entry.name, lowerName = name.toLowerCase();
      const isEnvironmentFile = lowerName === '.env' || (lowerName.startsWith('.env.') && lowerName !== '.env.example');
      if (BLOCKED_DIRS.has(lowerName) || BLOCKED_FILES.has(lowerName) || BLOCKED_SECRET_NAME.test(name) || BLOCKED_KEY_EXT.test(name) || isEnvironmentFile) continue;
      const source = path.join(anchored, name), destination = path.join(destinationDir, name);
      if (entry.isDirectory()) {
        let childFd: number;
        try { childFd = fs.openSync(source, directoryFlags); }
        catch (error: any) { if (['ELOOP', 'ENOTDIR', 'ENOENT'].includes(error?.code)) continue; throw error; }
        try {
          const childStat = fs.fstatSync(childFd);
          if (childStat.isDirectory() && childStat.dev === rootDevice && getLinuxMountId(childFd) === rootMountId) visit(childFd, destination);
        } finally { fs.closeSync(childFd); }
      } else if (entry.isFile()) {
        const fileFd = fs.openSync(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        try {
          if (fs.fstatSync(fileFd).dev === rootDevice && getLinuxMountId(fileFd) === rootMountId) copyOpenedRegularFile(fileFd, destination, budget, rootMountId);
        } finally { fs.closeSync(fileFd); }
      } else if (entry.isSymbolicLink()) {
        let canonical: string;
        try { canonical = fs.realpathSync.native(source); } catch { continue; }
        if (!withinDirectory(root, canonical)) continue;
        const fileFd = openRegularFileUnderRoot(rootFd, path.relative(root, canonical), rootDevice, rootMountId);
        if (fileFd === null) continue;
        try { copyOpenedRegularFile(fileFd, destination, budget, rootMountId); } finally { fs.closeSync(fileFd); }
      }
    }
    };
    visit(rootFd, destinationRoot);
  } finally { fs.closeSync(rootFd); }
}
export function isOutputLimitError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error &&
    (error as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
}

function commandArgs(command: IsolatedCommand): string[] {
  if (command === 'test') return ['run', 'test'];
  if (command === 'build') return ['run', 'build'];
  if (command === 'typecheck') return ['run', 'typecheck'];
  throw new Error('Unsupported isolated project command.');
}

export async function runIsolatedProjectCommand(request: IsolatedExecutionRequest): Promise<IsolatedExecutionResult> {
  if (!request || !['test', 'build', 'typecheck'].includes(request.command)) throw new Error('Only allowlisted project commands can run.');
  if (process.platform !== 'linux') throw new Error(getIsolationUnavailableReason(process.platform) || 'Isolation unavailable.');
  const bwrap = process.env.TAGAI_BWRAP_PATH || '/usr/bin/bwrap';
  if (!fs.existsSync(bwrap)) throw new Error(getIsolationUnavailableReason('linux', null) || 'Isolation unavailable.');
  const rootGuard = assertWriteRoot(request.projectPath);
  if ('status' in rootGuard) throw new Error(rootGuard.error);
  const projectRoot = fs.realpathSync.native(rootGuard.absolute);
  const projectStat = fs.lstatSync(projectRoot);
  if (!projectStat.isDirectory() || projectStat.isSymbolicLink()) throw new Error('Project root must be a regular directory.');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-isolated-'));
  const snapshotPath = path.join(tempRoot, 'workspace');
  const started = Date.now();
  try {
    const budget = createIsolatedProjectSnapshot(projectRoot, snapshotPath);
    const dependencyPath = path.join(projectRoot, 'node_modules');
    const dependencySnapshotPath = path.join(tempRoot, 'dependencies');
    let dependencyMount: string | null = null;
    if (fs.existsSync(dependencyPath)) {
      copyIsolatedDependencies(dependencyPath, dependencySnapshotPath, budget);
      dependencyMount = dependencySnapshotPath;
    }
    const runtimeExecutable = fs.realpathSync.native(process.execPath);
    const runtimeRoot = path.dirname(path.dirname(runtimeExecutable));
    const runtimeMountPath = runtimeRoot === '/usr' || runtimeRoot.startsWith('/usr/') ? runtimeRoot : '/tagai-runtime';
    const hostNpmPath = path.join(runtimeRoot, 'bin', 'npm');
    const npmPath = fs.existsSync(hostNpmPath) ? path.join(runtimeMountPath, 'bin', 'npm') : '/usr/bin/npm';
    const prlimitPath = '/usr/bin/prlimit';
    if (!fs.existsSync(npmPath === '/usr/bin/npm' ? npmPath : hostNpmPath) || !fs.existsSync(prlimitPath)) throw new Error('The isolated Node/npm runtime or Linux resource-limit utility is unavailable. No host fallback was attempted.');
    const sandboxArgs = [
      ...buildBubblewrapArgs(snapshotPath, dependencyMount, runtimeRoot),
      '--', '/bin/sh', '-c', 'cp -a /input/. /workspace/ && exec "$@"', 'tagai-sandbox-init',
      npmPath, ...commandArgs(request.command),
    ];
    const args = ['--as=8589934592', '--nproc=64', '--nofile=256', '--fsize=268435456', '--core=0', '--cpu=180', '--', bwrap, ...sandboxArgs];
    const timeoutMs = Math.max(1_000, Math.min(180_000, request.timeoutMs ?? 120_000));
    try {
      const result = await execFileAsync(prlimitPath, args, {
        cwd: tempRoot,
        env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' },
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        killSignal: 'SIGKILL',
        windowsHide: true,
        signal: request.signal,
      });
      const output = String(result.stdout || '') + String(result.stderr || '');
      return { success: true, command: request.command, exitCode: 0, output: output.slice(0, MAX_OUTPUT_BYTES), truncated: output.length > MAX_OUTPUT_BYTES, durationMs: Date.now() - started, backend: 'linux-bubblewrap' };
    } catch (error: any) {
      const output = String(error?.stdout || '') + String(error?.stderr || '');
      if (error?.code === 'ENOENT') throw new Error('The Linux isolation runtime could not be started. No host fallback was attempted.');
      if (isOutputLimitError(error)) {
        return { success: false, command: request.command, exitCode: null, output: output.slice(0, MAX_OUTPUT_BYTES), truncated: true, durationMs: Date.now() - started, backend: 'linux-bubblewrap' };
      }
      if (error?.killed || error?.signal === 'SIGKILL') throw new Error(`Isolated project command exceeded its ${timeoutMs} ms time limit or was terminated.`);
      return { success: false, command: request.command, exitCode: typeof error?.code === 'number' ? error.code : null, output: output.slice(0, MAX_OUTPUT_BYTES), truncated: output.length > MAX_OUTPUT_BYTES, durationMs: Date.now() - started, backend: 'linux-bubblewrap' };
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
