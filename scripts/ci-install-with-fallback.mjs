import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_REGISTRIES = Object.freeze([
  'https://registry.npmjs.org/',
  'https://registry.npmmirror.com/',
  'https://repo.huaweicloud.com/repository/npm/',
  'https://mirrors.cloud.tencent.com/npm/',
]);

export function normalizeRegistries(value = '') {
  const candidates = value
    ? value.split(/[;,\r\n]+/).map((item) => item.trim()).filter(Boolean)
    : [...DEFAULT_REGISTRIES];
  const normalized = [];
  for (const candidate of candidates) {
    let parsed;
    try { parsed = new URL(candidate); } catch { throw new Error(`Invalid npm registry URL: ${candidate}`); }
    if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error(`Registry must be an HTTP(S) URL without credentials, query, or fragment: ${candidate}`);
    }
    const url = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/`;
    if (!normalized.some((existing) => existing.toLowerCase() === url.toLowerCase())) normalized.push(url);
  }
  if (!normalized.length) throw new Error('No npm registries were configured.');
  return normalized;
}

function removePartialInstall(projectRoot) {
  const target = path.join(projectRoot, 'node_modules');
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isDirectory()) fs.unlinkSync(target);
    else fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function appendLog(logPath, text) {
  if (!logPath) return;
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, text, 'utf8');
}

function runNpm(command, args, cwd, timeoutMs = 300000) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError = null;
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' },
    });
    const maxOutput = 32 * 1024 * 1024;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { if (stdout.length < maxOutput) stdout += chunk; });
    child.stderr.on('data', (chunk) => { if (stderr.length < maxOutput) stderr += chunk; });
    child.on('error', (error) => { spawnError = error; });

    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.on('error', () => {});
        child.kill('SIGKILL');
      } else if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      } else {
        child.kill('SIGKILL');
      }
    }, timeoutMs);

    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr, error: spawnError, timedOut });
    });
  });
}

export async function installWithFallback({
  projectRoot = process.cwd(),
  registries = normalizeRegistries(process.env.TAGAI_NPM_REGISTRIES ?? ''),
  npmCommand = 'npm',
  run = runNpm,
  logPath = path.join(projectRoot, '.tagai-ci-install.log'),
} = {}) {
  const root = path.resolve(projectRoot);
  for (const required of ['package.json', 'package-lock.json']) {
    if (!fs.existsSync(path.join(root, required))) throw new Error(`Cannot install dependencies: ${required} is missing from ${root}`);
  }
  if (!Array.isArray(registries) || registries.length === 0) throw new Error('At least one npm registry is required.');
  fs.writeFileSync(logPath, `TagAI CI dependency installation\nProject: ${root}\nNode: ${process.version}\nRegistries: ${registries.join(', ')}\n\n`, 'utf8');

  const failures = [];
  for (const registry of registries) {
    removePartialInstall(root);
    const args = [
      'ci', '--include=dev', '--no-audit', '--no-fund', '--prefer-online',
      '--fetch-retries=0', '--fetch-timeout=60000', '--replace-registry-host=always',
      `--registry=${registry}`,
    ];
    const header = `\n===== npm ci via ${registry} =====\n`;
    process.stdout.write(header);
    appendLog(logPath, header);
    const result = await run(npmCommand, args, root, 300000);
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    process.stdout.write(output);
    appendLog(logPath, output);
    if (result.status === 0 && !result.error && !result.timedOut) {
      const success = `\nSUCCESS: npm ci completed using ${registry}\n`;
      process.stdout.write(success);
      appendLog(logPath, success);
      return { ok: true, registry, failures, logPath };
    }
    const reason = result.error?.message ?? (result.timedOut ? `registry attempt exceeded 5 minutes${result.signal ? ` (${result.signal})` : ''}` : result.signal ? `terminated by ${result.signal}` : `npm exit ${result.status}`);
    failures.push({ registry, reason, status: result.status ?? null });
    const failure = `\nFAILED: ${registry}: ${reason}\n`;
    process.stderr.write(failure);
    appendLog(logPath, failure);
  }

  removePartialInstall(root);
  const summary = `\nAll npm registries failed. No partial node_modules directory was retained.\n${failures.map((failure) => `- ${failure.registry}: ${failure.reason}`).join('\n')}\n`;
  process.stderr.write(summary);
  appendLog(logPath, summary);
  return { ok: false, failures, logPath };
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    const registries = normalizeRegistries(process.env.TAGAI_NPM_REGISTRIES ?? '');
    const result = await installWithFallback({ registries });
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(`Dependency installation setup failed: ${error.message}`);
    process.exitCode = 2;
  }
}
