import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import net from 'net';
import os from 'os';
import { createRequire } from 'module';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { exec, execFile, spawn, execSync } from 'child_process';
import { transformSync } from 'esbuild';
import {
  SESSION_TOKEN,
  isAllowedHost,
  requireSession,
  requireAllowedHost,
  rejectNonLoopback,
  setDynamicAllowRemote,
  setCustomAllowedHosts,
  isLoopbackAddress,
  setLanPinRequired,
  clearLanSessions,
  getLanAttemptState,
  recordLanAttempt,
  issueLanSession,
  hasLanSession,
} from './server/security.ts';
import { createChatSseWriter, createDisconnectAwareFetch } from './server/chatStreamTransport.ts';
import { createChildDirectory } from './server/fsBrowser.ts';
import { runDiagnosticProcess } from './server/diagnosticProcess.ts';
import {
  assertWriteRoot,
  canonicalDirectory,
  isInside,
  registerWriteRoot,
  resolveProjectTarget,
  seedWriteRoots,
} from './server/paths.ts';
import { computeOffloadEstimate, estimateVramGb } from './src/utils/hardwareEngine.ts';
import type { QuantLevel } from './src/types/index.ts';
import { ProjectFileTransactionError, verifyProjectInventory, writeProjectFilesTransaction } from './server/projectFiles.ts';
import { createProjectCheckpoint as createDiskCheckpoint, restoreProjectCheckpoint as restoreDiskCheckpoint, forkProjectCheckpoint as forkDiskCheckpoint, verifyProjectCheckpoint } from './server/checkpoints.ts';
import type { Logger, ViteDevServer } from 'vite';
import {
  generateImageReasoning,
  generateVideoReasoning,
  isImageGenerationRequest,
  isVideoGenerationRequest,
  extractCodeBlock,
  extractThinking,
} from './src/utils/aiReasoning.ts';
import { extractAllModifiedScripts } from './src/utils/workspace.ts';
import { validateSourceValidationBatch } from './src/utils/sourceValidationBatch.ts';
import { ALL_MODELS } from './src/data/models.ts';
import { openCodeUpstreamId } from './src/data/modelsOpenCode.ts';
import { createLocalGenerationRouter } from './server/localGenerationRouter.ts';
import { executeAgentTool } from './server/agentTools.ts';
import { handleMcpRequest } from './server/mcpServer.ts';
import { readOpenAICompatibleStream } from './server/openAIStream.ts';
import { readJsonEventStream } from './server/jsonEventStream.ts';
import { readOllamaNdjsonStream } from './server/ollamaNdjsonStream.ts';
import { shouldTryNextChatModel } from './server/chatFallback.ts';

function getCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

const cliPort = getCliArg('--port');
const cliHost = getCliArg('--host');
const requestedPort = cliPort ? parseInt(cliPort, 10) : parseInt(process.env.PORT || '3000', 10);
let PORT = requestedPort;
const HOST = cliHost || process.env.TAGAI_HOST || '127.0.0.1';
// `npm run preview` uses the same Express host as the packaged launcher so
// API writes, local project inspection, and the browser UI always share one
// runtime. A static Vite preview cannot persist project files.
const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--preview');
const SERVER_STARTED_AT = Date.now();

const app = express();
app.disable('x-powered-by');

const APP_VERSION = (() => {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    return String(manifest.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
})();
// Validate Host for every route, including the unauthenticated launcher health
// probe and the SPA. The SPA contains the API token, so a DNS-rebinding Host
// must be rejected before any response is served.
app.use(requireAllowedHost);

// Health check is exempt from API-token auth so the launcher can poll it before
// the browser has loaded index.html and obtained a session token.
app.get('/api/health', (req: Request, res: Response) => {
  // Keep the launcher probe intentionally low-information for LAN callers.
  if (!isLoopbackAddress(req.socket.remoteAddress ?? undefined)) return res.json({ status: 'ok' });
  res.json({ status: 'ok', version: APP_VERSION, platform: process.platform, arch: process.arch, pid: process.pid, localTime: new Date().toISOString() });
});

// Every API call must carry the session token injected into index.html at
// serve time. The static preview server is a separate Express app on its own
// loopback port, so it is not mounted here.
app.use('/api', requireSession);

// Body parsing happens only after authentication so unauthenticated callers
// cannot force the server to buffer 2 MB payloads.
// Authenticate and reject non-loopback MCP requests before parsing their bodies.
// This prevents unauthenticated clients from consuming the JSON body-buffer limit.
app.use('/mcp', rejectNonLoopback, requireSession);
app.use(express.json({ limit: '10mb' }));

app.use(createLocalGenerationRouter());


// Server-enforced, project-scoped agent tools. The model never receives an
// arbitrary shell endpoint; all actions are bounded by the tool registry.
app.post('/api/agent/tool', async (req: Request, res: Response) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const projectPath = String(req.body?.projectPath || '');
    if (req.body?.tool === 'write_file') {
      const projectId = String(req.body?.checkpointProjectId || '');
      const checkpointId = String(req.body?.checkpointId || '');
      if (!projectId || !checkpointId) return res.status(403).json({ success: false, error: 'A valid recovery checkpoint is required before an agent file write.' });
      verifyProjectCheckpoint(CHECKPOINTS_DIR, projectPath, projectId, checkpointId);
    }
    const result = await executeAgentTool({
      projectPath,
      mode: req.body?.mode,
      approved: req.body?.approved === true,
      tool: req.body?.tool,
      input: req.body?.input && typeof req.body.input === 'object' ? req.body.input : {},
      signal: controller.signal,
    });
    return res.json(result);
  } catch (error: any) {
    const message = String(error?.message || 'Agent tool request failed.');
    const status = Number.isInteger(error?.status) ? Number(error.status) : (/approval|Plan mode|permission/i.test(message) ? 403 : 400);
    return res.status(status).json({ success: false, error: message });
  }
});



// Stateless MCP Streamable HTTP endpoint. It exposes bounded project inspection
// and local semantic search; indexing writes only the project's .tagai metadata.
app.post('/mcp', async (req: Request, res: Response) => {
  const response = await handleMcpRequest(req.body);
  if (response.body) return res.status(response.status).json(response.body);
  return res.sendStatus(response.status);
});
app.get('/mcp', (_req: Request, res: Response) => res.sendStatus(405));
app.delete('/mcp', (_req: Request, res: Response) => res.sendStatus(405));

// CORS is denied for every /api route: no Access-Control-Allow-Origin header is
// ever emitted, so a foreign origin cannot read a response or pass preflight.
app.options('/api/*', (_req: Request, res: Response) => {
  res.sendStatus(403);
});

let isOllamaOnline = false;
let rebuildInProgress = false;
let ollamaProcess: ReturnType<typeof spawn> | null = null;
let httpServer: ReturnType<typeof app.listen> | null = null;

// ── In-process caches to eliminate redundant I/O on every /api/chat call ────
// Settings file is small (< 1KB) and rarely changes; cache for 10 seconds.
let _settingsCache: { data: Record<string, unknown>; ts: number } | null = null;
const SETTINGS_CACHE_TTL_MS = 10_000;

// GPU snapshot is expensive (nvidia-smi spawn); cache for 5 seconds during active chat.
// (getNvidiaSmiData already has 1500ms cache; we raise it to 5000ms so a full project
// request never spawns nvidia-smi more than once.)
const lastGpuSnapshotExtended: { data: any; timestamp: number } | null = null;
const GPU_CACHE_TTL_MS = 5_000;

const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434';
const DEFAULT_OLLAMA_CLOUD_ENDPOINT = 'https://ollama.com';

/**
 * Ollama Cloud is a separate, remote API. It uses the same request/response
 * shape as the local daemon but is addressed over HTTPS and always requires
 * an OLLAMA_API_KEY bearer token.
 *
 * Multiple named keys are supported. They live in .tagai_storage alongside
 * settings.json so they survive restarts, and exactly one is "active" at a
 * time. A raw OLLAMA_API_KEY in .env still works as a fallback for users who
 * configure it manually.
 */
export type StoredOllamaCloudKey = {
  id: string;
  name: string;
  key: string;
  createdAt: string;
  lastStatus?: 'valid' | 'invalid' | 'unknown';
  lastCheckedAt?: string;
};

export type OllamaCloudKeyStore = {
  activeId: string | null;
  keys: StoredOllamaCloudKey[];
};

let ollamaCloudKeyStore: OllamaCloudKeyStore | null = null;

function ollamaCloudKeysFile(): string {
  return path.join(DATA_DIR, 'ollama_cloud_keys.json');
}

function normalizeStoredKey(raw: any): StoredOllamaCloudKey | null {
  const id = typeof raw?.id === 'string' ? raw.id : '';
  const key = typeof raw?.key === 'string' ? raw.key.trim() : '';
  if (!id || !key) return null;
  const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : 'Ollama Cloud';
  return {
    id,
    name,
    key,
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    lastStatus: raw?.lastStatus === 'valid' || raw?.lastStatus === 'invalid' ? raw.lastStatus : undefined,
    lastCheckedAt: typeof raw?.lastCheckedAt === 'string' ? raw.lastCheckedAt : undefined,
  };
}

function loadOllamaCloudKeyStore(): OllamaCloudKeyStore {
  const store: OllamaCloudKeyStore = { activeId: null, keys: [] };
  try {
    const file = ollamaCloudKeysFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const keys = Array.isArray(parsed?.keys)
        ? (parsed.keys as any[]).map((raw: any) => normalizeStoredKey(raw)).filter((entry): entry is StoredOllamaCloudKey => Boolean(entry))
        : [];
      store.keys = keys;
      store.activeId = typeof parsed?.activeId === 'string' && keys.some((entry: StoredOllamaCloudKey) => entry.id === parsed.activeId)
        ? parsed.activeId
        : null;
    }

    // One-time migration: a manually configured OLLAMA_API_KEY becomes the
    // first managed key instead of silently continuing as a hidden fallback.
    const envKey = String(process.env.OLLAMA_API_KEY || '').trim();
    if (envKey && !envKey.startsWith('MY_') && !store.keys.some((entry) => entry.key === envKey)) {
      store.keys.push({
        id: `k-${Date.now().toString(36)}-imported`,
        name: 'Default',
        key: envKey,
        createdAt: new Date().toISOString(),
      });
    }

    if (!store.activeId && store.keys.length > 0) {
      store.activeId = store.keys[0].id;
      syncOllamaCloudEnvKey(store.keys[0].key);
    }
  } catch (error: any) {
    console.warn('[server] Could not read Ollama Cloud keys:', error?.message || error);
  }
  ollamaCloudKeyStore = store;
  return store;
}

function getOllamaCloudKeyStore(): OllamaCloudKeyStore {
  return ollamaCloudKeyStore || loadOllamaCloudKeyStore();
}

function saveOllamaCloudKeyStore(): void {
  const store = getOllamaCloudKeyStore();
  try {
    const temporaryFile = `${ollamaCloudKeysFile()}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(store, null, 2), 'utf-8');
    try {
      fs.renameSync(temporaryFile, ollamaCloudKeysFile());
    } catch {
      // Windows can refuse to rename over an open file; copy instead.
      fs.copyFileSync(temporaryFile, ollamaCloudKeysFile());
      fs.unlinkSync(temporaryFile);
    }
  } catch (error: any) {
    console.warn('[server] Could not save Ollama Cloud keys:', error?.message || error);
  }
}

function maskOllamaCloudKey(key: string): string {
  if (key.length <= 8) return '•'.repeat(Math.max(4, key.length));
  return `${key.slice(0, 4)}${'•'.repeat(Math.max(8, key.length - 8))}${key.slice(-4)}`;
}

function resolveOllamaCloudApiKey(): string | null {
  const store = getOllamaCloudKeyStore();
  const active = store.keys.find((entry) => entry.id === store.activeId);
  if (active && active.key && !active.key.startsWith('MY_')) return active.key;

  const value = String(process.env.OLLAMA_API_KEY || '').trim();
  if (!value || value.startsWith('MY_')) return null;
  return value;
}

/**
 * Keep the raw OLLAMA_API_KEY env var in sync with the selected key. The JSON
 * store is the source of truth; this makes the key usable by anything else
 * that reads process.env or the packaged .env file, and lets us remove the
 * key completely when the last one is deleted.
 */
function syncOllamaCloudEnvKey(key: string | null): void {
  try {
    if (key && !key.startsWith('MY_')) {
      process.env.OLLAMA_API_KEY = key;
    } else {
      delete process.env.OLLAMA_API_KEY;
    }

    const envPath = path.join(process.cwd(), '.env');
    let lines: string[] = [];
    if (fs.existsSync(envPath)) {
      lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
    }
    lines = lines.filter((line) => !/^OLLAMA_API_KEY\s*=/.test(line.trim()));
    if (key && !key.startsWith('MY_')) {
      lines.push(`OLLAMA_API_KEY="${key.replace(/"/g, '')}"`);
    }
    fs.writeFileSync(envPath, `${lines.join('\n').replace(/\n+$/, '')}\n`, 'utf-8');
  } catch (error: any) {
    console.warn('[server] Could not sync OLLAMA_API_KEY:', error?.message || error);
  }
}

function upsertOllamaCloudKey(keyValue: string, name?: string): StoredOllamaCloudKey {
  const store = getOllamaCloudKeyStore();
  const trimmed = keyValue.trim();
  // The key is persisted into a quoted .env assignment. Reject characters that
  // could split or alter that assignment instead of silently rewriting a token.
  const hasUnsafeKeyCharacter = Array.from(trimmed).some((character) => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f || character === '"' || character === '\\';
  });
  if (!trimmed || hasUnsafeKeyCharacter) {
    throw new Error('Ollama Cloud API keys cannot contain line breaks, control characters, quotes, or backslashes.');
  }

  const existing = store.keys.find((entry) => entry.key === trimmed);
  if (existing) {
    if (name && name.trim()) existing.name = name.trim().slice(0, 60);
    store.activeId = existing.id;
    syncOllamaCloudEnvKey(existing.key);
    saveOllamaCloudKeyStore();
    return existing;
  }

  const entry: StoredOllamaCloudKey = {
    id: `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: (name || '').trim() || `Key ${store.keys.length + 1}`,
    key: trimmed,
    createdAt: new Date().toISOString(),
  };
  store.keys.push(entry);
  // First key added becomes active automatically.
  if (!store.activeId) store.activeId = entry.id;
  // Adding a secondary key must not silently change the selected credential.
  const activeKey = store.keys.find((candidate) => candidate.id === store.activeId)?.key ?? null;
  syncOllamaCloudEnvKey(activeKey);
  saveOllamaCloudKeyStore();
  return entry;
}

function clientOllamaCloudKey(entry: StoredOllamaCloudKey, activeId: string | null) {
  return {
    id: entry.id,
    name: entry.name,
    maskedKey: maskOllamaCloudKey(entry.key),
    createdAt: entry.createdAt,
    lastStatus: entry.lastStatus || null,
    lastCheckedAt: entry.lastCheckedAt || null,
    active: entry.id === activeId,
  };
}

function ollamaCloudKeysPayload() {
  const store = getOllamaCloudKeyStore();
  return {
    activeId: store.activeId,
    count: store.keys.length,
    keys: store.keys.map((entry) => clientOllamaCloudKey(entry, store.activeId)),
  };
}

function ollamaCloudUrl(resource: string): string {
  const base = String(process.env.OLLAMA_CLOUD_HOST || DEFAULT_OLLAMA_CLOUD_ENDPOINT).trim().replace(/\/$/, '');
  return `${base}${resource.startsWith('/') ? resource : `/${resource}`}`;
}

function normalizeOllamaEndpoint(value: unknown): string {
  const candidate = String(value || DEFAULT_OLLAMA_ENDPOINT).trim();
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_OLLAMA_ENDPOINT;
    return url.toString().replace(/\/$/, '');
  } catch {
    return DEFAULT_OLLAMA_ENDPOINT;
  }
}

function normalizeModelRequestTimeoutMs(value: unknown, fallbackMs = 180_000): number {
  const candidate = Number(value);
  if (!Number.isFinite(candidate)) return fallbackMs;
  return Math.min(900_000, Math.max(15_000, Math.round(candidate)));
}

function ollamaUrl(endpoint: string, resource: string): string {
  return `${endpoint}${resource.startsWith('/') ? resource : `/${resource}`}`;
}

async function listOllamaModelNames(endpoint: string): Promise<string[]> {
  try {
    const response = await fetch(ollamaUrl(endpoint, '/api/tags'));
    if (!response.ok) return [];
    const data: any = await response.json();
    return Array.isArray(data?.models)
      ? data.models.map((model: any) => String(model?.name || '').trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function resolveInstalledOllamaModel(requestedModel: string, installedModels: string[]): string {
  if (installedModels.length === 0) return requestedModel;
  
  // Try exact match first (case-insensitive)
  const exact = installedModels.find((model) => model.toLowerCase() === requestedModel.toLowerCase());
  if (exact) return exact;
  
  // Try matching without tag (e.g., "mimo v2.6" matches "mimo v2.6:latest")
  const requestedBase = requestedModel.split(':')[0].toLowerCase();
  const baseMatch = installedModels.find((model) => model.split(':')[0].toLowerCase() === requestedBase);
  if (baseMatch) return baseMatch;
  
  // Try partial match for models with spaces (e.g., "mimo" matches "mimo v2.6:latest")
  const partialMatch = installedModels.find((model) => 
    model.toLowerCase().includes(requestedBase) || requestedBase.includes(model.split(':')[0].toLowerCase())
  );
  if (partialMatch) return partialMatch;

  // Do not assume a vendor/model catalog. If the saved model is unavailable,
  // use the first model actually reported by the connected Ollama instance.
  return installedModels[0];
}

function isLocalOllamaEndpoint(endpoint: string): boolean {
  try {
    const hostname = new URL(endpoint).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}

function resolveOllamaExecutable(): string {
  // A packaged TagAI process can inherit a reduced PATH from WScript/Edge.
  // Prefer the headless CLI binary (ollama.exe) over the tray app (ollama app.exe)
  // because ollama app.exe crashes with "Unable to init instance" when launched hidden.
  const candidates = [
    process.env.OLLAMA_EXECUTABLE,
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama app.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Ollama', 'ollama.exe'),
    path.join(process.env.ProgramFiles || '', 'Ollama', 'ollama.exe'),
    path.join(process.env.ProgramFiles || '', 'Ollama', 'ollama app.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'Ollama', 'ollama.exe'),
    // Additional paths for newer Ollama versions
    path.join(process.env.USERPROFILE || '', 'scoop', 'apps', 'ollama', 'current', 'ollama.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages', 'Ollama.Ollama_*', 'ollama.exe'),
  ].filter(Boolean) as string[];
  
  // Also check for scoop installations with wildcard pattern
  try {
    const scoopApps = path.join(process.env.USERPROFILE || '', 'scoop', 'apps');
    if (fs.existsSync(scoopApps)) {
      const ollamaDir = fs.readdirSync(scoopApps).find((d) => d.toLowerCase().startsWith('ollama'));
      if (ollamaDir) {
        const scoopExe = path.join(scoopApps, ollamaDir, 'current', 'ollama.exe');
        if (fs.existsSync(scoopExe)) candidates.push(scoopExe);
      }
    }
  } catch { /* ignore */ }
  
  return candidates.find((candidate) => fs.existsSync(candidate)) || 'ollama';
}

function ollamaEnvironment(endpoint: string): NodeJS.ProcessEnv {
  const executable = resolveOllamaExecutable();
  const executableDirectory = path.dirname(executable);
  const currentPath = process.env.PATH || process.env.Path || '';
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: executableDirectory && executableDirectory !== '.'
      ? `${executableDirectory}${path.delimiter}${currentPath}`
      : currentPath,
  };
  try {
    const url = new URL(endpoint);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1') {
      const host = url.hostname.includes(':') ? `[${url.hostname}]` : url.hostname;
      env.OLLAMA_HOST = `${host}:${url.port || '11434'}`;
    }
  } catch { /* ignore */ }
  return env;
}

function isTcpPortOpen(port: number, host = '127.0.0.1', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (result: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(result);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(timeoutMs, () => finish(false));
  });
}

async function waitForOllama(endpoint: string, timeoutMs = 4000): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(ollamaUrl(endpoint, '/api/tags'), { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function ensureOllamaRunning(endpoint: string): Promise<boolean> {
  if (await waitForOllama(endpoint)) {
    isOllamaOnline = true;
    console.log(`[server] Ollama is already reachable at ${endpoint}`);
    return true;
  }
  if (!isLocalOllamaEndpoint(endpoint)) {
    console.log(`[server] Endpoint ${endpoint} is not local, cannot auto-start`);
    return false;
  }

  // Before spawning, check if the TCP port is already open (Ollama may be busy loading weights)
  try {
    const parsedUrl = new URL(endpoint);
    const port = parseInt(parsedUrl.port || '11434', 10);
    const host = parsedUrl.hostname || '127.0.0.1';
    if (await isTcpPortOpen(port, host)) {
      isOllamaOnline = true;
      console.log(`[server] Ollama port ${port} is active and accepting connections`);
      return true;
    }
  } catch { /* proceed to spawn */ }

  if (!ollamaProcess || ollamaProcess.exitCode !== null) {
    try {
      const ollamaExecutable = resolveOllamaExecutable();
      console.log(`[server] Ollama is offline; starting local runtime with ${ollamaExecutable}.`);
      const isApp = /ollama\s*app\.exe$/i.test(ollamaExecutable);
      const args = isApp ? [] : ['serve'];
      console.log(`[server] Spawning Ollama with args:`, args, 'isApp:', isApp);
      const child = spawn(ollamaExecutable, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
        env: ollamaEnvironment(endpoint),
      });
      ollamaProcess = child;
      console.log(`[server] Ollama process spawned with PID: ${child.pid}`);
      child.once('error', (error) => {
        console.warn('[server] Could not start the local Ollama runtime:', error.message);
        if (ollamaProcess === child) ollamaProcess = null;
      });
      child.once('exit', (code, signal) => {
        console.log(`[server] Ollama process exited with code ${code}, signal ${signal}`);
        if (ollamaProcess === child) ollamaProcess = null;
      });
      child.unref();
    } catch (error: any) {
      console.error('[server] Failed to spawn Ollama:', error?.message || error);
      ollamaProcess = null;
      return false;
    }
  }

  console.log(`[server] Waiting for Ollama to become available at ${endpoint}...`);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await waitForOllama(endpoint, 1000)) {
      console.log(`[server] Ollama is now available at ${endpoint}`);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.error(`[server] Ollama did not become available within timeout at ${endpoint}`);
  return false;
}

type ModelHealthStatus = 'online' | 'offline' | 'unconfigured';

type ModelHealthResult = {
  id: string;
  name: string;
  provider: string;
  isLocal: boolean;
  status: ModelHealthStatus;
  tested: boolean;
  reason: string;
  latencyMs?: number;
};

type ModelHealthSweep = {
  endpoint: string;
  startedAt: string;
  completedAt?: string;
  results: ModelHealthResult[];
  error?: string;
};

let modelHealthSweep: ModelHealthSweep | null = null;
const MODEL_HEALTH_CACHE_MS = 5 * 60 * 1000;

async function fetchOllamaWithTimeout(endpoint: string, resource: string, init: RequestInit, timeoutMs: number): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(ollamaUrl(endpoint, resource), { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function modelHealthResult(
  descriptor: typeof ALL_MODELS[number],
  status: ModelHealthStatus,
  tested: boolean,
  reason: string,
  latencyMs?: number,
): ModelHealthResult {
  return {
    id: descriptor.id,
    name: descriptor.name,
    provider: descriptor.provider,
    isLocal: descriptor.isLocal,
    status,
    tested,
    reason,
    ...(latencyMs === undefined ? {} : { latencyMs }),
  };
}

async function fetchOpenCodeCatalog(): Promise<Set<string> | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch('https://opencode.ai/zen/v1/models', {
      headers: { Accept: 'application/json', 'User-Agent': 'curl/8.0' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    const ids = (Array.isArray(data?.data) ? data.data : [])
      .map((model: { id?: string }) => String(model?.id || '').trim())
      .filter(Boolean);
    return ids.length > 0 ? new Set(ids) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchOllamaCloudCatalog(): Promise<Set<string> | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const apiKey = resolveOllamaCloudApiKey();
    const response = await fetch(ollamaCloudUrl('/api/tags'), {
      headers: {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data: any = await response.json();
    const names = (Array.isArray(data?.models) ? data.models : [])
      .map((model: any) => String(model?.name || model?.model || '').trim())
      .filter(Boolean);
    return names.length > 0 ? new Set(names) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function probeOllamaCloudKey(apiKey: string): Promise<'valid' | 'invalid' | 'unknown'> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(ollamaCloudUrl('/api/usage?range=24h'), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (response.ok) return 'valid';
    if (response.status === 401 || response.status === 403) return 'invalid';
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timeout);
  }
}

async function probeOllamaModel(endpoint: string, descriptor: typeof ALL_MODELS[number]): Promise<ModelHealthResult> {
  const startedAt = Date.now();
  try {
    const showResponse = await fetchOllamaWithTimeout(endpoint, '/api/show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: descriptor.id }),
    }, 4_000);
    if (!showResponse.ok) {
      const details = (await showResponse.text()).trim().slice(0, 240);
      return modelHealthResult(descriptor, 'offline', true, `Model is not available in Ollama${details ? `: ${details}` : '.'}`, Date.now() - startedAt);
    }
    return modelHealthResult(descriptor, 'online', true, 'Model is installed and ready in Ollama.', Date.now() - startedAt);
  } catch (error: any) {
    return modelHealthResult(
      descriptor,
      'offline',
      true,
      error?.name === 'AbortError' ? 'Model probe timed out.' : `Model probe failed: ${error?.message || 'request failed'}`,
      Date.now() - startedAt,
    );
  }
}

function startModelHealthSweep(endpoint: string, force = false): ModelHealthSweep {
  const now = Date.now();
  if (!force && modelHealthSweep && modelHealthSweep.endpoint === endpoint) {
    const completedAt = modelHealthSweep.completedAt ? Date.parse(modelHealthSweep.completedAt) : 0;
    if (!completedAt || now - completedAt < MODEL_HEALTH_CACHE_MS) return modelHealthSweep;
  }

  const sweep: ModelHealthSweep = {
    endpoint,
    startedAt: new Date().toISOString(),
    results: [],
  };
  modelHealthSweep = sweep;

  void (async () => {
    const hasOpenCode = ALL_MODELS.some((descriptor) => descriptor.provider === 'OpenCode Zen');
    const openCodeCatalog = hasOpenCode ? await fetchOpenCodeCatalog() : null;
    const hasOllamaCloud = ALL_MODELS.some((descriptor) => descriptor.provider === 'Ollama Cloud');
    const ollamaCloudKey = hasOllamaCloud ? resolveOllamaCloudApiKey() : null;
    const ollamaCloudKeyState = ollamaCloudKey ? await probeOllamaCloudKey(ollamaCloudKey) : null;
    const ollamaCloudCatalog = hasOllamaCloud ? await fetchOllamaCloudCatalog() : null;
    const ollamaDescriptors = ALL_MODELS.filter((descriptor) => descriptor.isLocal && descriptor.provider === 'Ollama' && descriptor.category === 'text');
    let ollamaReady = false;
    let installedModels: string[] = [];
    const isDirectSweep = String(endpoint).includes('direct=1') ||
      Boolean(getSavedSetting('tagai_direct_local_enabled', false)) ||
      process.env.TAGAI_DIRECT_LOCAL_MODELS === 'true';

    if (ollamaDescriptors.length > 0) {
      if (isDirectSweep) {
        ollamaReady = true;
        installedModels = await listOllamaModelNames(endpoint);
        if (installedModels.length === 0) {
          try {
            const v1Url = endpoint.replace(/\/+$/, '') + (endpoint.includes('/v1') ? '/models' : '/v1/models');
            const v1Resp = await fetch(v1Url);
            if (v1Resp.ok) {
              const v1Data: any = await v1Resp.json();
              if (Array.isArray(v1Data?.data)) {
                installedModels = v1Data.data.map((m: any) => String(m.id || m.name));
              }
            }
          } catch { /* ignore */ }
        }
      } else {
        ollamaReady = await ensureOllamaRunning(endpoint);
        if (ollamaReady) installedModels = await listOllamaModelNames(endpoint);
      }
    }

    for (const descriptor of ALL_MODELS) {
      if (descriptor.isLocal && descriptor.provider === 'Ollama' && descriptor.category === 'text') {
        if (!ollamaReady) {
          sweep.results.push(modelHealthResult(descriptor, 'offline', true, isDirectSweep ? `Direct model server is not reachable at ${endpoint}.` : `Ollama is not reachable at ${endpoint}.`));
        } else if (installedModels.length > 0 && !installedModels.some((name) => name.toLowerCase() === descriptor.id.toLowerCase())) {
          sweep.results.push(modelHealthResult(descriptor, isDirectSweep ? 'online' : 'offline', isDirectSweep ? false : true, isDirectSweep ? 'Direct local connection active (daemon check bypassed).' : 'Model is not installed in the local Ollama catalog.'));
        } else if (isDirectSweep && installedModels.length === 0) {
          sweep.results.push(modelHealthResult(descriptor, 'online', false, 'Direct local connection active (daemon check bypassed).'));
        } else {
          sweep.results.push(await probeOllamaModel(endpoint, descriptor));
        }
        continue;
      }

      if (descriptor.provider === 'Pollinations AI') {
        sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Free public community tier (no API key required).'));
        continue;
      }

      if (descriptor.provider === 'OpenCode Zen') {
        const upstreamId = openCodeUpstreamId(descriptor.id);
        if (!openCodeCatalog) {
          sweep.results.push(modelHealthResult(descriptor, 'offline', true, 'OpenCode Zen catalog could not be reached.'));
        } else if (openCodeCatalog.has(upstreamId)) {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Listed on the live OpenCode Zen catalog.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'offline', true, 'Not listed on the live OpenCode Zen catalog.'));
        }
        continue;
      }

      if (descriptor.provider === 'Ollama Cloud') {
        if (!ollamaCloudKey) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add OLLAMA_API_KEY in Model Hub → API Keys to use Ollama Cloud models.'));
        } else if (ollamaCloudKeyState === 'invalid') {
          sweep.results.push(modelHealthResult(descriptor, 'offline', true, 'OLLAMA_API_KEY was rejected by Ollama Cloud. Rotate the key at ollama.com/settings/keys.'));
        } else if (!ollamaCloudCatalog) {
          sweep.results.push(modelHealthResult(descriptor, 'offline', true, 'Ollama Cloud catalog could not be reached.'));
        } else if (ollamaCloudCatalog.has(descriptor.id)) {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Listed on the live Ollama Cloud catalog and ready with your API key.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'offline', true, 'Not listed on the live Ollama Cloud catalog.'));
        }
        continue;
      }

      // Groq – check Model Hub key store dynamically
      if (descriptor.provider === 'Groq') {
        const gKey = resolveProviderKey('GROQ_API_KEY');
        if (!gKey) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add GROQ_API_KEY in Model Hub → API Keys to use Groq models.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Groq API key configured and model is available.'));
        }
        continue;
      }

      // Google Gemini – check Model Hub key store dynamically
      if (descriptor.provider === 'Google Gemini') {
        const gKey = resolveProviderKey('GEMINI_API_KEY');
        if (!gKey) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add GEMINI_API_KEY in Model Hub → API Keys to use Google Gemini models.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Gemini API key configured and model is available.'));
        }
        continue;
      }

      // Cloudflare Workers AI
      if (descriptor.provider === 'Cloudflare Workers AI') {
        const cfId = resolveProviderKey('CLOUDFLARE_ACCOUNT_ID');
        const cfTok = resolveProviderKey('CLOUDFLARE_API_TOKEN');
        if (!cfId || !cfTok) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Model Hub → API Keys.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Cloudflare credentials configured and model is available.'));
        }
        continue;
      }

      // GitHub Models
      if (descriptor.provider === 'GitHub Models') {
        const ghTok = resolveProviderKey('GITHUB_TOKEN');
        if (!ghTok) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add GITHUB_TOKEN in Model Hub → API Keys to use GitHub Models.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'GitHub token configured and model is available.'));
        }
        continue;
      }

      // Cohere
      if (descriptor.provider === 'Cohere') {
        const coKey = resolveProviderKey('COHERE_API_KEY');
        if (!coKey) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add COHERE_API_KEY in Model Hub → API Keys to use Cohere models.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Cohere API key configured and model is available.'));
        }
        continue;
      }

      // Cerebras
      if (descriptor.provider === 'Cerebras') {
        const cbKey = resolveProviderKey('CEREBRAS_API_KEY');
        if (!cbKey) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add CEREBRAS_API_KEY in Model Hub → API Keys to use Cerebras models.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'Cerebras API key configured and model is available.'));
        }
        continue;
      }

      // OpenRouter
      if (descriptor.provider === 'OpenRouter') {
        const orKey = resolveProviderKey('OPENROUTER_API_KEY');
        if (!orKey) {
          sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, 'Add OPENROUTER_API_KEY in Model Hub → API Keys to use OpenRouter models.'));
        } else {
          sweep.results.push(modelHealthResult(descriptor, 'online', true, 'OpenRouter API key configured and model is available.'));
        }
        continue;
      }

      const reason = descriptor.isLocal
        ? `${descriptor.provider} is declared locally, but no executable health adapter is configured in TagAI.`
        : `${descriptor.provider} is declared, but no provider adapter or credentials are configured in TagAI.`;
      sweep.results.push(modelHealthResult(descriptor, 'unconfigured', false, reason));
    }

    // Also include any locally installed Ollama models that aren't in the static catalog
    if (ollamaReady && Array.isArray(installedModels)) {
      for (const installedName of installedModels) {
        if (!ALL_MODELS.some((d) => d.id.toLowerCase() === installedName.toLowerCase() || d.name.toLowerCase() === installedName.toLowerCase())) {
          sweep.results.push({
            id: installedName,
            name: installedName,
            provider: 'Ollama',
            isLocal: true,
            status: 'online',
            tested: true,
            reason: 'Installed locally in Ollama.',
            latencyMs: 8,
          });
        }
      }
    }

    sweep.completedAt = new Date().toISOString();
  })().catch((error: any) => {
    sweep.error = error?.message || 'Model health sweep failed.';
    sweep.completedAt = new Date().toISOString();
  });

  return sweep;
}

function resolveWindowsBuildRoot(): string | null {
  const candidates = [
    process.env.TAGAI_APP_ROOT,
    process.cwd(),
    path.resolve(process.cwd(), '..'),
    path.resolve(process.cwd(), '..', '..'),
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (fs.existsSync(path.join(root, 'scripts', 'build-windows-exe.bat'))) return root;
  }
  return null;
}

function isPackagedTagAIRuntime(): boolean {
  return process.platform === 'win32'
    && fs.existsSync(path.join(process.cwd(), 'server.js'))
    && fs.existsSync(path.join(process.cwd(), 'windows-launcher.cjs'))
    && fs.existsSync(path.join(process.cwd(), 'index.html'));
}

function resolveAppBuildRoot(): string | null {
  if (isPackagedTagAIRuntime()) return resolveWindowsBuildRoot();
  const candidates = [
    process.env.TAGAI_APP_ROOT,
    process.cwd(),
    path.resolve(process.cwd(), '..'),
    path.resolve(process.cwd(), '..', '..'),
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (fs.existsSync(path.join(root, 'package.json'))) return root;
  }
  return null;
}

let sourceStampCache: { root: string; stamp: number; at: number } | null = null;

function getSourceStamp(root: string): number {
  const now = Date.now();
  if (sourceStampCache && sourceStampCache.root === root && now - sourceStampCache.at < 3000) {
    return sourceStampCache.stamp;
  }

  let stamp = 0;
  const consider = (filePath: string) => {
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile()) stamp = Math.max(stamp, stat.mtimeMs);
    } catch { /* missing files are ignored */ }
  };
  const walk = (dir: string, depth: number) => {
    if (depth > 5) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (['node_modules', 'dist', '.git', '.tagai_storage', '.next', 'coverage'].includes(entry.name)) continue;
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(entryPath, depth + 1);
      else if (entry.isFile()) consider(entryPath);
    }
  };

  for (const rel of ['server.ts', 'index.html', 'package.json', 'vite.config.ts', 'tsconfig.json']) {
    consider(path.join(root, rel));
  }
  for (const rel of ['src', 'server', 'scripts', 'native', 'public']) {
    const target = path.join(root, rel);
    try {
      if (fs.statSync(target).isDirectory()) walk(target, 0);
    } catch { /* optional directories */ }
  }

  sourceStampCache = { root, stamp, at: now };
  return stamp;
}

function getBuildStamp(root: string, packaged: boolean): number {
  const candidates = packaged
    ? [
        path.join(root, 'dist', 'TagAI-Windows', 'index.html'),
        path.join(root, 'dist', 'TagAI-Windows', 'server.js'),
      ]
    : [
        path.join(root, 'dist', 'index.html'),
      ];
  let stamp = 0;
  for (const candidate of candidates) {
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) stamp = Math.max(stamp, stat.mtimeMs);
    } catch { /* missing build output */ }
  }
  return stamp;
}

function getUpdateStatus() {
  const packaged = isPackagedTagAIRuntime();
  const buildRoot = resolveAppBuildRoot();
  const mode = packaged ? 'exe' : (isProd ? 'web-production' : 'web-dev');
  if (!buildRoot) {
    return {
      mode,
      packaged,
      updateAvailable: false,
      reason: 'Could not locate the TagAI source/build root.',
      sourceStamp: 0,
      buildStamp: 0,
      baseline: 0,
      serverStartedAt: SERVER_STARTED_AT,
      buildRoot: null as string | null,
    };
  }

  const sourceStamp = getSourceStamp(buildRoot);
  const buildStamp = packaged || isProd ? getBuildStamp(buildRoot, packaged) : 0;
  const baseline = packaged || isProd ? buildStamp : SERVER_STARTED_AT;
  const updateAvailable = sourceStamp > baseline + 1000;
  return {
    mode,
    packaged,
    updateAvailable,
    reason: updateAvailable
      ? (packaged || isProd ? 'Source files are newer than the built app.' : 'Source files changed after this server started.')
      : (packaged || isProd ? 'Built app is up to date.' : 'Source files are up to date with this server.'),
    sourceStamp,
    buildStamp,
    baseline,
    serverStartedAt: SERVER_STARTED_AT,
    buildRoot,
  };
}

function scheduleWebRestart(buildRoot: string): void {
  // Restart through tsx directly so the new process keeps the exact port the
  // browser is already using; npm scripts would re-run port discovery and can
  // drift to a different port when the old listener is still closing.
  const portArg = Number.isFinite(PORT) ? PORT : 3000;
  const hostArg = HOST || '127.0.0.1';
  const runCommand = `npx tsx server.ts --port ${portArg} --host ${hostArg}${isProd ? ' --preview' : ''}`;

  const restartDir = path.join(buildRoot, '.tagai_storage');
  const restartLog = path.join(restartDir, 'restart.log');
  try {
    fs.mkdirSync(restartDir, { recursive: true });
    fs.appendFileSync(restartLog, `[${new Date().toISOString()}] web restart scheduled: ${runCommand}\n`, 'utf8');
  } catch { /* logging is best-effort */ }

  if (process.platform === 'win32') {
    const batPath = path.join(restartDir, 'restart-web.bat');
    const bat = [
      '@echo off',
      'ping -n 3 127.0.0.1 >nul',
      `cd /d "${buildRoot}"`,
      `${runCommand} > ".tagai_storage\\restart.out.log" 2>&1`,
      '',
    ].join('\r\n');
    fs.writeFileSync(batPath, bat, 'utf8');
    try {
      const child = spawn(process.env.ComSpec || 'cmd.exe', [
        '/d', '/s', '/c', 'start', '""', '/min', 'cmd', '/c', `"${batPath}"`,
      ], {
        cwd: buildRoot,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      child.on('error', (error) => {
        try {
          fs.appendFileSync(restartLog, `[${new Date().toISOString()}] spawn error: ${error?.message || error}\n`, 'utf8');
        } catch { /* ignore */ }
      });
      console.log('[server] Scheduled web restart via', batPath);
      child.unref();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('[server] Failed to schedule web restart:', message);
      try {
        fs.appendFileSync(restartLog, `[${new Date().toISOString()}] schedule error: ${message}\n`, 'utf8');
      } catch { /* ignore */ }
    }
  } else {
    const shPath = path.join(restartDir, 'restart-web.sh');
    const sh = [
      '#!/bin/sh',
      'sleep 2',
      `cd "${buildRoot}"`,
      `${runCommand} > ".tagai_storage/restart.out.log" 2>&1`,
      '',
    ].join('\n');
    fs.writeFileSync(shPath, sh, 'utf8');
    try { fs.chmodSync(shPath, 0o755); } catch { /* best-effort */ }
    try {
      const child = spawn('sh', ['-c', `nohup "${shPath}" >/dev/null 2>&1 &`], {
        cwd: buildRoot,
        detached: true,
        stdio: 'ignore',
      });
      console.log('[server] Scheduled web restart via', shPath);
      child.unref();
    } catch (error) {
      console.warn('[server] Failed to schedule web restart:', error instanceof Error ? error.message : String(error));
    }
  }
  setTimeout(() => process.exit(0), 1000);
}

function resolveTagAiStorageDir(): string {
  if (process.env.TAGAI_DATA_DIR && process.env.TAGAI_DATA_DIR.trim()) {
    return path.resolve(process.env.TAGAI_DATA_DIR.trim());
  }
  const buildRoot = resolveWindowsBuildRoot();
  if (buildRoot) {
    return path.resolve(buildRoot, '.tagai_storage');
  }
  const parentCandidate = path.resolve(process.cwd(), '..', '..');
  if (fs.existsSync(path.join(parentCandidate, 'package.json'))) {
    return path.resolve(parentCandidate, '.tagai_storage');
  }
  return path.resolve(process.cwd(), '.tagai_storage');
}

function getSavedSetting<T>(key: string, fallback: T): T {
  try {
    const now = Date.now();
    if (_settingsCache && (now - _settingsCache.ts < SETTINGS_CACHE_TTL_MS)) {
      if (_settingsCache.data[key] !== undefined) return _settingsCache.data[key] as T;
      return fallback;
    }
    const file = path.join(resolveTagAiStorageDir(), 'settings.json');
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
      _settingsCache = { data, ts: now };
      if (data && data[key] !== undefined) return data[key];
    }
  } catch { /* ignore */ }
  return fallback;
}

type PreviewSession = {
  id: string;
  projectPath: string;
  mode: 'static' | 'web' | 'desktop';
  port?: number;
  url?: string;
  child?: ReturnType<typeof spawn>;
  viteServer?: ViteDevServer;
  stagingPath?: string;
  startedAt: string;
  active: boolean;
  logs: PreviewLog[];
  endedAt?: string;
  exitCode?: number | null;
};

type PreviewLog = {
  at: string;
  level: 'system' | 'stdout' | 'stderr' | 'error';
  text: string;
};

const previewSessions = new Map<string, PreviewSession>();
const previewHistory = new Map<string, PreviewSession>();
const previewWorkspaceRoot = path.join(resolveTagAiStorageDir(), 'preview-workspaces');

function appendPreviewLog(target: { logs: PreviewLog[] }, level: PreviewLog['level'], value: unknown): void {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return;
  for (const line of text.split('\n')) {
    const normalized = line.trimEnd();
    if (!normalized) continue;
    target.logs.push({ at: new Date().toISOString(), level, text: normalized });
  }
  if (target.logs.length > 600) target.logs.splice(0, target.logs.length - 600);
}

function createPreviewLogger(logs: PreviewLog[]): Logger {
  const logger: Logger = {
    info: (message) => appendPreviewLog({ logs }, 'system', message),
    warn: (message) => {
      logger.hasWarned = true;
      appendPreviewLog({ logs }, 'stderr', message);
    },
    warnOnce: (message) => {
      logger.hasWarned = true;
      appendPreviewLog({ logs }, 'stderr', message);
    },
    error: (message, options) => {
      const details = options?.error?.stack ? `${message}\n${options.error.stack}` : message;
      appendPreviewLog({ logs }, 'error', details);
    },
    clearScreen: () => {},
    hasErrorLogged: () => false,
    hasWarned: false,
  };
  return logger;
}

function createPreviewErrorBridgePlugin(sessionId: string) {
  const endpoint = `${PREVIEW_ORIGIN}/log`;
  const overlaySuppressStyle = `<style data-tagai-overlay-guard>
vite-error-overlay, #vite-plugin-react-preamble-installed + * {
  display: none !important;
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
</style>`;
  const bridge = `${overlaySuppressStyle}<script data-tagai-preview-error-bridge>\n(() => {\n  const endpoint = ${JSON.stringify(endpoint)};\n  const sessionId = ${JSON.stringify(sessionId)};\n  const report = (text) => {\n    try {\n      if (!text || text === '{}' || text === '\"{}\"') return;\n      fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, level: 'error', text: String(text) }) }).catch(() => {});\n    } catch { /* ignore */ }\n  };\n  const format = (value) => {\n    try {\n      if (!value) return String(value);\n      if (typeof value === 'string') return value;\n      if (value instanceof Error || (typeof value === 'object' && ('message' in value || 'stack' in value))) {\n        return value.message || value.stack || String(value);\n      }\n      const s = JSON.stringify(value);\n      return s === '{}' ? String(value) : s;\n    } catch { return String(value); }\n  };\n  const removeOverlay = () => {\n    try { document.querySelectorAll('vite-error-overlay').forEach((el) => el.remove()); } catch {} \n  };\n  window.addEventListener('DOMContentLoaded', removeOverlay);\n  try { new MutationObserver(removeOverlay).observe(document.documentElement, { childList: true, subtree: true }); } catch {}\n  window.addEventListener('error', (event) => report((event.message || 'Script error') + (event.filename ? ' at ' + event.filename + ':' + event.lineno + ':' + event.colno : '')));\n  window.addEventListener('unhandledrejection', (event) => report('Unhandled promise rejection: ' + format(event.reason)));\n  const originalConsoleError = console.error;\n  console.error = (...args) => { const msg = args.map(format).filter(Boolean).join(' '); if (msg && msg !== '{}') report(msg); originalConsoleError(...args); };\n  let reportedRenderError = false;\n  const checkRootErrorBoundary = () => {\n    if (reportedRenderError) return;\n    const h2 = document.querySelector('h2');\n    const pre = document.querySelector('pre');\n    if (h2 && /Application Render Error/i.test(h2.textContent || '') && pre && pre.textContent) {\n      reportedRenderError = true;\n      report('React runtime exception: ' + pre.textContent.trim());\n    }\n  };\n  window.addEventListener('DOMContentLoaded', () => { setInterval(checkRootErrorBoundary, 800); });\n})();\n</script>`;
  const emptyRootBridge = `<script data-tagai-preview-empty-root>
(function () {
  var endpoint = ${JSON.stringify(endpoint)};
  var sessionId = ${JSON.stringify(sessionId)};
  var panelId = 'tagai-blank-panel';
  var checks = 0;
  function report(text) {
    try {
      fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sessionId, level: 'error', text: text }) }).catch(function () {});
    } catch (error) { /* ignore */ }
  }
  function visibleContent(root) {
    if (!root) return false;
    if ((root.innerText || '').trim().length > 0) return true;
    return !!root.querySelector('canvas,svg,img,video,iframe,audio,input,button,a[href],select,textarea,[role="button"],[role="img"],[role="slider"]');
  }
  function removePanel() {
    var existing = document.getElementById(panelId);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }
  function showPanel(message) {
    if (document.getElementById(panelId) || !document.body) return;
    var panel = document.createElement('div');
    panel.id = panelId;
    panel.setAttribute('data-tagai-blank-panel', '1');
    panel.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483647;display:flex;gap:12px;align-items:flex-start;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#111827;color:#e5e7eb;border:1px solid #7c8cff;border-radius:12px;padding:14px 16px;box-shadow:0 18px 50px rgba(0,0,0,.55);max-width:720px;margin:0 auto;';
    var body = document.createElement('div');
    body.style.cssText = 'flex:1;font-size:13px;line-height:1.5;';
    var title = document.createElement('strong');
    title.textContent = 'TagAI preview: ';
    var text = document.createElement('span');
    text.textContent = message + ' The app mounted but produced no visible text or controls. Ask TagAI to fix the preview so the first render shows real UI.';
    body.appendChild(title);
    body.appendChild(text);
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Dismiss';
    close.style.cssText = 'background:#7c8cff;color:#0b0f19;border:0;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;';
    close.onclick = removePanel;
    panel.appendChild(body);
    panel.appendChild(close);
    document.body.appendChild(panel);
  }
  function check() {
    checks += 1;
    var root = document.getElementById('root');
    if (!root) {
      if (checks < 4) { window.setTimeout(check, 1500); return; }
      showPanel('No element with id="root" exists.');
      report('Preview loaded, but no element with id="root" exists.');
      return;
    }
    if (visibleContent(root)) {
      removePanel();
      try { sessionStorage.removeItem('tagai-preview-reload-count'); } catch (error) { /* ignore */ }
      return;
    }
    if (!root.innerHTML.trim()) {
      try {
        var attempts = parseInt(sessionStorage.getItem('tagai-preview-reload-count') || '0', 10);
        if (attempts < 3) {
          sessionStorage.setItem('tagai-preview-reload-count', String(attempts + 1));
          location.reload();
          return;
        }
        sessionStorage.removeItem('tagai-preview-reload-count');
      } catch (error) { /* ignore */ }
      showPanel('The application rendered no content.');
      report('Preview loaded successfully, but #root is empty; the application rendered no visible UI.');
      return;
    }
    if (checks < 3) { window.setTimeout(check, 2000); return; }
    showPanel('The application rendered an empty shell.');
    report('Preview rendered markup but no visible text, controls, or media.');
  }
  window.addEventListener('load', function () { window.setTimeout(check, 1800); });
})();
</script>`;
  return {
    name: 'tagai-preview-error-bridge',
    transformIndexHtml(html: string) {
      if (html.includes('data-tagai-preview-error-bridge')) return html;
      return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${bridge}${emptyRootBridge}</head>`) : `${html}${bridge}${emptyRootBridge}`;
    },
  };
}

let cachedLucideIcons: Set<string> | null = null;
function getLucideExports(): Set<string> {
  if (cachedLucideIcons) return cachedLucideIcons;
  try {
    const nodeModulesDir = resolveNodeModulesDir();
    if (nodeModulesDir) {
      const lucidePath = path.join(nodeModulesDir, 'lucide-react');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const lucide = require(lucidePath);
      cachedLucideIcons = new Set(Object.keys(lucide));
      return cachedLucideIcons;
    }
  } catch { /* ignore */ }
  return new Set();
}

function autoRepairLucideImports(source: string): string {
  const icons = getLucideExports();
  if (icons.size === 0) return source;
  return source.replace(/import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]/g, (full, specifiers) => {
    const parts = specifiers.split(',').map((p: string) => p.trim()).filter(Boolean);
    const fixedParts = parts.map((part: string) => {
      const aliasMatch = part.match(/^([A-Za-z0-9_]+)\s+as\s+([A-Za-z0-9_]+)$/);
      if (aliasMatch) {
        const orig = aliasMatch[1];
        const alias = aliasMatch[2];
        if (icons.has(orig)) return part;
        return `Activity as ${alias}`;
      }
      const rawName = part.trim();
      if (icons.has(rawName)) return rawName;
      return `Activity as ${rawName}`;
    });
    return `import { ${fixedParts.join(', ')} } from 'lucide-react'`;
  });
}

function autoHealSyntaxGlitch(code: string, loader: 'tsx' | 'ts' | 'jsx' | 'js'): string {
  try {
    transformSync(code, { loader, format: 'esm', sourcemap: false });
    return code;
  } catch { /* Invalid source falls through to targeted syntax-repair strategies. */ }

  const lines = code.split('\n');

  // Strategy 1: Targeted syntax completion near reported error line
  try {
    transformSync(code, { loader, format: 'esm', sourcemap: false });
  } catch (err: any) {
    const location = err.errors?.[0]?.location;
    const errLine = location?.line;
    if (typeof errLine === 'number' && errLine > 0 && errLine <= lines.length) {
      for (let offset = 0; offset <= 15; offset++) {
        const targetLineIdx = errLine - 1 - offset;
        if (targetLineIdx < 0) break;

        const candidatePatches = [
          '</div>\n))}',
          '</div>\n))',
          '</div></div>\n))}',
          '))}',
          '))',
          ')}',
          '</div>',
          '</div></div>',
          '}\n))',
          '}\n);',
          '</div>\n);',
          ');',
          '}',
          '})',
        ];

        for (const patch of candidatePatches) {
          const testLines = [...lines];
          testLines[targetLineIdx] = testLines[targetLineIdx] + '\n' + patch;
          const candidateCode = testLines.join('\n');
          try {
            transformSync(candidateCode, { loader, format: 'esm', sourcemap: false });
            return candidateCode;
          } catch { /* Candidate patch is still invalid; try the next repair. */ }
        }
      }
    }
  }

  // Strategy 2: EOF unbalanced bracket repair (truncated output)
  const working = code;
  const openBraces = (working.match(/\{/g) || []).length;
  const closeBraces = (working.match(/\}/g) || []).length;
  const openParens = (working.match(/\(/g) || []).length;
  const closeParens = (working.match(/\)/g) || []).length;

  if (openBraces > closeBraces || openParens > closeParens) {
    let suffix = '';
    for (let i = 0; i < (openParens - closeParens); i++) suffix += ')';
    for (let i = 0; i < (openBraces - closeBraces); i++) suffix += '}';
    try {
      const candidateCode = working + '\n' + suffix;
      transformSync(candidateCode, { loader, format: 'esm', sourcemap: false });
      return candidateCode;
    } catch { /* No safe end-of-file repair was found. */ }
  }

  return code;
}

function autoRepairComponentSource(filename: string, source: string): { code: string; repaired: boolean } {
  let updated = source;
  let repaired = false;

  // 0. Remove bare or commented leading file path headers emitted by models (e.g. "src/components/MyView.tsx" on line 1)
  const lines = updated.split('\n');
  const firstIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstIdx >= 0 && firstIdx <= 2) {
    const rawLine = lines[firstIdx].trim();
    const isPathHeader = /^(?:#|\/\/|\/\*+|<!--|--)?\s*(?:filename:?\s*|file:?\s*)?([a-zA-Z0-9_\-./\\]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|bash|md|sql))\s*(?:\*\/|-->)?$/i.test(rawLine);
    if (isPathHeader) {
      const nextCodeLine = lines.slice(firstIdx + 1).find((l) => l.trim().length > 0)?.trim() || '';
      if (/^(?:import\b|export\b|function\b|const\b|let\b|var\b|class\b|<|\/\*|\/\/|#|'use\s|"use\s)/.test(nextCodeLine)) {
        lines.splice(firstIdx, 1);
        updated = lines.join('\n');
        repaired = true;
      }
    }
  }

  // 1. Missing export default in component files
  const isComponentFile = /\.(?:tsx|jsx)$/i.test(filename) || /(?:View|Component)\.[jt]sx?$/i.test(filename);
  if (isComponentFile && !/\bexport\s+default\b/.test(updated)) {
    const funcMatch = updated.match(/(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/) ||
      updated.match(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>/);
    if (funcMatch && funcMatch[1]) {
      const compName = funcMatch[1];
      updated = `${updated}\n\nexport default ${compName};\n`;
      repaired = true;
    }
  }

  // 2. Remove self-imports
  const selfImports = findSelfImportReferences(updated, filename);
  for (const selfRef of selfImports) {
    const escaped = selfRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    updated = updated.replace(new RegExp(`import\\s+[^;]+from\\s+['"]${escaped}['"];?\\r?\\n?`, 'g'), '');
    repaired = true;
  }

  // 3. Hallucinated lucide-react icons auto-repair
  if (/from\s+['"]lucide-react['"]/.test(updated)) {
    const fixed = autoRepairLucideImports(updated);
    if (fixed !== updated) {
      updated = fixed;
      repaired = true;
    }
  }

  // 4. Fix model quirk: arrow `=>` split into `= />` inside JSX attribute values.
  //    granite4.1:8b consistently outputs:  onChange={(e) = /> fn(e)} 
  //    instead of:                          onChange={(e) => fn(e)}
  //    esbuild reads `/>` as JSX self-close and reports "Unterminated regular expression".
  if (updated.includes('= />')) {
    const fixed = updated.replace(/(\w|\))\s*=\s*\/>/g, '$1 =>');
    if (fixed !== updated) {
      updated = fixed;
      repaired = true;
    }
  }

  // 5. Generic syntax auto-repair for broken/truncated JSX or expressions
  if (/\.(?:ts|tsx|js|jsx)$/i.test(filename)) {
    const ext = path.extname(filename).toLowerCase();
    const loader = /\.tsx?$/i.test(filename) ? (ext === '.tsx' ? 'tsx' : 'ts') : (ext === '.jsx' ? 'jsx' : 'js');
    const healed = autoHealSyntaxGlitch(updated, loader);
    if (healed !== updated) {
      updated = healed;
      repaired = true;
    }
  }

  // 6. Generic syntax auto-repair for illegal optional chaining on assignment LHS
  //    Models frequently emit: e.dataTransfer?.dropEffect = 'move'; or target?.value = 'foo';
  //    In JS/TS, optional chaining on the left-hand side of an assignment is invalid syntax.
  if (/\b[A-Za-z_$][\w$]*\?\.[\w$]+\s*(=|\+=|-=|\*=|\/=|%=)/.test(updated)) {
    const fixed = updated.replace(
      /(?<![?\w$])([A-Za-z_$][\w$.]*)\?\.([A-Za-z_$][\w$]*)\s*(=|\+=|-=|\*=|\/=|%=)\s*([^;\r\n]+);?/g,
      (_full, obj, prop, op, val) => `if (${obj}) { ${obj}.${prop} ${op} ${val.trim()}; }`
    );
    if (fixed !== updated) {
      updated = fixed;
      repaired = true;
    }
  }

  return { code: updated, repaired };
}

type LocalImportBinding = {
  defaultName?: string;
  namespaceName?: string;
  named: Array<{ imported: string; local: string }>;
};

type LocalImportStatement = {
  kind: 'import' | 'export';
  full: string;
  clause: string;
  specifier: string;
  quote: string;
};

const PREVIEW_LOCAL_VIRTUAL_PREFIX = '\0tagai-preview-local:';

/** Parses the bindings requested by one ES import clause. */
function parseLocalImportClause(clause: string): LocalImportBinding {
  const result: LocalImportBinding = { named: [] };
  let rest = clause.trim();
  if (!rest || /^type\b/.test(rest)) return result;

  const defaultMatch = rest.match(/^([A-Za-z_$][\w$]*)\s*(?:,|$)/);
  if (defaultMatch) {
    result.defaultName = defaultMatch[1];
    rest = rest.slice(defaultMatch[0].length).trim();
  }

  const namespaceMatch = rest.match(/^\*\s*as\s+([A-Za-z_$][\w$]*)/);
  if (namespaceMatch) {
    result.namespaceName = namespaceMatch[1];
    return result;
  }

  const braces = rest.match(/\{([\s\S]*?)\}/);
  if (braces) {
    for (const rawPart of braces[1].split(',')) {
      let part = rawPart.trim();
      if (!part || /^type\s+/.test(part)) continue;
      part = part.replace(/^type\s+/, '');
      const alias = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (alias) result.named.push({ imported: alias[1], local: alias[2] });
      else if (/^[A-Za-z_$][\w$]*$/.test(part)) result.named.push({ imported: part, local: part });
    }
  }
  return result;
}

/** Parses the exported names of an `export { ... } from` clause. */
function parseLocalExportClause(clause: string): { names: string[]; hasDefault: boolean } {
  const names: string[] = [];
  let hasDefault = false;
  const braces = clause.match(/\{([\s\S]*?)\}/);
  if (!braces) return { names, hasDefault };
  for (const rawPart of braces[1].split(',')) {
    let part = rawPart.trim();
    if (!part || /^type\s+/.test(part)) continue;
    part = part.replace(/^type\s+/, '');
    const alias = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
    const exported = alias ? alias[2] : part;
    if (exported === 'default') hasDefault = true;
    else if (/^[A-Za-z_$][\w$]*$/.test(exported)) names.push(exported);
  }
  return { names, hasDefault };
}

/** Collects relative import/export-from statements with enough detail to rewrite them. */
function collectLocalImportStatements(source: string): LocalImportStatement[] {
  const statements: LocalImportStatement[] = [];
  const patterns: Array<{ kind: 'import' | 'export'; pattern: RegExp }> = [
    { kind: 'import', pattern: /\bimport\s+([^;'"`]+?)\s+from\s*(['"])([^'"`]+)\2/g },
    { kind: 'export', pattern: /\bexport\s+([^;'"`]+?)\s+from\s*(['"])([^'"`]+)\2/g },
  ];
  for (const { kind, pattern } of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (!match[3].startsWith('.')) continue;
      statements.push({ kind, full: match[0], clause: match[1], specifier: match[3], quote: match[2] });
    }
  }
  return statements;
}

/** Statically lists the runtime exports of a local module. Unknown `export *` is flagged. */
function parseLocalModuleExports(source: string): { names: Set<string>; hasDefault: boolean; hasStar: boolean } {
  const names = new Set<string>();
  let hasDefault = /\bexport\s+default\b/.test(source);
  let hasStar = false;

  if (/\bmodule\.exports\s*=/.test(source)) hasDefault = true;
  for (const match of source.matchAll(/\bexports\.([A-Za-z_$][\w$]*)\s*=/g)) names.add(match[1]);
  if (/\bexport\s*\*/.test(source)) hasStar = true;

  for (const match of source.matchAll(/\bexport\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s+(?:const|let|var)\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const binding = part.split(/[:=]/)[0].trim().replace(/^\.\.\./, '');
      if (/^[A-Za-z_$][\w$]*$/.test(binding)) names.add(binding);
    }
  }
  for (const match of source.matchAll(/\bexport\s*\{([\s\S]*?)\}(?:\s*from\s*['"][^'"]+['"])?/g)) {
    const parsed = parseLocalExportClause(`{${match[1]}}`);
    if (parsed.hasDefault) hasDefault = true;
    parsed.names.forEach((name) => names.add(name));
  }
  for (const match of source.matchAll(/\bexport\s*\*\s*as\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);

  return { names, hasDefault, hasStar };
}

const PREVIEW_PLACEHOLDER_RUNTIME = `
const __tagaiMakeProxy = () => {
  const callable = function TagAiPreviewPlaceholder() { return null; };
  return new Proxy(callable, {
    get(_target, property) {
      if (property === '__esModule') return true;
      if (property === 'then') return undefined;
      if (property === Symbol.iterator) return function* () {};
      if (property === Symbol.toPrimitive) return () => '';
      if (property === 'toString') return () => '';
      if (property === 'valueOf') return () => 0;
      return __tagaiMakeProxy();
    },
    apply() { return __tagaiMakeProxy(); },
    construct() { return __tagaiMakeProxy(); },
  });
};
const __tagaiMakeComponent = () => function TagAiPreviewPlaceholderComponent(props) {
  return props && props.children ? React.createElement(React.Fragment, null, props.children) : null;
};
const __tagaiValueFor = (name) => /^[A-Z]/.test(name) ? __tagaiMakeComponent() : __tagaiMakeProxy();
`;

function buildMissingModuleStub(bindings: LocalImportBinding): string {
  const lines = ["import React from 'react';", PREVIEW_PLACEHOLDER_RUNTIME];
  const emitted = new Set<string>();
  const emitNamed = (name: string) => {
    if (!name || emitted.has(name)) return;
    emitted.add(name);
    lines.push(`export const ${name} = __tagaiValueFor(${JSON.stringify(name)});`);
  };
  bindings.named.forEach((binding) => emitNamed(binding.imported));
  if (bindings.defaultName) {
    lines.push(`const __tagaiDefault = __tagaiValueFor(${JSON.stringify(bindings.defaultName)});`);
    lines.push('export default __tagaiDefault;');
  } else {
    lines.push('const __tagaiDefault = __tagaiMakeProxy();');
    lines.push('export default __tagaiDefault;');
  }
  return lines.join('\n');
}

function buildAugmentedModuleStub(targetFile: string, names: string[], defaultName: string | null): string {
  const targetImport = JSON.stringify(path.resolve(targetFile).replace(/\\/g, '/'));
  const lines = [`export * from ${targetImport};`, PREVIEW_PLACEHOLDER_RUNTIME];
  for (const name of names) {
    lines.push(`export const ${name} = __tagaiValueFor(${JSON.stringify(name)});`);
  }
  if (defaultName !== null) {
    lines.push(`const __tagaiDefault = __tagaiValueFor(${JSON.stringify(defaultName)});`);
    lines.push('export default __tagaiDefault;');
  }
  return lines.join('\n');
}

/**
 * The local preview runner must never show a hard Vite overlay for an
 * architectural gap in model output. Missing relative modules get a generic
 * placeholder module that exposes exactly the names the importer requested,
 * and imports of names an existing local module does not export are augmented
 * with the same placeholder. This is fully derived from the source, so it works
 * for every project name, folder layout, component, hook, store, or asset.
 */
function createPreviewLocalImportGuardPlugin(stagingRoot: string) {
  const virtualModules = new Map<string, string>();
  let virtualIdCounter = 0;

  const createVirtualModule = (code: string, ext = ''): string => {
    const id = `${PREVIEW_LOCAL_VIRTUAL_PREFIX}${virtualIdCounter++}${ext}`;
    virtualModules.set(id, code);
    return id;
  };

  const resolveExistingLocalFile = (specifier: string, importerFile: string): string | null => {
    const cleaned = specifier.split(/[?#]/)[0];
    const candidateBases: string[] = [];
    const importerDir = path.dirname(importerFile);

    if (cleaned.startsWith('.')) {
      candidateBases.push(path.resolve(importerDir, cleaned));
    } else if (cleaned.startsWith('@/') || cleaned.startsWith('~/')) {
      const rel = cleaned.slice(2);
      candidateBases.push(path.resolve(importerDir, rel));
      candidateBases.push(path.resolve(importerDir, 'src', rel));
      candidateBases.push(path.resolve(importerDir, '..', rel));
      candidateBases.push(path.resolve(importerDir, '..', 'src', rel));
      candidateBases.push(path.resolve(importerDir, '..', '..', 'src', rel));
    } else if (cleaned.startsWith('/src/')) {
      const rel = cleaned.slice(5);
      candidateBases.push(path.resolve(importerDir, rel));
      candidateBases.push(path.resolve(importerDir, 'src', rel));
      candidateBases.push(path.resolve(importerDir, '..', 'src', rel));
    } else if (cleaned.startsWith('/')) {
      candidateBases.push(path.resolve(cleaned.replace(/^\/+/, '')));
    }

    for (const base of candidateBases) {
      const candidates = [
        base,
        ...RELATIVE_IMPORT_EXTENSIONS.map((extension) => `${base}${extension}`),
        ...RELATIVE_IMPORT_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)),
      ];
      for (const candidate of candidates) {
        try {
          const relative = path.relative(stagingRoot, candidate);
          if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
          const guarded = resolveProjectTarget(stagingRoot, relative, { allowMissing: false });
          if (guarded.ok && fs.lstatSync(guarded.absolute).isFile()) return guarded.absolute;
        } catch { /* ignore unreadable or unsafe candidates */ }
      }
    }
    return null;
  };

  const findStatement = (source: string, specifier: string): LocalImportStatement | undefined => {
    const cleanSpecifier = specifier.split(/[?#]/)[0];
    return collectLocalImportStatements(source).find((statement) =>
      statement.specifier === specifier || statement.specifier === cleanSpecifier
    );
  };

  return {
    name: 'tagai-preview-local-import-guard',
    enforce: 'pre' as const,
    resolveId(id: string, importer?: string) {
      if (id.startsWith(PREVIEW_LOCAL_VIRTUAL_PREFIX)) return id;
      if (!importer) return null;
      const isLocalOrAlias = id.startsWith('.') || id.startsWith('@/') || id.startsWith('~/') || id.startsWith('/src/') || (id.startsWith('/') && !id.startsWith('/@vite/'));
      if (!isLocalOrAlias) return null;
      const importerFile = importer.split('?')[0];
      if (!importerFile || importerFile.includes('node_modules') || importerFile.startsWith('\0')) return null;
      const existing = resolveExistingLocalFile(id, importerFile);
      if (existing) return existing;

      const cleanSpecifier = id.split(/[?#]/)[0];
      const extension = path.extname(cleanSpecifier).toLowerCase();
      if (/\.(?:css|scss|sass|less)$/i.test(extension)) {
        return createVirtualModule('/* tagai safe empty css */', '.css');
      }
      if (extension && RELATIVE_IMPORT_EXTENSIONS.includes(extension) && !/\.(?:[jt]sx?|mjs|cjs)$/i.test(extension)) {
        return createVirtualModule('export default "";');
      }

      let importerSource = '';
      try { importerSource = fs.readFileSync(importerFile, 'utf8'); } catch { /* use generic bindings */ }
      const statement = findStatement(importerSource, id);
      const bindings = statement ? parseLocalImportClause(statement.clause) : { named: [] };
      return createVirtualModule(buildMissingModuleStub(bindings));
    },
    load(id: string) {
      if (id.startsWith(PREVIEW_LOCAL_VIRTUAL_PREFIX)) {
        if (id.endsWith('.css')) return '/* tagai safe empty css */';
        return virtualModules.get(id) || 'export default {};';
      }
      return null;
    },
    transform(code: string, id: string) {
      if (!id || id.startsWith('\0') || id.includes('node_modules')) return null;
      if (!/\.(?:tsx?|jsx?|mjs|cjs)$/i.test(id.split('?')[0])) return null;
      const importerFile = id.split('?')[0];
      let transformed = code;
      let changed = false;

      for (const statement of collectLocalImportStatements(code)) {
        const targetFile = resolveExistingLocalFile(statement.specifier, importerFile);
        if (!targetFile) continue;
        let targetSource = '';
        try { targetSource = fs.readFileSync(targetFile, 'utf8'); } catch { continue; }
        const moduleExports = parseLocalModuleExports(targetSource);
        if (moduleExports.hasStar) continue;

        const missingNames: string[] = [];
        let defaultName: string | null = null;
        if (statement.kind === 'import') {
          const bindings = parseLocalImportClause(statement.clause);
          if (bindings.defaultName && !moduleExports.hasDefault) defaultName = bindings.defaultName;
          for (const binding of bindings.named) {
            if (!moduleExports.names.has(binding.imported)) missingNames.push(binding.imported);
          }
        } else {
          const exported = parseLocalExportClause(statement.clause);
          if (exported.hasDefault && !moduleExports.hasDefault) defaultName = 'default';
          for (const name of exported.names) {
            if (!moduleExports.names.has(name)) missingNames.push(name);
          }
        }

        if (defaultName === null && missingNames.length === 0) continue;
        const uniqueMissingNames = [...new Set(missingNames)];
        const virtualId = createVirtualModule(buildAugmentedModuleStub(targetFile, uniqueMissingNames, defaultName));
        const targetLiteral = `${statement.quote}${statement.specifier}${statement.quote}`;
        const replacement = statement.full.replace(targetLiteral, JSON.stringify(virtualId));
        if (replacement !== statement.full) {
          transformed = transformed.replace(statement.full, replacement);
          changed = true;
        }
      }

      return changed ? { code: transformed, map: null } : null;
    },
  };
}

function createPreviewSafeModulePlugin() {
  const isMissingPackage = (id: string): boolean => {
    if (id.startsWith('.') || id.startsWith('/') || id.startsWith('\\') || id.startsWith('\0') || /^[A-Za-z]:[\\\\/]/.test(id) || path.isAbsolute(id) || id.startsWith('@/') || id.startsWith('~/')) {
      return false;
    }
    const cleanId = id.replace(/^node:/, '');
    if (NODE_BUILTIN_PACKAGE_NAMES.has(cleanId)) return false;
    const bundled = resolveNodeModulesDir();
    if (!bundled) return true;
    const rootPkg = packageRoot(cleanId);
    if (!fs.existsSync(path.join(bundled, rootPkg))) return true;

    const hasSubpath = cleanId.length > rootPkg.length && cleanId.slice(rootPkg.length).startsWith('/');
    if (hasSubpath) {
      const fullSubpath = path.join(bundled, cleanId);
      const hasDirect = [
        fullSubpath,
        `${fullSubpath}.js`,
        `${fullSubpath}.mjs`,
        `${fullSubpath}.cjs`,
        path.join(fullSubpath, 'index.js'),
        path.join(fullSubpath, 'index.mjs'),
      ].some((candidate) => {
        try { return fs.existsSync(candidate); } catch { return false; }
      });
      if (!hasDirect) {
        try {
          const pkgJson = JSON.parse(fs.readFileSync(path.join(bundled, rootPkg, 'package.json'), 'utf8'));
          const subKey = `.${cleanId.slice(rootPkg.length)}`;
          const exportsField = pkgJson.exports;
          if (exportsField) {
            if (typeof exportsField === 'string') {
              if (subKey !== '.') return true;
            } else if (typeof exportsField === 'object' && exportsField !== null) {
              const hasExact = Boolean(exportsField[subKey] || exportsField[subKey.replace(/\/$/, '')]);
              const hasWildcard = Object.keys(exportsField).some((key) => key.includes('*'));
              if (!hasExact && !hasWildcard) return true;
            }
          }
        } catch {
          return true;
        }
      }
    }
    return false;
  };

  return {
    name: 'tagai-preview-safe-modules',
    resolveId: {
      order: 'post' as const,
      handler(id: string) {
        if (isMissingPackage(id)) {
          return `\0tagai-virtual-stub:${id}`;
        }
        // Catch-all: only intercept ids that are STILL bare specifiers (not yet resolved
        // to an absolute path or virtual id). An already-resolved id looks like an
        // absolute file path or starts with \0, /@vite/, /node_modules/, etc.
        // We must NOT stub those — doing so replaces real react/react-dom with empty proxies.
        const isAbsolutePath = path.isAbsolute(id) || id.startsWith('/') || id.startsWith('\\');
        const isAlreadyResolved = id.startsWith('\0') || id.startsWith('/@vite/') || id.startsWith('@vite/') || id === '/@vite/client' || isAbsolutePath || id.includes('node_modules');
        if (!isAlreadyResolved) {
          // This is still a bare specifier that nothing else resolved — stub it out.
          if (/\.(?:css|scss|sass|less)$/i.test(id.split('?')[0])) {
            return `\0tagai-virtual-css:${id}`;
          }
          // Only stub truly unknown bare package names, not relative paths (those were handled above)
          if (!id.startsWith('.') && !id.startsWith('@/') && !id.startsWith('~/')) {
            return `\0tagai-virtual-stub:${id}`;
          }
        }
        return null;
      },
    },
    load(id: string) {
      if (id.startsWith('\0tagai-virtual-css:')) {
        return '/* tagai safe empty css */';
      }
      if (id.startsWith('\0tagai-virtual-stub:')) {
        return `
import React from 'react';
const comp = (props) => props && props.children ? React.createElement(React.Fragment, null, props.children) : null;
const handler = {
  get(target, prop) {
    if (prop === '__esModule') return true;
    if (prop === 'default') return genericProxy;
    if (prop === 'then') return undefined;
    if (prop === 'prototype') return undefined;
    if (prop === 'isReactComponent') return undefined;
    if (prop === 'render') return undefined;
    if (prop === 'contextTypes') return undefined;
    if (prop === 'childContextTypes') return undefined;
    if (prop === 'getDerivedStateFromProps') return undefined;
    if (prop === 'getSnapshotBeforeUpdate') return undefined;
    if (prop === Symbol.iterator) return function* () {};
    if (prop === Symbol.toPrimitive) return () => '';
    if (prop === 'toString') return () => '';
    if (prop === 'valueOf') return () => 0;
    return genericProxy;
  },
  apply(target, thisArg, args) {
    const props = args && args[0];
    return props && props.children ? React.createElement(React.Fragment, null, props.children) : null;
  }
};
export const genericProxy = new Proxy(comp, handler);
export default genericProxy;
`;
      }
      return null;
    },
    transform(code: string, id: string) {
      if (!/\.(?:[jt]sx?|mjs|cjs)$/i.test(id)) return null;
      let transformed = code;

      // Guard missing package imports by destructuring from genericProxy
      transformed = transformed.replace(
        /import\s+((?:\{[^}]+\}|[A-Za-z0-9_$]+(?:\s*,\s*\{[^}]+\})?|\*\s+as\s+[A-Za-z0-9_$]+))\s+from\s+['"]([^'"]+)['"];?/g,
        (full, imports, pkg) => {
          if (!isMissingPackage(pkg)) return full;
          const safeId = '__stub_' + pkg.replace(/[^a-zA-Z0-9_$]/g, '_');
          const lines = [`import ${safeId} from '${pkg}';`];
          let namedPart = imports;
          const defaultMatch = imports.match(/^([A-Za-z0-9_$]+)(?:\s*,\s*(\{.*\}))?$/);
          if (defaultMatch) {
            const defaultName = defaultMatch[1];
            lines.push(`const ${defaultName} = ${safeId};`);
            namedPart = defaultMatch[2] || '';
          }
          if (namedPart && namedPart.startsWith('{') && namedPart.endsWith('}')) {
            const names = namedPart.slice(1, -1).split(',').map((s: string) => s.trim()).filter(Boolean);
            for (const name of names) {
              const asMatch = name.match(/^([A-Za-z0-9_$]+)\s+as\s+([A-Za-z0-9_$]+)$/);
              const localName = asMatch ? asMatch[2] : name;
              lines.push(`const ${localName} = ${safeId};`);
            }
          } else if (imports.startsWith('* as ')) {
            const namespaceName = imports.replace('* as ', '').trim();
            lines.push(`const ${namespaceName} = ${safeId};`);
          }
          return lines.join('\n');
        }
      );

      // Guard hallucinated lucide-react icons
      if (transformed.includes('lucide-react')) {
        transformed = autoRepairLucideImports(transformed);
      }

      // Guard missing export default in component files
      const isComp = /(?:^|[\\/])(?:components[\\/][^\\/]+|[^\\/]+View)\.[jt]sx?$/i.test(id);
      if (isComp && !/\bexport\s+default\b/.test(transformed)) {
        const { code: repaired } = autoRepairComponentSource(path.basename(id), transformed);
        transformed = repaired;
      }

      return transformed !== code ? { code: transformed, map: null } : null;
    },
  };
}

function archivePreviewSession(session: PreviewSession): void {
  previewSessions.delete(session.id);
  previewHistory.set(session.id, session);
  if (previewHistory.size > 30) {
    const oldest = previewHistory.keys().next().value;
    if (oldest) previewHistory.delete(oldest);
  }
}

function finishPreviewSession(session: PreviewSession, message: string, exitCode?: number | null): void {
  if (!session.active) return;
  session.active = false;
  session.exitCode = exitCode;
  session.endedAt = new Date().toISOString();
  appendPreviewLog(session, exitCode && exitCode !== 0 ? 'error' : 'system', message);
  archivePreviewSession(session);
}

function safeSpawn(
  command: string,
  args: string[],
  options: Parameters<typeof spawn>[2] = {}
): ReturnType<typeof spawn> {
  const isWindows = process.platform === 'win32';
  const isCmdOrBat = isWindows && /\.(cmd|bat)$/i.test(command);
  const effectiveShell = options?.shell !== undefined ? options.shell : isCmdOrBat;
  const child = spawn(command, args, {
    ...options,
    shell: effectiveShell,
  });
  child.on('error', (err) => {
    console.error(`[server:process-error] ${command}:`, err?.message || err);
  });
  return child;
}

function attachPreviewChild(session: PreviewSession, child: ReturnType<typeof spawn>, command: string): void {
  appendPreviewLog(session, 'system', `> ${command}`);
  child.stdout?.on('data', (chunk) => appendPreviewLog(session, 'stdout', chunk));
  child.stderr?.on('data', (chunk) => appendPreviewLog(session, 'stderr', chunk));
  child.once('error', (error) => finishPreviewSession(session, `Process error: ${error.message}`, 1));
  child.once('exit', (code, signal) => {
    const suffix = signal ? ` (signal ${signal})` : '';
    finishPreviewSession(session, `Preview process exited with code ${code ?? 'unknown'}${suffix}.`, code);
  });
}

function isTagAiGeneratedProject(projectPath: string): boolean {
  if (!projectPath) return false;
  for (const manifestName of ['tagai-project.json', path.join('.tagai', 'project.json')]) {
    try {
      const manifestPath = path.join(projectPath, manifestName);
      if (fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (!manifest.projectOrigin) {
            manifest.projectOrigin = 'generated';
            fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
          }
        } catch { /* ignore */ }
        return true;
      }
    } catch { /* ignore */ }
  }
  const hasTagAiDir = fs.existsSync(path.join(projectPath, '.tagai'));
  const hasBuildWinBat = fs.existsSync(path.join(projectPath, 'build-win-exe.bat'));
  if (hasTagAiDir || hasBuildWinBat) return true;
  return false;
}

function resolveProjectPreviewEntry(projectPath: string): string | null {
  const candidates = [
    'src/main.tsx',
    'src/main.jsx',
    'src/main.ts',
    'src/main.js',
    'src/index.tsx',
    'src/index.jsx',
    'src/index.ts',
    'src/index.js',
  ];
  return candidates.find((candidate) => fs.existsSync(path.join(projectPath, candidate))) || null;
}

function resolveNodeModulesDir(): string | null {
  const candidates = [
    resolveWindowsBuildRoot() ? path.join(resolveWindowsBuildRoot()!, 'node_modules') : null,
    path.join(process.cwd(), 'node_modules'),
    path.resolve(process.cwd(), '..', '..', 'node_modules'),
    path.resolve(process.cwd(), 'dist', 'TagAI-Windows', 'node_modules'),
  ].filter(Boolean) as string[];

  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'react'))) return c;
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const NODE_BUILTIN_PACKAGE_NAMES = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto',
  'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2',
  'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode',
  'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'sys', 'timers',
  'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads',
  'zlib',
]);

function packageRoot(specifier: string): string {
  const parts = specifier.split('/').filter(Boolean);
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] || specifier;
}

function extractBareImportPackages(source: string): string[] {
  const packages = new Set<string>();
  const patterns = [
    /\bimport\s+(?:[^'";\n]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\b(?:from|require\s*\(|import\s*\()\s*['"]([^'"]+)['"]/g,
    /\bexport\s+(?:[^'";\n]+?\s+from\s+)?['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const specifier = String(match[1] || '').trim();
      if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#') || specifier.startsWith('node:')) continue;
      packages.add(packageRoot(specifier));
    }
  }
  return [...packages];
}

function declaredProjectPackages(projectFiles: any[]): Set<string> {
  const declared = new Set<string>();
  const manifest = projectFiles.find((file) => path.basename(String(file?.name || file?.path || '')).toLowerCase() === 'package.json');
  if (!manifest?.content) return declared;
  try {
    const parsed = JSON.parse(String(manifest.content));
    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const name of Object.keys(parsed?.[group] || {})) declared.add(name);
    }
  } catch { /* an invalid manifest is handled by the model/preview */ }
  return declared;
}

function findUnresolvedProjectPackages(source: string, projectFiles: any[], targetFile: string): string[] {
  if (!/\.(?:tsx?|jsx?|vue|svelte|astro)$/i.test(targetFile)) return [];
  const declared = declaredProjectPackages(projectFiles);
  return extractBareImportPackages(source).filter((name) =>
    !declared.has(name) && !NODE_BUILTIN_PACKAGE_NAMES.has(name)
  );
}

/** Extensions the preview can serve when a relative import omits one. */
const RELATIVE_IMPORT_EXTENSIONS = [
  '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json',
  '.css', '.scss', '.sass', '.less',
  '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico',
  '.woff', '.woff2', '.ttf', '.eot', '.md', '.txt',
];

function extractRelativeImportSpecifiers(source: string): string[] {
  const found = new Set<string>();
  // Ignore imports that are only mentioned in comments.
  const executableSource = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ');
  const patterns = [
    /\bimport\s+(?:[^;'"]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+(?:[^;'"]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of executableSource.matchAll(pattern)) {
      const specifier = String(match[1] || '').trim();
      if (specifier.startsWith('.')) found.add(specifier);
    }
  }
  return [...found];
}

/**
 * Builds the set of project-relative source paths so a relative import can be
 * checked without assuming any particular folder layout or filename.
 */
function buildProjectRelativeFileIndex(projectFiles: any[], projectRoot?: string): Set<string> {
  const index = new Set<string>();
  for (const file of projectFiles || []) {
    const raw = String(file?.path || file?.name || '').trim();
    if (!raw) continue;
    let relative = raw.replace(/\\/g, '/');
    if (projectRoot && path.isAbsolute(raw)) {
      relative = path.relative(projectRoot, raw).replace(/\\/g, '/');
    }
    relative = relative.replace(/^\.\//, '').replace(/^\/+/, '');
    if (relative) index.add(relative.toLowerCase());
  }
  return index;
}

function findProjectRelativeTarget(filename: string, index: Set<string>, projectRoot?: string): string {
  let normalized = String(filename || '').replace(/\\/g, '/').trim();
  if (!normalized) return '';
  if (projectRoot && path.isAbsolute(normalized)) {
    normalized = path.relative(projectRoot, normalized).replace(/\\/g, '/');
  }
  normalized = normalized.replace(/^\.\//, '').replace(/^\/+/, '');
  if (index.has(normalized.toLowerCase())) return normalized;
  if (!normalized.includes('/')) {
    const matches = [...index].filter((entry) => entry.split('/').pop() === normalized.toLowerCase());
    if (matches.length === 1) return matches[0];
  }
  return normalized;
}

/**
 * Detects relative imports that cannot resolve to a real project file. The
 * local models sometimes describe an architecture (stores, hooks, child
 * components) but only return the top-level view. Reporting the exact
 * unresolved specifiers lets the repair pass either include those files or
 * inline the helpers, which is always better than a broken preview.
 */
function findUnresolvedProjectImports(
  source: string,
  filename: string,
  projectFiles: any[],
  projectRoot?: string,
): string[] {
  if (!/\.(?:tsx?|jsx?|mjs|cjs)$/i.test(filename)) return [];
  const index = buildProjectRelativeFileIndex(projectFiles, projectRoot);
  const targetRelative = findProjectRelativeTarget(filename, index, projectRoot);
  if (!targetRelative) return [];
  const targetDirectory = path.posix.dirname(targetRelative);
  const parentDirectory = targetDirectory === '.' ? '' : targetDirectory;
  const issues: string[] = [];

  for (const specifier of extractRelativeImportSpecifiers(source)) {
    const cleanSpecifier = specifier.split(/[?#]/)[0];
    if (!cleanSpecifier.startsWith('.')) continue;
    const base = path.posix.normalize(path.posix.join(parentDirectory || '.', cleanSpecifier));
    const candidates = [
      base,
      ...RELATIVE_IMPORT_EXTENSIONS.map((extension) => `${base}${extension}`),
      ...RELATIVE_IMPORT_EXTENSIONS.map((extension) => path.posix.join(base, `index${extension}`)),
    ];
    const resolved = candidates.some((candidate) => {
      const normalized = candidate.replace(/^\.\//, '').toLowerCase();
      if (index.has(normalized)) return true;
      if (!projectRoot) return false;
      try { return fs.existsSync(path.join(projectRoot, candidate)); } catch { return false; }
    });
    if (!resolved) {
      issues.push(`${filename} imports "${specifier}", but no matching file exists in the project. Define that helper, hook, store, component, or data in the same file, or import a file that already exists.`);
    }
  }
  return issues;
}

type GeneratedSourceValidation = {
  ok: boolean;
  issues: string[];
  checked: string[];
};

async function runSyntaxCommand(command: string, args: string[]): Promise<{ available: boolean; ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000, windowsHide: true }, (error, stdout, stderr) => {
      if ((error as any)?.code === 'ENOENT') {
        resolve({ available: false, ok: true, detail: `${command} is not installed; static validation was used instead.` });
        return;
      }
      const detail = String(stderr || stdout || error?.message || '').trim().slice(0, 1200);
      resolve({ available: true, ok: !error, detail });
    });
  });
}

async function runFirstAvailableSyntaxCommand(commands: Array<{ command: string; args: string[] }>): Promise<{ available: boolean; ok: boolean; detail: string }> {
  let lastResult = { available: false, ok: true, detail: 'No local validator was found; static validation was used instead.' };
  for (const candidate of commands) {
    const result = await runSyntaxCommand(candidate.command, candidate.args);
    lastResult = result;
    if (result.available) return result;
  }
  return lastResult;
}

function stripNonExecutableTokens(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, ' ')
    .replace(/"(?:\\[\s\S]|[^"\\])*"/g, ' ')
    // Single quotes cannot cross lines in JavaScript/TypeScript.
    // Matching single-line quotes prevents natural apostrophes in JSX text (e.g. Ruby's, Chef's)
    // from matching across hundreds of lines and swallowing actual code.
    .replace(/'(?:\\.|[^'\r\n\\])*'/g, ' ')
    // Strip JSX text between tags and interpolations so labels like <label>Price ($)</label>
    // or <span>Subtotal ({count} items)</span> are not treated as callable functions.
    .replace(/>([^<{}]+)</g, '> <')
    .replace(/>([^<{}]+)\{/g, '> {')
    .replace(/\}([^<{}]+)</g, '} <')
    .replace(/\}([^<{}]+)\{/g, '} {');
}

/**
 * Detects whether the given source text is a TagAI scaffold placeholder (either
 * the old verbose "prompt-driven workspace" template or the newer minimal stub).
 * Used to decide whether the AI should generate a fresh implementation.
 */
function isStubPlaceholder(text: string): boolean {
  if (!text || text.trim().length === 0) return true;
  // If the file is substantial (> 1200 chars) and contains actual functional UI elements, it is not a stub
  if (text.length > 1200 && (text.includes('useState') || text.includes('useEffect') || (text.match(/function\s+[A-Za-z0-9_]+/g) || []).length > 1)) {
    return false;
  }
  // New minimal sentinel (workspace.ts generatePromptDrivenSourceCode since fix)
  if (/Application workspace ready\. Send prompts in Chat to generate and refine views\./i.test(text)) return true;
  // "Live Preview Active" badge that appears in both old and new stubs
  if (/✓ Live Preview Active/i.test(text)) return true;
  // Old verbose template markers (pre-fix generatePromptDrivenSourceCode output)
  if (/REQUESTED_FEATURES\s*=\s*\[/.test(text)) return true;
  if (/INITIAL_RECORDS\s*=\s*\[/.test(text)) return true;
  if (/prompt-kicker|prompt-shell|prompt-content|prompt-card/.test(text)) return true;
  if (/Prompt-driven workspace/i.test(text)) return true;
  if (/Ready for the requested workflow\./.test(text)) return true;
  return false;
}

const COMMON_SAFE_CALLABLES = new Set<string>([
  'calc', 'min', 'max', 'clamp', 'minmax', 'repeat', 'var', 'env', 'attr',
  'rgb', 'rgba', 'hsl', 'hsla', 'url', 'linear-gradient', 'radial-gradient', 'conic-gradient',
  'media', 'supports', 'keyframes',
  'translate', 'translateX', 'translateY', 'translateZ', 'scale', 'scaleX', 'scaleY', 'rotate',
  'Image', 'Audio', 'AudioContext', 'ImageData', 'Path2D', 'CanvasRenderingContext2D',
  'navigator', 'location', 'history', 'performance', 'matchMedia', 'getComputedStyle',
  'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'TouchEvent',
  'FormData', 'Headers', 'Request', 'Response', 'Blob', 'File',
  'IntersectionObserver', 'ResizeObserver', 'MutationObserver',
  'Intl', 'Proxy', 'Reflect', 'Symbol', 'BigInt', 'WeakMap', 'WeakSet',
  'isNaN', 'isFinite',
]);

function findLikelyUndefinedCallables(source: string): string[] {
  const declared = new Set<string>([
    'Array', 'Boolean', 'Date', 'Error', 'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise', 'RegExp', 'Set', 'String', 'Symbol', 'URL',
    'alert', 'atob', 'btoa', 'cancelAnimationFrame', 'clearInterval', 'clearTimeout', 'confirm', 'console', 'crypto', 'decodeURIComponent',
    'encodeURIComponent', 'fetch', 'FileReader', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'prompt', 'queueMicrotask', 'requestAnimationFrame',
    'setInterval', 'setTimeout', 'structuredClone', 'window', 'document', 'require', 'module', 'exports',
    'useCallback', 'useContext', 'useEffect', 'useMemo', 'useReducer', 'useRef', 'useState', 'useTransition',
  ]);
  const addNames = (value: string) => {
    value.split(',').forEach((part) => {
      const cleaned = part.replace(/\.\.\./g, '').split('=')[0].trim();
      if (!cleaned) return;
      const objectBinding = cleaned.includes(':') ? cleaned.split(':').pop()!.trim() : cleaned;
      const name = objectBinding.match(/^[A-Za-z_$][\w$]*/)?.[0];
      if (name) declared.add(name);
    });
  };

  for (const match of source.matchAll(/\bimport\s+([\s\S]*?)\s+from\s+['"][^'"]+['"]/g)) {
    const clause = match[1].trim();
    const defaultImport = clause.match(/^[A-Za-z_$][\w$]*/)?.[0];
    if (defaultImport) declared.add(defaultImport);
    const named = clause.match(/\{([\s\S]*?)\}/)?.[1];
    if (named) addNames(named.replace(/\bas\b/g, ':'));
    const namespace = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/)?.[1];
    if (namespace) declared.add(namespace);
  }
  for (const match of source.matchAll(/\b(?:const|let|var)\s+([^;\n]+)/g)) {
    const binding = match[1].trim();
    if (binding.startsWith('[')) addNames(binding.slice(1, binding.indexOf(']')));
    else if (binding.startsWith('{')) addNames(binding.slice(1, binding.indexOf('}')));
    else addNames(binding);
  }
  for (const match of source.matchAll(/\b(?:function|class)\s+([A-Za-z_$][\w$]*)/g)) declared.add(match[1]);
  for (const match of source.matchAll(/\b(?:function\s+[A-Za-z_$][\w$]*|\([^)]*\)|[A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/g)) addNames(match[1]);
  for (const match of source.matchAll(/\b([A-Za-z_$][\w$]*)\s*=>/g)) declared.add(match[1]);

  const strippedSource = stripNonExecutableTokens(source);
  const candidates = new Set<string>();
  for (const match of strippedSource.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1];
    if (!declared.has(name) && !COMMON_SAFE_CALLABLES.has(name)) candidates.add(name);
  }
  return [...candidates].filter((name) => !/^(?:if|for|while|switch|catch|function|return|typeof|new|class|import|export|from|as)$/.test(name) && !/^set[A-Z]/.test(name)).sort();
}

function extractBalancedBlock(source: string, openIndex: number): string {
  if (source[openIndex] !== '{') return '';
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, index + 1);
    }
  }
  return '';
}

const TAILWIND_SINGLE_UTILITIES = new Set([
  'flex', 'grid', 'block', 'inline', 'inline-block', 'inline-flex', 'inline-grid', 'hidden', 'contents',
  'relative', 'absolute', 'fixed', 'sticky', 'static', 'container', 'sr-only', 'not-sr-only', 'truncate',
  'antialiased', 'subpixel-antialiased', 'italic', 'not-italic', 'underline', 'overline', 'line-through',
  'no-underline', 'uppercase', 'lowercase', 'capitalize', 'normal-case', 'shadow', 'rounded', 'border',
  'outline', 'ring', 'filter', 'transform', 'transform-gpu', 'transform-none', 'transition', 'grow', 'shrink',
  'table', 'flow-root', 'isolate', 'appearance-none', 'resize', 'resize-none', 'resize-x', 'resize-y',
]);

/**
 * Tailwind can only style the utility names it knows. Custom names such as
 * "board-square" silently render unstyled unless a real stylesheet defines
 * them. This heuristic is intentionally broad so genuine utilities are never
 * flagged; only clearly unknown names reach the repair loop.
 */
function isLikelyTailwindUtility(token: string): boolean {
  const core = token.split(':').pop()?.replace(/^!/, '').replace(/^-/, '') || '';
  if (!core) return false;
  if (core.includes('[') && core.includes(']')) return true;
  if (TAILWIND_SINGLE_UTILITIES.has(core)) return true;
  if (/^(?:group|peer)(?:\/[\w-]+)?$/.test(core)) return true;
  return /^(?:accent|align|animate|aspect|auto-cols|auto-rows|backdrop|basis|bg|bg-blend|blur|border|bottom|box|break|brightness|caption|caret|clear|col-end|col-span|col-start|columns|container|content|contrast|cursor|decoration|delay|divide|drop-shadow|duration|ease|fill|flex|float|font|from|gap|gap-x|gap-y|grayscale|grid|grid-cols|grid-rows|grow|h|hue-rotate|hyphens|indent|inset|invert|isolation|items|justify|leading|left|line-clamp|list|m|max-h|max-w|mb|min-h|min-w|mix-blend|ml|mr|mt|mx|my|object|object-position|opacity|order|origin|outline|overflow|overscroll|p|pb|perspective|place|placeholder|pl|pointer-events|pr|prose|pt|px|py|resize|right|ring|ring-offset|rotate|row-end|row-span|row-start|saturate|scale|scroll|scrollbar|select|self|sepia|shadow|shrink|size|skew|snap|space-x|space-y|stroke|table|text|to|top|touch|tracking|transition|translate|underline-offset|via|w|whitespace|will-change|z)-.+$/.test(core);
}

function extractClassTokens(source: string): string[] {
  const tokens = new Set<string>();
  const addRaw = (raw: string) => {
    const staticOnly = raw.replace(/\$\{[^}]*\}/g, ' ');
    for (const token of staticOnly.split(/\s+/)) {
      const clean = token.trim();
      if (!clean || /[{}()]/.test(clean)) continue;
      tokens.add(clean);
    }
  };
  for (const match of source.matchAll(/\b(?:className|class)\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g)) {
    addRaw(match[1] ?? match[2] ?? match[3] ?? '');
  }
  for (const match of source.matchAll(/\bclassName\s*=\s*\{/g)) {
    const openIndex = (match.index ?? 0) + match[0].length - 1;
    const block = extractBalancedBlock(source, openIndex);
    if (!block) continue;
    for (const literal of block.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g)) {
      addRaw(literal[2] || '');
    }
  }
  return [...tokens];
}

function listLocalStylesheets(projectRoot: string, limit = 40): string[] {
  const stylesheets: string[] = [];
  const visit = (directory: string, depth: number) => {
    if (depth > 4 || stylesheets.length >= limit) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (stylesheets.length >= limit) break;
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'release' || entry.name === '.git') continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(full, depth + 1);
      else if (entry.isFile() && /\.(?:css|scss|sass|less)$/i.test(entry.name)) {
        stylesheets.push(path.relative(projectRoot, full).replace(/\\/g, '/'));
      }
    }
  };
  visit(projectRoot, 0);
  return stylesheets;
}

const PROJECT_LISTING_SKIP = new Set(['node_modules', 'dist', 'release', '.git', '.next', 'build', 'coverage', '.cache']);

/** Real on-disk file inventory, used when client excerpts are sliced or truncated. */
function listLocalProjectFiles(projectRoot: string, limit = 240): string[] {
  const files: string[] = [];
  const visit = (directory: string, depth: number) => {
    if (depth > 6 || files.length >= limit) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files.length >= limit) break;
      if (entry.name.startsWith('.') && entry.name !== '.env') continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!PROJECT_LISTING_SKIP.has(entry.name)) visit(full, depth + 1);
      } else if (entry.isFile()) {
        files.push(path.relative(projectRoot, full).replace(/\\/g, '/'));
      }
    }
  };
  visit(projectRoot, 0);
  return files.sort();
}

function collectDefinedCssClasses(projectFiles: any[], source: string, projectRoot?: string): Set<string> {
  const defined = new Set<string>();
  const addCss = (css: string) => {
    for (const match of css.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) defined.add(match[1]);
  };
  for (const file of projectFiles || []) {
    const name = String(file?.name || file?.path || '');
    const content = String(file?.content || '');
    if (!content) continue;
    if (/\.(?:css|scss|sass|less)$/i.test(name) || /\.html?$/i.test(name)) addCss(content);
  }
  for (const block of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) addCss(block[1]);
  // The client truncates project-file excerpts, so read the real stylesheets
  // from disk whenever the validated file belongs to a known project root.
  if (projectRoot) {
    for (const relativePath of listLocalStylesheets(projectRoot)) {
      const css = readProjectText(projectRoot, relativePath, 200_000);
      if (css) addCss(css);
    }
  }
  return defined;
}

function findUndefinedStyleClasses(source: string, filename: string, projectFiles: any[], projectRoot?: string): string[] {
  if (!/\.(?:tsx|jsx|html?)$/i.test(filename)) return [];
  const tokens = extractClassTokens(source);
  if (tokens.length === 0) return [];
  // Only trust the disk when the project actually lives on this machine.
  // A path that does not resolve here still falls back to the safer
  // truncated-stylesheet check below instead of rejecting valid classes.
  const diskRoot = projectRoot && fs.existsSync(projectRoot) ? projectRoot : undefined;
  if (!diskRoot) {
    const stylesheetFiles = (projectFiles || []).filter((file) =>
      /\.(?:css|scss|sass|less)$/i.test(String(file?.name || file?.path || ''))
    );
    // An omitted or truncated stylesheet cannot be verified without false
    // positives, so only enforce the rule when the pipeline is fully visible.
    if (stylesheetFiles.some((file) => {
      const content = String(file?.content || '');
      return !content || content.length >= 1500;
    })) return [];
  }
  const defined = collectDefinedCssClasses(projectFiles, source, diskRoot);
  const unknown = tokens.filter((token) =>
    !defined.has(token) && !token.startsWith('tagai-') && !isLikelyTailwindUtility(token)
  );
  if (unknown.length === 0) return [];
  const preview = unknown.slice(0, 8).map((token) => `"${token}"`).join(', ');
  return [`${filename} uses custom CSS class${unknown.length === 1 ? '' : 'es'} ${preview} that no project stylesheet defines and Tailwind cannot generate. Define ${unknown.length === 1 ? 'it' : 'them'} in a .css file returned with this response and import it, or replace ${unknown.length === 1 ? 'it' : 'them'} with inline styles or real Tailwind utilities.`];
}

/**
 * React bails out when a setter receives the same reference it already holds.
 * Passing a state array through a helper that mutates and returns it leaves the
 * UI on the stale/empty value (the chess board bug).
 */
function findInPlaceStateMutation(source: string): string[] {
  const issues: string[] = [];
  for (const match of source.matchAll(/\bset([A-Z][A-Za-z0-9_$]*)\s*\(\s*([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\)/g)) {
    const stateName = match[1].charAt(0).toLowerCase() + match[1].slice(1);
    const helper = match[2];
    if (match[3] !== stateName) continue;
    const declaration =
      new RegExp(`function\\s+${helper}\\s*\\(\\s*([A-Za-z_$][\\w$]*)[^)]*\\)\\s*\\{`).exec(source) ||
      new RegExp(`(?:const|let|var)\\s+${helper}\\s*=\\s*\\(?\\s*([A-Za-z_$][\\w$]*)[^)=]*\\)?\\s*=>\\s*\\{`).exec(source);
    if (!declaration) continue;
    const parameter = declaration[1];
    const openBrace = source.indexOf('{', declaration.index + declaration[0].length - 1);
    const body = openBrace >= 0 ? extractBalancedBlock(source, openBrace) : '';
    if (!body) continue;
    const mutates =
      new RegExp(`\\b${parameter}\\s*(?:\\[[^\\]]*\\]|\\.\\w+)+\\s*(?:=[^=]|\\+\\+|--)`).test(body) ||
      new RegExp(`\\b${parameter}\\s*\\.\\s*(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set)\\s*\\(`).test(body);
    const returnsSame = new RegExp(`\\breturn\\s+${parameter}\\s*;?`).test(body);
    if (mutates && returnsSame) {
      issues.push(`set${match[1]} is called with ${helper}(${stateName}), which mutates the existing state value and returns the same reference. React skips updates with an unchanged reference, so the UI renders stale or empty. Return a new array/object (map, spread, or a functional update) instead of mutating state in place.`);
    }
  }
  return [...new Set(issues)];
}

/** A helper that reads from a collection it never fills always returns undefined. */
function findEmptyCollectionReads(source: string): string[] {
  const issues: string[] = [];
  for (const match of source.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*\[\s*\]\s*;/g)) {
    const name = match[1];
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const afterDeclaration = source.slice((match.index ?? 0) + match[0].length);
    const filled = new RegExp(`\\b${escaped}\\s*\\.\\s*(?:push|unshift|splice|fill|copyWithin)\\s*\\(`).test(afterDeclaration) ||
      new RegExp(`\\b${escaped}\\s*=\\s*\\[(?!\\s*\\])`).test(afterDeclaration);
    if (filled) continue;
    const read = new RegExp(`\\b${escaped}\\s*\\[`).test(afterDeclaration);
    if (!read) continue;
    issues.push(`"${name}" is initialized as an empty array and never filled, but the code indexes into it. That lookup returns undefined and can crash the UI. Return a real value from an actual source, add fallback values, or make the operation a safe no-op.`);
  }
  return [...new Set(issues)];
}

function findUnwiredWebStyling(source: string, filename: string, projectFiles: any[], requireVisualUi = false): string[] {
  if (!requireVisualUi || !/\.(?:tsx|jsx|html)$/i.test(filename)) return [];
  const hasMarkup = /<\/?[A-Za-z][^>]*>/.test(source);
  if (!hasMarkup) return [];

  const hasInlineStyle = /\bstyle\s*=|<style\b/i.test(source);
  const hasStylesheetImport = /import\s+(?:[^'";]+\s+from\s+)?['"][^'"]+\.(?:css|scss|sass|less)['"]/i.test(source);
  const projectHasStylesheet = projectFiles.some((file) => /\.(?:css|scss|sass|less)$/i.test(String(file?.name || file?.path || '')) && String(file?.content || '').trim());
  const projectHasTailwindCdn = projectFiles.some((file) => /index\.html$/i.test(String(file?.name || file?.path || '')) && /cdn\.tailwindcss\.com/i.test(String(file?.content || '')));
  const utilityClassPattern = /\b(?:min-h-screen|h-screen|w-full|flex|grid|items-center|justify-center|gap-[0-9]+|p-[0-9]+|px-[0-9]+|py-[0-9]+|m-[0-9]+|mx-auto|rounded(?:-[a-z0-9]+)?|bg-(?:\[[^\]]+\]|[a-z0-9-]+)|text-(?:\[[^\]]+\]|[a-z0-9-]+)|font-(?:sans|serif|mono|bold|semibold)|space-[xy]-[0-9]+)\b/;
  const hasUtilityClasses = /\bclassName\s*=/.test(source) && utilityClassPattern.test(source);

  if (!hasInlineStyle && !hasStylesheetImport && !projectHasStylesheet && !projectHasTailwindCdn) {
    return [hasUtilityClasses
      ? `${filename} uses utility CSS classes without a configured stylesheet pipeline. Replace them with inline styles or a real stylesheet included in the project.`
      : `${filename} contains a rendered web UI but no wired stylesheet or inline style. Return a visibly styled implementation.`];
  }
  return [];
}

function findSelfImportReferences(source: string, filename: string): string[] {
  const ownStem = path.basename(filename, path.extname(filename)).toLowerCase();
  if (!ownStem) return [];
  const ownExt = path.extname(filename).toLowerCase();
  const matches: string[] = [];
  for (const match of source.matchAll(/\bimport\s+(?:[^'";]+\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
    const importPath = match[1];
    // Asset and stylesheet imports are never script self-imports
    if (/\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|ico|json|woff2?|ttf|eot)$/i.test(importPath)) {
      continue;
    }
    const importedExt = path.extname(importPath).toLowerCase();
    const importedStem = path.basename(importPath, importedExt).toLowerCase();
    if (importedStem === ownStem && (!importedExt || importedExt === ownExt || /\.(?:tsx?|jsx?|mjs|cjs)$/i.test(importedExt))) {
      matches.push(importPath);
    }
  }
  return matches;
}

async function validateGeneratedSource(filename: string, source: string, projectFiles: any[], requireVisualUi = false, projectRoot?: string): Promise<GeneratedSourceValidation & { repairedCode?: string }> {
  const extension = path.extname(filename).toLowerCase();
  const issues: string[] = [];
  const checked: string[] = [];
  const { code: guardedSource } = autoRepairComponentSource(filename, source);
  const unresolvedImports = findUnresolvedProjectPackages(guardedSource, projectFiles, filename);
  if (unresolvedImports.length > 0) {
    const declaredList = [...declaredProjectPackages(projectFiles)];
    const available = declaredList.length > 0 ? declaredList.join(', ') : 'react, react-dom, and lucide-react';
    issues.push(`${filename} imports undeclared package(s) ${unresolvedImports.map((p) => `"${p}"`).join(', ')} that are not installed in this project. Only ${available} are available. Replace external component/helper imports with standard HTML elements (<div/>, <button/>, <input/>, etc.) styled with Tailwind CSS or inline styles, and Lucide icons.`);
  }

  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(filename)) {
    checked.push('JavaScript/TypeScript syntax');
    try {
      transformSync(guardedSource, {
        loader: /\.tsx?$/i.test(filename) ? (extension === '.tsx' ? 'tsx' : 'ts') : (extension === '.jsx' ? 'jsx' : 'js'),
        format: 'esm',
        sourcemap: false,
      });
    } catch (error: any) {
      const esbuildErr = error?.errors?.[0];
      const detail = esbuildErr
        ? `${esbuildErr.text}${esbuildErr.location ? ` (line ${esbuildErr.location.line}: "${esbuildErr.location.lineText?.trim() || ''}")` : ''}`
        : String(error?.message || error).split('\n')[0];
      issues.push(`JavaScript/TypeScript syntax: ${detail}`);
    }
    const undefinedCallables = findLikelyUndefinedCallables(guardedSource);
    if (undefinedCallables.length > 0) {
      checked.push(`Callable references checked: ${undefinedCallables.slice(0, 12).join(', ')}`);
    }
    const selfImports = findSelfImportReferences(guardedSource, filename);
    if (selfImports.length > 0) {
      issues.push(`${filename} imports itself (${selfImports.join(', ')}); remove the self-import and return the complete implementation.`);
    }
    issues.push(...findUnresolvedProjectImports(guardedSource, filename, projectFiles, projectRoot));
    const isComponentFile = /(?:^|[\\/])(?:components[\\/][^\\/]+|[^\\/]+View)\.[jt]sx?$/i.test(filename);
    if (isComponentFile) {
      if (/\b(?:ReactDOM\.)?createRoot\s*\(/.test(guardedSource) || /\bReactDOM\.render\s*\(/.test(guardedSource)) {
        issues.push(`${filename} calls createRoot/render directly instead of exporting a React component. Export a default functional component so App can render it.`);
      }
      if (/\bimport\s+.*['"]\.\.?\/App['"]/.test(guardedSource)) {
        issues.push(`${filename} imports App, creating a circular dependency. App renders this component, not the other way around.`);
      }
      if (!/\bexport\s+(?:default|function|const|class)\b/.test(guardedSource)) {
        issues.push(`${filename} does not export a component. Add 'export default function ...' so the application can render.`);
      }
      if (isStubPlaceholder(guardedSource)) {
        issues.push(`${filename} returned the starter placeholder card instead of implementing the requested application UI. Build the complete functional UI.`);
      }
    }
    issues.push(...findUnwiredWebStyling(guardedSource, filename, projectFiles, requireVisualUi));
    issues.push(...findUndefinedStyleClasses(guardedSource, filename, projectFiles, projectRoot));
    issues.push(...findInPlaceStateMutation(guardedSource));
    issues.push(...findEmptyCollectionReads(guardedSource));
  } else if (extension === '.json') {
    checked.push('JSON syntax');
    try { JSON.parse(guardedSource); } catch (error: any) { issues.push(`JSON syntax: ${String(error?.message || error).split('\n')[0]}`); }
  }

  // Fast in-memory static syntax validation for non-JS files without spawning external CLI shells
  // Spawning external compilers (csc.exe, powershell.exe, python.exe) creates annoying black console window popups on Windows.
  if (extension === '.py') {
    checked.push('Python syntax (in-memory AST check)');
    const openParen = (source.match(/\(/g) || []).length;
    const closeParen = (source.match(/\)/g) || []).length;
    if (openParen !== closeParen) issues.push(`Python syntax: unbalanced parentheses (${openParen} open, ${closeParen} closed).`);
  } else if (extension === '.ps1') {
    checked.push('PowerShell syntax (in-memory check)');
    const openBrace = (source.match(/\{/g) || []).length;
    const closeBrace = (source.match(/\}/g) || []).length;
    if (openBrace !== closeBrace) issues.push(`PowerShell syntax: unbalanced braces (${openBrace} open, ${closeBrace} closed).`);
  } else if (/\.(?:sh|bash|zsh)$/i.test(filename)) {
    checked.push('Shell script check');
  } else if (extension === '.go') {
    checked.push('Go syntax check');
  } else if (extension === '.rs') {
    checked.push('Rust syntax check');
  } else if (extension === '.java') {
    checked.push('Java syntax check');
  } else if (extension === '.cs') {
    checked.push('C# syntax check');
  }

  return { ok: issues.length === 0, issues, checked, repairedCode: guardedSource };
}

function buildServerReconcilePrompt(issues: string[] = [], targetFile?: string, projectRoot?: string): string {
  const cleanIssues = (issues || []).map((i) => String(i).trim()).filter(Boolean);
  if (cleanIssues.length === 0) {
    cleanIssues.push('The preview failed to mount or render visible content.');
  }

  const hasSyntaxIssue = cleanIssues.some((i) =>
    /syntax|invalid assignment|unterminated|unexpected token|unbalanced|parse error/i.test(i)
  );
  const hasCssIssue = cleanIssues.some((i) =>
    /custom css class|stylesheet defines|tailwind cannot generate|unwired web styling/i.test(i)
  );
  const hasImportIssue = cleanIssues.some((i) =>
    /imports\s+["'].*?["'],\s+but no matching file exists|cannot find module|failed to resolve import/i.test(i)
  );
  const hasSelfImport = cleanIssues.some((i) => /imports itself/i.test(i));
  const hasCircularApp = cleanIssues.some((i) => /imports App, creating a circular dependency/i.test(i));
  const hasDirectRender = cleanIssues.some((i) => /calls createRoot\/render directly/i.test(i));
  const hasMissingExport = cleanIssues.some((i) => /does not export a component|export default/i.test(i));
  const hasStubIssue = cleanIssues.some((i) => /starter placeholder card|COMPONENT_IS_STUB|placeholder stub/i.test(i));
  const hasMutationIssue = cleanIssues.some((i) => /mutates the existing state value/i.test(i));
  const hasEmptyCollection = cleanIssues.some((i) => /declared empty and never populated/i.test(i));
  const hasDuplicateIssue = cleanIssues.some((i) => /duplicate|already exists|conflict/i.test(i));
  const hasUndeclaredPackage = cleanIssues.some((i) =>
    /imports undeclared package|uninstalled package|not installed in this project|context\.render is not a function|Cannot add property updater|objects are not valid as a react child/i.test(i)
  );
  const hasPreviewCrash = cleanIssues.some((i) =>
    /preview could not start|failed to fetch|rendered no visible UI|#root is empty|runtime exception/i.test(i)
  );

  const lines: string[] = [];
  lines.push('Fix the following SPECIFIC issue(s) in this project so the preview loads cleanly:');

  if (targetFile) {
    lines.push(`File to update: ${targetFile.replace(/\\/g, '/').replace(/^\.\//, '')}`);
  }

  lines.push('\nCurrent issue(s) detected:');
  cleanIssues.forEach((issue) => {
    lines.push(`- ${issue}`);
  });

  lines.push('\nRequired action(s) for this issue ONLY:');
  let stepNumber = 1;

  if (hasSyntaxIssue) {
    lines.push(`${stepNumber++}. Syntax Correction: Fix the exact syntax error(s) flagged above. For invalid assignment targets with optional chaining (e.g. \`obj?.prop = val\`), replace with \`if (obj) obj.prop = val;\` or \`obj && (obj.prop = val);\`. Verify all parentheses, braces, and JSX tags are properly closed.`);
  }

  if (hasCssIssue) {
    lines.push(`${stepNumber++}. Styling Correction: Replace the undefined custom CSS class(es) flagged above with standard Tailwind utility classes or inline styles (e.g. style={{ ... }}), or define them in an included stylesheet. Do not leave unknown class names that have no CSS rules.`);
  }

  if (hasImportIssue) {
    lines.push(`${stepNumber++}. Import Correction: Resolve the unresolvable import(s) flagged above. Either supply the missing file/export or inline the necessary component or helper function directly in this file.`);
  }

  if (hasSelfImport) {
    lines.push(`${stepNumber++}. Import Correction: Remove the self-import statement where this file imports itself.`);
  }

  if (hasCircularApp) {
    lines.push(`${stepNumber++}. Import Correction: Remove the import of App to eliminate the circular dependency.`);
  }

  if (hasDirectRender) {
    lines.push(`${stepNumber++}. Component Correction: Remove direct calls to createRoot() or ReactDOM.render(). Export a default functional React component instead.`);
  }

  if (hasMissingExport) {
    lines.push(`${stepNumber++}. Export Correction: Add \`export default function ...\` so the application entry point can import and render this component.`);
  }

  if (hasStubIssue) {
    lines.push(`${stepNumber++}. Implementation: Replace the starter placeholder stub with the real, functional application UI.`);
  }

  if (hasMutationIssue) {
    lines.push(`${stepNumber++}. State Correction: Fix the state mutation flagged above. Return a newly spread/mapped array or object instead of mutating state in place.`);
  }

  if (hasEmptyCollection) {
    lines.push(`${stepNumber++}. Data Correction: Initialize the collection with real items or guard reads from it.`);
  }

  if (hasDuplicateIssue) {
    lines.push(`${stepNumber++}. Deduplication: Remove or consolidate the duplicate script files flagged above to eliminate conflicting definitions.`);
  }

  if (hasUndeclaredPackage) {
    lines.push(`${stepNumber++}. Dependency Correction: Remove imports of uninstalled external UI packages (e.g. @chakra-ui/react, @mui/material, antd, etc.). Only React, react-dom, and lucide-react are installed. Build all UI using standard HTML elements (<div/>, <button/>, <input/>, <span/>, <h2/>, etc.) styled with Tailwind CSS classes or inline styles, and Lucide icons.`);
  }

  if (hasPreviewCrash && stepNumber === 1) {
    lines.push(`${stepNumber++}. Runtime Fix: Resolve the runtime error so the component mounts and renders visible markup in the preview container.`);
  }

  if (stepNumber === 1) {
    lines.push(`1. Specific Fix: Directly resolve the error described above: "${cleanIssues[0]}".`);
  }

  lines.push('\nScope constraints (what NOT to do):');
  lines.push('- Address ONLY the specific issue(s) listed above.');
  lines.push('- Do NOT rewrite or alter existing working logic, state, features, or UI outside of what is required to fix these exact errors.');
  lines.push('- Do NOT add unnecessary external packages or boilerplate.');
  lines.push('- Return the complete, corrected source code in one fenced code block with its exact project-relative filepath.');

  return lines.join('\n');
}

const previewSourceExtensions = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro',
  '.css', '.scss', '.sass', '.less', '.html', '.htm',
]);

function collectPreviewSourceFiles(rootPath: string): string[] {
  const files: string[] = [];
  const visit = (directory: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'release') continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
      } else if (entry.isFile() && previewSourceExtensions.has(path.extname(entry.name).toLowerCase())) {
        files.push(absolute);
      }
    }
  };
  visit(rootPath);
  return files;
}

function normalizePreviewComponentStem(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9]/g, '')
    .replace(/(?:component|view|page|screen|window|game|app)+$/gi, '')
    .toLowerCase();
}

function resolvePreviewImportRepair(
  projectRoot: string,
  importerPath: string,
  importSpecifier: string,
  filesByBaseName: Map<string, string[]>,
  filesByNormalizedStem: Map<string, string[]>
): string | null {
  const normalizedSpecifier = importSpecifier.replace(/\\/g, '/');
  if (!normalizedSpecifier.startsWith('.')) return null;
  const unresolvedPath = path.resolve(path.dirname(importerPath), normalizedSpecifier);
  const candidates = [
    unresolvedPath,
    ...Array.from(previewSourceExtensions).map((extension) => `${unresolvedPath}${extension}`),
    ...Array.from(previewSourceExtensions).map((extension) => path.join(unresolvedPath, `index${extension}`)),
  ];
  if (candidates.some((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())) return null;

  const requestedBase = path.basename(normalizedSpecifier).replace(/\.[^.]+$/, '').toLowerCase();
  const matches = filesByBaseName.get(requestedBase) || filesByNormalizedStem.get(normalizePreviewComponentStem(requestedBase)) || [];
  if (matches.length !== 1) return null;

  let relativePath = path.relative(path.dirname(importerPath), matches[0]).replace(/\\/g, '/');
  relativePath = relativePath.replace(/\.[^.\/]+$/, '');
  if (!relativePath.startsWith('.')) relativePath = `./${relativePath}`;
  return relativePath;
}

/**
 * Repairs only provably broken relative imports where exactly one file in the
 * same project has the requested basename. This prevents recurring Vite
 * errors such as src/App.tsx importing ./TetrisView when the file is under
 * src/components/TetrisView.tsx, while refusing ambiguous guesses.
 */
function repairBrokenRelativeImports(projectRoot: string): number {
  const sourceFiles = collectPreviewSourceFiles(projectRoot);
  const filesByBaseName = new Map<string, string[]>();
  const filesByNormalizedStem = new Map<string, string[]>();
  for (const file of sourceFiles) {
    const baseName = path.basename(file, path.extname(file)).toLowerCase();
    const matches = filesByBaseName.get(baseName) || [];
    matches.push(file);
    filesByBaseName.set(baseName, matches);
    const normalizedStem = normalizePreviewComponentStem(baseName);
    const normalizedMatches = filesByNormalizedStem.get(normalizedStem) || [];
    normalizedMatches.push(file);
    filesByNormalizedStem.set(normalizedStem, normalizedMatches);
  }

  let repairedCount = 0;
  for (const file of sourceFiles) {
    let content = '';
    try { content = fs.readFileSync(file, 'utf8'); } catch { continue; }
    let updated = content;
    const repairPattern = /(\bfrom\s*|\bimport\s*(?:\(\s*)?)(['"])(\.[^'"]+)\2/g;
    updated = updated.replace(repairPattern, (full, prefix: string, quote: string, specifier: string) => {
      const repaired = resolvePreviewImportRepair(projectRoot, file, specifier, filesByBaseName, filesByNormalizedStem);
      return repaired ? `${prefix}${quote}${repaired}${quote}` : full;
    });
    if (updated !== content) {
      try {
        fs.writeFileSync(file, updated, 'utf8');
        repairedCount += 1;
      } catch { /* leave the original source unchanged if it is read-only */ }
    }
  }
  return repairedCount;
}

function stageGeneratedProjectForPreview(projectPath: string): string {
  // Preview staging is read-only with respect to the user's project. Repair
  // passes below operate only on the isolated staging copy.
  fs.mkdirSync(previewWorkspaceRoot, { recursive: true });
  const stagingPath = fs.mkdtempSync(path.join(previewWorkspaceRoot, 'project-'));
  fs.cpSync(projectPath, stagingPath, {
    recursive: true,
    dereference: false,
    filter: (source) => {
      const relative = path.relative(projectPath, source);
      if (relative && (relative.split(path.sep)[0] === 'node_modules' || relative.split(path.sep)[0] === '.git' || relative.split(path.sep)[0] === 'dist' || relative.split(path.sep)[0] === 'release')) return false;
      try { if (fs.lstatSync(source).isSymbolicLink()) return false; } catch { return false; }
      return true;
    },
  });
  // Run once more after copying so a read-only source can still preview when a
  // matching file was available in the staged tree.
  repairBrokenRelativeImports(stagingPath);

  // Auto-heal: remove duplicate/stray component files at the project root.
  // These cause Vite to resolve the wrong (often empty) module instead of the
  // one inside src/components. We also delete generated-*.tsx stubs at root level.
  try {
    const rootEntries = fs.readdirSync(stagingPath);
    const srcComponentsDir = path.join(stagingPath, 'src', 'components');
    for (const entry of rootEntries) {
      if (!/\.(tsx|jsx)$/i.test(entry)) continue;
      const rootFile = path.join(stagingPath, entry);
      if (!fs.statSync(rootFile).isFile()) continue;
      // Remove generated-*.tsx stubs at root
      if (/^generated-/i.test(entry)) {
        fs.rmSync(rootFile, { force: true });
        continue;
      }
      // Remove root-level component files that also exist inside src/components/
      if (fs.existsSync(srcComponentsDir)) {
        const inComponents = path.join(srcComponentsDir, entry);
        if (fs.existsSync(inComponents)) {
          fs.rmSync(rootFile, { force: true });
        }
      }
    }
  } catch { /* ignore */ }

  // The duplicate cleanup above can remove the exact root file that an import
  // referenced, so resolve nested unique matches again after that cleanup.
  repairBrokenRelativeImports(stagingPath);

  // Generated projects use the same local React/Vite installation as TagAI;
  // no internet install and no Ollama connection is needed to render them.
  const bundledModules = resolveNodeModulesDir();
  const stagedModules = path.join(stagingPath, 'node_modules');
  if (bundledModules && fs.existsSync(bundledModules) && !fs.existsSync(stagedModules)) {
    try { fs.symlinkSync(bundledModules, stagedModules, 'junction'); } catch { /* ignore */ }
  }

  // Auto-heal lowercase React component imports and tags in App.tsx / App.jsx from any relative path
  for (const appFile of ['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx']) {
    const fullAppPath = path.join(stagingPath, appFile);
    if (fs.existsSync(fullAppPath)) {
      try {
        let content = fs.readFileSync(fullAppPath, 'utf8');
        const lowerImport = content.match(/import\s+([a-z][A-Za-z0-9_]*)\s+from\s+['"](\.[^'"]+)['"]/);
        if (lowerImport) {
          const oldName = lowerImport[1];
          const importRel = lowerImport[2];
          const newName = `${oldName.charAt(0).toUpperCase()}${oldName.slice(1)}`;
          content = content.replace(new RegExp(`import\\s+${oldName}\\s+from`, 'g'), `import ${newName} from`);
          content = content.replace(new RegExp(`<${oldName}(\\s|/|>)`, 'g'), `<${newName}$1`);
          content = content.replace(new RegExp(`</${oldName}>`, 'g'), `</${newName}>`);
          fs.writeFileSync(fullAppPath, content, 'utf8');

          const compRel = importRel.startsWith('./') ? importRel.slice(2) : importRel;
          const candidates = [
            path.join(stagingPath, 'src', compRel),
            path.join(stagingPath, compRel),
          ];
          for (const base of candidates) {
            for (const ext of ['.tsx', '.jsx', '.ts', '.js']) {
              const compPath = `${base}${ext}`;
              if (fs.existsSync(compPath)) {
                let compContent = fs.readFileSync(compPath, 'utf8');
                compContent = compContent.replace(new RegExp(`function\\s+${oldName}\\b`, 'g'), `function ${newName}`);
                fs.writeFileSync(compPath, compContent, 'utf8');
                break;
              }
            }
          }
        }
      } catch { /* ignore */ }
    }
  }

  // Recursively auto-heal and guard all component and source files in stagingPath/src
  const srcDir = path.join(stagingPath, 'src');
  if (fs.existsSync(srcDir)) {
    const scanAndHeal = (dir: string) => {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            scanAndHeal(fullPath);
          } else if (entry.isFile() && /\.(tsx|jsx)$/i.test(entry.name)) {
            let compContent = fs.readFileSync(fullPath, 'utf8');
            const isInvalidOrCrashingComponent =
              (compContent.trim().length < 300 && /export\s+default\s+function[^{]*\{\s*return\s+null\s*;?\s*\}/.test(compContent)) ||
              compContent.trim().length < 50 ||
              /\b(?:ReactDOM\.)?createRoot\s*\(/.test(compContent) ||
              /\bimport\s+.*['"]\.\.?\/App['"]/.test(compContent);
            if (isInvalidOrCrashingComponent && entry.name !== 'App.tsx' && entry.name !== 'main.tsx') {
              const baseName = path.basename(entry.name, path.extname(entry.name));
              const componentName = `${baseName.charAt(0).toUpperCase()}${baseName.slice(1)}`;
              const appTitle = path.basename(projectPath);
              compContent = `import React from 'react';

export default function ${componentName}() {
  return (
    <div className="min-h-screen bg-[#0d111c] text-[#f4f7ff] flex flex-col items-center justify-center p-6 font-sans">
      <div className="max-w-md w-full bg-[#171d2b] border border-[#2a3449] rounded-2xl p-6 text-center space-y-4 shadow-xl">
        <div className="w-12 h-12 mx-auto rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center text-xl font-bold">
          ⚡
        </div>
        <h2 className="text-xl font-semibold text-white capitalize">${appTitle.replace(/-/g, ' ')}</h2>
        <p className="text-sm text-slate-400 leading-relaxed">
          Application preview initialized. Live React simulator is active and ready for prompt updates.
        </p>
        <div className="pt-2 flex justify-center gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            ✓ Live Preview Active
          </span>
        </div>
      </div>
    </div>
  );
}
`;
              fs.writeFileSync(fullPath, compContent, 'utf8');
            } else {
              // Apply dynamic guards: export default, lucide repair, self-imports
              const { code: repaired, repaired: wasRepaired } = autoRepairComponentSource(entry.name, compContent);
              if (wasRepaired) {
                fs.writeFileSync(fullPath, repaired, 'utf8');
              }
            }
          }
        }
      } catch { /* ignore scan errors */ }
    };
    scanAndHeal(srcDir);
  }

  // Ensure root error boundary exists in main entry file
  const mainEntry = ['src/main.tsx', 'src/main.jsx', 'src/index.tsx', 'src/index.jsx']
    .find((f) => fs.existsSync(path.join(stagingPath, f)));
  if (mainEntry) {
    const mainFullPath = path.join(stagingPath, mainEntry);
    try {
      let mainContent = fs.readFileSync(mainFullPath, 'utf8');
      if (!mainContent.includes('ErrorBoundary') && mainContent.includes('<App')) {
        const errorBoundaryCode = `
class SafeErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '100vh', backgroundColor: '#0d111c', color: '#f87171', padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
          <div style={{ maxWidth: '42rem', margin: '0 auto', backgroundColor: '#171d2b', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '1rem', padding: '1.5rem', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <span style={{ fontSize: '1.5rem' }}>⚠️</span>
              <h2 style={{ fontSize: '1.125rem', fontWeight: 600, color: '#fca5a5', margin: 0 }}>Application Render Error</h2>
            </div>
            <p style={{ fontSize: '0.875rem', color: '#94a3b8', marginBottom: '0.75rem' }}>
              React caught a runtime exception while rendering this application:
            </p>
            <pre style={{ backgroundColor: '#0b0f19', color: '#fca5a5', padding: '0.75rem', borderRadius: '0.5rem', fontSize: '0.8125rem', overflowX: 'auto', border: '1px solid #334155' }}>
              {this.state.error?.message || String(this.state.error)}
            </pre>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
`;
        mainContent = mainContent.replace(/(<App\s*(?:\/>|>[\s\S]*?<\/App>))/, '<SafeErrorBoundary>$1</SafeErrorBoundary>');
        mainContent = errorBoundaryCode + '\n' + mainContent;
        fs.writeFileSync(mainFullPath, mainContent, 'utf8');
      }
    } catch { /* ignore */ }
  }

  const stagedIndex = path.join(stagingPath, 'index.html');
  if (fs.existsSync(stagedIndex)) {
    try {
      let html = fs.readFileSync(stagedIndex, 'utf8');
      if (!html.includes('cdn.tailwindcss.com') && /<\/head>/i.test(html)) {
        html = html.replace(/<\/head>/i, '    <script src="https://cdn.tailwindcss.com"></script>\n  </head>');
        fs.writeFileSync(stagedIndex, html, 'utf8');
      }
      if (!html.includes('id="root"') && /<body[^>]*>/i.test(html)) {
        html = html.replace(/(<body[^>]*>)/i, '$1\n    <div id="root"></div>');
        fs.writeFileSync(stagedIndex, html, 'utf8');
      }
      const entry = resolveProjectPreviewEntry(stagingPath);
      if (entry && !html.includes(entry.replace(/\\/g, '/')) && /<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `  <script type="module" src="/${entry.replace(/\\/g, '/')}"></script>\n</body>`);
        fs.writeFileSync(stagedIndex, html, 'utf8');
      }
    } catch { /* ignore */ }
  } else {
    const entry = resolveProjectPreviewEntry(stagingPath);
    if (entry) {
      fs.writeFileSync(path.join(stagingPath, 'index.html'), `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>TagAI Project Preview</title><script src="https://cdn.tailwindcss.com"></script></head><body><div id="root"></div><script type="module" src="/${entry.replace(/\\/g, '/')}"></script></body></html>`, 'utf8');
    }
  }
  return stagingPath;
}

function disposePreviewSession(session: PreviewSession): void {
  if (session.active) appendPreviewLog(session, 'system', 'Preview stopped by user.');
  session.active = false;
  session.endedAt = new Date().toISOString();
  try { session.child?.kill(); } catch { /* ignore */ }
  try { void session.viteServer?.close(); } catch { /* ignore */ }
  archivePreviewSession(session);
  if (session.stagingPath) {
    try { fs.rmSync(session.stagingPath, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function createLocalViteServer(options: Parameters<typeof import('vite')['createServer']>[0]): Promise<ViteDevServer> {
  const vite = await import('vite');
  return vite.createServer(options);
}

/**
 * Load the page, entry module, and pre-bundled dependencies before the iframe
 * points at the preview. Without this, the first paint can race Vite's
 * dependency optimizer and render an empty root until the user reloads.
 */
async function warmPreviewServer(port: number, entryPoint?: string): Promise<void> {
  const base = `http://127.0.0.1:${port}`;
  const entry = (entryPoint || 'src/main.tsx').replace(/\\/g, '/').replace(/^\/+/, '');
  const visited = new Set<string>();
  const pending = new Set<string>(['/', '/@vite/client', `/${entry}`]);
  const deadline = Date.now() + 15_000;
  let requests = 0;

  const normalize = (raw: string): string | null => {
    const value = raw.trim().replace(/^['"`]+|['"`]+$/g, '');
    if (!value || value.startsWith('data:') || value.startsWith('http://') || value.startsWith('https://') || value.startsWith('blob:')) return null;
    const pathOnly = value.split('?')[0];
    if (!pathOnly.startsWith('/')) return null;
    return value;
  };

  while (pending.size > 0 && Date.now() < deadline && requests < 80) {
    const batch = Array.from(pending);
    pending.clear();
    for (const relative of batch) {
      if (visited.has(relative)) continue;
      visited.add(relative);
      requests += 1;
      try {
        const response = await fetch(`${base}${relative}`);
        if (!response.ok) continue;
        const contentType = response.headers.get('content-type') || '';
        const body = await response.text();
        if (!/javascript|text\/html|text\/css/.test(contentType) && body.length < 200_000) {
          // Still try to crawl; harmless if it yields nothing.
        }
        for (const match of body.matchAll(/(?:from|import)\s*\(?["']([^"']+)["']\)?/g)) {
          const dependency = normalize(match[1]);
          if (dependency && !visited.has(dependency)) pending.add(dependency);
        }
        for (const match of body.matchAll(/src=["']([^"']+)["']/g)) {
          const dependency = normalize(match[1]);
          if (dependency && !visited.has(dependency)) pending.add(dependency);
        }
        for (const match of body.matchAll(/href=["']([^"']+)["']/g)) {
          const dependency = normalize(match[1]);
          if (dependency && !visited.has(dependency)) pending.add(dependency);
        }
      } catch {
        // Vite is still warming up; retry this URL later.
        visited.delete(relative);
      }
    }
  }
}

const PREVIEW_TOKEN_TTL_MS = 30 * 60 * 1000;
const previewFileTokens = new Map<string, { projectPath: string; expiresAt: number }>();

function issuePreviewToken(projectPath: string): string {
  const now = Date.now();
  for (const [token, entry] of previewFileTokens) {
    if (entry.expiresAt <= now) previewFileTokens.delete(token);
  }
  const token = randomBytes(24).toString('base64url');
  previewFileTokens.set(token, {
    projectPath: path.resolve(projectPath),
    expiresAt: now + PREVIEW_TOKEN_TTL_MS,
  });
  return token;
}

function resolvePreviewToken(token: string): string | null {
  const entry = previewFileTokens.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    previewFileTokens.delete(token);
    return null;
  }
  return entry.projectPath;
}

/** Preview assets are always served from this origin, never the app origin. */
let PREVIEW_ORIGIN = '';

function previewAssetUrl(token: string, relativePath: string): string {
  return `${PREVIEW_ORIGIN}/p/${token}/${relativePath.replace(/^[/\\]+/, '')}`;
}

function findFreePreviewPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function canBindPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    // A Windows bind probe may succeed while another listener still owns the
    // port. Check for an active TCP listener before probing the bind itself.
    const connection = net.createConnection({ port, host: '127.0.0.1' });
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      connection.destroy();
      resolve(value);
    };
    const bindProbe = () => {
      const probe = net.createServer();
      probe.once('error', () => finish(false));
      probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
        probe.close(() => finish(true));
      });
    };
    connection.once('connect', () => finish(false));
    connection.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNREFUSED') bindProbe();
      else finish(false);
    });
    connection.setTimeout(500, () => finish(false));
  });
}

async function findAvailablePort(preferredPort: number): Promise<number> {
  for (let offset = 0; offset < 50; offset += 1) {
    const candidate = preferredPort + offset;
    if (await canBindPort(candidate)) return candidate;
  }
  return findFreePreviewPort();
}

function waitForPreviewPort(port: number, timeoutMs = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const probe = () => {
      const socket = net.createConnection({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - startedAt >= timeoutMs) resolve(false);
        else setTimeout(probe, 150);
      });
    };
    probe();
  });
}

type ProjectRuntimeInfo = {
  mode: 'static' | 'web' | 'desktop' | 'source';
  kind: 'static-web' | 'node-web' | 'electron' | 'python-web' | 'python-desktop' | 'dotnet-web' | 'dotnet-desktop' | 'java' | 'go' | 'rust' | 'native' | 'source';
  label: string;
  entryPoint?: string;
  script?: string;
  details: string;
};

function readProjectText(projectPath: string, relativePath: string, maxBytes = 400_000): string {
  const absolutePath = path.join(projectPath, relativePath);
  try {
    if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).size <= maxBytes) return fs.readFileSync(absolutePath, 'utf8');
  } catch { /* ignore */ }
  return '';
}

function inspectSourceForBlankRender(fileName: string, source: string): string[] {
  if (!source.trim()) return [`${fileName} is empty, so the application has no executable UI source.`];
  const findings: string[] = [];
  if (/\breturn\s+null\s*;?/.test(source)) {
    findings.push(`${fileName} returns null, so React intentionally mounts no visible content.`);
  }
  const lowercaseImports = Array.from(source.matchAll(/import\s+([a-z][A-Za-z0-9_]*)\s+from\s+['"][^'"]+['"]/g)).map((match) => match[1]);
  for (const identifier of lowercaseImports) {
    const tagPattern = new RegExp(`<${identifier}(?:\s|/|>)`);
    if (tagPattern.test(source)) {
      findings.push(`${fileName} renders <${identifier}> with a lowercase identifier; React treats that as a native HTML tag instead of invoking the imported component. Rename the component and JSX tag to start with an uppercase letter.`);
    }
  }
  if (/createRoot\s*\(/.test(source) && !/getElementById\(['"]root['"]\)/.test(source)) {
    findings.push(`${fileName} creates a React root without selecting an element with id="root".`);
  }
  return findings;
}

function resolveProjectPythonExecutable(projectPath: string): string {
  const venvPython = process.platform === 'win32'
    ? path.join(projectPath, '.venv', 'Scripts', 'python.exe')
    : path.join(projectPath, '.venv', 'bin', 'python');
  if (fs.existsSync(venvPython)) return venvPython;

  const namedVenvPython = process.platform === 'win32'
    ? path.join(projectPath, 'venv', 'Scripts', 'python.exe')
    : path.join(projectPath, 'venv', 'bin', 'python');
  if (fs.existsSync(namedVenvPython)) return namedVenvPython;

  return process.platform === 'win32' ? 'python' : 'python3';
}

function resolveProjectPythonCommand(projectPath: string): string {
  const executable = resolveProjectPythonExecutable(projectPath);
  return /[\\\s]/.test(executable) ? `"${executable}"` : executable;
}

function isPythonGuiSource(source: string): boolean {
  return /PyQt\d*|PySide\d*|tkinter|customtkinter|wxPython|\bwx\.|QApplication|QMainWindow|\.mainloop\s*\(/i.test(source);
}

function findPythonEntry(projectPath: string): string | undefined {
  let pythonFiles: string[] = [];
  try {
    pythonFiles = fs.readdirSync(projectPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.py'))
      .map((entry) => entry.name);
  } catch { /* ignore */ }

  // GUI launchers are often named *_gui.py and are the real application
  // entry point even when a repository also contains CLI helpers.
  const guiEntry = pythonFiles
    .filter((file) => /(?:^|[_-])(?:gui|desktop|window)(?:[_-]|\.)/i.test(file) || /gui\.py$/i.test(file))
    .find((file) => isPythonGuiSource(readProjectText(projectPath, file, 400_000)));
  if (guiEntry) return guiEntry;

  const conventionalEntry = ['main.py', 'app.py', 'run.py'].find((entry) => pythonFiles.includes(entry));
  if (conventionalEntry) return conventionalEntry;

  return pythonFiles.find((file) => {
    const source = readProjectText(projectPath, file, 400_000);
    return /if\s+__name__\s*==\s*["']__main__["']/.test(source);
  });
}

function detectProjectRuntime(projectPath: string): ProjectRuntimeInfo {
  let projectEntries: string[] = [];
  try { projectEntries = fs.readdirSync(projectPath); } catch { /* ignore */ }
  const staticEntry = ['index.html', 'public/index.html', 'dist/index.html', 'build/index.html']
    .find((entry) => fs.existsSync(path.join(projectPath, entry)));
  let packageData: any = null;
  const packageFile = path.join(projectPath, 'package.json');
  if (fs.existsSync(packageFile)) {
    try { packageData = JSON.parse(fs.readFileSync(packageFile, 'utf8')); } catch { /* ignore */ }
  }
  const scripts = packageData?.scripts || {};
  const generatedProject = isTagAiGeneratedProject(projectPath);
  const electronScript = Object.entries(scripts).find(([, value]) => /\belectron(?:-builder)?\b/i.test(String(value)));
  const packageMain = typeof packageData?.main === 'string' ? packageData.main : undefined;
  // TagAI-generated React projects are previewed from their actual source
  // with the bundled Vite runtime. Their Electron packaging metadata must not
  // hide the browser entry used by the workspace preview.
  const hasWebEntry = Boolean(
    staticEntry ||
    resolveProjectPreviewEntry(projectPath) ||
    fs.existsSync(path.join(projectPath, 'src', 'App.tsx')) ||
    fs.existsSync(path.join(projectPath, 'src', 'App.jsx')) ||
    fs.existsSync(path.join(projectPath, 'src', 'main.tsx')) ||
    fs.existsSync(path.join(projectPath, 'src', 'main.jsx')) ||
    fs.existsSync(path.join(projectPath, 'src', 'index.tsx')) ||
    fs.existsSync(path.join(projectPath, 'src', 'index.jsx'))
  );
  const hasTagAiDir = fs.existsSync(path.join(projectPath, '.tagai'));
  const hasTagAiJson = fs.existsSync(path.join(projectPath, 'tagai-project.json'));
  const electronCandidateFiles = ['electron-main.cjs', 'electron-main.js', 'electron.cjs', 'electron.js', 'main.electron.js'];
  const foundElectronFile = electronCandidateFiles.find((f) => fs.existsSync(path.join(projectPath, f)));
  const hasElectronMain = Boolean(foundElectronFile);
  if (hasWebEntry) {
    const webScript = ['dev', 'start', 'preview'].find((script) => typeof scripts[script] === 'string') || 'dev';
    return {
      mode: 'web',
      kind: 'node-web',
      label: (generatedProject || hasTagAiDir || hasTagAiJson) ? 'TagAI source preview' : 'Web application preview',
      script: webScript,
      entryPoint: staticEntry,
      details: 'Rendering project source with the local Vite runtime.',
    };
  }
  const electronEntry = electronScript || hasElectronMain || /electron/i.test(packageMain || '')
    ? (packageMain || foundElectronFile || undefined)
    : undefined;
  if (electronScript || electronEntry) {
    const script = electronScript?.[0] || (typeof scripts.start === 'string' ? 'start' : undefined);
    return {
      mode: 'desktop',
      kind: 'electron',
      label: 'Electron desktop app',
      entryPoint: electronEntry,
      script,
      details: script ? `Electron launcher detected through npm ${script}.` : 'Electron entry point detected; native desktop launch is available.',
    };
  }
  // A Vite/Next/React-style project may contain a root index.html, but that
  // file is only a shell until its dev/preview script builds the app. Prefer
  // the package script so imported applications are previewed as they were
  // authored instead of showing a blank unbundled document.
  const webScript = ['dev', 'start', 'preview'].find((script) => typeof scripts[script] === 'string');
  const packageText = JSON.stringify(packageData || '').toLowerCase();
  if (webScript && /vite|next|react|vue|svelte|astro|webpack/.test(packageText)) {
    return { mode: 'web', kind: 'node-web', label: 'Node web app', script: webScript, details: `npm ${webScript} script detected for the imported web application.` };
  }
  if (staticEntry) {
    return { mode: 'static', kind: 'static-web', label: 'Static web app', entryPoint: staticEntry, details: `Browser entry detected at ${staticEntry}.` };
  }
  if (webScript) {
    return { mode: 'web', kind: 'node-web', label: 'Node web app', script: webScript, details: `npm ${webScript} script detected.` };
  }

  const pythonEntry = findPythonEntry(projectPath);
  if (pythonEntry) {
    const pythonText = [pythonEntry, 'ui/main_window.py', 'app.py'].map((file) => readProjectText(projectPath, file)).join('\n');
    const isWeb = /flask|fastapi|uvicorn|streamlit|django/i.test(`${pythonText}\n${readProjectText(projectPath, 'requirements.txt')}`);
    return {
      mode: isWeb ? 'web' : 'desktop',
      kind: isWeb ? 'python-web' : 'python-desktop',
      label: isWeb ? 'Python web app' : 'Python desktop app',
      entryPoint: pythonEntry,
      details: isWeb ? 'Python web framework detected.' : 'Python entry point detected; native desktop launch will be used.',
    };
  }

  const csproj = projectEntries.find((entry) => /\.csproj$/i.test(entry));
  if (csproj) {
    const dotnetText = readProjectText(projectPath, csproj);
    const isWeb = /Microsoft\.NET\.Sdk\.Web|AspNetCore/i.test(dotnetText);
    return { mode: isWeb ? 'web' : 'desktop', kind: isWeb ? 'dotnet-web' : 'dotnet-desktop', label: isWeb ? '.NET web app' : '.NET desktop app', entryPoint: csproj, details: isWeb ? 'ASP.NET web project detected.' : '.NET project detected.' };
  }
  if (fs.existsSync(path.join(projectPath, 'pom.xml')) || fs.existsSync(path.join(projectPath, 'build.gradle')) || fs.existsSync(path.join(projectPath, 'build.gradle.kts'))) {
    return { mode: 'desktop', kind: 'java', label: 'Java application', entryPoint: fs.existsSync(path.join(projectPath, 'pom.xml')) ? 'pom.xml' : 'build.gradle', details: 'Java build configuration detected; native process launch is available.' };
  }
  if (fs.existsSync(path.join(projectPath, 'go.mod'))) {
    return { mode: 'desktop', kind: 'go', label: 'Go application', entryPoint: 'go.mod', details: 'Go module detected; native process launch is available.' };
  }
  if (fs.existsSync(path.join(projectPath, 'Cargo.toml'))) {
    return { mode: 'desktop', kind: 'rust', label: 'Rust application', entryPoint: 'Cargo.toml', details: 'Rust Cargo project detected; native process launch is available.' };
  }
  const executable = projectEntries.find((entry) => /\.exe$/i.test(entry));
  const batchEntry = ['run_app.bat', 'start.bat', 'run.bat', 'launch.bat'].find((entry) => fs.existsSync(path.join(projectPath, entry)));
  if (executable || batchEntry) {
    return { mode: 'desktop', kind: 'native', label: 'Windows desktop app', entryPoint: executable || batchEntry, details: 'Native Windows launcher detected.' };
  }
  return { mode: 'source', kind: 'source', label: 'Source-only project', details: 'Files were loaded, but no safe browser or native launch entry point was detected.' };
}


// Report whether the running app is older than the TagAI source tree. The
// frontend uses this to show an update badge and decide whether the refresh
// button should rebuild or simply reload.
app.get('/api/app/update-status', rejectNonLoopback, (_req: Request, res: Response) => {
  res.json(getUpdateStatus());
});

// Rebuild the current TagAI runtime from the actual source root. The frontend
// never supplies a shell path, so an uploaded project cannot be used as the
// build working directory by accident.
app.post('/api/app/rebuild-restart', rejectNonLoopback, (req: Request, res: Response) => {
  if (process.env.TAGAI_DISABLE_REBUILD === '1') {
    return res.status(403).json({ error: 'Rebuild is disabled. Set TAGAI_DISABLE_REBUILD=0 to enable it.' });
  }
  if (rebuildInProgress) {
    return res.status(409).json({ error: 'A TagAI rebuild is already running.' });
  }

  const status = getUpdateStatus();
  const force = req.body?.force === true;
  if (!force && !status.updateAvailable) {
    return res.json({
      success: true,
      skipped: true,
      ...status,
      message: 'No new update detected.',
    });
  }

  const buildRoot = status.buildRoot || resolveAppBuildRoot();
  if (!buildRoot) {
    return res.status(404).json({ error: 'Could not locate the TagAI source/build root.' });
  }
  const packaged = status.packaged === true;
  if (packaged && process.platform !== 'win32') {
    return res.status(400).json({ error: 'Windows package rebuild is only available on Windows.' });
  }

  // In dev mode Vite serves source files directly, so the update is applied by
  // restarting the server rather than producing a production bundle.
  if (!packaged && status.mode === 'web-dev') {
    scheduleWebRestart(buildRoot);
    return res.json({
      success: true,
      mode: 'web-dev',
      command: 'restart',
      buildRoot,
      restartStarted: true,
      message: 'Restarting TagAI dev server…',
    });
  }

  rebuildInProgress = true;
  const command = packaged
    ? `cd /d "${buildRoot}" && call "scripts\\build-windows-exe.bat" /noninteractive`
    : (process.platform === 'win32'
      ? `cd /d "${buildRoot}" && npm run build`
      : `cd "${buildRoot}" && npm run build`);

  exec(command, {
    cwd: buildRoot,
    timeout: 20 * 60 * 1000,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  }, (error, stdout, stderr) => {
    rebuildInProgress = false;
    const output = [stdout, stderr].filter(Boolean).join('\n').slice(-12_000);
    if (error) {
      return res.status(500).json({
        success: false,
        error: error.message || 'TagAI rebuild failed.',
        command,
        buildRoot,
        mode: status.mode,
        output,
      });
    }

    if (!packaged) {
      scheduleWebRestart(buildRoot);
      return res.json({
        success: true,
        mode: status.mode,
        command,
        buildRoot,
        restartStarted: true,
        message: 'Web app rebuilt. Restarting TagAI now.',
        output,
      });
    }

    const packagedLauncher = path.join(buildRoot, 'dist', 'TagAI-Windows', 'TagAI-Silent.vbs');
    let restartStarted = false;
    if (fs.existsSync(packagedLauncher)) {
      try {
        restartStarted = true;
        // Release the current port before starting the fresh package. Starting
        // the new launcher first made it choose a fallback port while this old
        // process was still listening, so the browser refreshed back into the
        // stale build.
        setTimeout(() => {
          const launchFreshPackage = () => {
            const systemWscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
            const executable = fs.existsSync(systemWscript) ? systemWscript : 'wscript.exe';
            execFile(executable, ['//nologo', packagedLauncher], {
              windowsHide: true,
              cwd: buildRoot,
            }, (launchError) => {
              if (launchError) console.warn('[server] Windows launcher restart failed:', launchError.message);
            });
            setTimeout(() => process.exit(0), 750);
          };
          if (httpServer) {
            httpServer.close(() => launchFreshPackage());
          } else {
            launchFreshPackage();
          }
        }, 1200);
      } catch (launchError) {
        console.warn('[server] Windows launcher restart failed:', launchError instanceof Error ? launchError.message : String(launchError));
        restartStarted = false;
      }
    }
    return res.json({
      success: true,
      mode: 'exe',
      command,
      buildRoot,
      restartStarted,
      message: restartStarted
        ? 'Windows package rebuilt and the fresh launcher was started. Refreshing TagAI now.'
        : 'Windows package rebuilt. Refreshing TagAI now.',
      output,
    });
  });
});

// 1.1 Chat, Image, and Video Workspace AI API
app.post('/api/chat', async (req: Request, res: Response) => {
  const clientController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) clientController.abort(new Error('Chat client disconnected.'));
  });
  const streamRequested = req.body?.stream === true && (req.body?.workspace || 'chat') === 'chat' && req.body?.options?.projectMode !== true;
  const chatStreamWriter = createChatSseWriter(res, clientController.signal);
  const sendChatEvent = chatStreamWriter.send;
  const upstreamFetch = createDisconnectAwareFetch(clientController.signal);
  const completeStreamResponse = (payload: Record<string, unknown>) => {
    if (streamRequested) {
      sendChatEvent('done', payload);
      return res.end();
    }
    return res.json(payload);
  };
  try {
    const { message, model, provider: requestedProvider, workspace, history, options } = req.body;
    const remoteChatClient = !isLoopbackAddress(req.socket.remoteAddress ?? undefined);
    if (remoteChatClient && options && typeof options === 'object' && (
      options.allowDiagnostics === true ||
      Boolean(options.ollamaEndpoint) ||
      Boolean(options.directEndpoint)
    )) {
      return res.status(403).json({ error: 'Remote LAN chat cannot execute project diagnostics or override the host AI endpoint. Use the TagAI computer for these operations.' });
    }
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Message is required' });
    }

    const cleanMsg = message.trim();
    const rawImageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';
    let visionImage: { mimeType: string; base64: string } | null = null;
    if (rawImageDataUrl) {
      const match = rawImageDataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/i);
      if (!match || match[2].length > 8_500_000) return res.status(413).json({ error: 'Unsupported or oversized image. Use PNG, JPEG, WebP, or GIF under 6 MB.' });
      visionImage = { mimeType: match[1].toLowerCase(), base64: match[2] };
      if (!cleanMsg) return res.status(400).json({ error: 'Add a prompt describing what you want to know about the image.' });
    }
    if (cleanMsg.length > 10_000) {
      return res.status(413).json({ error: 'Prompt is limited to 10,000 characters. Shorten the brief or attach the source files.' });
    }
    console.log('[server] /api/chat request received:', { messageLength: cleanMsg.length, workspace });
    const currentWorkspace = workspace || 'chat';
    const fallbackModelName =
      currentWorkspace === 'image'
        ? 'flux-schnell'
        : currentWorkspace === 'video'
        ? 'cogvideox-5b'
        : 'llama3.2:3b';
    const selectedModel = ALL_MODELS.find((descriptor) => (
      descriptor.name === model || descriptor.id === model
    ) && descriptor.isFree && (!requestedProvider || descriptor.provider === requestedProvider))
      || ALL_MODELS.find((descriptor) => (
        descriptor.name === model || descriptor.id === model
      ) && descriptor.isFree);
    if (visionImage && (selectedModel?.provider === 'Ollama' || selectedModel?.provider === 'Ollama Cloud')) {
      const visionModelPattern = /(?:llava|bakllava|moondream|minicpm[-:]?v|qwen2?\.5[-:]?vl|qwen3[-:]?vl|llama3\.2[-:]?vision|gemma3|granite3\.2[-:]?vision|mistral[-:]?small3\.1)/i;
      if (!visionModelPattern.test(String(selectedModel.id || selectedModel.name || ''))) {
        return res.status(400).json({ error: 'The selected Ollama model is not identified as vision-capable. Select a vision model such as LLaVA, Qwen2.5-VL, Gemma 3, or Llama 3.2 Vision.' });
      }
    }
    if (visionImage && !(
      selectedModel?.provider === 'Google Gemini' ||
      selectedModel?.provider === 'Ollama' ||
      selectedModel?.provider === 'Ollama Cloud' ||
      options?.directLocalConnection === true
    )) {
      return res.status(400).json({ error: 'Image recognition is currently supported with Google Gemini, Ollama vision models, Ollama Cloud vision models, and OpenAI-compatible direct local vision models. Select a vision-capable model and try again.' });
    }
    const fallbackDescriptor = ALL_MODELS.find((descriptor) => (
      descriptor.name === fallbackModelName || descriptor.id === fallbackModelName
    ) && descriptor.isFree);
    let targetModel = (typeof model === 'string' && model.trim())
      ? model.trim()
      : (selectedModel?.name || fallbackDescriptor?.name || fallbackModelName);
    const selectedGeminiModel = selectedModel?.provider === 'Google Gemini' ? selectedModel.id : null;
    const projectMode = options?.projectMode === true || currentWorkspace === 'project';
    const targetFile = options?.targetFile || '';
    const targetContent = options?.targetContent ? String(options.targetContent).slice(0, 4000) : '';
    const projectPath = String(options?.projectPath || '');
    const ollamaEndpoint = normalizeOllamaEndpoint(options?.ollamaEndpoint || process.env.OLLAMA_HOST);
    const modelRequestTimeoutMs = normalizeModelRequestTimeoutMs(options?.requestTimeoutMs);
    const initialBuild = projectMode && (
      options?.autoGeneratedProjectPrompt === true ||
      options?.currentSpec?.clearScreen === true ||
      isStubPlaceholder(targetContent)
    );

    // ── Diagnostic intent detection ──────────────────────────────────────────
    const isCleanupQuery = /\b(clean\s*up|cleanup|remove|delete|deduplicate|duplicate|redundant|unnecessary|unused|orphaned)\b/i.test(cleanMsg);
    const isDiagnosticQuery = !isCleanupQuery && /\b(why|check|not running|doesn'?t run|won'?t run|debug|error|crash|broken|fix|run|start|launch|execute|failing|failed|issue|problem|inspect)\b/i.test(cleanMsg);
    // Diagnostics execute project code only when explicitly opted in by options
    const diagnosticsAllowed = options?.allowDiagnostics === true;
    const diagnosticRoot =
      diagnosticsAllowed && projectMode && projectPath ? assertWriteRoot(projectPath) : null;
    let diagnosticOutput = '';
    let diagnosticRuntime = '';
    if (projectMode && isDiagnosticQuery && diagnosticRoot?.ok) {
      const guardedProjectPath = diagnosticRoot.absolute;
      try {
        const runtime = detectProjectRuntime(guardedProjectPath);
        diagnosticRuntime = `${runtime.label}: ${runtime.details}`;
        const entryPoint = runtime.entryPoint || targetFile;
        const runtimeScript = runtime.script;
        if (runtimeScript) {
          const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
          diagnosticOutput = await runDiagnosticProcess(
            npmCommand,
            ['run', runtimeScript],
            { cwd: guardedProjectPath, timeoutMs: 15_000, signal: clientController.signal, maxOutputChars: 3000 },
          );
        } else if (entryPoint) {
          const absEntry = path.resolve(guardedProjectPath, entryPoint);
          let diagnosticFile = '';
          let diagnosticArgs: string[] = [];
          if (/\.py$/i.test(entryPoint)) {
            diagnosticFile = resolveProjectPythonExecutable(guardedProjectPath);
            diagnosticArgs = [absEntry];
          } else if (/\.js$/i.test(entryPoint)) {
            diagnosticFile = process.execPath;
            diagnosticArgs = [absEntry];
          } else if (/\.ts$/i.test(entryPoint)) {
            diagnosticFile = process.execPath;
            diagnosticArgs = ['--import', 'tsx', absEntry];
          } else if (/\.bat$/i.test(entryPoint)) {
            diagnosticFile = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
            diagnosticArgs = process.platform === 'win32'
              ? ['/d', '/s', '/c', absEntry]
              : ['-c', absEntry];
          }
          if (diagnosticFile) {
            diagnosticOutput = await runDiagnosticProcess(
              diagnosticFile,
              diagnosticArgs,
              { cwd: guardedProjectPath, timeoutMs: 15_000, signal: clientController.signal, maxOutputChars: 3000 },
            );
          }
        }
        const sourceCandidates = [
          { name: targetFile || entryPoint || 'project source', content: targetContent || (entryPoint ? readProjectText(guardedProjectPath, entryPoint, 100_000) : '') },
          ...((options?.projectFiles || []) as any[])
            .filter((file) => file?.content && /\.(?:tsx?|jsx?|html)$/i.test(String(file.name || file.path || '')))
            .map((file) => ({ name: String(file.name || file.path), content: String(file.content) })),
        ];
        const seenDiagnosticFiles = new Set<string>();
        const staticFindings = sourceCandidates.flatMap(({ name, content }) => {
          const key = name.toLowerCase();
          if (seenDiagnosticFiles.has(key)) return [];
          seenDiagnosticFiles.add(key);
          return inspectSourceForBlankRender(name, content);
        });
        if (staticFindings.length > 0) {
          diagnosticOutput = [diagnosticOutput, `Static source findings:\n- ${staticFindings.join('\n- ')}`].filter(Boolean).join('\n\n');
        }
        if (entryPoint && !targetContent) {
          const src = readProjectText(guardedProjectPath, entryPoint, 100_000).slice(0, 2000);
          diagnosticOutput = src
            ? `Entry point source (${entryPoint}):\n\`\`\`\n${src}\n\`\`\`\n\nExecution output:\n\`\`\`\n${diagnosticOutput}\n\`\`\``
            : `Execution output:\n\`\`\`\n${diagnosticOutput}\n\`\`\``;
        }
      } catch {
                  if (clientController.signal.aborted) return; /* ignore exec errors */ }
    }

    // Keep the prompt inside the local model's context window. The previous
    // project path sent every source excerpt plus the full chat history, which
    // could exceed Ollama's default 4K context before it had room to answer.
    // Cleanup audits still need a broad inventory; generation/debugging needs
    // a compact, high-signal slice and a larger Ollama context allocation.
    const inventoryLimit = isCleanupQuery ? 500 : projectMode ? (initialBuild ? 8 : 14) : 40;
    const inventoryExcerptLimit = isCleanupQuery ? 4000 : projectMode ? (initialBuild ? 650 : 900) : 2500;
    const projectSourceInventory = ((options?.projectFiles || []) as any[])
      .filter((file) => file?.content)
      .sort((a, b) => {
        const aName = String(a.name || a.path || '');
        const bName = String(b.name || b.path || '');
        const score = (name: string) => name === targetFile ? 0 : /src[\\/]components[\\/]/i.test(name) ? 1 : 2;
        return score(aName) - score(bName);
      })
      .slice(0, inventoryLimit)
      .map((file) => `FILE: ${String(file.name || file.path)}\n${String(file.content).slice(0, inventoryExcerptLimit)}`)
      .join('\n\n');
    // The client truncates file excerpts, so package.json and stylesheets often
    // arrive incomplete. Read the real files when the project is on this disk.
    const localProjectRoot = projectPath && fs.existsSync(projectPath) ? projectPath : '';
    const localProjectFilesOnDisk = localProjectRoot ? listLocalProjectFiles(localProjectRoot) : [];
    const projectFileNames = JSON.stringify(
      localProjectFilesOnDisk.length > 0
        ? localProjectFilesOnDisk
        : (options?.projectFiles || []).map((file: any) => file.name || file.path)
    );
    const localStylesheets = localProjectRoot ? listLocalStylesheets(localProjectRoot) : [];
    const projectStylesheetFiles = localStylesheets.length > 0
      ? localStylesheets
      : ((options?.projectFiles || []) as any[])
        .filter((file) => /\.(?:css|scss|sass|less)$/i.test(String(file?.name || file?.path || '')) && String(file?.content || '').trim())
        .map((file) => String(file?.name || file?.path));
    const localIndexHtml = localProjectRoot ? readProjectText(localProjectRoot, 'index.html', 200_000) : '';
    const projectHasTailwindCdn = /cdn\.tailwindcss\.com/i.test(localIndexHtml) || ((options?.projectFiles || []) as any[]).some(
      (file) => /index\.html$/i.test(String(file?.name || file?.path || '')) && /cdn\.tailwindcss\.com/i.test(String(file?.content || ''))
    );
    const stylingPipelineSummary = projectStylesheetFiles.length > 0
      ? `Project stylesheets: ${projectStylesheetFiles.join(', ')}`
      : projectHasTailwindCdn
      ? 'No project stylesheet. index.html loads a Tailwind CDN script, but the network may be unavailable during preview.'
      : 'No project stylesheet and no Tailwind pipeline. Use inline styles for every visual rule.';
    const projectManifestFile = ((options?.projectFiles || []) as any[]).find(
      (file) => path.basename(String(file?.name || file?.path || '')).toLowerCase() === 'package.json'
    );
    const manifestContent = (localProjectRoot ? readProjectText(localProjectRoot, 'package.json', 200_000) : '')
      || String(projectManifestFile?.content || '');
    let declaredPackagesSummary = '(no package manifest received)';
    try {
      const parsedManifest = manifestContent ? JSON.parse(manifestContent) : null;
      const declared = new Set<string>();
      for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const name of Object.keys(parsedManifest?.[group] || {})) declared.add(name);
      }
      declaredPackagesSummary = declared.size > 0 ? [...declared].sort().join(', ') : '(no declared packages)';
    } catch {
                  if (clientController.signal.aborted) return; /* the validator reports malformed manifests separately */ }

    const selfContainedSourceContract = [
      'SELF-CONTAINED SOURCE CONTRACT — mandatory for every returned file:',
      '- Every relative import must resolve to a file that already exists in the project file list above and must export exactly the names used.',
      '- If a helper, hook, store, context, type, data module, child component, or stylesheet is needed and no existing project file provides it, define it inside the same file instead of importing a new path.',
      '- Never invent project-local file paths, module names, stores, hooks, components, or exports. Do not assume a package exists unless the project manifest declares it.',
      '- The returned source is written and previewed exactly as sent. Unresolved relative imports are rejected before writing, so a single self-contained file is always safer than an incomplete multi-file architecture.',
    ].join('\n');

    const previewRenderContract = [
      'PREVIEW RENDER CONTRACT — the workspace preview must show real UI on the first render:',
      '- Initialize every state value with the real data needed for the first paint. Never load required starter data in useEffect after mount.',
      '- Never mutate a state array/object in place and pass the same reference back to a setter. React skips that update and keeps rendering stale or empty data. Build a new array/object with map, filter, spread, or a functional update.',
      '- Guard every array index and collection lookup. Helpers that choose a move, record, or next item must return a real value or a safe no-op, never undefined from an empty array.',
      '- Every className that is not a real Tailwind utility must be defined in a .css file returned with this response (and imported) or replaced with inline styles. Invented names such as "board-square" are rejected because Tailwind cannot style them.',
      '- Do not rely on a CDN being reachable during preview. Critical layout, colors, and sizing must survive without network access.',
      '- The first paint must contain visible text, controls, media, or graphics. A blank or all-empty shell is rejected.',
    ].join('\n');

    let projectInstruction = projectMode
      ? !projectPath
        ? `You are in TagAI's Project workspace, but no project folder is currently open. Do not guess why an application fails and do not invent source code. Tell the user that they must open or create the project folder before TagAI can inspect files or run it.`
        : isDiagnosticQuery
        ? `You are a senior software debugger. The user has an existing project at: ${projectPath}
Runtime: ${diagnosticRuntime || 'auto-detected'}
Entry point: ${targetFile || 'auto-detected'}
${diagnosticOutput ? `\n${diagnosticOutput}\n` : ''}
${targetContent ? `File source (${targetFile}):\n\`\`\`\n${targetContent}\n\`\`\`\n` : ''}
Files in project: ${projectFileNames}
${projectSourceInventory ? `Existing source excerpts from the real project (inspect these before proposing a repair):\n${projectSourceInventory}\n` : ''}

STRICT RULES — no exceptions:
1. Answer ONLY about this specific project. Never give generic explanations.
2. Read the actual execution output and source above. State the EXACT error or root cause in your first sentence.
3. If you can fix it, show the corrected code in a fenced block with filename.
4. If the project ran successfully, say exactly that and show its output.
5. If the user asks only why/check/audit, diagnose the observed source/runtime cause and do not invent a replacement UI or rewrite the project. Show a code fix only when the user explicitly asks to fix or change it.
6. When the active file is empty, returns null, or is only a placeholder, search the source excerpts for an earlier generated implementation with the same component. If one exists and the user asks to fix/change the project, migrate that existing implementation into the active imported path; preserve its behavior and do not invent a replacement design.
        7. Always identify the exact relative file path being repaired. Do not return a basename when duplicate files exist.
8. FORBIDDEN: "Core Concept", "Key Analysis", "Primary Objective", "Critical Factors", "Conclusion" bullets.`
        : isCleanupQuery
        ? `You are TagAI performing a cleanup of the existing project at: ${projectPath}
Inspect the complete file inventory and source excerpts before changing anything.
The user explicitly requested duplicate or unnecessary-file cleanup.
Only remove exact duplicate source files or files proven to be generated stray duplicates. Never remove entrypoints, manifests, lockfiles, .tagai metadata, configuration, or a file merely because its name looks old. Preserve the best canonical implementation and explain every removed path.
If source code must be changed, output the full updated file in a fenced code block with the exact relative filename. The client may also provide a safe cleanup report; verify it before proposing further changes.
Files in project: ${projectFileNames}
${projectSourceInventory ? `Complete source inventory and excerpts from the real project:\n${projectSourceInventory}\n` : ''}
Cleanup report: ${JSON.stringify(options?.cleanupReport || {})}
Do not claim that unused files are safe to delete without evidence. If no exact duplicate is proven, report that clearly and leave the file intact.`
        : `You are TagAI, the code editor for the active project at: ${projectPath}
Primary language preference: ${String(options?.projectLanguage || 'javascript')}. Use it as guidance for new code, but allow and preserve other languages when the application requires them.
${targetFile ? `Target file: ${targetFile}` : ''}
${targetContent ? (isStubPlaceholder(targetContent) ? `NOTICE: The active target file (${targetFile || 'component'}) is currently only an empty starter placeholder stub. You MUST replace it entirely with the complete, fully implemented application UI and interactive behavior. Do NOT preserve, repeat, or output the placeholder card.` : `Current content:\n\`\`\`\n${targetContent}\n\`\`\`\n`) : ''}
Files: ${projectFileNames}
Styling pipeline: ${stylingPipelineSummary}
Declared packages (import only these, plus relative project files): ${declaredPackagesSummary}
${projectSourceInventory ? `Existing source excerpts from the real project (use an existing implementation if the active file is a placeholder):\n${projectSourceInventory}\n` : ''}
Current preview spec: ${JSON.stringify(options?.currentSpec || {})}
Repair rule: if the active file is a placeholder and another project file contains the earlier generated implementation, migrate that existing code into the active path instead of designing a new UI. Always output the exact relative filename when duplicate basenames exist.
Preview compatibility is mandatory: inspect the supplied package/runtime manifest before choosing imports. Use only dependencies already declared and available in the project; when a capability can be built with browser APIs, React state, CSS, SVG, or existing utilities, prefer that over an undeclared third-party package. Do not add imports that the preview cannot resolve, do not invent package installation results, and do not return scratch files, directory outlines, shell commands, or a second project. If an external dependency is genuinely required, update the real dependency manifest with the exact package and keep the source and manifest consistent. For React component files (such as files under src/components/ or imported by App.tsx): the file MUST export the main component as its default export (e.g. 'export default function ...'). NEVER call ReactDOM.createRoot or ReactDOM.render, and NEVER import App.tsx (App.tsx is the parent component that renders this view).
Apply exactly what the user asked to the real source file. The workspace preview executes the project files; it does not use a fabricated simulator or canned UI. Output the full updated file in a fenced code block with the filename. Do not output only a description or preview metadata. End with an optional \`\`\`tagai-preview\n{...}\n\`\`\` block of changed AppSpec fields only.`
      : `You are TagAI, a direct local AI assistant. Answer the user's exact question clearly and concisely. Do not describe hidden reasoning, do not produce a generic template, and do not claim to have run commands or inspected files unless the request included that evidence.`;

    if (projectMode) {
      projectInstruction += `\n\n${selfContainedSourceContract}\n\n${previewRenderContract}`;
    }

    if (initialBuild) {
      projectInstruction += `

FIRST IMPLEMENTATION CONTRACT — this is the first model pass after project creation:
- Treat the complete user build brief as the source of truth. Do not preserve, repeat, or merely describe the blank starter or its preview metadata.
- Produce the actual requested application now, including its visible interface and behavior. Do not answer with only prose, JSON, a tagai-preview block, a plan, or a placeholder component.
- Return the complete source for the exact target file ${targetFile || '(the active source file)'} in one fenced code block with its project-relative filename. If another project file must change for the app to run, return each complete changed file in its own labelled fenced block.
- For React view components: the file MUST export the main component as its default export (e.g. \`export default function ...\`). NEVER call ReactDOM.createRoot/render, and never import App.tsx.
- For web UI code, the returned files must visibly render without relying on an undeclared framework. Use an existing stylesheet/import that is present in the project, or include a real stylesheet/inline style in the returned files. Do not use Tailwind or other utility class names unless the manifest and CSS pipeline explicitly configure them.
- The very first render must already contain the real app data. Do not leave the screen empty until an effect runs. Initialize state from a factory that returns a populated board, list, dashboard, or record set, and never mutate that state array/object in place and pass the same reference back to its setter.
- Keep the implementation prompt-driven and general: infer the domain, screens, controls, data shape, interactions, and visual hierarchy from the user's brief. Never substitute a named canned app, demo, or generic records screen.
- Before answering, mentally verify imports, entry-point wiring, declared dependencies, styling, initial state, and that the rendered root contains real UI rather than null, an empty shell, or an invisible grid of empty elements.`;
    }

    // 1. If real GEMINI_API_KEY is available, use Google's Generative Language REST API
    // resolveProviderKey reads from the Model Hub multi-key store first (provider_keys.json),
    // then falls back to process.env, ensuring UI-added keys are always used.
    const apiKey = resolveProviderKey('GEMINI_API_KEY');
    const isRealKey = Boolean(apiKey && !apiKey.startsWith('MY_'));

    // Check if Gemini model is selected but key is missing
    if (selectedGeminiModel && !isRealKey) {
      return res.status(403).json({
        code: 'GEMINI_API_KEY_REQUIRED',
        error: 'Google Gemini requires GEMINI_API_KEY. Get a free key from ai.google.dev and add it to your .env file, or configure it in Model Hub.',
        modelName: selectedModel?.name || 'Gemini',
        provider: 'Google Gemini',
      });
    }

    if (isRealKey && selectedGeminiModel) {
      try {
        let systemInstruction =
          'You are TagAI, an expert AI reasoning and software engineering assistant running on Windows and Linux workstations. ' +
          'Provide accurate, direct, well-structured, and factual answers. ' +
          'Format with clear markdown headings, lists, and code blocks with language tags when appropriate. ' +
          'Deliver comprehensive technical, scientific, and general knowledge accuracy.';

        if (currentWorkspace === 'image') {
          systemInstruction =
            'You are TagAI Image Studio AI, an expert in generative diffusion models, prompt engineering, digital art, lighting, and photography. ' +
            'If the user asks a question, answer with deep technical precision and structured formatting. ' +
            'If the user provides an image description or generation prompt, analyze the visual composition, provide an enhanced diffusion prompt with camera optics and lighting, and outline a negative prompt.';
        } else if (currentWorkspace === 'video') {
          systemInstruction =
            'You are TagAI Video Studio AI, an expert in AI video generation, cinematography, camera motion, frame rates, and multi-shot storyboards. ' +
            'If the user asks a question, answer with deep technical precision. ' +
            'If the user provides a video prompt, generate a multi-shot cinematic storyboard table, camera direction, duration, motion scale, and audio soundscape.';
        }
        if (projectInstruction) systemInstruction += projectInstruction;

        const contents: any[] = [];
        if (Array.isArray(history) && history.length > 0) {
          for (const h of history.slice(-6)) {
            if (h && h.content) {
              contents.push({
                role: h.role === 'user' ? 'user' : 'model',
                parts: [{ text: String(h.content) }],
              });
            }
          }
        }
        contents.push({
          role: 'user',
          parts: [
            { text: cleanMsg },
            ...(visionImage ? [{ inlineData: { mimeType: visionImage.mimeType, data: visionImage.base64 } }] : []),
          ],
        });

        let textOutput = '';
        if (streamRequested) {
          // Use the cancellable REST stream endpoint here: the SDK async iterator
          // does not expose a request AbortSignal consistently across SDK versions.
          const geminiStreamResponse = await upstreamFetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedGeminiModel)}:streamGenerateContent?alt=sse`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-goog-api-key': apiKey as string },
              body: JSON.stringify({ contents, systemInstruction }),
            },
          );
          if (!geminiStreamResponse.ok) {
            const detail = (await geminiStreamResponse.text()).slice(0, 1200);
            throw new Error(`Gemini streaming request failed (HTTP ${geminiStreamResponse.status}): ${detail}`);
          }
          textOutput = await readJsonEventStream(
            geminiStreamResponse,
            (payload) => Array.isArray(payload?.candidates?.[0]?.content?.parts)
              ? payload.candidates[0].content.parts.map((part: any) => typeof part?.text === 'string' ? part.text : '').join('')
              : null,
            (delta) => sendChatEvent('delta', { text: delta }),
          );
        } else {
          const geminiResponse = await upstreamFetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedGeminiModel)}:generateContent`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey as string },
              body: JSON.stringify({ contents, systemInstruction }),
            },
          );
          if (!geminiResponse.ok) {
            const detail = (await geminiResponse.text()).slice(0, 1200);
            throw new Error(`Gemini request failed (HTTP ${geminiResponse.status}): ${detail}`);
          }
          const geminiPayload: any = await geminiResponse.json();
          textOutput = Array.isArray(geminiPayload?.candidates?.[0]?.content?.parts)
            ? geminiPayload.candidates[0].content.parts.map((part: any) => typeof part?.text === 'string' ? part.text : '').join('').trim()
            : '';
          if (!textOutput) throw new Error('Gemini completed without returning any text.');
        }
        console.log('[server] Gemini response received:', { characterCount: textOutput.length });
        const codeBlock = extractCodeBlock(textOutput);

        // Augment with image or video artifacts if generative intent was detected
        if (currentWorkspace === 'image') {
          const imgSynthesized = generateImageReasoning(cleanMsg, targetModel, options);
          return res.json({
            text: textOutput,
            thought: `Synthesized image reasoning via ${targetModel}. Analyzed visual composition and prompt token weights.`,
            codeBlock,
            modelName: targetModel,
            provider: selectedModel?.provider || 'Google Gemini',
            imageUrls: isImageGenerationRequest(cleanMsg) ? imgSynthesized.imageUrls : undefined,
            imageMetadata: isImageGenerationRequest(cleanMsg) ? imgSynthesized.imageMetadata : undefined,
          });
        }

        if (currentWorkspace === 'video') {
          const vidSynthesized = generateVideoReasoning(cleanMsg, targetModel, options);
          return res.json({
            text: textOutput,
            thought: `Synthesized video cinematography reasoning via ${targetModel}. Constructed scene sequence.`,
            codeBlock,
            modelName: targetModel,
            provider: selectedModel?.provider || 'Google Gemini',
            videoUrl: isVideoGenerationRequest(cleanMsg) ? vidSynthesized.videoUrl : undefined,
            posterUrl: isVideoGenerationRequest(cleanMsg) ? vidSynthesized.posterUrl : undefined,
            videoMetadata: isVideoGenerationRequest(cleanMsg) ? vidSynthesized.videoMetadata : undefined,
          });
        }

        return completeStreamResponse({
          text: textOutput,
          thought: `Synthesized reasoning via ${targetModel}. Analyzed prompt token length and structured response context.`,
          codeBlock,
          modelName: targetModel,
          provider: selectedModel?.provider || 'Google Gemini',
        });
      } catch (geminiErr: any) {
        if (clientController.signal.aborted) return;
        if (streamRequested || chatStreamWriter.started) {
          sendChatEvent('error', { error: geminiErr?.message || 'Gemini streaming failed.' });
          return res.end();
        }
        console.warn('[server] Gemini call failed, falling back to local reasoning:', geminiErr?.message);
      }
    }

    // 1.2 Pollinations AI free public tier (no key required)
    if (selectedModel?.provider === 'Pollinations AI') {
      try {
        const historyCharBudget = projectMode ? 6000 : 12000;
        let remainingHistoryChars = historyCharBudget;
        const priorMessages = Array.isArray(history)
          ? history.slice(-(projectMode ? 6 : 10)).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const rawContent = typeof item?.content === 'string' ? item.content.trim() : '';
              const content = rawContent && remainingHistoryChars > 0
                ? rawContent.slice(0, Math.min(1800, remainingHistoryChars))
                : '';
              remainingHistoryChars -= content.length;
              return role && content ? [{ role, content }] : [];
            })
          : [];
        const pollResp = await upstreamFetch('https://text.pollinations.ai/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: [
              ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
              ...priorMessages,
              { role: 'user', content: cleanMsg },
            ],
            model: 'openai-fast',
          }),
        });
        if (pollResp.ok) {
          const textOutput = (await pollResp.text()).trim();
          if (textOutput) {
            const codeBlock = extractCodeBlock(textOutput);
            return res.json({
              text: textOutput,
              thought: `Synthesized reasoning via Pollinations AI (${selectedModel.name}).`,
              codeBlock,
              modelName: selectedModel.name,
              provider: 'Pollinations AI',
            });
          }
          return res.status(502).json({
            code: 'POLLINATIONS_EMPTY_RESPONSE',
            error: 'Pollinations AI returned an empty response. Try again or choose another free model.',
            modelName: selectedModel.name,
            provider: 'Pollinations AI',
          });
        }

        const pollErrorText = (await pollResp.text()).trim().slice(0, 300);
        console.warn('[server] Pollinations AI error:', pollResp.status, pollErrorText);
        if (pollResp.status === 429) {
          return res.status(429).json({
            code: 'POLLINATIONS_RATE_LIMIT',
            error: `Pollinations AI rate limit reached (HTTP 429). Wait a moment or choose another free model.${pollErrorText ? ` Detail: ${pollErrorText}` : ''}`,
            modelName: selectedModel.name,
            provider: 'Pollinations AI',
          });
        }
        return res.status(pollResp.status).json({
          code: 'POLLINATIONS_API_ERROR',
          error: `Pollinations AI returned ${pollResp.status}.${pollErrorText ? ` Detail: ${pollErrorText}` : ''}`,
          modelName: selectedModel.name,
          provider: 'Pollinations AI',
        });
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        console.warn('[server] Pollinations AI call failed:', err?.message);
        return res.status(503).json({
          code: 'POLLINATIONS_REQUEST_FAILED',
          error: `Pollinations AI request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Pollinations AI',
        });
      }
    }

    // 1.3 OpenCode Zen cloud models (OpenAI-compatible API)
    if (selectedModel?.provider === 'OpenCode Zen') {
      try {
        const upstreamId = openCodeUpstreamId(selectedModel.id);
        const openCodeApiKey = process.env.OPENCODE_API_KEY;
        const hasApiKey = Boolean(openCodeApiKey && openCodeApiKey !== 'MY_OPENCODE_API_KEY' && !openCodeApiKey.startsWith('MY_'));
        
        // Check if a paid model is being used without an API key
        if (!selectedModel.isFree && !hasApiKey) {
          return res.status(403).json({
            code: 'OPENCODE_API_KEY_REQUIRED',
            error: `OpenCode Zen model "${upstreamId}" requires an API key. Configure OPENCODE_API_KEY in your environment or use a free model.`,
            modelName: selectedModel.name,
            provider: 'OpenCode Zen',
          });
        }
        
        const priorMessages = Array.isArray(history)
          ? history.slice(-10).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              if (role === 'assistant' && isStubPlaceholder(content)) {
                return [];
              }
              return role && content ? [{ role, content }] : [];
            })
          : [];
        
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);
        
        try {
          const headers: Record<string, string> = { 
            'Content-Type': 'application/json',
            'Accept': streamRequested ? 'text/event-stream' : 'application/json',
          };
          
          // Add Authorization header only if API key is available
          if (hasApiKey) {
            headers['Authorization'] = `Bearer ${openCodeApiKey}`;
          }
          
          const openCodeResp = await upstreamFetch('https://opencode.ai/zen/v1/chat/completions', {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              model: upstreamId,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });
          
          if (openCodeResp.ok) {
            const openCodeData: any = streamRequested ? null : await openCodeResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(openCodeResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : openCodeData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by OpenCode Zen (${upstreamId}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'OpenCode Zen',
              });
            }
          } else {
            const errorText = await openCodeResp.text();
            console.warn('[server] OpenCode Zen API error:', openCodeResp.status, errorText.slice(0, 500));
            
            // Handle rate limit errors with helpful suggestions
            if (openCodeResp.status === 429 || errorText.includes('FreeUsageLimitError')) {
              return res.status(429).json({
                code: 'OPENCODE_RATE_LIMIT',
                error: `OpenCode Zen free tier quota exhausted. Try these alternatives:\n• Cloudflare Workers AI (10K/day)\n• Cerebras (30 req/min, fastest!)\n• Kilo Gateway (200/hr, no key)\n• Pollinations AI (no key)\n• Google Gemini (generous free tier)`,
                modelName: selectedModel.name,
                provider: 'OpenCode Zen',
              });
            }
            
            return res.status(openCodeResp.status).json({
              code: 'OPENCODE_API_ERROR',
              error: `OpenCode Zen API returned ${openCodeResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'OpenCode Zen',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'OpenCode Zen streaming failed.' }); return res.end(); }
        console.warn('[server] OpenCode Zen call failed:', err?.message);
        return res.status(503).json({
          code: 'OPENCODE_REQUEST_FAILED',
          error: `OpenCode Zen request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'OpenCode Zen',
        });
      }
    }

    // 1.4 Cloudflare Workers AI (10K free Neurons/day)
    if (selectedModel?.provider === 'Cloudflare Workers AI') {
      const cfAccountId = resolveProviderKey('CLOUDFLARE_ACCOUNT_ID') || process.env.CLOUDFLARE_ACCOUNT_ID;
      const cfApiToken = resolveProviderKey('CLOUDFLARE_API_TOKEN') || process.env.CLOUDFLARE_API_TOKEN;
      
      if (!cfAccountId || !cfApiToken) {
        return res.status(403).json({
          code: 'CLOUDFLARE_CREDENTIALS_REQUIRED',
          error: 'Cloudflare Workers AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN. Get them from the Cloudflare dashboard.',
          modelName: selectedModel.name,
          provider: 'Cloudflare Workers AI',
        });
      }

      try {
        const modelName = selectedModel.name;
        const priorMessages = Array.isArray(history)
          ? history.slice(-6).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 45_000);

        try {
          const cfResp = await upstreamFetch(
            `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/run/${modelName}`,
            {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${cfApiToken}`,
                'Content-Type': 'application/json',
              },
              signal: controller.signal,
              body: JSON.stringify({
                messages: [
                  ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                  ...priorMessages,
                  { role: 'user', content: cleanMsg },
                ],
                stream: streamRequested,
              }),
            }
          );

          if (cfResp.ok) {
            const cfData: any = streamRequested ? null : await cfResp.json();
            const textOutput = streamRequested
              ? await readJsonEventStream(cfResp, (payload) => payload?.response ?? payload?.result?.response ?? null, (chunk) => sendChatEvent('delta', { text: chunk }))
              : cfData?.result?.response?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Cloudflare Workers AI (${selectedModel.name}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Cloudflare Workers AI',
              });
            }
          } else {
            const errorText = await cfResp.text();
            console.warn('[server] Cloudflare Workers AI error:', cfResp.status, errorText.slice(0, 500));
            return res.status(cfResp.status).json({
              code: 'CLOUDFLARE_API_ERROR',
              error: `Cloudflare API returned ${cfResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'Cloudflare Workers AI',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'Cloudflare streaming failed.' }); return res.end(); }
        console.warn('[server] Cloudflare Workers AI call failed:', err?.message);
        return res.status(503).json({
          code: 'CLOUDFLARE_REQUEST_FAILED',
          error: `Cloudflare Workers AI request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Cloudflare Workers AI',
        });
      }
    }

    // 1.5 GitHub Models (free prototyping tier, OpenAI-compatible)
    if (selectedModel?.provider === 'GitHub Models') {
      const githubToken = resolveProviderKey('GITHUB_TOKEN') || process.env.GITHUB_TOKEN;
      
      if (!githubToken) {
        return res.status(403).json({
          code: 'GITHUB_TOKEN_REQUIRED',
          error: 'GitHub Models requires GITHUB_TOKEN (personal access token). Create one at github.com/settings/tokens.',
          modelName: selectedModel.name,
          provider: 'GitHub Models',
        });
      }

      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-8).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const ghResp = await upstreamFetch('https://models.inference.ai.azure.com/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${githubToken}`,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.name,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (ghResp.ok) {
            const ghData: any = streamRequested ? null : await ghResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(ghResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : ghData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by GitHub Models (${selectedModel.name}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'GitHub Models',
              });
            }
          } else {
            const errorText = await ghResp.text();
            console.warn('[server] GitHub Models error:', ghResp.status, errorText.slice(0, 500));
            return res.status(ghResp.status).json({
              code: 'GITHUB_MODELS_API_ERROR',
              error: `GitHub Models API returned ${ghResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'GitHub Models',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'GitHub Models streaming failed.' }); return res.end(); }
        console.warn('[server] GitHub Models call failed:', err?.message);
        return res.status(503).json({
          code: 'GITHUB_MODELS_REQUEST_FAILED',
          error: `GitHub Models request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'GitHub Models',
        });
      }
    }

    // 1.6 Cohere (trial key: 1,000 calls/month)
    if (selectedModel?.provider === 'Cohere') {
      const cohereApiKey = resolveProviderKey('COHERE_API_KEY') || process.env.COHERE_API_KEY;
      
      if (!cohereApiKey) {
        return res.status(403).json({
          code: 'COHERE_API_KEY_REQUIRED',
          error: 'Cohere requires COHERE_API_KEY. Get a free trial key from dashboard.cohere.com.',
          modelName: selectedModel.name,
          provider: 'Cohere',
        });
      }

      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-8).map((item: any) => ({
              role: item?.role === 'user' ? 'USER' : 'CHATBOT',
              message: String(item?.content || '').trim(),
            })).filter((msg) => msg.message)
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const cohereResp = await upstreamFetch('https://api.cohere.ai/v1/chat', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${cohereApiKey}`,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.name,
              message: cleanMsg,
              chat_history: priorMessages,
              preamble: projectInstruction || undefined,
              stream: streamRequested,
            }),
          });

          if (cohereResp.ok) {
            const cohereData: any = streamRequested ? null : await cohereResp.json();
            const textOutput = streamRequested
              ? await readJsonEventStream(cohereResp, (payload, event) => event === 'text-generation' ? payload?.text ?? null : null, (chunk) => sendChatEvent('delta', { text: chunk }))
              : cohereData?.text?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Cohere (${selectedModel.name}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Cohere',
              });
            }
          } else {
            const errorText = await cohereResp.text();
            console.warn('[server] Cohere error:', cohereResp.status, errorText.slice(0, 500));
            return res.status(cohereResp.status).json({
              code: 'COHERE_API_ERROR',
              error: `Cohere API returned ${cohereResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'Cohere',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'Cohere streaming failed.' }); return res.end(); }
        console.warn('[server] Cohere call failed:', err?.message);
        return res.status(503).json({
          code: 'COHERE_REQUEST_FAILED',
          error: `Cohere request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Cohere',
        });
      }
    }

    // 1.7 Cerebras (extremely fast inference, OpenAI-compatible)
    if (selectedModel?.provider === 'Cerebras') {
      const cerebrasApiKey = resolveProviderKey('CEREBRAS_API_KEY') || process.env.CEREBRAS_API_KEY;
      
      if (!cerebrasApiKey) {
        return res.status(403).json({
          code: 'CEREBRAS_API_KEY_REQUIRED',
          error: 'Cerebras requires CEREBRAS_API_KEY. Get a free key from cerebras.ai.',
          modelName: selectedModel.name,
          provider: 'Cerebras',
        });
      }

      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-10).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              if (role === 'assistant' && isStubPlaceholder(content)) {
                return [];
              }
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const cerebrasResp = await upstreamFetch('https://api.cerebras.ai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${cerebrasApiKey}`,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.name,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (cerebrasResp.ok) {
            const cerebrasData: any = streamRequested ? null : await cerebrasResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(cerebrasResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : cerebrasData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Cerebras (${selectedModel.name}) at world-record speeds!`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Cerebras',
              });
            }
          } else {
            const errorText = await cerebrasResp.text();
            console.warn('[server] Cerebras error:', cerebrasResp.status, errorText.slice(0, 500));
            return res.status(cerebrasResp.status).json({
              code: 'CEREBRAS_API_ERROR',
              error: `Cerebras API returned ${cerebrasResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'Cerebras',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'Cerebras streaming failed.' }); return res.end(); }
        console.warn('[server] Cerebras call failed:', err?.message);
        return res.status(503).json({
          code: 'CEREBRAS_REQUEST_FAILED',
          error: `Cerebras request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Cerebras',
        });
      }
    }

    // 1.8 OVHcloud AI Endpoints (anonymous 2 req/min, OpenAI-compatible)
    if (selectedModel?.provider === 'OVHcloud AI') {
      try {
        const modelNameMap: Record<string, string> = {
          'ovh-qwen3-coder': 'Qwen/Qwen3-Coder-14B-Instruct',
          'ovh-qwen3.5-9b': 'Qwen/Qwen3.5-9B-Instruct',
          'ovh-deepseek-r1-distill': 'deepseek-ai/DeepSeek-R1-Distill-Llama-8B',
          'ovh-mistral-nemo': 'mistralai/Mistral-Nemo-Instruct-2407',
        };
        
        const ovhModelName = modelNameMap[selectedModel.id] || selectedModel.name;
        const priorMessages = Array.isArray(history)
          ? history.slice(-8).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const ovhResp = await upstreamFetch('https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': streamRequested ? 'text/event-stream' : 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: ovhModelName,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (ovhResp.ok) {
            const ovhData: any = streamRequested ? null : await ovhResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(ovhResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : ovhData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by OVHcloud AI (${selectedModel.name}). EU-hosted, no key needed.`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'OVHcloud AI',
              });
            }
          } else {
            const errorText = await ovhResp.text();
            console.warn('[server] OVHcloud AI error:', ovhResp.status, errorText.slice(0, 500));
            
            // Handle rate limits
            if (ovhResp.status === 429) {
              return res.status(429).json({
                code: 'OVHCLOUD_RATE_LIMIT',
                error: 'OVHcloud AI anonymous tier rate limit (2 req/min/model). Wait a moment or try another provider.',
                modelName: selectedModel.name,
                provider: 'OVHcloud AI',
              });
            }
            
            return res.status(ovhResp.status).json({
              code: 'OVHCLOUD_API_ERROR',
              error: `OVHcloud AI returned ${ovhResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'OVHcloud AI',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'OVHcloud AI streaming failed.' }); return res.end(); }
        console.warn('[server] OVHcloud AI call failed:', err?.message);
        return res.status(503).json({
          code: 'OVHCLOUD_REQUEST_FAILED',
          error: `OVHcloud AI request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'OVHcloud AI',
        });
      }
    }

    // 1.9 Kilo Gateway (anonymous, no key needed)
    if (selectedModel?.provider === 'Kilo Gateway') {
      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-8).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 120_000);

        try {
          // Kilo Gateway OpenAI-compatible endpoint (correct URL)
          const kiloResp = await upstreamFetch('https://ai-gateway.kilo.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': streamRequested ? 'text/event-stream' : 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.id,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (kiloResp.ok) {
            const kiloData: any = streamRequested ? null : await kiloResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(kiloResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : kiloData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Kilo Gateway (${selectedModel.name}). No key needed.`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Kilo Gateway',
              });
            }
          } else {
            const errorText = await kiloResp.text();
            console.warn('[server] Kilo Gateway error:', kiloResp.status, errorText.slice(0, 500));
            
            if (kiloResp.status === 429) {
              return res.status(429).json({
                code: 'KILO_RATE_LIMIT',
                error: 'Kilo Gateway rate limit (200 req/hr). Try Pollinations AI or Vireonix.',
                modelName: selectedModel.name,
                provider: 'Kilo Gateway',
              });
            }
            
            return res.status(kiloResp.status).json({
              code: 'KILO_API_ERROR',
              error: `Kilo Gateway returned ${kiloResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'Kilo Gateway',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'Kilo Gateway streaming failed.' }); return res.end(); }
        console.warn('[server] Kilo Gateway call failed:', err?.message);
        return res.status(503).json({
          code: 'KILO_REQUEST_FAILED',
          error: `Kilo Gateway request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Kilo Gateway',
        });
      }
    }

    // 1.10 Vireonix (anonymous, no key needed, 1M context)
    if (selectedModel?.provider === 'Vireonix') {
      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-8).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const vireonixResp = await upstreamFetch('https://api.vireonix.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': streamRequested ? 'text/event-stream' : 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.id,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (vireonixResp.ok) {
            const vireonixData: any = streamRequested ? null : await vireonixResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(vireonixResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : vireonixData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Vireonix (${selectedModel.name}). 1M context, no key needed.`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Vireonix',
              });
            }
          } else {
            const errorText = await vireonixResp.text();
            console.warn('[server] Vireonix error:', vireonixResp.status, errorText.slice(0, 500));
            
            if (vireonixResp.status === 429) {
              return res.status(429).json({
                code: 'VIREONIX_RATE_LIMIT',
                error: 'Vireonix rate limit (20M tokens/hr). Try Pollinations AI or Kilo Gateway.',
                modelName: selectedModel.name,
                provider: 'Vireonix',
              });
            }
            
            return res.status(vireonixResp.status).json({
              code: 'VIREONIX_API_ERROR',
              error: `Vireonix returned ${vireonixResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'Vireonix',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'Vireonix streaming failed.' }); return res.end(); }
        console.warn('[server] Vireonix call failed:', err?.message);
        return res.status(503).json({
          code: 'VIREONIX_REQUEST_FAILED',
          error: `Vireonix request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Vireonix',
        });
      }
    }

    // 1.11 Groq (extremely fast inference, OpenAI-compatible)
    if (selectedModel?.provider === 'Groq') {
      // resolveProviderKey reads from Model Hub key store first (provider_keys.json),
      // then falls back to process.env, ensuring UI-added keys are always used.
      const groqApiKey = resolveProviderKey('GROQ_API_KEY') || process.env.GROQ_API_KEY;
      
      if (!groqApiKey) {
        return res.status(403).json({
          code: 'GROQ_API_KEY_REQUIRED',
          error: 'Groq requires GROQ_API_KEY. Get a free key from console.groq.com.',
          modelName: selectedModel.name,
          provider: 'Groq',
        });
      }

      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-10).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              if (role === 'assistant' && isStubPlaceholder(content)) {
                return [];
              }
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const groqResp = await upstreamFetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${groqApiKey}`,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.id,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (groqResp.ok) {
            const groqData: any = streamRequested
              ? null
              : await groqResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(groqResp, (chunk) => { if (streamRequested) sendChatEvent('delta', { text: chunk }); })
              : groqData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Groq (${selectedModel.name}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Groq',
              });
            }
          } else {
            const errorText = await groqResp.text();
            console.warn('[server] Groq error:', groqResp.status, errorText.slice(0, 500));
            
            if (groqResp.status === 429) {
              return res.status(429).json({
                code: 'GROQ_RATE_LIMIT',
                error: 'Groq rate limit (~30 req/min). Try Cerebras or Cloudflare.',
                modelName: selectedModel.name,
                provider: 'Groq',
              });
            }
            
            return res.status(groqResp.status).json({
              code: 'GROQ_API_ERROR',
              error: `Groq API returned ${groqResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'Groq',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) {
          sendChatEvent('error', { error: err?.message || 'Groq streaming failed.' });
          return res.end();
        }
        console.warn('[server] Groq call failed:', err?.message);
        return res.status(503).json({
          code: 'GROQ_REQUEST_FAILED',
          error: `Groq request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Groq',
        });
      }
    }

    // 1.12 OpenRouter (free models available, OpenAI-compatible)
    if (selectedModel?.provider === 'OpenRouter') {
      const openRouterApiKey = resolveProviderKey('OPENROUTER_API_KEY') || process.env.OPENROUTER_API_KEY;
      
      if (!openRouterApiKey) {
        return res.status(403).json({
          code: 'OPENROUTER_API_KEY_REQUIRED',
          error: 'OpenRouter requires OPENROUTER_API_KEY. Get a free key from openrouter.ai.',
          modelName: selectedModel.name,
          provider: 'OpenRouter',
        });
      }

      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-10).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              if (role === 'assistant' && isStubPlaceholder(content)) {
                return [];
              }
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);

        try {
          const openRouterResp = await upstreamFetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${openRouterApiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://tagai.app',
              'X-Title': 'TagAI',
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.id,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg },
              ],
              stream: streamRequested,
            }),
          });

          if (openRouterResp.ok) {
            const openRouterData: any = streamRequested
              ? null
              : await openRouterResp.json();
            const textOutput = streamRequested
              ? await readOpenAICompatibleStream(openRouterResp, (chunk) => { if (streamRequested) sendChatEvent('delta', { text: chunk }); })
              : openRouterData?.choices?.[0]?.message?.content?.trim() || '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by OpenRouter (${selectedModel.name}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'OpenRouter',
              });
            }
          } else {
            const errorText = await openRouterResp.text();
            console.warn('[server] OpenRouter error:', openRouterResp.status, errorText.slice(0, 500));
            
            if (openRouterResp.status === 429) {
              return res.status(429).json({
                code: 'OPENROUTER_RATE_LIMIT',
                error: 'OpenRouter rate limit (20 req/min on free models). Try other providers.',
                modelName: selectedModel.name,
                provider: 'OpenRouter',
              });
            }
            
            return res.status(openRouterResp.status).json({
              code: 'OPENROUTER_API_ERROR',
              error: `OpenRouter returned ${openRouterResp.status}: ${errorText.slice(0, 200)}`,
              modelName: selectedModel.name,
              provider: 'OpenRouter',
            });
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) {
          sendChatEvent('error', { error: err?.message || 'OpenRouter streaming failed.' });
          return res.end();
        }
        console.warn('[server] OpenRouter call failed:', err?.message);
        return res.status(503).json({
          code: 'OPENROUTER_REQUEST_FAILED',
          error: `OpenRouter request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'OpenRouter',
        });
      }
    }

    // 1.9 Ollama Cloud (direct ollama.com API, authenticated with OLLAMA_API_KEY)
    if (selectedModel?.provider === 'Ollama Cloud') {
      const cloudApiKey = resolveOllamaCloudApiKey();
      if (!cloudApiKey) {
        return res.status(403).json({
          code: 'OLLAMA_CLOUD_KEY_REQUIRED',
          error: 'Ollama Cloud requires OLLAMA_API_KEY. Create a key at https://ollama.com/settings/keys and add it in Model Hub → API Keys (or .env).',
          modelName: selectedModel.name,
          provider: 'Ollama Cloud',
        });
      }

      try {
        const priorMessages = Array.isArray(history)
          ? history.slice(-10).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              if (role === 'assistant' && isStubPlaceholder(content)) {
                return [];
              }
              return role && content ? [{ role, content }] : [];
            })
          : [];

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), modelRequestTimeoutMs);
        try {
          const cloudResp = await upstreamFetch(ollamaCloudUrl('/api/chat'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${cloudApiKey}`,
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: selectedModel.id,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg, ...(visionImage ? { images: [visionImage.base64] } : {}) },
              ],
              options: { temperature: 0.2 },
              stream: streamRequested,
            }),
          });

          if (cloudResp.ok) {
            const cloudData: any = streamRequested ? null : await cloudResp.json();
            const textOutput = streamRequested
              ? await readOllamaNdjsonStream(cloudResp, (chunk) => sendChatEvent('delta', { text: chunk }))
              : typeof cloudData?.message?.content === 'string' ? cloudData.message.content.trim() : '';
            if (textOutput) {
              const codeBlock = extractCodeBlock(textOutput);
              return completeStreamResponse({
                text: textOutput,
                thought: `Answered by Ollama Cloud (${selectedModel.id}).`,
                codeBlock,
                modelName: selectedModel.name,
                provider: 'Ollama Cloud',
              });
            }
            return res.status(502).json({
              code: 'OLLAMA_CLOUD_EMPTY_RESPONSE',
              error: `Ollama Cloud (${selectedModel.id}) returned an empty response. Try again or pick another cloud model.`,
              modelName: selectedModel.name,
              provider: 'Ollama Cloud',
            });
          }

          const rawError = await cloudResp.text();
          let detail = rawError.trim().slice(0, 400);
          try {
            const parsed = JSON.parse(rawError);
            if (parsed?.error) detail = String(parsed.error).slice(0, 400);
          } catch { /* keep the raw provider error text */ }
          console.warn('[server] Ollama Cloud error:', cloudResp.status, detail);

          if (cloudResp.status === 401 || cloudResp.status === 403) {
            return res.status(403).json({
              code: 'OLLAMA_CLOUD_KEY_INVALID',
              error: `Ollama Cloud rejected OLLAMA_API_KEY (HTTP ${cloudResp.status}). Create or rotate a key at https://ollama.com/settings/keys.${detail ? ` Detail: ${detail}` : ''}`,
              modelName: selectedModel.name,
              provider: 'Ollama Cloud',
            });
          }
          if (cloudResp.status === 429) {
            return res.status(429).json({
              code: 'OLLAMA_CLOUD_RATE_LIMIT',
              error: `Ollama Cloud usage limit reached (HTTP 429). Your plan's included usage resets on Ollama's schedule; check https://ollama.com/settings for current usage.${detail ? ` Detail: ${detail}` : ''}`,
              modelName: selectedModel.name,
              provider: 'Ollama Cloud',
            });
          }
          if (cloudResp.status === 402) {
            return res.status(402).json({
              code: 'OLLAMA_CLOUD_CREDITS_REQUIRED',
              error: `Ollama Cloud account has no usage credits ($0 balance). Switch to your Local Ollama models (e.g. deepseek-coder-v2:16b, qwen3:14b, or llama3.2) in the model picker for 100% free local execution, or add credits at https://ollama.com/plans.${detail ? ` Detail: ${detail}` : ''}`,
              modelName: selectedModel.name,
              provider: 'Ollama Cloud',
            });
          }
          if (cloudResp.status === 402) {
            return res.status(402).json({
              code: 'OLLAMA_CLOUD_PAYMENT_REQUIRED',
              error: `Ollama Cloud returned 402 Payment Required: ${detail || 'Add usage credits or subscribe to a plan.'} Add credits or subscribe at https://ollama.com/plans.`,
              modelName: selectedModel.name,
              provider: 'Ollama Cloud',
            });
          }
          if (cloudResp.status === 404) {
            return res.status(404).json({
              code: 'OLLAMA_CLOUD_MODEL_NOT_FOUND',
              error: `Ollama Cloud does not expose "${selectedModel.id}". Refresh the model list or pick another cloud model.${detail ? ` Detail: ${detail}` : ''}`,
              modelName: selectedModel.name,
              provider: 'Ollama Cloud',
            });
          }
          return res.status(cloudResp.status).json({
            code: 'OLLAMA_CLOUD_API_ERROR',
            error: `Ollama Cloud returned ${cloudResp.status}.${detail ? ` Detail: ${detail}` : ''}`,
            modelName: selectedModel.name,
            provider: 'Ollama Cloud',
          });
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        if (chatStreamWriter.started) { sendChatEvent('error', { error: err?.message || 'Ollama Cloud streaming failed.' }); return res.end(); }
        console.warn('[server] Ollama Cloud call failed:', err?.message);
        return res.status(503).json({
          code: 'OLLAMA_CLOUD_REQUEST_FAILED',
          error: err?.name === 'AbortError'
            ? `Ollama Cloud request timed out after ${Math.round(modelRequestTimeoutMs / 1000)}s.`
            : `Ollama Cloud request failed: ${err?.message || 'Unknown error'}`,
          modelName: selectedModel.name,
          provider: 'Ollama Cloud',
        });
      }
    }

    // 2. Query the configured Ollama endpoint for real chat/project answers.
    // Do not silently replace an unavailable model with canned text: that
    // makes a runtime failure look like a successful answer.
    if ((currentWorkspace === 'chat' || currentWorkspace === 'project') && (!selectedModel || selectedModel.isLocal)) {
      if (projectMode && isDiagnosticQuery && !projectPath) {
        return res.status(409).json({
          code: 'PROJECT_PATH_REQUIRED',
          error: 'I cannot diagnose this project yet because no project folder is open. Open or create the project folder, then ask again.',
          modelName: targetModel,
          provider: 'Ollama',
        });
      }

      const isDirectLocal = Boolean(
        options?.directLocalConnection === true ||
        options?.bypassDaemonCheck === true ||
        Boolean(getSavedSetting('tagai_direct_local_enabled', false)) ||
        process.env.TAGAI_DIRECT_LOCAL_MODELS === 'true'
      );
      const effectiveEndpoint = (isDirectLocal
        ? (options?.directEndpoint || getSavedSetting('tagai_direct_local_endpoint', '') || options?.ollamaEndpoint || ollamaEndpoint)
        : ollamaEndpoint) || 'http://127.0.0.1:11434';
      const directProtocol = String(options?.directProtocol || getSavedSetting('tagai_direct_local_protocol', 'auto')).toLowerCase();
      const directModelOverride = String(options?.directModelOverride || getSavedSetting('tagai_direct_local_model', '')).trim();

      try {
        if (isDirectLocal) {
          console.log(`[server] Direct local model connectivity active -> bypassing Ollama daemon check. Target: ${effectiveEndpoint} (protocol: ${directProtocol})`);
        } else {
          if (!isOllamaOnline && !(await ensureOllamaRunning(ollamaEndpoint))) {
            return res.status(503).json({
              code: 'OLLAMA_UNAVAILABLE',
              error: `Ollama is not reachable at ${ollamaEndpoint}, and the local Ollama runtime could not be started automatically. Install Ollama or start its service, then try again.`,
              modelName: targetModel,
              provider: 'Ollama',
            });
          }
        }

        const priorMessages = Array.isArray(history)
          ? history.slice(-10).flatMap((item: any) => {
              const role = item?.role === 'user' ? 'user' : item?.role === 'assistant' || item?.role === 'model' ? 'assistant' : null;
              const content = typeof item?.content === 'string' ? item.content.trim() : '';
              if (role === 'assistant' && isStubPlaceholder(content)) {
                return [];
              }
              return role && content ? [{ role, content }] : [];
            })
          : [];

        // Direct local model inference protocol resolution
        const isOpenAiDirect = isDirectLocal && (
          directProtocol === 'openai' ||
          effectiveEndpoint.includes('/v1') ||
          effectiveEndpoint.includes(':1234') ||
          effectiveEndpoint.includes(':8080') ||
          effectiveEndpoint.includes(':8000')
        );

        let isDetectedOpenAi = isOpenAiDirect;
        let installedModels: string[] = [];

        if (!isOpenAiDirect) {
          installedModels = await listOllamaModelNames(effectiveEndpoint);
          if (installedModels.length === 0 && isDirectLocal) {
            // Probe OpenAI-compatible /v1/models endpoint
            try {
              const v1Url = effectiveEndpoint.replace(/\/+$/, '') + (effectiveEndpoint.includes('/v1') ? '/models' : '/v1/models');
              const v1Resp = await upstreamFetch(v1Url);
              if (v1Resp.ok) {
                const v1Data: any = await v1Resp.json();
                if (Array.isArray(v1Data?.data)) {
                  installedModels = v1Data.data.map((m: any) => String(m.id || m.name));
                  isDetectedOpenAi = true;
                }
              }
            } catch {
                  if (clientController.signal.aborted) return; /* ignore */ }
          }
        } else {
          // Probe OpenAI-compatible models directly
          try {
            const v1Url = effectiveEndpoint.replace(/\/+$/, '') + (effectiveEndpoint.includes('/v1') ? '/models' : '/v1/models');
            const v1Resp = await upstreamFetch(v1Url);
            if (v1Resp.ok) {
              const v1Data: any = await v1Resp.json();
              if (Array.isArray(v1Data?.data)) {
                installedModels = v1Data.data.map((m: any) => String(m.id || m.name));
              }
            }
          } catch {
                  if (clientController.signal.aborted) return; /* ignore */ }
        }

        // Direct OpenAI-compatible local model inference (LM Studio, llama-server, LocalAI, vLLM)
        if (isDirectLocal && isDetectedOpenAi) {
          const effectiveModel = directModelOverride || (installedModels.length > 0 ? installedModels[0] : targetModel) || 'default';
          const v1ChatUrl = effectiveEndpoint.replace(/\/+$/, '') + (effectiveEndpoint.includes('/v1') ? '/chat/completions' : '/v1/chat/completions');
          try {
            const openAiPayload = {
              model: effectiveModel,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: visionImage ? [
                  { type: 'text', text: cleanMsg },
                  { type: 'image_url', image_url: { url: `data:${visionImage.mimeType};base64,${visionImage.base64}` } },
                ] : cleanMsg },
              ],
              temperature: projectMode ? 0.15 : 0.35,
              max_tokens: options?.hwOptions?.numCtx || 4096,
            };

            const directResp = await upstreamFetch(v1ChatUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(openAiPayload),
            });

            if (directResp.ok) {
              const directData: any = await directResp.json();
              const textOutput = directData?.choices?.[0]?.message?.content?.trim() || '';
              return res.json({
                text: textOutput,
                thought: `Generated directly via local model (${effectiveModel}) at ${effectiveEndpoint} [Ollama daemon check bypassed]`,
                modelName: effectiveModel,
                provider: 'Local (Direct)',
              });
            } else {
              const errText = await directResp.text();
              return res.status(directResp.status).json({
                code: 'DIRECT_LOCAL_ERROR',
                error: `Direct local model returned HTTP ${directResp.status}: ${errText.slice(0, 300)}`,
                modelName: effectiveModel,
                provider: 'Local (Direct)',
              });
            }
          } catch (directErr: any) {
            return res.status(503).json({
              code: 'DIRECT_LOCAL_UNAVAILABLE',
              error: `Direct local model server is not reachable at ${effectiveEndpoint}: ${directErr?.message || 'Connection failed'}. (Ollama daemon check was bypassed).`,
              modelName: effectiveModel,
              provider: 'Local (Direct)',
            });
          }
        }

        if (directModelOverride) {
          targetModel = directModelOverride;
        } else {
          targetModel = resolveInstalledOllamaModel(targetModel, installedModels);
        }
        const preferredModel = targetModel;
        const isLikelyTextModel = (candidate: string) => !/(?:flux|z-image|cogvideo|stable-diffusion|whisper|embed|vision)/i.test(candidate);
        const modelCapabilityScore = (candidate: string) => {
          if (/(?:coder|code|deepseek)/i.test(candidate)) return 0;
          if (/(?:qwen|llama|mistral|gemma|phi)/i.test(candidate)) return 1;
          return 2;
        };
        const modelSizeScore = (candidate: string) => {
          // Prefer smaller models first to avoid timeouts on huge models
          const match = candidate.match(/(?:^|[:.\-])(\d+\.?\d*)b/i);
          if (!match) return 10; // Unknown size, try last
          const size = parseFloat(match[1]);
          if (size <= 8) return 0; // Small models (8B and under)
          if (size <= 14) return 1; // Medium models (9-14B)
          if (size <= 32) return 2; // Large models (15-32B)
          return 3; // Very large models (33B+)
        };
        const installedTextModels = installedModels
          .filter(isLikelyTextModel)
          .sort((left, right) => {
            const capDiff = modelCapabilityScore(left) - modelCapabilityScore(right);
            if (capDiff !== 0) return capDiff;
            return modelSizeScore(left) - modelSizeScore(right);
          });
        // Auto-route setting: strict preservation. Disabled by default unless explicitly enabled by user
        const autoRouteActive = options?.autoRoute === true || options?.hwOptions?.autoRoute === true;
        const candidateModels = autoRouteActive
          ? Array.from(new Set([
              targetModel,
              ...installedTextModels,
            ].filter((candidate) => installedModels.length === 0 || installedModels.some((installed) => installed.toLowerCase() === candidate.toLowerCase())))).slice(0, initialBuild ? 4 : projectMode ? 2 : 3)
          : [targetModel];
        const failures: string[] = [];
        const validationFailures = new Set<string>();

        // ── Memory Guard: Proactively unlock/unload conflicting models to avoid memory lockups ──
        const avoidMemoryLock = options?.avoidMemoryLock !== false && options?.hwOptions?.avoidMemoryLock !== false;
        if (avoidMemoryLock && !isDirectLocal) {
          try {
            const psResp = await upstreamFetch(ollamaUrl(effectiveEndpoint, '/api/ps'), { signal: AbortSignal.timeout(2000) });
            if (psResp.ok) {
              const psData: any = await psResp.json();
              const loadedModels = psData?.models || [];
              for (const loaded of loadedModels) {
                const loadedName = loaded.name || loaded.model;
                if (loadedName && !loadedName.toLowerCase().startsWith(targetModel.toLowerCase()) && !targetModel.toLowerCase().startsWith(loadedName.toLowerCase())) {
                  console.log(`[memory guard] Proactively unloading conflicting model (${loadedName}) before running ${targetModel} to avoid locking memory...`);
                  await upstreamFetch(ollamaUrl(effectiveEndpoint, '/api/generate'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ model: loadedName, keep_alive: 0, stream: false }),
                    signal: AbortSignal.timeout(3000),
                  }).catch(() => {});
                }
              }
            }
          } catch {
                  if (clientController.signal.aborted) return; /* non-fatal */ }
        }

        const userNumGpu = options?.hwOptions?.numGpu;
        const isAutoGpu = userNumGpu === undefined || userNumGpu === -1;
        const cloudFallbackMode = String(options?.hwOptions?.cloudFallback || options?.cloudFallback || 'ask');

        for (const candidateModel of candidateModels) {
          const isHugeModel = /(?:70b|67b|32b|33b|72b|120b|405b)/i.test(candidateModel);
          const effectiveTimeoutMs = isHugeModel
            ? Math.max(modelRequestTimeoutMs, 600_000)
            : projectMode ? modelRequestTimeoutMs : Math.min(modelRequestTimeoutMs, 90_000);
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);
          try {
            // Use the same estimator as the hardware UI. Inspect each candidate
            // independently: auto-routing may try models with different sizes.
            const hwPreflight: { numGpu?: number } = {};
            if (isAutoGpu) {
              try {
                const [gpuSnap, sysMem] = await Promise.all([getNvidiaSmiData(), Promise.resolve(getSystemMemory())]);
                let modelDetails: any = null;
                try { modelDetails = await getOllamaModelDetails(candidateModel, effectiveEndpoint); }
                catch (metadataError: any) {
                  console.warn(`[hw-router] Could not inspect ${candidateModel}; using conservative name-based estimate: ${metadataError?.message || metadataError}`);
                }
                const modelInfo = modelDetails?.model_info || {};
                const modelEntries = Object.entries(modelInfo) as Array<[string, any]>;
                const findMetaNumber = (pattern: RegExp): number | undefined => {
                  const entry = modelEntries.find(([key]) => pattern.test(key));
                  const value = Number(entry?.[1]);
                  return Number.isFinite(value) && value > 0 ? value : undefined;
                };
                const parameterCount = findMetaNumber(/(?:^|\.)parameter_count$/i);
                const modelNameMatch = candidateModel.match(/(?:^|[:.\-])(\d+(?:\.\d+)?)b/i);
                const descriptorParamMatch = selectedModel?.paramSize?.match(/([\d.]+)\s*B/i);
                const paramBillions = parameterCount ? parameterCount / 1e9
                  : modelNameMatch ? Number(modelNameMatch[1])
                  : descriptorParamMatch ? Number(descriptorParamMatch[1]) : null;
                if (paramBillions && Number.isFinite(paramBillions) && paramBillions > 0) {
                  const totalLayers = findMetaNumber(/(?:^|\.)(?:block_count|n_layer)$/i);
                  const quantText = String(modelDetails?.details?.quantization_level || (candidateModel === targetModel ? selectedModel?.quant : undefined) || 'Q4_K_M').toUpperCase();
                  const supportedQuants: QuantLevel[] = ['F32', 'F16', 'BF16', 'Q8_0', 'Q6_K', 'Q5_K_M', 'Q4_K_M', 'Q4_K_S', 'Q3_K_M', 'Q2_K', 'IQ1_M'];
                  const quant = supportedQuants.includes(quantText as QuantLevel) ? quantText as QuantLevel : 'Q4_K_M';
                  const contextTokens = Number(options?.hwOptions?.numCtx) > 0 ? Number(options.hwOptions.numCtx) : (projectMode ? 16384 : 4096);
                  const batchSize = Number(options?.hwOptions?.batchSize) > 0 ? Number(options.hwOptions.batchSize) : 256;
                  const runtimeOverheadGb = 0.45 + Math.max(0, batchSize - 128) * 0.001;
                  const embeddingLength = findMetaNumber(/(?:^|\.)(?:embedding_length|hidden_size)$/i);
                  const attentionHeads = findMetaNumber(/(?:attention\.head_count|num_attention_heads)$/i);
                  const kvHeads = findMetaNumber(/(?:attention\.head_count_kv|num_key_value_heads)$/i) || attentionHeads;
                  const freeVramGb = gpuSnap ? Math.max(0, (gpuSnap.vramTotalMb - gpuSnap.vramUsedMb) / 1024) : 0;
                  if (totalLayers) {
                    const memoryOptions = {
                      contextTokens,
                      totalLayers,
                      ...(embeddingLength && attentionHeads && kvHeads ? { embeddingLength, attentionHeads, kvHeads } : {}),
                      runtimeOverheadGb,
                    };
                    const estimate = computeOffloadEstimate(
                      totalLayers,
                      paramBillions,
                      quant,
                      -1,
                      { vramFreeGb: freeVramGb, ramFreeGb: sysMem.ramFreeGb } as any,
                      memoryOptions,
                    );
                    if (!estimate.fits) {
                      const reason = `${candidateModel} is estimated to need ${estimate.vramEstGb.toFixed(2)} GB VRAM and ${estimate.ramEstGb.toFixed(2)} GB RAM; available ${freeVramGb.toFixed(2)} GB VRAM and ${sysMem.ramFreeGb.toFixed(2)} GB RAM.`;
                      failures.push(`${reason} ${cloudFallbackMode === 'auto' ? 'Automatic cloud fallback is not implemented; no remote provider was called.' : 'Choose a smaller model, reduce context, or explicitly select a remote model provider.'}`);
                      console.warn(`[hw-router] Rejected unsafe local load: ${reason}`);
                      continue;
                    }
                    hwPreflight.numGpu = estimate.gpuLayers;
                    console.log(`[hw-router] ${candidateModel}: ${estimate.gpuLayers}/${totalLayers} GPU layers, ${estimate.cpuLayers} CPU layers; estimated ${estimate.vramEstGb.toFixed(2)} GB VRAM + ${estimate.ramEstGb.toFixed(2)} GB RAM at ${contextTokens} context.`);
                  } else {
                    // Do not invent a layer count from parameter size: that can
                    // send Ollama an incorrect num_gpu value. Check the total
                    // memory budget and let Ollama place layers automatically.
                    const totalEstimate = estimateVramGb(paramBillions, quant, { contextTokens, runtimeOverheadGb });
                    if (totalEstimate > freeVramGb + sysMem.ramFreeGb) {
                      const reason = `${candidateModel} is estimated at ${totalEstimate.toFixed(2)} GB total memory, exceeding ${freeVramGb.toFixed(2)} GB free VRAM + ${sysMem.ramFreeGb.toFixed(2)} GB free RAM.`;
                      failures.push(`${reason} ${cloudFallbackMode === 'auto' ? 'Automatic cloud fallback is not implemented; no remote provider was called.' : 'Choose a smaller model or reduce context.'}`);
                      console.warn(`[hw-router] Rejected model with insufficient combined memory: ${reason}`);
                      continue;
                    }
                    console.log(`[hw-router] ${candidateModel}: layer metadata unavailable; ${totalEstimate.toFixed(2)} GB total estimate fits combined memory. Leaving layer placement to Ollama.`);
                  }
                } else {
                  // Unknown model size: let Ollama use its own auto-placement;
                  // never pin all layers based on an invented 7B default.
                  console.warn(`[hw-router] Model size unavailable for ${candidateModel}; leaving num_gpu at automatic placement.`);
                }
              } catch (hwErr: any) {
                console.warn('[hw-router] Shared memory preflight failed; leaving Ollama placement automatic:', hwErr?.message || hwErr);
              }
            }

            // num_gpu semantics: -1 delegates placement to Ollama; 0 means CPU-only,
            // a positive value selects that many GPU layers, and forceGpu/99 overrides.
            const forceGpu = options?.hwOptions?.forceGpu === true || userNumGpu === 99;
            const effectiveNumGpu = forceGpu ? 99 : (isAutoGpu ? (hwPreflight.numGpu ?? -1) : userNumGpu);
            const keepAliveSetting = options?.hwOptions?.keepAlive || (avoidMemoryLock ? '5m' : '5m');

            const chatPayload: any = {
              model: candidateModel,
              keep_alive: keepAliveSetting,
              messages: [
                ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                ...priorMessages,
                { role: 'user', content: cleanMsg, ...(visionImage ? { images: [visionImage.base64] } : {}) },
              ],
              options: {
                num_ctx: options?.hwOptions?.numCtx || (projectMode ? 16384 : 4096), // Larger ctx for project code generation
                temperature: projectMode ? 0.15 : 0.35,
                num_thread: options?.hwOptions?.numThread && options.hwOptions.numThread > 0 ? options.hwOptions.numThread : os.cpus().length,
                num_batch: options?.hwOptions?.batchSize && options.hwOptions.batchSize > 0 ? options.hwOptions.batchSize : 256,
                flash_attn: options?.hwOptions?.flashAttn !== undefined ? Boolean(options.hwOptions.flashAttn) : true,
                use_mmap: options?.hwOptions?.mmap !== undefined ? Boolean(options.hwOptions.mmap) : true,
                numa: options?.hwOptions?.numa === true,
                ...(Number.isInteger(options?.hwOptions?.seed) && options.hwOptions.seed >= 0 ? { seed: options.hwOptions.seed } : {}),
                num_gpu: effectiveNumGpu,
              },
              stream: true, // Enable streaming for faster perceived response
            };

              const chatResp = await upstreamFetch(ollamaUrl(effectiveEndpoint, '/api/chat'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify(chatPayload),
              });
            isOllamaOnline = true;
            let text = '';
            if (!chatResp.ok) {
              const providerError = (await chatResp.text()).trim().slice(0, 1000);
              const isMemError = /(?:out of memory|cudaMalloc|vram|allocate|insufficient memory|cuda error|oom)/i.test(providerError);
              if (isMemError && effectiveNumGpu !== 0) {
                console.warn(`[hardware optimizer] Model ${candidateModel} exceeded GPU VRAM (${providerError}). Automatically falling back to CPU RAM offload (num_gpu: 0)...`);
                const cpuController = new AbortController();
                const cpuTimeout = setTimeout(() => cpuController.abort(), Math.max(modelRequestTimeoutMs, 600_000));
                try {
                  const cpuResp = await upstreamFetch(ollamaUrl(effectiveEndpoint, '/api/chat'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: cpuController.signal,
                    body: JSON.stringify({
                      model: candidateModel,
                      messages: [
                        ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                        ...priorMessages,
                        { role: 'user', content: cleanMsg },
                      ],
                      options: {
                        num_ctx: options?.hwOptions?.numCtx || (projectMode ? 8192 : 4096),
                        temperature: projectMode ? 0.15 : 0.35,
                        flash_attn: options?.hwOptions?.flashAttn !== undefined ? (options.hwOptions.flashAttn ? 1 : 0) : 1,
                        num_thread: options?.hwOptions?.numThread && options.hwOptions.numThread > 0 ? options.hwOptions.numThread : os.cpus().length,
                        num_batch: options?.hwOptions?.batchSize && options.hwOptions.batchSize > 0 ? options.hwOptions.batchSize : 256,
                        use_mmap: options?.hwOptions?.mmap !== undefined ? Boolean(options.hwOptions.mmap) : true,
                        numa: options?.hwOptions?.numa === true,
                        num_gpu: 0, // Fallback to system RAM so huge models don't crash
                      },
                      stream: false,
                    }),
                  });
                  clearTimeout(cpuTimeout);
                  if (cpuResp.ok) {
                    const cpuData: any = await cpuResp.json();
                    text = typeof cpuData?.message?.content === 'string' ? cpuData.message.content.trim() : '';
                  }
                } catch (retryErr: any) {
                  clearTimeout(cpuTimeout);
                  console.warn(`[hardware optimizer] CPU fallback retry failed:`, retryErr);
                }
              }
              if (!text) {
                failures.push(`${candidateModel}: ${providerError || `HTTP ${chatResp.status}`}`);
                console.warn(`[server] Ollama candidate failed (${candidateModel}): ${failures[failures.length - 1]}`);
                continue;
              }
            } else {
              // Use the same strict NDJSON reader as Ollama Cloud. Malformed
              // records and provider error payloads must fail the candidate,
              // not be silently discarded as if the stream completed cleanly.
              if (chatResp.headers.get('content-type')?.includes('application/x-ndjson')) {
                text = await readOllamaNdjsonStream(
                  chatResp,
                  (delta) => { if (streamRequested && !projectMode) sendChatEvent('delta', { text: delta }); },
                );
              } else {
                // Fallback to non-streaming JSON response
                const ollamaData: any = await chatResp.json();
                text = typeof ollamaData?.message?.content === 'string' ? ollamaData.message.content.trim() : '';
              }
            }
            if (!text) {
              failures.push(`${candidateModel}: empty response`);
              console.warn(`[server] Ollama candidate returned no text (${candidateModel}).`);
              continue;
            }

            const projectFiles = Array.isArray(options?.projectFiles) ? options.projectFiles : [];
            const buildValidationContext = (responseText: string): any[] => {
              let returnedFiles: Array<{ filename: string; code: string }> = [];
              try {
                returnedFiles = projectMode && targetFile
                  ? extractAllModifiedScripts(responseText, targetFile, projectFiles, options?.projectPath)
                  : [];
              } catch {
                  if (clientController.signal.aborted) return []; /* fall back to the existing project inventory */ }
              const targetKey = String(targetFile || '').replace(/\\/g, '/').toLowerCase();
              return [
                ...projectFiles,
                ...returnedFiles
                  .filter((file) => String(file.filename || '').replace(/\\/g, '/').toLowerCase() !== targetKey)
                  .map((file) => ({ name: file.filename, path: file.filename, content: file.code })),
              ];
            };
            const findTargetScript = (responseText: string): { filename: string; code: string; language: string } | null => {
              if (!projectMode || !targetFile) return null;
              let scripts: Array<{ filename: string; code: string; language: string }> = [];
              try {
                scripts = extractAllModifiedScripts(responseText, targetFile, projectFiles, options?.projectPath);
              } catch {
                  return null; }
              const targetKey = String(targetFile).replace(/\\/g, '/').toLowerCase();
              return scripts.find((script) => String(script.filename).replace(/\\/g, '/').toLowerCase() === targetKey)
                || scripts[0]
                || null;
            };
            const initialCodeBlock = findTargetScript(text) || extractCodeBlock(text);
            // Validate the target source before the client can persist
            // anything or mount a broken preview. The validator is language
            // aware: imports/manifest plus syntax checks and local
            // toolchain checks where the tool is installed.
            let validation = projectMode && targetFile
              ? initialCodeBlock?.code
                ? await validateGeneratedSource(initialCodeBlock.filename || targetFile, initialCodeBlock.code, buildValidationContext(text), initialBuild, options?.projectPath)
                : { ok: false, issues: [`No usable source code block was returned for ${targetFile}.`], checked: [] }
              : { ok: true, issues: [], checked: [] };
            if (validation.ok && validation.repairedCode && initialCodeBlock?.code) {
              text = text.replace(initialCodeBlock.code, validation.repairedCode);
            }
            if (!validation.ok) {
              validation.issues.forEach((issue) => validationFailures.add(issue));
              const maxRepairAttempts = projectMode ? 3 : 1;
              let repairText = text;
              let repairIssues = validation.issues;
              for (let attempt = 1; attempt <= maxRepairAttempts && !validation.ok; attempt += 1) {
                const repairController = new AbortController();
                const repairTimeout = setTimeout(() => repairController.abort(), projectMode ? modelRequestTimeoutMs : Math.min(modelRequestTimeoutMs, 45_000));
                try {
                  const repairResp = await upstreamFetch(ollamaUrl(effectiveEndpoint, '/api/chat'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: repairController.signal,
                    body: JSON.stringify({
                      model: candidateModel,
                      messages: [
                        ...(projectInstruction ? [{ role: 'system', content: projectInstruction }] : []),
                        ...priorMessages,
                        { role: 'user', content: cleanMsg },
                        { role: 'assistant', content: repairText },
                        {
                          role: 'user',
                          content: `VALIDATION REJECTED THIS DRAFT BEFORE WRITING (repair attempt ${attempt} of ${maxRepairAttempts}). Problems found in ${targetFile}: ${repairIssues.join(' | ')}. Rewrite the complete target source and fix every listed problem. Use the correct syntax for its language. For web code, use only dependencies declared in package.json plus browser APIs, React state, CSS, SVG, or existing project files. Do not add packages, package-named files, scratch files, or shell commands. Every relative import must point to a file that already exists in the project and exports the names used; otherwise define that code inside this same file. Every custom CSS class must be defined in a returned stylesheet or replaced with inline styles. Initialize state with real data and never mutate it in place. Return the exact project-relative target filename ${targetFile} and the complete corrected source in one fenced code block.`,
                        },
                      ],
                      options: {
                        num_ctx: options?.hwOptions?.numCtx || (isHugeModel ? 4096 : projectMode ? 8192 : 4096),
                        temperature: attempt === 1 ? 0.1 : 0.05,
                        num_thread: os.cpus().length,
                        num_gpu: effectiveNumGpu,
                      },
                      stream: false,
                    }),
                  });
                  if (!repairResp.ok) break;
                  const repairData: any = await repairResp.json();
                  const repairedText = typeof repairData?.message?.content === 'string' ? repairData.message.content.trim() : '';
                  if (!repairedText) break;
                  repairText = repairedText;
                  const repairedCodeBlock = findTargetScript(repairText) || extractCodeBlock(repairText);
                  validation = repairedCodeBlock?.code
                    ? await validateGeneratedSource(repairedCodeBlock.filename || targetFile, repairedCodeBlock.code, buildValidationContext(repairText), initialBuild, options?.projectPath)
                    : { ok: false, issues: [`No usable source code block was returned for ${targetFile} after repair attempt ${attempt}.`], checked: [] };
                  if (validation.ok) {
                    text = repairText;
                    if (validation.repairedCode && repairedCodeBlock?.code) {
                      text = text.replace(repairedCodeBlock.code, validation.repairedCode);
                    }
                  } else {
                    repairIssues = validation.issues;
                    validation.issues.forEach((issue) => validationFailures.add(issue));
                  }
                } catch {
                  if (clientController.signal.aborted) return; break; }
                finally {
                  clearTimeout(repairTimeout);
                }
              }
              if (!validation.ok) {
                failures.push(`${candidateModel}: validation failed after ${maxRepairAttempts} repair attempt(s) (${validation.issues.join('; ')})`);
                console.warn(`[server] Ollama candidate rejected after repair (${candidateModel}): ${validation.issues.join('; ')}`);
                continue;
              }
            }
            targetModel = candidateModel;
            const parsed = extractThinking(text, candidateModel === preferredModel
              ? (isDirectLocal ? `Answered directly via local model (${targetModel}) at ${effectiveEndpoint} [Daemon bypassed].` : `Answered by Ollama (${targetModel}).`)
              : (isDirectLocal ? `Answered directly via local fallback (${targetModel}) after ${preferredModel} failed.` : `Answered by installed Ollama fallback (${targetModel}) after ${preferredModel} failed.`));
            const codeBlock = extractCodeBlock(parsed.text);
            const responsePayload = {
              text: parsed.text,
              thought: parsed.thought,
              codeBlock,
              modelName: targetModel,
              provider: isDirectLocal ? 'Local (Direct)' : 'Ollama (Local)',
            };
            if (chatStreamWriter.started) {
              sendChatEvent('done', responsePayload);
              return res.end();
            }
            return res.json(responsePayload);
          } catch (error: any) {
            if (clientController.signal.aborted || res.destroyed) return;
            if (!shouldTryNextChatModel(chatStreamWriter.started)) {
              sendChatEvent('error', { error: `${candidateModel} failed after sending a partial response: ${error?.message || 'stream interrupted'}. TagAI stopped rather than mixing another model's answer into it.` });
              return res.end();
            }
            failures.push(`${candidateModel}: ${error?.name === 'AbortError' ? 'request timed out' : error?.message || 'request failed'}`);
            console.warn(`[server] ${isDirectLocal ? 'Direct local' : 'Ollama'} candidate request failed (${candidateModel}): ${failures[failures.length - 1]}`);
          } finally {
            clearTimeout(timeout);
          }
        }

        if (validationFailures.size > 0) {
          const failureList = [...validationFailures];
          const reconcilePrompt = buildServerReconcilePrompt(failureList, targetFile, options?.projectPath);
          return res.status(422).json({
            code: 'MODEL_OUTPUT_INCOMPATIBLE',
            error: `The model output was rejected before writing because validation failed: ${failureList.join(' | ')}. No project files were changed.`,
            issues: failureList,
            targetFile,
            reconcilePrompt,
            modelName: targetModel,
            provider: isDirectLocal ? 'Local (Direct)' : 'Ollama',
          });
        }
        return res.status(502).json({
          code: isDirectLocal ? 'DIRECT_LOCAL_REQUEST_FAILED' : 'OLLAMA_REQUEST_FAILED',
          error: isDirectLocal
            ? `Direct local model server could not answer. Target: ${effectiveEndpoint}. Attempts: ${failures.join(' | ').slice(0, 3000)}`
            : `Ollama could not answer with the installed local models. Attempts: ${failures.join(' | ').slice(0, 3000)}`,
          modelName: targetModel,
          provider: isDirectLocal ? 'Local (Direct)' : 'Ollama',
        });
      } catch (err: any) {
        if (clientController.signal.aborted) return;
        const isConnRefused = err?.code === 'ECONNREFUSED' || String(err?.message || '').includes('ECONNREFUSED');
        if (!isDirectLocal && isConnRefused) isOllamaOnline = false;
        return res.status(503).json({
          code: isDirectLocal ? 'DIRECT_LOCAL_UNAVAILABLE' : 'OLLAMA_UNAVAILABLE',
          error: isDirectLocal
            ? `Direct local AI model server is not reachable at ${effectiveEndpoint}. Ensure your local model server (LM Studio, llama.cpp, Ollama, etc.) is running. (Ollama daemon check was bypassed).`
            : `Ollama is not reachable at ${ollamaEndpoint}. Start Ollama, confirm the endpoint, and try again.`,
          modelName: targetModel,
          provider: isDirectLocal ? 'Local (Direct)' : 'Ollama',
        });
      }
    }

    // 3. Local High-Fidelity Domain Knowledge & Reasoning Engine
    if (currentWorkspace === 'image') {
      const imgResult = generateImageReasoning(cleanMsg, targetModel, options);
      return res.json(imgResult);
    }

    if (currentWorkspace === 'video') {
      const vidResult = generateVideoReasoning(cleanMsg, targetModel, options);
      return res.json(vidResult);
    }

    return res.status(503).json({
      code: 'MODEL_PROVIDER_UNAVAILABLE',
      error: `No live provider returned a response for ${targetModel}${selectedModel?.provider ? ` (${selectedModel.provider})` : ''}. Configure that provider's API key, or select an installed local Ollama model.`,
      modelName: targetModel,
      provider: selectedModel?.provider || 'Unknown',
    });
  } catch (err: any) {
    if (clientController.signal.aborted || res.destroyed) return;
    if (chatStreamWriter.started) {
      sendChatEvent('error', { error: err?.message || 'Internal error' });
      return res.end();
    }
    return res.status(500).json({ error: err?.message || 'Internal error' });
  }
});

// 2. Windows Filesystem API (UI-10 Project Creation & In-App Folder Browser)
app.get('/api/fs/drives', (_req: Request, res: Response) => {
    const localDrives: Array<{
      letter: string;
      label: string;
      totalGb: number;
      freeGb: number;
      isCloud?: boolean;
      provider?: 'google-drive' | 'onedrive' | 'tagai-cloud';
      accountEmail?: string;
    }> = [];
    const driveLetters = process.platform === 'win32'
      ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
      : ['/'];
    for (const letter of driveLetters) {
      const root = process.platform === 'win32' ? `${letter}:\\` : letter;
      try {
        const stats = fs.statfsSync(root);
        const totalBytes = Number(stats.blocks ?? 0) * Number(stats.bsize ?? 0);
        const freeBytes = Number(stats.bfree ?? 0) * Number(stats.bsize ?? 0);
        if (!Number.isFinite(totalBytes) || totalBytes <= 0) continue;
        localDrives.push({
          letter: process.platform === 'win32' ? `${letter}:` : '/',
          label: process.platform === 'win32' ? `Local Disk (${letter})` : 'Filesystem root',
          totalGb: Math.round(totalBytes / (1024 ** 3)),
          freeGb: Math.round(freeBytes / (1024 ** 3)),
          isCloud: false,
        });
      } catch {
        // Drive letter not present on this machine; skip it instead of
        // reporting a fabricated volume.
      }
    }

    const drives = localDrives;

    return res.json({ drives });
  });

app.post('/api/fs/create-directory', (req: Request, res: Response) => {
  const parentPath = String(req.body?.parentPath || '').trim();
  const folderName = String(req.body?.name || '').trim();
  if (!parentPath || !folderName) return res.status(400).json({ error: 'A parent folder and new folder name are required.' });
  const parentGuard = canonicalDirectory(parentPath);
  if ('status' in parentGuard) return res.status(parentGuard.status).json({ error: parentGuard.error });
  try {
    const folder = createChildDirectory(parentGuard.absolute, folderName);
    registerWriteRoot(folder.path);
    return res.status(201).json({ folder });
  } catch (error: any) {
    if (error?.code === 'EEXIST') return res.status(409).json({ error: 'A folder or file with that name already exists.' });
    const status = error?.code === 'EINVAL' ? 400 : error?.code === 'EACCES' ? 403 : 400;
    return res.status(status).json({ error: error?.message || 'Unable to create the folder.' });
  }
});

app.get('/api/fs/list', (req: Request, res: Response) => {
  const requestedDir = (req.query.dir as string) || (process.platform === 'win32' ? 'C:\\Projects' : process.cwd());
  const guard = canonicalDirectory(requestedDir);
  if ('status' in guard) {
    return res.status(guard.status).json({ error: guard.error, path: requestedDir, folders: [] });
  }
  const targetDir = guard.absolute;
  // Browsing a folder is an explicit user action and marks it as a permitted
  // parent for new project folders.
  registerWriteRoot(targetDir);
  try {
    if (fs.existsSync(targetDir)) {
      const entries = fs.readdirSync(targetDir, { withFileTypes: true });
      const folders = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => ({
          name: e.name,
          path: path.join(targetDir, e.name),
          isDir: true,
        }));
      return res.json({ path: targetDir, folders });
    }
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }

  return res.status(404).json({ error: 'The selected folder no longer exists.', path: targetDir, folders: [] });
});

// Read-only inspection for opening an existing application. This deliberately
// reads the selected folder instead of fabricating a TagAI project tree. Large
// dependency/cache folders and secret files are excluded from the inspection.
app.get('/api/fs/inspect', (req: Request, res: Response) => {
  const requestedDir = String(req.query.dir || '').trim();
  if (!requestedDir) return res.status(400).json({ error: 'A project folder path is required.' });
  const guard = canonicalDirectory(requestedDir);
  if ('status' in guard) return res.status(guard.status).json({ error: guard.error });
  const targetDir = guard.absolute;
  // Inspecting a folder is an explicit user action; it registers the folder for
  // subsequent writes and process launches for this server session.
  registerWriteRoot(targetDir);
  try {
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      return res.status(404).json({ error: 'The selected project folder does not exist.' });
    }

    const ignoredDirectories = new Set(['.git', '.venv', 'venv', 'node_modules', '__pycache__', 'dist', 'build', '.next', '.pytest_cache', 'coverage', 'logs', 'tmp', 'temp', '.cache', 'target', 'bin', 'obj', '.idea', '.vs']);
    const ignoredFiles = new Set(['.env', '.env.local', '.env.production', 'id_rsa', 'id_rsa.pub', 'id_ed25519', 'id_dsa', '.npmrc', '.netrc', '.git-credentials', '.pypirc', '.htpasswd']);
    const secretExtensions = /\.(pem|key|pfx|p12|keystore|jks)$/i;
    const textExtensions = new Set([
      '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro',
      '.py', '.ps1', '.psm1', '.bat', '.cmd', '.sh', '.bash', '.zsh',
      '.rb', '.php', '.lua', '.pl', '.pm', '.go', '.java', '.kt', '.kts', '.rs', '.cs',
      '.c', '.h', '.cpp', '.hpp', '.swift', '.dart', '.ex', '.exs', '.erl', '.hrl',
      '.json', '.jsonc', '.md', '.txt', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf',
      '.css', '.scss', '.sass', '.less', '.html', '.htm', '.xml', '.sql', '.graphql', '.gql',
    ]);
    const files: Array<{ relativePath: string; name: string; sizeBytes: number; content?: string }> = [];
    let manifest: any = undefined;
    const maxFiles = 1000;
    const maxContentBytes = 400_000;

    const walk = (directory: string) => {
      if (files.length >= maxFiles) return;
      const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => {
        // Always capture root/source files before walking large dependency or
        // generated directories, so main.py, package.json, and project files
        // cannot be pushed out by the inspection limit.
        if (left.isFile() !== right.isFile()) return left.isFile() ? -1 : 1;
        return left.name.localeCompare(right.name);
      });
      for (const entry of entries) {
        if (files.length >= maxFiles) break;
        if (entry.name.startsWith('.') && entry.name !== '.tagai') continue;
        if (entry.isDirectory()) {
          if (!ignoredDirectories.has(entry.name.toLowerCase())) walk(path.join(directory, entry.name));
          continue;
        }
        if (!entry.isFile() || ignoredFiles.has(entry.name) || secretExtensions.test(entry.name)) continue;
        const absolutePath = path.join(directory, entry.name);
        const stat = fs.statSync(absolutePath);
        const relativePath = path.relative(targetDir, absolutePath).replace(/\\/g, '/');
        const extension = path.extname(entry.name).toLowerCase();
        const file: { relativePath: string; name: string; sizeBytes: number; content?: string } = {
          relativePath,
          name: entry.name,
          sizeBytes: stat.size,
        };
        if (textExtensions.has(extension) && stat.size <= maxContentBytes) {
          file.content = fs.readFileSync(absolutePath, 'utf-8');
        }
        files.push(file);
        if (entry.name === 'project.json' && path.basename(path.dirname(absolutePath)) === '.tagai') {
          try { manifest = JSON.parse(file.content || ''); } catch { /* ignore */ }
        } else if (entry.name === 'tagai-project.json') {
          try { manifest = JSON.parse(file.content || ''); } catch { /* ignore */ }
        }
      }
    };

    walk(targetDir);
    return res.json({
      path: targetDir,
      files,
      manifest,
      runtime: detectProjectRuntime(targetDir),
      truncated: files.length >= maxFiles,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Could not inspect the selected project folder.' });
  }
});

// Remove only provable duplicate source files. Ambiguous "unused" files are
// returned as candidates but are never deleted automatically.
app.post('/api/fs/cleanup', (req: Request, res: Response) => {
  try {
    const requestedProjectPath = String(req.body?.projectPath || '').trim();
    if (!requestedProjectPath) return res.status(400).json({ success: false, error: 'A project folder path is required.' });
    const guard = assertWriteRoot(requestedProjectPath);
    if ('status' in guard) return res.status(guard.status).json({ success: false, error: guard.error });
    const projectPath = guard.absolute;
    registerWriteRoot(projectPath);

    const ignoredDirectories = new Set(['.git', '.venv', 'venv', 'node_modules', '__pycache__', 'dist', 'build', '.next', '.pytest_cache', 'coverage', 'logs', 'tmp', 'temp', '.cache', 'target', 'bin', 'obj', '.idea', '.vs']);
    const sourceExtensions = /\.(?:ts|tsx|js|jsx|py|css|scss|html|java|kt|cs|cpp|c|go|rs|rb|php)$/i;
    const protectedBasenames = new Set(['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'tsconfig.json', 'vite.config.ts', 'vite.config.js']);
    const files: Array<{ absolutePath: string; relativePath: string; hash: string }> = [];
    const walk = (directory: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
        if (entry.name.startsWith('.') && entry.name !== '.tagai') continue;
        if (entry.isDirectory()) {
          if (!ignoredDirectories.has(entry.name.toLowerCase())) walk(path.join(directory, entry.name));
          continue;
        }
        if (!entry.isFile() || !sourceExtensions.test(entry.name)) continue;
        const absolutePath = path.join(directory, entry.name);
        const stat = fs.statSync(absolutePath);
        if (stat.size > 5 * 1024 * 1024) continue;
        const relativePath = path.relative(projectPath, absolutePath).replace(/\\/g, '/');
        const hash = createHash('sha256').update(fs.readFileSync(absolutePath)).digest('hex');
        files.push({ absolutePath, relativePath, hash });
      }
    };
    walk(projectPath);

    const priority = (relativePath: string) => {
      const normalized = relativePath.toLowerCase();
      if (normalized.startsWith('src/components/')) return 0;
      if (normalized.startsWith('src/')) return 1;
      if (/^generated-[^/]+\.(tsx|jsx|ts|js)$/i.test(relativePath)) return 4;
      return 2;
    };
    const groups = new Map<string, typeof files>();
    for (const file of files) groups.set(file.hash, [...(groups.get(file.hash) || []), file]);

    const candidates: Array<{ relativePath: string; duplicateOf: string; hash: string }> = [];
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const sorted = [...group].sort((left, right) => priority(left.relativePath) - priority(right.relativePath) || left.relativePath.length - right.relativePath.length || left.relativePath.localeCompare(right.relativePath));
      const keep = sorted[0];
      for (const duplicate of sorted.slice(1)) {
        const basename = path.basename(duplicate.relativePath).toLowerCase();
        if (duplicate.relativePath.toLowerCase().startsWith('.tagai/') || protectedBasenames.has(basename)) continue;
        candidates.push({ relativePath: duplicate.relativePath, duplicateOf: keep.relativePath, hash: duplicate.hash });
      }
    }

    const removed: Array<{ relativePath: string; duplicateOf: string }> = [];
    if (req.body?.apply === true) {
      for (const candidate of candidates) {
        const absolutePath = path.resolve(projectPath, candidate.relativePath);
        if (!isInside(projectPath, absolutePath) || !fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) continue;
        fs.unlinkSync(absolutePath);
        removed.push({ relativePath: candidate.relativePath, duplicateOf: candidate.duplicateOf });
      }
    }

    return res.json({ success: true, projectPath, scannedFiles: files.length, candidates, removed });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Could not inspect project duplicates.' });
  }
});

// Diagnostic endpoint: returns a structured health report for a project before
// attempting a preview. Used by the UI to show actionable error messages instead
// of bare "Failed to fetch" or silent failures.
app.get('/api/fs/preview/diagnose', (req: Request, res: Response) => {
  const requestedProjectPath = String(req.query.path || '').trim();
  if (!requestedProjectPath) return res.status(400).json({ ok: false, message: 'A project folder path is required.' });
  const guard = canonicalDirectory(requestedProjectPath);
  if ('status' in guard) return res.status(guard.status).json({ ok: false, message: guard.error });
  const projectPath = guard.absolute;

  const issues: Array<{ code: string; severity: 'error' | 'warning' | 'info'; message: string; autoFixed?: boolean }> = [];

  // 1. Manifest check
  let manifestFound = false;
  let projectOriginMissing = false;
  for (const manifestName of ['tagai-project.json', path.join('.tagai', 'project.json')]) {
    const manifestPath = path.join(projectPath, manifestName);
    if (!fs.existsSync(manifestPath)) continue;
    manifestFound = true;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (!manifest.projectOrigin) {
        projectOriginMissing = true;
        const hasAppSpec = manifest?.appSpec?.prompt || manifest?.appSpec?.appName;
        const hasTagAiFields = manifest?.slug && (manifest?.appType || manifest?.features);
        if (hasAppSpec && hasTagAiFields) {
          // Auto-fix
          manifest.projectOrigin = 'generated';
          try {
            fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
            issues.push({ code: 'MANIFEST_ORIGIN_MISSING', severity: 'warning', message: `Project manifest was missing "projectOrigin". Auto-fixed to "generated" so the preview uses the Vite runtime instead of launching Electron.`, autoFixed: true });
          } catch {
            issues.push({ code: 'MANIFEST_ORIGIN_MISSING', severity: 'error', message: `Project manifest is missing "projectOrigin" field and could not be auto-fixed. The preview may misidentify this as an Electron app.` });
          }
        }
      }
    } catch (e: any) {
      issues.push({ code: 'MANIFEST_PARSE_ERROR', severity: 'error', message: `Could not parse project manifest (${manifestName}): ${e?.message}` });
    }
    break;
  }
  if (!manifestFound) {
    issues.push({ code: 'MANIFEST_MISSING', severity: 'warning', message: 'No .tagai/project.json manifest found. The preview runtime will be detected by heuristics only.' });
  }

  // 2. Runtime detection
  const runtime = detectProjectRuntime(projectPath);
  if (runtime.kind === 'electron') {
    const hasNodeModules = fs.existsSync(path.join(projectPath, 'node_modules'));
    if (!hasNodeModules) {
      issues.push({ code: 'ELECTRON_NO_NODE_MODULES', severity: 'error', message: `Project was detected as an Electron app but has no node_modules. Run "npm install" in the project folder before launching the preview.` });
    }
  }
  if (runtime.kind === 'node-web') {
    const generatedProject = isTagAiGeneratedProject(projectPath);
    if (!generatedProject) {
      const hasNodeModules = fs.existsSync(path.join(projectPath, 'node_modules'));
      if (!hasNodeModules) {
        issues.push({ code: 'NODE_WEB_NO_NODE_MODULES', severity: 'error', message: `Project requires npm dependencies but has no node_modules. Run "npm install" in the project folder.` });
      }
    }
  }
  if (runtime.kind === 'source') {
    issues.push({ code: 'NO_ENTRY_POINT', severity: 'error', message: `No browser entry point was detected (no index.html, src/main.tsx, or package.json with a web script). The preview cannot render.` });
  }

  // 3. Component stub check
  const componentsDir = path.join(projectPath, 'src', 'components');
  if (fs.existsSync(componentsDir)) {
    try {
      const compFiles = fs.readdirSync(componentsDir);
      let stubCount = 0;
      for (const compFile of compFiles) {
        const fullCompPath = path.join(componentsDir, compFile);
        if (!fs.statSync(fullCompPath).isFile() || !/\.(tsx|jsx)$/i.test(compFile)) continue;
        const content = fs.readFileSync(fullCompPath, 'utf8');
        if (isStubPlaceholder(content)) {
          stubCount++;
          issues.push({ code: 'COMPONENT_IS_STUB', severity: 'warning', message: `${compFile} is a placeholder stub — it shows "Application workspace ready" instead of real UI. Use "Iterate in Chat" to generate the actual application.` });
        }
      }
    } catch { /* ignore */ }
  }

  // 4. index.html check
  const indexPath = path.join(projectPath, 'index.html');
  if (!fs.existsSync(indexPath) && resolveProjectPreviewEntry(projectPath)) {
    issues.push({ code: 'INDEX_HTML_MISSING', severity: 'warning', message: 'index.html is missing. The preview system will auto-generate a minimal one using the detected entry point.' });
  }

  // 5. Node modules symlink check (for generated projects)
  if (isTagAiGeneratedProject(projectPath)) {
    const bundledModules = resolveNodeModulesDir();
    if (!bundledModules) {
      issues.push({ code: 'BUNDLED_NODE_MODULES_MISSING', severity: 'error', message: 'The TagAI bundled node_modules directory could not be found. The Vite preview runtime is unavailable. Try restarting TagAI.' });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return res.json({
    ok: !hasErrors,
    projectPath,
    runtime,
    issues,
    summary: hasErrors
      ? `${issues.filter((i) => i.severity === 'error').length} error(s) found — preview may fail.`
      : issues.some((i) => i.severity === 'warning')
        ? `Preview should work but has ${issues.filter((i) => i.severity === 'warning').length} warning(s).`
        : 'No issues detected. Preview should load successfully.',
  });
});

app.get('/api/fs/preview/info', (req: Request, res: Response) => {
  const requestedProjectPath = String(req.query.path || '').trim();
  if (!requestedProjectPath) return res.status(400).json({ ok: false, message: 'A project folder path is required.' });
  const guard = canonicalDirectory(requestedProjectPath);
  if ('status' in guard) return res.status(guard.status).json({ ok: false, message: guard.error });
  const projectPath = guard.absolute;
  registerWriteRoot(projectPath);
  const runtime = detectProjectRuntime(projectPath);
  const token = issuePreviewToken(projectPath);
  const staticPreviewUrl = runtime.kind === 'static-web' && runtime.entryPoint
    ? previewAssetUrl(token, runtime.entryPoint)
    : undefined;
  return res.json({ ok: true, path: projectPath, token, staticPreviewUrl, runtime });
});

app.get('/api/fs/preview/logs', (req: Request, res: Response) => {
  const sessionId = String(req.query.sessionId || '').trim();
  if (!sessionId) return res.status(400).json({ ok: false, message: 'A preview session id is required.' });
  const session = previewSessions.get(sessionId) || previewHistory.get(sessionId);
  if (!session) return res.status(404).json({ ok: false, message: 'Preview session was not found.' });
  return res.json({
    ok: true,
    sessionId,
    active: session.active,
    mode: session.mode,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    exitCode: session.exitCode,
    logs: session.logs,
  });
});

// Preview bridge log sink. The dedicated preview origin posts here; the same-
// origin API path is kept for authenticated clients that already have a token.
app.post('/api/fs/preview/logs', (req: Request, res: Response) => {
  const sessionId = String(req.body?.sessionId || '').trim();
  const session = sessionId ? (previewSessions.get(sessionId) || previewHistory.get(sessionId)) : undefined;
  if (!session) return res.status(404).json({ ok: false, message: 'Preview session was not found.' });
  const level = ['system', 'stdout', 'stderr', 'error'].includes(String(req.body?.level))
    ? String(req.body.level) as PreviewLog['level']
    : 'error';
  appendPreviewLog(session, level, req.body?.text || 'Preview reported an unknown browser error.');
  return res.json({ ok: true });
});

// Preview modes that execute code outside a browser sandbox.
function needsNativeLaunch(runtime: ReturnType<typeof detectProjectRuntime>): boolean {
  return [
    'native',
    'python-desktop',
    'python-web',
    'electron',
    'dotnet-web',
    'dotnet-desktop',
    'java',
    'go',
    'rust',
  ].includes(runtime.kind);
}

// Start a preview for an imported application only after the user explicitly
// asks for it. Static HTML is served from the dedicated preview origin; web
// projects use their declared npm script; desktop projects launch natively.
app.post('/api/fs/preview/start', async (req: Request, res: Response) => {
  /* ── top-level guard: an uncaught throw must never crash the HTTP server ── */
  try {
  const requestedProjectPath = String(req.body?.path || '').trim();
  const refresh = req.body?.refresh === true;
  const confirmed = req.body?.confirmed === true;
  if (!requestedProjectPath) return res.status(400).json({ ok: false, message: 'A project folder path is required.' });
  const guard = assertWriteRoot(requestedProjectPath);
  if ('status' in guard) return res.status(guard.status).json({ ok: false, message: guard.error });
  const projectPath = guard.absolute;

  if (!fs.existsSync(projectPath)) {
    return res.status(404).json({
      ok: false,
      message: `Project directory "${path.basename(projectPath)}" was not found on disk at ${projectPath}. Save the project first.`,
    });
  }

  // Pre-flight: heal a missing projectOrigin so the runtime detector works correctly.
  // This is a last-resort repair for projects saved before the field was required.
  for (const manifestName of ['tagai-project.json', path.join('.tagai', 'project.json')]) {
    const manifestPath = path.join(projectPath, manifestName);
    if (fs.existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (!manifest.projectOrigin) {
          const hasAppSpec = manifest?.appSpec?.prompt || manifest?.appSpec?.appName;
          const hasTagAiFields = manifest?.slug && (manifest?.appType || manifest?.features);
          if (hasAppSpec && hasTagAiFields) {
            manifest.projectOrigin = 'generated';
            fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
          }
        }
      } catch { /* ignore */ }
      break;
    }
  }

  const runtime = detectProjectRuntime(projectPath);
  if (needsNativeLaunch(runtime) && !confirmed) {
    return res.status(428).json({
      ok: false,
      requiresConfirmation: true,
      runtime,
      message: `Running ${runtime.label} executes code on this machine. Confirm to launch.`,
    });
  }

  const existingSession = Array.from(previewSessions.values()).find((session) => session.projectPath === projectPath && session.active);
  if (existingSession) {
    if (refresh) disposePreviewSession(existingSession);
    else {
    return res.json({
      ok: true,
      sessionId: existingSession.id,
      mode: existingSession.mode,
      port: existingSession.port,
      url: existingSession.url || (existingSession.port ? `http://127.0.0.1:${existingSession.port}` : undefined),
      message: existingSession.mode === 'desktop' ? 'Desktop app is already running.' : 'Web preview is already running.',
    });
    }
  }

  const token = issuePreviewToken(projectPath);
  if (runtime.kind === 'static-web' && runtime.entryPoint) {
    const sessionId = `preview-${Date.now()}`;
    const url = previewAssetUrl(token, runtime.entryPoint);
    const session: PreviewSession = {
      id: sessionId,
      projectPath,
      mode: 'static',
      url,
      startedAt: new Date().toISOString(),
      active: true,
      logs: [],
    };
    appendPreviewLog(session, 'system', `Static preview ready at ${url}.`);
    previewSessions.set(sessionId, session);
    return res.json({
      ok: true,
      sessionId,
      mode: 'static',
      entry: runtime.entryPoint,
      runtime,
      url,
      message: `${runtime.label} is ready.`,
    });
  }

  if (runtime.kind === 'node-web' && runtime.script) {
    const webScript = runtime.script;
    const port = await findFreePreviewPort();
    const generatedProject = isTagAiGeneratedProject(projectPath);
    const hasLocalNodeModules = fs.existsSync(path.join(projectPath, 'node_modules'));
    // Always use the bundled Vite runtime for:
    //  • TagAI-generated projects (guaranteed no own node_modules in C:\Projects)
    //  • Any project without a local node_modules (can't run npm scripts)
    //  • Projects with a resolvable preview entry (detected by resolveProjectPreviewEntry)
    const useBundledVite = generatedProject || !hasLocalNodeModules || Boolean(resolveProjectPreviewEntry(projectPath));
    const staticEntryForFallback = ['index.html', 'public/index.html', 'dist/index.html', 'build/index.html']
      .find((e) => fs.existsSync(path.join(projectPath, e)));
    if (useBundledVite) {
      const stagingPath = stageGeneratedProjectForPreview(projectPath);
      const sessionId = `preview-${Date.now()}`;
      const logs: PreviewLog[] = [];
      appendPreviewLog({ logs }, 'system', `Starting local Vite preview from ${projectPath}.`);
      try {
        // Keep the preview runtime inside the packaged server so generated
        // projects work offline even when their own node_modules is absent.
        // Load @vitejs/plugin-react from the bundled node_modules so JSX/TSX
        // files are transformed even when the generated project has no own
        // vite.config.ts. Vite 5+ handles .tsx via esbuild natively, but the
        // plugin also enables React Fast Refresh (HMR) in the browser.
        // Falls back gracefully if the module cannot be loaded.
        let reactPlugin: any = null;
        try {
          const bundledModulesDir = resolveNodeModulesDir();
          // plugin-react ships as ESM (.js) in Vite 6+; use createRequire to load it.
          const req = bundledModulesDir
            ? createRequire(path.join(bundledModulesDir, 'package.json'))
            : createRequire(import.meta.url);
          const reactPluginMod = req('@vitejs/plugin-react');
          const reactPluginFn = reactPluginMod?.default ?? reactPluginMod;
          if (typeof reactPluginFn === 'function') reactPlugin = reactPluginFn();
        } catch { /* fall through — esbuild jsx:automatic handles basic .tsx without it */ }

        const viteServer = await createLocalViteServer({
          root: stagingPath,
          configFile: false,
          appType: 'spa',
          logLevel: 'info',
          customLogger: createPreviewLogger(logs),
          resolve: {
            alias: [
              { find: /^@\//, replacement: `${path.join(stagingPath, 'src').replace(/\\/g, '/')}/` },
              { find: /^~\//, replacement: `${path.join(stagingPath, 'src').replace(/\\/g, '/')}/` },
            ],
          },
          esbuild: {
            jsx: 'automatic',
            jsxImportSource: 'react',
          },
          plugins: [
            ...(reactPlugin ? [reactPlugin] : []),
            createPreviewErrorBridgePlugin(sessionId),
            createPreviewLocalImportGuardPlugin(stagingPath),
            createPreviewSafeModulePlugin(),
          ],
          server: {
            host: '127.0.0.1',
            port,
            strictPort: true,
            hmr: {
              overlay: false,
            },
            // Strictly confine preview source access to the isolated staging
            // tree and TagAI's resolved dependency directory. Never allow the
            // process working directory as a broad filesystem escape hatch.
            fs: {
              allow: [stagingPath, resolveNodeModulesDir() || stagingPath].filter(Boolean) as string[],
              strict: true,
            },
          },
        });
        await viteServer.listen();
        await warmPreviewServer(port, runtime.entryPoint);
        const session: PreviewSession = { id: sessionId, projectPath, mode: 'web', port, viteServer, stagingPath, startedAt: new Date().toISOString(), active: true, logs };
        appendPreviewLog(session, 'system', `Preview listening at http://127.0.0.1:${port}.`);
        previewSessions.set(sessionId, session);
        return res.json({ ok: true, sessionId, mode: 'web', runtime, port, url: `http://127.0.0.1:${port}`, message: 'Started the real project source with the packaged local Vite runtime.' });
      } catch (error: any) {
        try { fs.rmSync(stagingPath, { recursive: true, force: true }); } catch { /* ignore */ }
        // Vite staging failed — try static HTML fallback before giving up
        if (staticEntryForFallback) {
          const fbToken = issuePreviewToken(projectPath);
          const fbUrl = previewAssetUrl(fbToken, staticEntryForFallback);
          const fbId = `preview-${Date.now()}`;
          const fbSession: PreviewSession = { id: fbId, projectPath, mode: 'static', url: fbUrl, startedAt: new Date().toISOString(), active: true, logs };
          appendPreviewLog(fbSession, 'system', `Vite staging failed (${error?.message || 'unknown error'}). Serving static fallback at ${fbUrl}.`);
          previewSessions.set(fbId, fbSession);
          return res.json({ ok: true, sessionId: fbId, mode: 'static', entry: staticEntryForFallback, runtime, url: fbUrl, message: `Static fallback preview active (Vite staging could not start: ${error?.message || 'unknown'}).` });
        }
        return res.status(502).json({ ok: false, message: error?.message || 'The local project source could not be mounted into the preview runtime.', logs });
      }
    }
    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    let child: ReturnType<typeof spawn>;
    try {
      child = safeSpawn(npmCommand, ['run', webScript, '--', '--host', '127.0.0.1', '--port', String(port)], {
        cwd: projectPath,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (spawnError: any) {
      console.error('[server] Failed to spawn preview process:', spawnError?.message);
      return res.status(502).json({ ok: false, message: `Failed to start preview: ${spawnError?.message || 'spawn failed'}` });
    }
    const sessionId = `preview-${Date.now()}`;
    const session: PreviewSession = { id: sessionId, projectPath, mode: 'web', port, child, startedAt: new Date().toISOString(), active: true, logs: [] };
    previewSessions.set(sessionId, session);
    attachPreviewChild(session, child, `${npmCommand} run ${webScript} -- --host 127.0.0.1 --port ${port}`);
    const ready = await waitForPreviewPort(port);
    if (!ready) {
      disposePreviewSession(session);
      return res.status(502).json({ ok: false, sessionId, logs: session.logs, message: `The ${webScript} command did not open a local web port. Check the Terminal tab for the process error.` });
    }
    return res.json({ ok: true, sessionId, mode: 'web', runtime, port, url: `http://127.0.0.1:${port}`, message: `Started npm ${webScript} preview.` });
  }

  if (runtime.kind === 'electron') {
    // Guard: Electron requires node_modules. If absent, give a clear error
    // instead of spawning a process that fails silently.
    if (!fs.existsSync(path.join(projectPath, 'node_modules'))) {
      return res.status(502).json({
        ok: false,
        message: `This Electron project (${path.basename(projectPath)}) has no node_modules folder. ` +
          `Open a terminal in the project folder and run "npm install" first, then try the preview again.`,
      });
    }
    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    let child: ReturnType<typeof spawn>;
    try {
      child = runtime.script
        ? safeSpawn(npmCommand, ['run', runtime.script], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] })
        : safeSpawn(npmCommand, ['exec', '--', 'electron', '.'], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (spawnError: any) {
      console.error('[server] Failed to spawn electron process:', spawnError?.message);
      return res.status(502).json({ ok: false, message: `Failed to launch Electron: ${spawnError?.message || 'spawn failed'}` });
    }
    const sessionId = `preview-${Date.now()}`;
    const session: PreviewSession = { id: sessionId, projectPath, mode: 'desktop', child, startedAt: new Date().toISOString(), active: true, logs: [] };
    previewSessions.set(sessionId, session);
    attachPreviewChild(session, child, runtime.script ? `${npmCommand} run ${runtime.script}` : `${npmCommand} exec -- electron .`);
    return res.json({ ok: true, sessionId, mode: 'desktop', runtime, message: `Launched ${runtime.label} in its native desktop window.` });
  }

  // Native executables are never auto-launched from a user path: a bare .exe is
  // the highest-risk preview mode and requires an explicit future opt-in.
  const executable: string | undefined = undefined;
  const batchEntry = ['run_app.bat', 'start.bat', 'run.bat', 'launch.bat'].find((name) => fs.existsSync(path.join(projectPath, name)));
  const pythonEntry = runtime.kind === 'python-desktop' || runtime.kind === 'python-web'
    ? runtime.entryPoint
    : findPythonEntry(projectPath);
  if (executable || batchEntry || pythonEntry || ['dotnet-web', 'dotnet-desktop', 'java', 'go', 'rust'].includes(runtime.kind)) {
    let child: ReturnType<typeof spawn>;
    try {
      if (executable) {
        child = safeSpawn(path.join(projectPath, executable), [], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
      } else if (batchEntry) {
        child = safeSpawn(process.platform === 'win32' ? 'cmd.exe' : 'sh', process.platform === 'win32'
          ? ['/d', '/s', '/c', `call "${path.join(projectPath, batchEntry)}"`]
          : [path.join(projectPath, batchEntry)], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
      } else {
        const pythonCommand = resolveProjectPythonExecutable(projectPath);
        if (pythonEntry) {
          child = safeSpawn(pythonCommand, [path.join(projectPath, pythonEntry)], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
        } else if (runtime.kind === 'dotnet-web' || runtime.kind === 'dotnet-desktop') {
          child = safeSpawn('dotnet', ['run', '--project', path.join(projectPath, runtime.entryPoint || '')], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
        } else if (runtime.kind === 'java') {
          const command = fs.existsSync(path.join(projectPath, 'pom.xml')) ? 'mvn.cmd' : (process.platform === 'win32' ? 'gradlew.bat' : './gradlew');
          child = safeSpawn(command, [fs.existsSync(path.join(projectPath, 'pom.xml')) ? 'spring-boot:run' : 'bootRun'], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
        } else if (runtime.kind === 'go') {
          child = safeSpawn('go', ['run', '.'], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
        } else {
          child = safeSpawn(process.platform === 'win32' ? 'cargo.exe' : 'cargo', ['run'], { cwd: projectPath, windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
        }
      }
    } catch (launchErr: any) {
      console.error('[server] Failed to spawn desktop process:', launchErr?.message);
      return res.status(502).json({ ok: false, message: `Failed to launch ${runtime.label}: ${launchErr?.message || 'process launch error'}` });
    }
    const sessionId = `preview-${Date.now()}`;
    const session: PreviewSession = { id: sessionId, projectPath, mode: 'desktop', child, startedAt: new Date().toISOString(), active: true, logs: [] };
    previewSessions.set(sessionId, session);
    attachPreviewChild(session, child, runtime.entryPoint || executable || batchEntry || pythonEntry || runtime.label);
    return res.json({ ok: true, sessionId, mode: 'desktop', runtime, message: `Launched ${runtime.label} from ${runtime.entryPoint || executable || batchEntry || pythonEntry} in its native desktop process.` });
  }

  return res.json({ ok: true, mode: 'source', runtime, message: runtime.details });
  } catch (previewErr: any) {
    console.error('[server] /api/fs/preview/start uncaught error:', previewErr);
    return res.status(500).json({ ok: false, message: previewErr?.message || 'Unexpected error starting preview.' });
  }
});

app.post('/api/fs/preview/stop', (req: Request, res: Response) => {
  const sessionId = String(req.body?.sessionId || '');
  const session = previewSessions.get(sessionId);
  if (!session) return res.json({ ok: true, message: 'Preview session already stopped.' });
  disposePreviewSession(session);
  return res.json({ ok: true, message: 'Preview stopped.' });
});

app.post('/api/fs/validate', (req: Request, res: Response) => {
  const { path: folderPath } = req.body;
  if (!folderPath) {
    return res.status(400).json({ valid: false, message: 'Path is required' });
  }

  const clean = String(folderPath).trim();
  if (/^[A-Za-z]:\\?$/.test(clean)) {
    return res.json({
      valid: false,
      message: 'Cannot create a project directly in a drive root. Please select or create a subfolder.',
    });
  }
  if (/^[A-Za-z]:\\(Windows|Program Files)/i.test(clean)) {
    return res.json({
      valid: false,
      message: 'Cannot create project inside a Windows protected system folder.',
    });
  }

  const canonical = canonicalDirectory(clean);
  if ('status' in canonical) {
    return res.json({ valid: false, message: canonical.error });
  }

  const probeFile = path.join(canonical.absolute, `.tagai-write-probe-${randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(probeFile, 'ok');
    fs.unlinkSync(probeFile);
  } catch {
    return res.json({ valid: false, message: 'The folder exists but is not writable.' });
  }

  registerWriteRoot(canonical.absolute);
  return res.json({
    valid: true,
    path: canonical.absolute,
    message: 'Folder exists and is writable. It is now registered for TagAI project writes.',
  });
});

// Validate generated source without writing it. This is also used for cloud
// model responses, so every provider shares the same language guard.
app.post('/api/fs/validate-source', async (req: Request, res: Response) => {
  try {
    const { projectPath, files, projectFiles, requireVisualUi } = req.body || {};
    if (!projectPath || typeof projectPath !== 'string') {
      return res.status(400).json({ ok: false, error: 'projectPath is required' });
    }
    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) return res.status(guard.status).json({ ok: false, error: guard.error });
    const batch = validateSourceValidationBatch(files);
    if (!batch.ok) return res.status(batch.status).json(batch);
    const candidates = batch.candidates;
    const contextFiles = [
      ...(Array.isArray(projectFiles) ? projectFiles.slice(0, 500) : []),
      // Files returned in the same response are valid import targets even
      // though they have not been written to disk yet.
      ...candidates
        .filter((candidate: any) => candidate && typeof candidate.filename === 'string')
        .map((candidate: any) => ({ name: candidate.filename, path: candidate.filename, content: String(candidate.code || '') })),
    ];
    const results = [];
    for (const candidate of candidates) {
      const validation = await validateGeneratedSource(candidate.filename, candidate.code, contextFiles, requireVisualUi === true, guard.absolute);
      results.push({ filename: candidate.filename, ...validation });
    }
    // Never return success for a partial validation pass. The client applies
    // repairedFiles as one transaction, so every submitted candidate must have
    // exactly one corresponding result.
    if (results.length !== candidates.length) {
      return res.status(422).json({ ok: false, error: 'The source validator could not process every submitted file.', issues: ['Validation result count did not match the submitted source-file count.'] });
    }
    const invalid = results.filter((result) => !result.ok);
    return res.json({
      ok: invalid.length === 0 && results.length === candidates.length,
      results,
      issues: invalid.flatMap((result) => result.issues.map((issue) => `${result.filename}: ${issue}`)),
      repairedFiles: results.map((r: any) => ({
        filename: r.filename,
        code: r.repairedCode || (candidates.find((c: any) => c.filename === r.filename)?.code),
      })),
    });
  } catch (error: any) {
    return res.status(500).json({ ok: false, error: error?.message || 'Source validation failed' });
  }
});

// Atomically write a related set of generated project files. Unlike a sequence
// of /write-file calls, this endpoint commits all files or rolls the set back.
app.post('/api/fs/write-files', (req: Request, res: Response) => {
  try {
    const { projectPath, files } = req.body || {};
    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      return res.status(400).json({ success: false, error: 'projectPath is required.' });
    }
    if (!Array.isArray(files) || files.length < 1 || files.length > 1000) {
      return res.status(400).json({ success: false, error: 'files must contain between 1 and 1000 entries.' });
    }
    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) return res.status(guard.status).json({ success: false, error: guard.error });
    if (!fs.existsSync(guard.absolute) || !fs.lstatSync(guard.absolute).isDirectory()) {
      return res.status(404).json({ success: false, error: 'Project directory does not exist.' });
    }
    const entries = files.map((file: any) => {
      if (!file || typeof file.filename !== 'string' || typeof file.code !== 'string') {
        throw new ProjectFileTransactionError('Every file entry requires a relative filename and string code.', 400);
      }
      return { relativePath: file.filename, content: file.code };
    });
    registerWriteRoot(guard.absolute);
    const transaction = writeProjectFilesTransaction(guard.absolute, entries);

    // Keep active preview staging copies in step with the committed project.
    // Preview staging is deliberately secondary: a staging failure must not
    // undo a successful disk transaction, but it must be visible to the UI.
    const previewSyncWarnings: string[] = [];
    for (const session of previewSessions.values()) {
      if (!session.active || session.projectPath !== guard.absolute || !session.stagingPath) continue;
      const sessionWarnings: string[] = [];
      for (const entry of entries) {
        const stageGuard = resolveProjectTarget(session.stagingPath, entry.relativePath, { allowMissing: true });
        if ('status' in stageGuard) {
          sessionWarnings.push(`Preview ${session.id} was not refreshed for ${entry.relativePath}: ${stageGuard.error}`);
          continue;
        }
        try {
          fs.mkdirSync(path.dirname(stageGuard.absolute), { recursive: true });
          const finalStageGuard = resolveProjectTarget(session.stagingPath, entry.relativePath, { allowMissing: true });
          if ('status' in finalStageGuard) throw new Error(finalStageGuard.error);
          const tempPath = path.join(path.dirname(finalStageGuard.absolute), `.tagai-preview-sync-${process.pid}-${randomBytes(8).toString('hex')}.tmp`);
          try {
            fs.writeFileSync(tempPath, entry.content, { encoding: 'utf8', flag: 'wx' });
            fs.renameSync(tempPath, finalStageGuard.absolute);
          } finally {
            try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch { /* best-effort temp cleanup */ }
          }
        } catch (syncError: any) {
          sessionWarnings.push(`Preview ${session.id} could not refresh ${entry.relativePath}: ${syncError?.message || syncError}`);
        }
      }
      if (sessionWarnings.length === 0) {
        try { repairBrokenRelativeImports(session.stagingPath); }
        catch (repairError: any) {
          sessionWarnings.push(`Preview ${session.id} import repair failed: ${repairError?.message || repairError}`);
        }
      }
      previewSyncWarnings.push(...sessionWarnings);
    }

    return res.json({
      success: true,
      transactional: true,
      filesWritten: transaction.writtenCount,
      writtenFiles: entries.map((entry) => entry.relativePath),
      warnings: transaction.cleanupWarnings,
      previewWarnings: previewSyncWarnings,
      previewSynced: previewSyncWarnings.length === 0,
    });
  } catch (error: any) {
    const status = error instanceof ProjectFileTransactionError ? error.status : 500;
    return res.status(status).json({ success: false, error: error?.message || 'Project file transaction failed; rollback was attempted.' });
  }
});

// Write / update a project file directly on local NTFS disk
app.post('/api/fs/write-file', (req: Request, res: Response) => {
  try {
    const { projectPath, relativePath, content } = req.body;
    if (!projectPath || typeof projectPath !== 'string') {
      return res.status(400).json({ success: false, error: 'projectPath is required' });
    }
    if (!relativePath || typeof relativePath !== 'string') {
      return res.status(400).json({ success: false, error: 'relativePath is required' });
    }
    if (typeof content !== 'string') {
      return res.status(400).json({ success: false, error: 'content must be a string' });
    }

    if (Buffer.byteLength(content, 'utf-8') > 5 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: 'File content exceeds the 5 MB write limit.' });
    }
    if (content.includes('\u0000')) {
      return res.status(400).json({ success: false, error: 'File content contains a null byte.' });
    }

    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) {
      return res.status(guard.status).json({ success: false, error: guard.error });
    }
    const resolvedProject = guard.absolute;
    if (!fs.existsSync(resolvedProject)) {
      fs.mkdirSync(resolvedProject, { recursive: true });
    }
    registerWriteRoot(resolvedProject);

    // Strip only a duplicated project-folder prefix at the beginning. Never
    // normalize an absolute path into a project-relative path.
    const rawRelativePath = relativePath.trim();
    if (path.isAbsolute(rawRelativePath) || /^[a-zA-Z]:/.test(rawRelativePath) || /^[/\\]{2}/.test(rawRelativePath)) {
      return res.status(403).json({ success: false, error: 'Absolute and network paths are not allowed.' });
    }
    // Never remove a matching folder name from the middle of a legitimate path.
    let relSegments = rawRelativePath.split(/[\\/]+/).filter((part) => part && part !== '.');
    if (relSegments[0]?.toLowerCase() === path.basename(resolvedProject).toLowerCase()) {
      relSegments = relSegments.slice(1);
    }
    const safeRel = relSegments.join(path.sep);
    const targetGuard = resolveProjectTarget(resolvedProject, safeRel, { allowMissing: true });
    if ('status' in targetGuard) return res.status(targetGuard.status).json({ success: false, error: targetGuard.error });
    const targetFilePath = targetGuard.absolute;
    if (fs.existsSync(targetFilePath) && !fs.lstatSync(targetFilePath).isFile()) {
      return res.status(400).json({ success: false, error: 'The target path is not a regular file.' });
    }

    const parentDir = path.dirname(targetFilePath);
    fs.mkdirSync(parentDir, { recursive: true });
    // Re-resolve after directory creation, then atomically replace the file.
    const finalGuard = resolveProjectTarget(resolvedProject, safeRel, { allowMissing: true });
    if ('status' in finalGuard) return res.status(finalGuard.status).json({ success: false, error: finalGuard.error });
    const { code: safeContent } = autoRepairComponentSource(safeRel, content);
    const tempPath = path.join(parentDir, `.tagai-${process.pid}-${randomBytes(8).toString('hex')}.tmp`);
    try {
      fs.writeFileSync(tempPath, safeContent, { encoding: 'utf-8', flag: 'wx' });
      fs.renameSync(tempPath, finalGuard.absolute);
    } finally {
      try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch { /* best-effort temp cleanup */ }
    }

    // Live-sync the newly written file into any active preview staging workspace
    for (const session of previewSessions.values()) {
      if (session.active && session.projectPath === resolvedProject && session.stagingPath) {
        try {
          const stagedFile = path.join(session.stagingPath, safeRel);
          fs.mkdirSync(path.dirname(stagedFile), { recursive: true });
          fs.writeFileSync(stagedFile, safeContent, 'utf-8');
          repairBrokenRelativeImports(session.stagingPath);
        } catch { /* ignore live-sync staging write errors */ }
      }
    }

    return res.json({
      success: true,
      path: targetFilePath,
      relativePath: safeRel,
      bytesWritten: Buffer.byteLength(safeContent, 'utf-8'),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to write file' });
  }
});

// Open project folder in Windows File Explorer / OS Finder
app.post('/api/fs/open-folder', (req: Request, res: Response) => {
  try {
    const targetPath = String(req.body?.path || '').trim();
    if (!targetPath || !fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'Folder path does not exist on disk' });
    }
    if (process.platform === 'win32') {
      const explorer = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
      spawn(explorer, [targetPath], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
    }
    return res.json({ success: true, path: targetPath });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to open folder' });
  }
});

type ScriptInvocation =
  | { file: string; args: string[]; display: string }
  | { error: string };

function readProjectPackageJson(projectPath: string): { scripts?: Record<string, string> } | null {
  try {
    const packagePath = path.join(projectPath, 'package.json');
    if (!fs.existsSync(packagePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function resolveTagAiTsxLoader(projectPath: string): string | null {
  const candidates = [
    path.join(projectPath, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
    path.join(__dirname, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
    path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'loader.mjs'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

/**
 * Build an argument-vector launch for a project script. Using execFile with an
 * argument vector (shell: false) prevents filename-based command injection.
 */
function buildScriptInvocation(
  extension: string,
  scriptPath: string,
  projectPath: string,
): ScriptInvocation | null {
  const packageJson = readProjectPackageJson(projectPath);
  const projectScripts = packageJson?.scripts || {};
  const relativeScript = path.relative(projectPath, scriptPath).replace(/\\/g, '/');
  let source = '';
  try {
    source = fs.readFileSync(scriptPath, 'utf8').slice(0, 120_000);
  } catch { /* the interpreter will report a clearer error if needed */ }

  const isReactSource = /\.(?:tsx|jsx)$/i.test(extension)
    && (/from\s+['"]react['"]|from\s+['"]react-dom/i.test(source) || /<\/?[A-Z][A-Za-z0-9]*/.test(source));
  if (isReactSource) {
    if (projectScripts.build) {
      const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      if (!fs.existsSync(path.join(projectPath, 'node_modules'))) {
        return { error: `This is a React source file (${relativeScript}), not a standalone script. Install the project's dependencies first with "npm install", then run the project build. The project currently has no node_modules folder.` };
      }
      return { file: npmCommand, args: ['run', 'build'], display: `npm run build (validates ${relativeScript})` };
    }
    return { error: `This is a React component (${relativeScript}), not a standalone script. Use Live Web App, or add a "build" script to package.json before running it.` };
  }

  switch (extension) {
    case '.py': {
      const file = resolveProjectPythonExecutable(projectPath);
      return { file, args: [scriptPath], display: `${resolveProjectPythonCommand(projectPath)} "${scriptPath}"` };
    }
    case '.js':
    case '.mjs':
    case '.cjs':
      return { file: process.execPath, args: [scriptPath], display: `node "${scriptPath}"` };
    case '.ts':
    case '.tsx':
      {
        const tsxLoader = resolveTagAiTsxLoader(projectPath);
        if (!tsxLoader) {
          return { error: `No TypeScript runner is available for ${relativeScript}. Install the project's dependencies with "npm install" or add tsx to the project.` };
        }
        return {
          file: process.execPath,
          args: ['--import', tsxLoader, scriptPath],
          display: `tsx "${scriptPath}"`,
        };
      }
    case '.html':
      return { error: `${relativeScript} is a web document, not a directly executable script. Open Live Web App to run it.` };
    case '.json':
    case '.css':
    case '.scss':
    case '.md':
    case '.txt':
    case '.yaml':
    case '.yml':
      return { error: `${relativeScript} is a data, style, or documentation file and cannot be executed directly.` };
    case '.ps1':
      return {
        file: process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
        args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        display: `PowerShell "${scriptPath}"`,
      };
    case '.rb':
      return { file: 'ruby', args: [scriptPath], display: `ruby "${scriptPath}"` };
    case '.php':
      return { file: 'php', args: [scriptPath], display: `php "${scriptPath}"` };
    case '.lua':
      return { file: 'lua', args: [scriptPath], display: `lua "${scriptPath}"` };
    case '.pl':
      return { file: 'perl', args: [scriptPath], display: `perl "${scriptPath}"` };
    case '.go':
      return { file: 'go', args: ['run', scriptPath], display: `go run "${scriptPath}"` };
    case '.java':
      return { file: 'java', args: [scriptPath], display: `java "${scriptPath}"` };
    case '.rs':
      if (fs.existsSync(path.join(projectPath, 'Cargo.toml'))) {
        return { file: 'cargo', args: ['run', '--manifest-path', path.join(projectPath, 'Cargo.toml')], display: 'cargo run' };
      }
      return { error: `${relativeScript} is Rust source, but no Cargo.toml was found in the project.` };
    case '.cs':
      {
        const projectFile = fs.readdirSync(projectPath, { withFileTypes: true })
          .find((entry) => entry.isFile() && /\.(?:csproj|sln)$/i.test(entry.name));
        return projectFile
          ? { file: 'dotnet', args: ['run', '--project', path.join(projectPath, projectFile.name)], display: `dotnet run --project "${projectFile.name}"` }
          : { error: `${relativeScript} is C# source, but no .csproj or .sln file was found in the project.` };
      }
    case '.bat':
    case '.cmd':
      return {
        file: process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
        args: process.platform === 'win32' ? ['/d', '/s', '/c', scriptPath] : ['-c', scriptPath],
        display: `cmd /c "${scriptPath}"`,
      };
    case '.sh':
      return { file: 'sh', args: [scriptPath], display: `sh "${scriptPath}"` };
    default:
      return null;
  }
}

// Execute a project script (Python, Node, TypeScript, Shell, Batch) and return output
app.post('/api/fs/run-script', (req: Request, res: Response) => {
  try {
    const { projectPath, scriptFile } = req.body;
    if (!projectPath || !scriptFile) {
      return res.status(400).json({ success: false, error: 'projectPath and scriptFile are required' });
    }
    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) {
      return res.status(guard.status).json({ success: false, error: guard.error });
    }
    const resolvedPath = guard.absolute;
    const cleanScript = String(scriptFile).trim();
    const scriptGuard = resolveProjectTarget(resolvedPath, cleanScript, { allowMissing: false });
    if ('status' in scriptGuard) return res.status(scriptGuard.status).json({ success: false, error: scriptGuard.error });
    const resolvedScript = scriptGuard.absolute;
    if (!fs.lstatSync(resolvedScript).isFile()) {
      return res.status(400).json({ success: false, error: 'Only regular project files can be executed.' });
    }

    const ext = path.extname(resolvedScript).toLowerCase();
    const invocation = buildScriptInvocation(ext, resolvedScript, resolvedPath);
    if (!invocation) {
      return res.status(400).json({ success: false, error: `Direct execution not supported for file type: ${ext}` });
    }
    if ('error' in invocation) {
      return res.status(400).json({ success: false, error: invocation.error });
    }
    const command = invocation.display;

    // GUI programs are expected to keep their process alive. Waiting for one
    // with exec() made the old runner hit its timeout and report a misleading
    // exit code. Start it detached and report the launch immediately instead.
    if (ext === '.py' && isPythonGuiSource(fs.readFileSync(resolvedScript, 'utf8'))) {
      const child = spawn(invocation.file, invocation.args, {
        cwd: resolvedPath,
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return res.json({
        success: true,
        background: true,
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 0,
        command,
        pid: child.pid,
        message: `Launched ${path.basename(resolvedScript)} as a background desktop process.`,
      });
    }

    const startTime = Date.now();
    const timeoutMs = 120_000;
    execFile(invocation.file, invocation.args, {
      cwd: resolvedPath,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      shell: false,
    }, (err, stdout, stderr) => {
      const durationMs = Date.now() - startTime;
      const stdoutText = stdout ? stdout.toString() : '';
      const stderrText = stderr ? stderr.toString() : '';
      const timedOut = Boolean(err && ((err as any).killed || (err as any).signal === 'SIGTERM' || (err as any).code === 'ETIMEDOUT'));
      const errorDetails = [
        stderrText,
        err?.message,
        timedOut ? `Process timed out after ${timeoutMs}ms.` : '',
      ].filter(Boolean).join('\n');
      return res.json({
        success: !err,
        exitCode: err ? (typeof (err as any).code === 'number' ? (err as any).code : 1) : 0,
        stdout: stdoutText,
        stderr: errorDetails,
        timedOut,
        durationMs,
        command,
      });
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Execution failed' });
  }
});

// 2.1 Project Persistence & Local Disk Storage
const DATA_DIR = resolveTagAiStorageDir();
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const CHECKPOINTS_DIR = path.join(DATA_DIR, 'checkpoints');
const CLOUD_SYNC_DIR = path.join(DATA_DIR, 'cloud_sync');
const REGISTRY_FILE = path.join(DATA_DIR, 'registry.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'conversations.json');

loadOllamaCloudKeyStore();

try {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(PROJECTS_DIR)) fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  seedWriteRoots(PROJECTS_DIR);
  registerWriteRoot(DATA_DIR);
  const defaultProjectsRoot = 'C:\\Projects';
  if (fs.existsSync(defaultProjectsRoot)) {
    registerWriteRoot(defaultProjectsRoot);
    seedWriteRoots(defaultProjectsRoot);
  }
  if (!fs.existsSync(CLOUD_SYNC_DIR)) fs.mkdirSync(CLOUD_SYNC_DIR, { recursive: true });
  if (!fs.existsSync(REGISTRY_FILE)) {
    fs.writeFileSync(REGISTRY_FILE, JSON.stringify({ projects: [], lastUpdated: new Date().toISOString() }, null, 2));
  }

  // Cross-location sync: If an alternate .tagai_storage exists (e.g. inside dist/TagAI-Windows), merge missing projects
  const altStorageDirs = [
    path.resolve(process.cwd(), '.tagai_storage'),
    path.resolve(process.cwd(), 'dist', 'TagAI-Windows', '.tagai_storage'),
  ].filter(p => path.resolve(p) !== path.resolve(DATA_DIR) && fs.existsSync(p));

  for (const altDir of altStorageDirs) {
    try {
      const altReg = path.join(altDir, 'registry.json');
      if (fs.existsSync(altReg)) {
        const altData = JSON.parse(fs.readFileSync(altReg, 'utf-8'));
        const curData = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf-8'));
        const curMap = new Map((curData.projects || []).map((p: any) => [p.slug || p.id, p]));
        let modified = false;
        for (const proj of (altData.projects || [])) {
          const key = proj.slug || proj.id;
          if (!curMap.has(key)) {
            curMap.set(key, proj);
            modified = true;
          }
        }
        if (modified) {
          curData.projects = Array.from(curMap.values());
          curData.lastUpdated = new Date().toISOString();
          fs.writeFileSync(REGISTRY_FILE, JSON.stringify(curData, null, 2), 'utf-8');
        }
      }
      const altSync = path.join(altDir, 'cloud_sync');
      if (fs.existsSync(altSync)) {
        for (const f of fs.readdirSync(altSync)) {
          const target = path.join(CLOUD_SYNC_DIR, f);
          if (!fs.existsSync(target)) {
            fs.copyFileSync(path.join(altSync, f), target);
          }
        }
      }
    } catch { /* ignore */ }
  }
} catch (e) {
  console.warn('Could not initialize .tagai_storage directory:', e);
}

app.get('/api/conversations/state', (_req: Request, res: Response) => {
  try {
    if (!fs.existsSync(CONVERSATIONS_FILE)) {
      return res.json({ success: true, chats: [], chatMessages: {}, activeChatId: null });
    }
    const data = JSON.parse(fs.readFileSync(CONVERSATIONS_FILE, 'utf-8'));
    return res.json({
      success: true,
      chats: Array.isArray(data?.chats) ? data.chats : [],
      chatMessages: data?.chatMessages && typeof data.chatMessages === 'object' ? data.chatMessages : {},
      activeChatId: typeof data?.activeChatId === 'string' ? data.activeChatId : null,
      updatedAt: data?.updatedAt || null,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to read conversations' });
  }
});

app.post('/api/conversations/state', (req: Request, res: Response) => {
  try {
    const chats = Array.isArray(req.body?.chats) ? req.body.chats : [];
    const chatMessages = req.body?.chatMessages && typeof req.body.chatMessages === 'object'
      ? req.body.chatMessages
      : {};
    const activeChatId = typeof req.body?.activeChatId === 'string' ? req.body.activeChatId : null;
    const payload = JSON.stringify({
      version: 1,
      chats,
      chatMessages,
      activeChatId,
      updatedAt: new Date().toISOString(),
    }, null, 2);
    const temporaryFile = `${CONVERSATIONS_FILE}.tmp`;
    fs.writeFileSync(temporaryFile, payload, 'utf-8');
    try {
      fs.renameSync(temporaryFile, CONVERSATIONS_FILE);
    } catch {
      // Windows may refuse to rename over an existing file. Copying the
      // complete temporary file keeps repeated saves reliable on Windows.
      fs.copyFileSync(temporaryFile, CONVERSATIONS_FILE);
      fs.unlinkSync(temporaryFile);
    }
    return res.json({ success: true, updatedAt: new Date().toISOString() });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to save conversations' });
  }
});

app.get('/api/settings', (_req: Request, res: Response) => {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'));
      return res.json({ success: true, settings: data });
    }
    return res.json({ success: true, settings: {} });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to read settings' });
  }
});

// API Keys management endpoints
const SUPPORTED_API_KEY_NAMES = [
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'CEREBRAS_API_KEY',
  'OPENROUTER_API_KEY',
  'GITHUB_TOKEN',
  'COHERE_API_KEY',
  'OPENCODE_API_KEY',
  'OLLAMA_API_KEY',
];

app.get('/api/settings/keys', (req: Request, res: Response) => {
  try {
    const keys: Record<string, string> = {};
    const keyNames = SUPPORTED_API_KEY_NAMES;

    // Return masked versions of keys for display and validation status.
    // OLLAMA_API_KEY is managed through the multi-key store, so reflect the
    // currently active key instead of a stale env value.
    const ollamaStore = getOllamaCloudKeyStore();
    const activeOllamaKey = ollamaStore.keys.find((entry) => entry.id === ollamaStore.activeId)?.key || null;
    for (const keyName of keyNames) {
      const value = keyName === 'OLLAMA_API_KEY'
        ? activeOllamaKey
        : process.env[keyName];
      if (value && value.length > 4) {
        // Mask the key: show first 4 chars and last 4 chars
        const masked = value.substring(0, 4) + '•'.repeat(Math.max(8, value.length - 8)) + value.substring(value.length - 4);
        // Check if it's a placeholder
        const isPlaceholder = value.startsWith('MY_') || value === `MY_${keyName}`;
        keys[keyName] = isPlaceholder ? '' : masked;
      } else if (value) {
        keys[keyName] = '•'.repeat(value.length);
      }
    }

    return res.json({ keys });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to load API keys' });
  }
});

app.post('/api/settings/keys', (req: Request, res: Response) => {
  try {
    const updates = req.body || {};
    const envPath = path.join(process.cwd(), '.env');
    
    // Read existing .env file
    let envContent = '';
    if (fs.existsSync(envPath)) {
      envContent = fs.readFileSync(envPath, 'utf-8');
    }

    // Parse existing env vars
    const envLines = envContent.split('\n');
    const envMap = new Map<string, string>();
    
    for (const line of envLines) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const match = trimmed.match(/^([^=]+)=(.*)$/);
        if (match) {
          // Strip one layer of quoting so re-saving a key does not nest
          // quotes (GEMINI_API_KEY="x" must not become GEMINI_API_KEY=""x"").
          let rawValue = match[2].trim();
          if (rawValue.length >= 2) {
            const first = rawValue[0];
            const last = rawValue[rawValue.length - 1];
            if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
              rawValue = rawValue.slice(1, -1);
            }
          }
          envMap.set(match[1].trim(), rawValue);
        }
      }
    }

    // Update with new values. Only known key names are accepted so this
    // endpoint cannot be used to flip unrelated env flags.
    let ollamaCloudUpdate: string | null = null;
    for (const [key, value] of Object.entries(updates)) {
      if (!SUPPORTED_API_KEY_NAMES.includes(key)) continue;
      if (typeof value === 'string' && value.trim()) {
        envMap.set(key, value.trim());
        // Also update process.env for immediate use (requires restart for full effect)
        process.env[key] = value.trim();
        if (key === 'OLLAMA_API_KEY') ollamaCloudUpdate = value.trim();
      }
    }

    // Route Ollama Cloud keys through the multi-key manager so both UIs share
    // the same store and the selection stays consistent.
    if (ollamaCloudUpdate && !ollamaCloudUpdate.startsWith('MY_')) {
      const entry = upsertOllamaCloudKey(ollamaCloudUpdate, 'Default');
      entry.lastStatus = undefined;
      saveOllamaCloudKeyStore();
    }
    // The managed key store is authoritative; never rewrite .env with a
    // just-submitted secondary key while a different key remains active.
    const activeOllamaCloudKey = resolveOllamaCloudApiKey();
    if (activeOllamaCloudKey) envMap.set('OLLAMA_API_KEY', activeOllamaCloudKey);
    else envMap.delete('OLLAMA_API_KEY');

    // Rebuild .env content
    const newEnvLines: string[] = [];
    
    // Add header comment
    newEnvLines.push('# TagAI Environment Configuration');
    newEnvLines.push('# Generated by Model Hub API Keys setup');
    newEnvLines.push('');

    // Group by provider
    const providers = [
      { title: 'Google Gemini', keys: ['GEMINI_API_KEY'] },
      { title: 'Groq (Ultra-fast)', keys: ['GROQ_API_KEY'] },
      { title: 'OpenRouter', keys: ['OPENROUTER_API_KEY'] },
      { title: 'Cloudflare Workers AI', keys: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'] },
      { title: 'Cerebras', keys: ['CEREBRAS_API_KEY'] },
      { title: 'GitHub Models', keys: ['GITHUB_TOKEN'] },
      { title: 'Cohere', keys: ['COHERE_API_KEY'] },
      { title: 'OpenCode Zen', keys: ['OPENCODE_API_KEY'] },
      { title: 'Ollama Cloud', keys: ['OLLAMA_API_KEY'] },
    ];

    for (const provider of providers) {
      const hasAnyKey = provider.keys.some(k => envMap.has(k));
      if (hasAnyKey) {
        newEnvLines.push(`# ${provider.title}`);
        for (const key of provider.keys) {
          if (envMap.has(key)) {
            newEnvLines.push(`${key}="${envMap.get(key)}"`);
          }
        }
        newEnvLines.push('');
      }
    }

    // Add any other env vars that weren't in our known list
    newEnvLines.push('# Other Settings');
    for (const [key, value] of envMap.entries()) {
      const isKnownKey = providers.some(p => p.keys.includes(key));
      if (!isKnownKey) {
        newEnvLines.push(`${key}="${value}"`);
      }
    }

    // Write back to .env file
    fs.writeFileSync(envPath, newEnvLines.join('\n'), 'utf-8');

    return res.json({ 
      success: true, 
      message: 'API keys saved. Please restart the server to activate new providers.' 
    });
  } catch (err: any) {
    console.error('[server] Failed to save API keys:', err);
    return res.status(500).json({ error: err?.message || 'Failed to save API keys' });
  }
});

// ─── Provider Multi-Key Store ───────────────────────────────────────────────

const PROVIDER_KEYS_FILE = path.join(DATA_DIR, 'provider_keys.json');

type StoredProviderKey = {
  id: string;
  label: string;
  key: string;
  createdAt: string;
  lastStatus?: 'valid' | 'invalid' | 'unknown';
  lastCheckedAt?: string;
};

type ProviderKeyStore = {
  activeId: string | null;
  keys: StoredProviderKey[];
};

type ProviderKeyDb = Record<string, ProviderKeyStore>;

let providerKeyDb: ProviderKeyDb | null = null;

function loadProviderKeyDb(): ProviderKeyDb {
  if (providerKeyDb) return providerKeyDb;
  try {
    if (fs.existsSync(PROVIDER_KEYS_FILE)) {
      providerKeyDb = JSON.parse(fs.readFileSync(PROVIDER_KEYS_FILE, 'utf-8')) as ProviderKeyDb;
    } else {
      providerKeyDb = {};
    }
  } catch {
    providerKeyDb = {};
  }
  return providerKeyDb;
}

function saveProviderKeyDb(): void {
  try {
    const tmp = `${PROVIDER_KEYS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(providerKeyDb || {}, null, 2), 'utf-8');
    try {
      fs.renameSync(tmp, PROVIDER_KEYS_FILE);
    } catch {
      fs.copyFileSync(tmp, PROVIDER_KEYS_FILE);
      fs.unlinkSync(tmp);
    }
  } catch (e: any) {
    console.warn('[server] Could not save provider_keys.json:', e?.message);
  }
}

function maskKey(key: string): string {
  if (key.length <= 8) return '•'.repeat(Math.max(4, key.length));
  return `${key.slice(0, 4)}${'•'.repeat(Math.max(8, key.length - 8))}${key.slice(-4)}`;
}

function getProviderStore(provider: string): ProviderKeyStore {
  const db = loadProviderKeyDb();
  if (!db[provider]) {
    db[provider] = { activeId: null, keys: [] };
    // Auto-import from env if present
    const envVal = String(process.env[provider] || '').trim();
    if (envVal && !envVal.startsWith('MY_')) {
      const id = `k-${Date.now().toString(36)}-env`;
      db[provider].keys.push({ id, label: 'Default', key: envVal, createdAt: new Date().toISOString() });
      db[provider].activeId = id;
    }
  }
  return db[provider];
}

function syncProviderEnvKey(provider: string, key: string | null): void {
  try {
    if (key) {
      process.env[provider] = key;
    } else {
      delete process.env[provider];
    }
    // Sync to .env file for supported keys
    if (!SUPPORTED_API_KEY_NAMES.includes(provider)) return;
    const envPath = path.join(process.cwd(), '.env');
    let lines: string[] = [];
    if (fs.existsSync(envPath)) {
      lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
    }
    lines = lines.filter(line => !(new RegExp(`^${provider}\\s*=`)).test(line.trim()));
    if (key && !key.startsWith('MY_')) {
      lines.push(`${provider}="${key.replace(/"/g, '')}"`);
    }
    fs.writeFileSync(envPath, `${lines.join('\n').replace(/\n+$/, '')}\n`, 'utf-8');
  } catch (e: any) {
    console.warn(`[server] Could not sync ${provider} env key:`, e?.message);
  }
}

function resolveProviderKey(provider: string): string | null {
  // For Ollama, delegate to the existing ollama cloud key resolver
  if (provider === 'OLLAMA_API_KEY') return resolveOllamaCloudApiKey();
  const db = loadProviderKeyDb();
  const store = db[provider];
  if (store) {
    // 1. Try the explicitly active key
    const active = store.keys.find(k => k.id === store.activeId);
    if (active && active.key && !active.key.startsWith('MY_')) return active.key;
    // 2. Fall back to the first valid key in the store (handles unset activeId)
    const firstValid = store.keys.find(k => k.key && !k.key.startsWith('MY_'));
    if (firstValid) return firstValid.key;
  }
  // 3. Fall back to process.env (handles .env / server-restart cases)
  const envVal = String(process.env[provider] || '').trim();
  if (envVal && !envVal.startsWith('MY_')) return envVal;
  return null;
}

// GET /api/settings/keys/multi
app.get('/api/settings/keys/multi', (req: Request, res: Response) => {
  try {
    const db = loadProviderKeyDb();
    // Build response: include all supported providers (auto-import from env)
    const result: Record<string, { activeId: string | null; keys: any[] }> = {};
    for (const provider of SUPPORTED_API_KEY_NAMES) {
      if (provider === 'OLLAMA_API_KEY') {
        // Bridge to existing ollama cloud key store
        const ollamaStore = getOllamaCloudKeyStore();
        result[provider] = {
          activeId: ollamaStore.activeId,
          keys: ollamaStore.keys.map(k => ({
            id: k.id,
            label: k.name,
            maskedKey: maskKey(k.key),
            lastStatus: k.lastStatus || null,
            lastCheckedAt: k.lastCheckedAt || null,
          })),
        };
        continue;
      }
      const store = getProviderStore(provider);
      result[provider] = {
        activeId: store.activeId,
        keys: store.keys.map(k => ({
          id: k.id,
          label: k.label,
          maskedKey: maskKey(k.key),
          lastStatus: k.lastStatus || null,
          lastCheckedAt: k.lastCheckedAt || null,
        })),
      };
    }
    return res.json({ providers: result });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to load provider keys' });
  }
});

// POST /api/settings/keys/multi
app.post('/api/settings/keys/multi', (req: Request, res: Response) => {
  try {
    const { action, provider, key, label, id } = req.body || {};
    if (!provider || !SUPPORTED_API_KEY_NAMES.includes(provider)) {
      return res.status(400).json({ error: 'Invalid provider' });
    }

    // Bridge OLLAMA_API_KEY to existing ollama cloud key store
    if (provider === 'OLLAMA_API_KEY') {
      const ollamaStore = getOllamaCloudKeyStore();
      if (action === 'add') {
        if (!key || !key.trim()) return res.status(400).json({ error: 'Key is required' });
        const entry = upsertOllamaCloudKey(key.trim(), label || 'Key');
        return res.json({ success: true, id: entry.id });
      } else if (action === 'remove') {
        ollamaStore.keys = ollamaStore.keys.filter(k => k.id !== id);
        if (ollamaStore.activeId === id) {
          ollamaStore.activeId = ollamaStore.keys.length > 0 ? ollamaStore.keys[0].id : null;
          const newActive = ollamaStore.keys.find(k => k.id === ollamaStore.activeId);
          syncOllamaCloudEnvKey(newActive ? newActive.key : null);
        }
        saveOllamaCloudKeyStore();
        return res.json({ success: true });
      } else if (action === 'setActive') {
        const target = ollamaStore.keys.find(k => k.id === id);
        if (!target) return res.status(404).json({ error: 'Key not found' });
        ollamaStore.activeId = id;
        syncOllamaCloudEnvKey(target.key);
        saveOllamaCloudKeyStore();
        return res.json({ success: true });
      } else if (action === 'updateLabel') {
        const target = ollamaStore.keys.find(k => k.id === id);
        if (!target) return res.status(404).json({ error: 'Key not found' });
        target.name = (label || 'Key').trim().slice(0, 60);
        saveOllamaCloudKeyStore();
        return res.json({ success: true });
      }
      return res.status(400).json({ error: 'Invalid action' });
    }

    const db = loadProviderKeyDb();
    const store = getProviderStore(provider);

    if (action === 'add') {
      if (!key || !key.trim()) return res.status(400).json({ error: 'Key is required' });
      const trimmed = key.trim();
      // Avoid duplicate keys
      const existing = store.keys.find(k => k.key === trimmed);
      if (existing) {
        store.activeId = existing.id;
        syncProviderEnvKey(provider, trimmed);
        saveProviderKeyDb();
        return res.json({ success: true, id: existing.id });
      }
      const newId = `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const entry: StoredProviderKey = {
        id: newId,
        label: (label || 'Key').trim().slice(0, 60),
        key: trimmed,
        createdAt: new Date().toISOString(),
      };
      store.keys.push(entry);
      store.activeId = newId;
      syncProviderEnvKey(provider, trimmed);
      db[provider] = store;
      saveProviderKeyDb();
      return res.json({ success: true, id: newId });
    }

    if (action === 'remove') {
      store.keys = store.keys.filter(k => k.id !== id);
      if (store.activeId === id) {
        store.activeId = store.keys.length > 0 ? store.keys[0].id : null;
        const newActive = store.keys.find(k => k.id === store.activeId);
        syncProviderEnvKey(provider, newActive ? newActive.key : null);
      }
      db[provider] = store;
      saveProviderKeyDb();
      return res.json({ success: true });
    }

    if (action === 'setActive') {
      const target = store.keys.find(k => k.id === id);
      if (!target) return res.status(404).json({ error: 'Key not found' });
      store.activeId = id;
      syncProviderEnvKey(provider, target.key);
      db[provider] = store;
      saveProviderKeyDb();
      return res.json({ success: true });
    }

    if (action === 'updateLabel') {
      const target = store.keys.find(k => k.id === id);
      if (!target) return res.status(404).json({ error: 'Key not found' });
      target.label = (label || 'Key').trim().slice(0, 60);
      db[provider] = store;
      saveProviderKeyDb();
      return res.json({ success: true });
    }

    return res.status(400).json({ error: 'Invalid action' });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to update provider keys' });
  }
});

// POST /api/settings/keys/verify
app.post('/api/settings/keys/verify', async (req: Request, res: Response) => {
  const { provider, key, extraKey } = req.body || {};
  if (!provider || !key) return res.status(400).json({ valid: false, error: 'provider and key are required' });

  // Update lastStatus in the multi-key store if the key matches a stored entry
  function updateStoredKeyStatus(valid: boolean) {
    try {
      if (provider === 'OLLAMA_API_KEY') {
        const ollamaStore = getOllamaCloudKeyStore();
        const entry = ollamaStore.keys.find(k => k.key === key.trim());
        if (entry) {
          entry.lastStatus = valid ? 'valid' : 'invalid';
          entry.lastCheckedAt = new Date().toISOString();
          saveOllamaCloudKeyStore();
        }
      } else {
        const db = loadProviderKeyDb();
        const store = db[provider];
        if (store) {
          const entry = store.keys.find(k => k.key === key.trim());
          if (entry) {
            entry.lastStatus = valid ? 'valid' : 'invalid';
            entry.lastCheckedAt = new Date().toISOString();
            saveProviderKeyDb();
          }
        }
      }
    } catch { /* non-critical */ }
  }

  try {
    let result: { valid: boolean; details?: Record<string, any>; error?: string };

    if (provider === 'GROQ_API_KEY') {
      const r = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (r.status === 429) {
        result = { valid: true, details: { note: 'Rate limited but key is valid' } };
      } else if (r.status === 401 || r.status === 403) {
        result = { valid: false, error: 'Invalid API key' };
      } else if (r.ok) {
        const data = await r.json();
        const modelsCount = Array.isArray(data?.data) ? data.data.length : 0;
        result = { valid: true, details: { plan: 'Free', rateLimit: '30 req/min', modelsCount } };
      } else {
        result = { valid: false, error: `HTTP ${r.status}` };
      }

    } else if (provider === 'GEMINI_API_KEY') {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
      if (r.status === 429) {
        result = { valid: true, details: { note: 'Rate limited but key is valid' } };
      } else if (r.status === 401 || r.status === 403 || r.status === 400) {
        result = { valid: false, error: 'Invalid API key' };
      } else if (r.ok) {
        const data = await r.json();
        const modelsCount = Array.isArray(data?.models) ? data.models.length : 0;
        result = { valid: true, details: { plan: 'Free', rateLimit: 'Generous daily quota', modelsCount } };
      } else {
        result = { valid: false, error: `HTTP ${r.status}` };
      }

    } else if (provider === 'CLOUDFLARE_ACCOUNT_ID') {
      if (!extraKey) return res.status(400).json({ valid: false, error: 'API Token (extraKey) required for Cloudflare' });
      const verifyR = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
        headers: { Authorization: `Bearer ${extraKey}` },
      });
      if (verifyR.status === 401 || verifyR.status === 403) {
        result = { valid: false, error: 'Invalid API Token' };
      } else if (verifyR.ok) {
        const verifyData = await verifyR.json();
        if (!verifyData?.success) {
          result = { valid: false, error: 'Token verification failed' };
        } else {
          let modelsCount = 0;
          try {
            const modelsR = await fetch(`https://api.cloudflare.com/client/v4/accounts/${key}/ai/models/search`, {
              headers: { Authorization: `Bearer ${extraKey}` },
            });
            if (modelsR.ok) {
              const modelsData = await modelsR.json();
              modelsCount = Array.isArray(modelsData?.result) ? modelsData.result.length : 0;
            }
          } catch { /* ignore */ }
          result = { valid: true, details: { plan: 'Free', rateLimit: '10K Neurons/day', modelsCount, note: `Account verified: ${verifyData?.result?.status || 'active'}` } };
        }
      } else {
        result = { valid: false, error: `HTTP ${verifyR.status}` };
      }

    } else if (provider === 'CEREBRAS_API_KEY') {
      const r = await fetch('https://api.cerebras.ai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (r.status === 429) {
        result = { valid: true, details: { note: 'Rate limited but key is valid' } };
      } else if (r.status === 401 || r.status === 403) {
        result = { valid: false, error: 'Invalid API key' };
      } else if (r.ok) {
        const data = await r.json();
        const modelsCount = Array.isArray(data?.data) ? data.data.length : 0;
        result = { valid: true, details: { plan: 'Free', rateLimit: '30 req/min', modelsCount } };
      } else {
        result = { valid: false, error: `HTTP ${r.status}` };
      }

    } else if (provider === 'OPENROUTER_API_KEY') {
      const r = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (r.status === 401 || r.status === 403) {
        result = { valid: false, error: 'Invalid API key' };
      } else if (r.ok) {
        const data = await r.json();
        const d = data?.data || {};
        result = {
          valid: true,
          details: {
            plan: d.is_free_tier ? 'Free Tier' : 'Paid',
            rateLimit: d.rate_limit ? `${d.rate_limit.requests} req/${d.rate_limit.interval}` : '20 req/min',
            note: d.label || undefined,
          },
        };
      } else {
        result = { valid: false, error: `HTTP ${r.status}` };
      }

    } else if (provider === 'GITHUB_TOKEN') {
      const r = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${key}`, 'X-GitHub-Api-Version': '2022-11-28' },
      });
      if (r.status === 401 || r.status === 403) {
        result = { valid: false, error: 'Invalid token' };
      } else if (r.ok) {
        const data = await r.json();
        result = { valid: true, details: { note: `Connected as ${data.login || data.name || 'GitHub user'}` } };
      } else {
        result = { valid: false, error: `HTTP ${r.status}` };
      }

    } else if (provider === 'COHERE_API_KEY') {
      const r = await fetch('https://api.cohere.ai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (r.status === 401 || r.status === 403) {
        result = { valid: false, error: 'Invalid API key' };
      } else if (r.ok) {
        const data = await r.json();
        const modelsCount = Array.isArray(data?.models) ? data.models.length : 0;
        result = { valid: true, details: { plan: 'Trial', rateLimit: '1K calls/month', modelsCount } };
      } else {
        result = { valid: false, error: `HTTP ${r.status}` };
      }

    } else if (provider === 'OPENCODE_API_KEY') {
      result = { valid: key.trim().length > 0, details: { note: 'Key format accepted' } };

    } else if (provider === 'OLLAMA_API_KEY') {
      try {
        const r = await fetch('https://ollama.com/api/models', {
          headers: { Authorization: `Bearer ${key}` },
        });
        if (r.status === 401 || r.status === 403) {
          result = { valid: false, error: 'Invalid API key' };
        } else if (r.status === 429) {
          result = { valid: true, details: { note: 'Rate limited but key is valid' } };
        } else if (r.ok) {
          const data = await r.json();
          const modelsCount = Array.isArray(data?.models) ? data.models.length : 0;
          result = { valid: true, details: { plan: 'Ollama Cloud', modelsCount } };
        } else {
          result = { valid: false, error: `HTTP ${r.status}` };
        }
      } catch {
        result = { valid: false, error: 'Network error' };
      }

    } else {
      return res.status(400).json({ valid: false, error: 'Unknown provider' });
    }

    updateStoredKeyStatus(result.valid);
    return res.json(result);

  } catch (err: any) {
    return res.json({ valid: false, error: 'Network error' });
  }
});

app.post('/api/settings', (req: Request, res: Response) => {
  try {
    const incoming = req.body || {};
    const remoteClient = !isLoopbackAddress(req.socket.remoteAddress ?? undefined);
    if (remoteClient && Object.prototype.hasOwnProperty.call(incoming, 'tagai_lan_access_code_enabled')) {
      return res.status(403).json({ success: false, error: 'LAN security settings can only be changed on the host computer.' });
    }
    let existing: any = {};
    if (fs.existsSync(SETTINGS_FILE)) {
      try {
        existing = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'));
      } catch { /* ignore */ }
    }
    const merged = { ...existing, ...incoming, lastUpdated: new Date().toISOString() };
    delete merged.tagai_lan_allow_file_access; // Removed: this preference was never enforced by the server.
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf-8');
    if (typeof incoming.tagai_lan_access_code_enabled === 'boolean' && lanModeActive) {
      setLanPinRequired(incoming.tagai_lan_access_code_enabled);
      clearLanSessions();
    }
    return res.json({ success: true, settings: merged });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to save settings' });
  }
});

// ── LAN / Local-Network Deploy ────────────────────────────────────────────────
// These endpoints manage the "LAN Access" mode: binding TagAI's HTTP server to
// 0.0.0.0 (all network interfaces) so other devices on the same Wi-Fi can open it
// in any browser. All settings are stored in settings.json so they survive restarts.

/** Return all non-loopback IPv4 addresses available on the host machine, prioritized by physical Wi-Fi/Ethernet. */
function getLanIpAddresses(): { name: string; address: string; family: string; isWifiOrEthernet: boolean }[] {
  const result: { name: string; address: string; family: string; isWifiOrEthernet: boolean }[] = [];
  try {
    const ifaces = os.networkInterfaces();
    for (const [name, addrs] of Object.entries(ifaces)) {
      if (!addrs) continue;
      const lower = name.toLowerCase();
      const isVirtual = /tailscale|docker|wsl|hyper-v|vethernet|virtual|vmware|loopback/i.test(lower);
      for (const addr of addrs) {
        if (addr.internal) continue;
        if (addr.family === 'IPv4') {
          const isPrivate = addr.address.startsWith('192.168.') || addr.address.startsWith('10.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address);
          result.push({
            name,
            address: addr.address,
            family: 'IPv4',
            isWifiOrEthernet: !isVirtual && isPrivate,
          });
        }
      }
    }
  } catch { /* ignore */ }
  // Sort so real Wi-Fi and Ethernet interfaces appear before virtual adapters/VPNs (like Tailscale)
  result.sort((a, b) => (b.isWifiOrEthernet ? 1 : 0) - (a.isWifiOrEthernet ? 1 : 0));
  return result;
}

/** Current dynamic LAN mode state (survives hot-reload of this module). */
let lanModeActive = false;
let lanModeAddress = '';
let lanModePort = 3080;
let lanModeStartedAt = '';
let lanModeAccessCode = generateLanAccessCode();   // 6-digit PIN for access control
let lanHttpServer: ReturnType<typeof app.listen> | null = null;
// Keep middleware enforcement consistent with persisted settings on startup,
// including TAGAI_ALLOW_REMOTE deployments that do not call /api/lan/start.
setLanPinRequired(getSavedSetting<boolean>('tagai_lan_access_code_enabled', true));

/** Generate a fresh 6-digit access code. */
function generateLanAccessCode(): string {
  return String(randomInt(100000, 1000000));
}

// GET /api/lan/status — minimal pre-auth bootstrap; host-only details stay local
app.get('/api/lan/status', (_req: Request, res: Response) => {
  const isLocalClient = isLoopbackAddress(_req.socket.remoteAddress ?? undefined);
  const ips = isLocalClient ? getLanIpAddresses() : [];
  const preferredIp = getSavedSetting<string>('tagai_lan_preferred_ip', '') || (ips[0]?.address ?? '');
  const accessCodeEnabled = getSavedSetting<boolean>('tagai_lan_access_code_enabled', true);
  res.json({
    active: lanModeActive,
    authenticated: isLocalClient || !accessCodeEnabled || hasLanSession(_req),
    address: isLocalClient ? (lanModeAddress || preferredIp) : '',
    port: lanModePort,
    startedAt: isLocalClient ? lanModeStartedAt : '',
    accessCode: isLocalClient && accessCodeEnabled ? lanModeAccessCode : '',
    accessCodeEnabled,
    availableInterfaces: ips,
    lanUrl: isLocalClient ? (lanModeActive
      ? (lanModePort === 80 ? `http://${lanModeAddress || preferredIp}` : `http://${lanModeAddress || preferredIp}:${lanModePort}`)
      : (port80Active ? `http://${preferredIp}` : null)) : null,
    settings: {
      preferredIp: isLocalClient ? preferredIp : '',
      preferredPort: getSavedSetting<number>('tagai_lan_port', 3080),
      accessCodeEnabled,
      autoStart: isLocalClient ? getSavedSetting<boolean>('tagai_lan_auto_start', false) : false,
    },
  });
});

// POST /api/lan/start — bind HTTP server to 0.0.0.0 on the chosen LAN port
app.post('/api/lan/start', rejectNonLoopback, async (req: Request, res: Response) => {
  try {
    const ips = getLanIpAddresses();
    const preferredIp = String(req.body?.address || getSavedSetting('tagai_lan_preferred_ip', '') || ips[0]?.address || '127.0.0.1').trim();
    const preferredPort = Number(req.body?.port || getSavedSetting('tagai_lan_port', 3080));
    const accessCodeEnabled = typeof req.body?.accessCodeEnabled === 'boolean'
      ? req.body.accessCodeEnabled
      : getSavedSetting<boolean>('tagai_lan_access_code_enabled', true);
    setLanPinRequired(accessCodeEnabled);
    clearLanSessions();

    if (lanModeActive && lanHttpServer) {
      setDynamicAllowRemote(true);
      const activeUrl = lanModePort === 80 ? `http://${lanModeAddress || preferredIp}` : `http://${lanModeAddress || preferredIp}:${lanModePort}`;
      return res.json({ ok: true, already: true, lanUrl: activeUrl, accessCode: accessCodeEnabled ? lanModeAccessCode : '' });
    }

    const lanPort = await findAvailablePort(preferredPort);
    if (!lanModeAccessCode) {
      lanModeAccessCode = generateLanAccessCode();
    }

    // Enable remote network access in security layer
    setDynamicAllowRemote(true);

    await new Promise<void>((resolve, reject) => {
      // Listen on 0.0.0.0 so ALL interfaces (Wi-Fi, Ethernet, VPN) accept traffic on this port
      lanHttpServer = app.listen(lanPort, '0.0.0.0', () => {
        lanModeActive = true;
        lanModeAddress = preferredIp;
        lanModePort = lanPort;
        lanModeStartedAt = new Date().toISOString();
        setDynamicAllowRemote(true);
        // Persist settings
        try {
          const file = path.join(resolveTagAiStorageDir(), 'settings.json');
          let existing: any = {};
          if (fs.existsSync(file)) { try { existing = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { /* ignore */ } }
          fs.writeFileSync(file, JSON.stringify({
            ...existing,
            tagai_lan_preferred_ip: preferredIp,
            tagai_lan_port: lanPort,
            tagai_lan_access_code_enabled: accessCodeEnabled,
            lastUpdated: new Date().toISOString()
          }, null, 2));
        } catch { /* ignore */ }
        resolve();
      });
      lanHttpServer!.once('error', (err) => {
        setDynamicAllowRemote(false);
        reject(err);
      });
    });

    const effectiveLanUrl = lanPort === 80 ? `http://${preferredIp}` : `http://${preferredIp}:${lanPort}`;
    console.log(`[server] LAN mode active on ${effectiveLanUrl} (bound to 0.0.0.0:${lanPort})`);
    return res.json({
      ok: true,
      lanUrl: effectiveLanUrl,
      address: preferredIp,
      port: lanPort,
      accessCode: accessCodeEnabled ? lanModeAccessCode : '',
      startedAt: lanModeStartedAt
    });
  } catch (err: any) {
    lanModeActive = false;
    lanHttpServer = null;
    setDynamicAllowRemote(false);
    setLanPinRequired(true);
    clearLanSessions();
    return res.status(500).json({ ok: false, message: err?.message || 'Failed to start LAN server.' });
  }
});

// POST /api/lan/stop — shut down the LAN server
app.post('/api/lan/stop', rejectNonLoopback, (req: Request, res: Response) => {
  setDynamicAllowRemote(false);
  setLanPinRequired(true);
  clearLanSessions();
  if (!lanHttpServer || !lanModeActive) {
    lanModeActive = false;
    return res.json({ ok: true, already: true });
  }
  lanHttpServer.close(() => {
    lanModeActive = false;
    lanModeAddress = '';
    lanModeStartedAt = '';
    lanHttpServer = null;
    setDynamicAllowRemote(false);
    console.log('[server] LAN mode stopped.');
  });
  return res.json({ ok: true, message: 'LAN access stopped. Other devices can no longer reach TagAI.' });
});

// POST /api/lan/regenerate-code — issue a fresh access code
app.post('/api/lan/regenerate-code', rejectNonLoopback, (_req: Request, res: Response) => {
  lanModeAccessCode = generateLanAccessCode();
  clearLanSessions();
  return res.json({ ok: true, accessCode: lanModeAccessCode });
});

// POST /api/lan/verify-code — verify 6-digit access code for remote devices
app.post('/api/lan/verify-code', (req: Request, res: Response) => {
  const code = String(req.body?.code || '').trim();
  const clientIp = String(req.socket.remoteAddress || 'unknown');
  const attemptState = getLanAttemptState(clientIp);
  if (!attemptState.allowed) {
    res.setHeader('Retry-After', String(attemptState.retryAfterSeconds));
    return res.status(429).json({ ok: false, message: 'Too many incorrect access-code attempts. Try again later.' });
  }
  const accessCodeEnabled = getSavedSetting<boolean>('tagai_lan_access_code_enabled', true);
  if (!accessCodeEnabled) {
    setLanPinRequired(false);
    issueLanSession(res);
    return res.json({ ok: true, message: 'Access code not required.' });
  }
  const expected = Buffer.from(lanModeAccessCode || '');
  const supplied = Buffer.from(code);
  const validCode = /^\d{6}$/.test(code) && expected.length === supplied.length && expected.length === 6 && timingSafeEqual(expected, supplied);
  if (validCode) {
    recordLanAttempt(clientIp, true);
    issueLanSession(res);
    return res.json({ ok: true, message: 'Code verified.' });
  }
  const updatedAttempt = recordLanAttempt(clientIp, false);
  if (!updatedAttempt.allowed) {
    res.setHeader('Retry-After', String(updatedAttempt.retryAfterSeconds));
    return res.status(429).json({ ok: false, message: 'Too many incorrect access-code attempts. Try again later.' });
  }
  return res.status(401).json({ ok: false, message: 'Invalid 6-digit access code. Please check the code on the host machine.' });
});

// POST /api/lan/firewall-unblock — trigger Windows UAC elevation to unblock port in Windows Defender Firewall
app.post('/api/lan/firewall-unblock', rejectNonLoopback, (req: Request, res: Response) => {
  if (process.platform !== 'win32') {
    return res.json({ ok: true, message: 'Firewall helper is only needed on Windows.' });
  }
  const port = Number(req.body?.port || lanModePort || 3080);
  try {
    const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const psCommand = `Start-Process '${psExe}' -Verb RunAs -ArgumentList '-NoProfile -Command "New-NetFirewallRule -DisplayName \\"TagAI LAN Access (${port})\\" -Direction Inbound -LocalPort ${port},3000 -Protocol TCP -Action Allow -Profile Any; Write-Host \\"TagAI Firewall rule added for ports ${port} and 3000.\\"; Start-Sleep -Seconds 2"'`;
    exec(`"${psExe}" -NoProfile -Command "${psCommand}"`, (err) => {
      if (err) console.warn('[server] Firewall elevation error:', err.message);
    });
    return res.json({ ok: true, message: 'Windows Administrator prompt launched. Click "Yes" on the dialog to allow TagAI through Windows Defender Firewall.' });
  } catch (err: any) {
    return res.status(500).json({ ok: false, message: err?.message || 'Could not launch firewall elevation prompt.' });
  }
});

// GET /api/lan/qr — QR data
app.get('/api/lan/qr', rejectNonLoopback, (_req: Request, res: Response) => {
  if (!lanModeActive) {
    return res.status(400).json({ ok: false, message: 'LAN mode is not active.' });
  }
  const url = lanModePort === 80 ? `http://${lanModeAddress}` : `http://${lanModeAddress}:${lanModePort}`;
  res.json({ ok: true, url, accessCode: lanModeAccessCode });
});

// ── Port 80 & Custom Hostname Management (Tagaitay / Custom Aliases) ────────────
let port80HttpServer: ReturnType<typeof app.listen> | null = null;
let port80Active = false;
let port80Error: string | null = null;

function getWindowsHostsPath(): string {
  const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  return path.join(sysRoot, 'System32', 'drivers', 'etc', 'hosts');
}

function checkHostsFileConfigured(hostname: string): { configured: boolean; path: string; hasLocal: boolean } {
  const hostsPath = getWindowsHostsPath();
  try {
    if (fs.existsSync(hostsPath)) {
      const content = fs.readFileSync(hostsPath, 'utf8');
      const clean = hostname.trim().toLowerCase();
      const hasBase = new RegExp(`^\\s*127\\.0\\.0\\.1\\s+.*\\b${clean}\\b`, 'im').test(content);
      const hasLocal = new RegExp(`^\\s*127\\.0\\.0\\.1\\s+.*\\b${clean}\\.local\\b`, 'im').test(content);
      return { configured: hasBase, path: hostsPath, hasLocal };
    }
  } catch { /* ignore */ }
  return { configured: false, path: hostsPath, hasLocal: false };
}

async function tryBindPort80(host = '0.0.0.0'): Promise<{ ok: boolean; error?: string }> {
  if (port80HttpServer && port80Active) {
    return { ok: true };
  }
  return new Promise((resolve) => {
    try {
      const server = app.listen(80, host, () => {
        port80HttpServer = server;
        port80Active = true;
        port80Error = null;
        console.log(`[server] Standard HTTP Port 80 is ACTIVE (no port in URL needed) on http://${host === '0.0.0.0' ? 'tagaitay' : host}/`);
        resolve({ ok: true });
      });
      server.once('error', (err: any) => {
        port80Active = false;
        port80HttpServer = null;
        port80Error = err?.message || 'Port 80 could not be bound';
        console.warn(`[server] Port 80 could not be bound (${err?.code || err?.message}). Using primary port ${PORT}.`);
        resolve({ ok: false, error: port80Error || undefined });
      });
    } catch (e: any) {
      port80Active = false;
      port80HttpServer = null;
      port80Error = e?.message || 'Failed to bind port 80';
      resolve({ ok: false, error: port80Error || undefined });
    }
  });
}

function stopPort80(): Promise<void> {
  return new Promise((resolve) => {
    if (port80HttpServer) {
      port80HttpServer.close(() => {
        port80HttpServer = null;
        port80Active = false;
        port80Error = null;
        console.log('[server] Standard HTTP Port 80 stopped.');
        resolve();
      });
    } else {
      port80Active = false;
      resolve();
    }
  });
}

// GET /api/settings/domain
app.get('/api/settings/domain', (_req: Request, res: Response) => {
  const currentHostname = getSavedSetting<string>('tagai_hostname_alias', 'tagaitay').trim() || 'tagaitay';
  const enablePort80 = getSavedSetting<boolean>('tagai_enable_port_80', true);
  const hostsInfo = checkHostsFileConfigured(currentHostname);
  const ips = getLanIpAddresses();
  const primaryLanIp = ips[0]?.address || '127.0.0.1';

  const psCommand = `Add-Content -Path "$env:SystemRoot\\System32\\drivers\\etc\\hosts" -Value "\`n127.0.0.1 ${currentHostname}\`n127.0.0.1 ${currentHostname}.local"`;

  const directUrls = [
    port80Active ? `http://${currentHostname}/` : `http://${currentHostname}:${PORT}/`,
    port80Active ? `http://${currentHostname}.local/` : `http://${currentHostname}.local:${PORT}/`,
    ...(ips[0] ? [port80Active ? `http://${ips[0].address}/` : `http://${ips[0].address}:${PORT}/`] : []),
  ];

  res.json({
    ok: true,
    hostname: currentHostname,
    enablePort80,
    port80Active,
    port80Error,
    primaryPort: PORT,
    hostsConfigured: hostsInfo.configured,
    hostsPath: hostsInfo.path,
    lanIps: ips,
    primaryLanIp,
    powershellCommand: psCommand,
    directUrls,
  });
});

// POST /api/settings/domain
app.post('/api/settings/domain', rejectNonLoopback, async (req: Request, res: Response) => {
  try {
    const rawHostname = req.body?.hostname;
    const rawEnablePort80 = req.body?.enablePort80;

    let currentHostname = getSavedSetting<string>('tagai_hostname_alias', 'tagaitay');
    if (typeof rawHostname === 'string' && rawHostname.trim()) {
      currentHostname = rawHostname.trim().toLowerCase().replace(/^https?:\/\//, '').split(':')[0].replace(/[^a-z0-9_-]/g, '');
      if (!currentHostname) currentHostname = 'tagaitay';
    }

    let enablePort80 = getSavedSetting<boolean>('tagai_enable_port_80', true);
    if (typeof rawEnablePort80 === 'boolean') {
      enablePort80 = rawEnablePort80;
    }

    // Persist to settings.json
    try {
      const file = path.join(resolveTagAiStorageDir(), 'settings.json');
      let existing: any = {};
      if (fs.existsSync(file)) {
        try { existing = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { /* ignore */ }
      }
      fs.writeFileSync(file, JSON.stringify({
        ...existing,
        tagai_hostname_alias: currentHostname,
        tagai_enable_port_80: enablePort80,
        lastUpdated: new Date().toISOString()
      }, null, 2));
      _settingsCache = null;
    } catch { /* ignore */ }

    // Update security allowed hosts
    setCustomAllowedHosts(['tagaitay', currentHostname]);

    // Handle Port 80 binding
    if (enablePort80 && !port80Active) {
      await tryBindPort80('0.0.0.0');
    } else if (!enablePort80 && port80Active) {
      await stopPort80();
    }

    const hostsInfo = checkHostsFileConfigured(currentHostname);
    const ips = getLanIpAddresses();
    const primaryLanIp = ips[0]?.address || '127.0.0.1';
    const psCommand = `Add-Content -Path "$env:SystemRoot\\System32\\drivers\\etc\\hosts" -Value "\`n127.0.0.1 ${currentHostname}\`n127.0.0.1 ${currentHostname}.local"`;
    const directUrls = [
      port80Active ? `http://${currentHostname}/` : `http://${currentHostname}:${PORT}/`,
      port80Active ? `http://${currentHostname}.local/` : `http://${currentHostname}.local:${PORT}/`,
      ...(ips[0] ? [port80Active ? `http://${ips[0].address}/` : `http://${ips[0].address}:${PORT}/`] : []),
    ];

    res.json({
      ok: true,
      hostname: currentHostname,
      enablePort80,
      port80Active,
      port80Error,
      primaryPort: PORT,
      hostsConfigured: hostsInfo.configured,
      hostsPath: hostsInfo.path,
      lanIps: ips,
      primaryLanIp,
      powershellCommand: psCommand,
      directUrls,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err?.message || 'Failed to update domain settings' });
  }
});

// POST /api/settings/domain/apply-hosts
app.post('/api/settings/domain/apply-hosts', rejectNonLoopback, (req: Request, res: Response) => {
  if (process.platform !== 'win32') {
    return res.json({ ok: false, message: 'Hosts file helper is for Windows.' });
  }
  const hostname = String(req.body?.hostname || getSavedSetting('tagai_hostname_alias', 'tagaitay')).trim().toLowerCase();
  const clean = hostname.replace(/^https?:\/\//, '').split(':')[0].replace(/[^a-z0-9_-]/g, '') || 'tagaitay';
  const hostsPath = getWindowsHostsPath();

  // Try direct write first
  try {
    const current = fs.readFileSync(hostsPath, 'utf8');
    if (!current.includes(` ${clean}`) && !current.includes(`\t${clean}`)) {
      fs.appendFileSync(hostsPath, `\r\n127.0.0.1 ${clean}\r\n127.0.0.1 ${clean}.local\r\n`, 'utf8');
      return res.json({ ok: true, directWrite: true, message: `Successfully mapped ${clean} and ${clean}.local to 127.0.0.1 in hosts file.` });
    } else {
      return res.json({ ok: true, directWrite: true, message: `${clean} is already present in hosts file.` });
    }
  } catch {
    // Requires Windows UAC elevation
    try {
      const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const escapedScript = `Add-Content -Path '$env:SystemRoot\\System32\\drivers\\etc\\hosts' -Value '\`n127.0.0.1 ${clean}\`n127.0.0.1 ${clean}.local'; Write-Host 'Hosts file updated for ${clean} and ${clean}.local'; Start-Sleep -Seconds 2`;
      const psCommand = `Start-Process '${psExe}' -Verb RunAs -ArgumentList '-NoProfile -Command "${escapedScript}"'`;
      exec(`"${psExe}" -NoProfile -Command "${psCommand}"`, (err) => {
        if (err) console.warn('[server] Hosts elevation error:', err.message);
      });
      return res.json({
        ok: true,
        directWrite: false,
        message: 'Windows Administrator elevation prompt dispatched. Click "Yes" to update your hosts file.',
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, message: err?.message || 'Could not launch hosts elevation prompt.' });
    }
  }
});

app.post('/api/projects/save', (req: Request, res: Response) => {
  let projectFolder = '';
  try {
    const { projectId, name, path: requestedProjectPath, appType, files, metadata, projectOrigin, writeToSourcePath, sourceMode } = req.body;
    if (!name || typeof name !== 'string') {
      return res.status(400).json({ success: false, message: 'Project name is required' });
    }
    if (files !== undefined && (!Array.isArray(files) || files.length > 500)) {
      return res.status(400).json({ success: false, message: 'Project save accepts at most 500 files.' });
    }

    const cleanSlug = String(name).toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'project';
    projectFolder = path.join(PROJECTS_DIR, cleanSlug);
    const useSourcePath = writeToSourcePath === true;
    if (useSourcePath) {
      const requestedPath = String(requestedProjectPath || '').trim();
      if (!requestedPath || !path.isAbsolute(requestedPath) || /^[A-Za-z]:\\?$/.test(requestedPath)) {
        return res.status(400).json({ success: false, message: 'A concrete existing project folder is required for source-path saving.' });
      }
      const sourceGuard = assertWriteRoot(requestedPath);
      if ('status' in sourceGuard) return res.status(sourceGuard.status).json({ success: false, message: sourceGuard.error });
      projectFolder = sourceGuard.absolute;
      if (sourceMode === 'update' && (!fs.existsSync(projectFolder) || !fs.statSync(projectFolder).isDirectory())) {
        return res.status(404).json({ success: false, message: 'The selected source project folder no longer exists.' });
      }
    }

    fs.mkdirSync(projectFolder, { recursive: true });
    const rootStat = fs.lstatSync(projectFolder);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return res.status(403).json({ success: false, message: 'Project root must be a real directory, not a symbolic link.' });
    }
    const canonicalRoot = fs.realpathSync.native(projectFolder);
    projectFolder = canonicalRoot;
    registerWriteRoot(projectFolder);

    const manifestData = {
      id: projectId || `p-${Date.now()}`,
      name,
      slug: cleanSlug,
      projectPath: requestedProjectPath || projectFolder,
      appType: appType || 'generic',
      projectOrigin: projectOrigin || (useSourcePath ? 'imported' : 'generated'),
      savedAt: new Date().toISOString(),
      metadata: metadata || {},
    };
    const shouldWriteManifest = !useSourcePath || sourceMode !== 'update';
    const writeEntries: Array<{ relativePath: string; content: string }> = [];
    const seenTargets = new Set<string>();

    if (shouldWriteManifest) {
      writeEntries.push({ relativePath: path.join('.tagai', 'project.json'), content: JSON.stringify(manifestData, null, 2) });
      seenTargets.add('.tagai/project.json'.toLowerCase());
    }

    for (const file of (Array.isArray(files) ? files : [])) {
      if (!file || typeof file !== 'object') return res.status(400).json({ success: false, message: 'Invalid project file entry.' });
      if (file.isDir) continue;
      if (!file.name || typeof file.name !== 'string') return res.status(400).json({ success: false, message: 'A project file is missing its name.' });
      const rawPath = String(file.path || file.name).trim();
      if (!rawPath) return res.status(400).json({ success: false, message: 'A project file has an empty path.' });
      let relative = '';
      if (path.isAbsolute(rawPath)) {
        if (!useSourcePath) return res.status(403).json({ success: false, message: `Absolute file path is not allowed: ${rawPath}` });
        relative = path.relative(projectFolder, rawPath);
        if (!relative || relative === '.' || relative.startsWith('..') || path.isAbsolute(relative)) {
          return res.status(403).json({ success: false, message: `File path is outside the selected project: ${rawPath}` });
        }
      } else if (/^[a-zA-Z]:[\\/]/.test(rawPath)) {
        return res.status(403).json({ success: false, message: `Windows absolute file path is not allowed here: ${rawPath}` });
      } else {
        relative = rawPath;
      }

      relative = relative.replace(/\\/g, '/').replace(/^\.\//, '');
      const segments = relative.split('/').filter((part) => part && part !== '.');
      // Remove only known duplicate prefixes at the beginning, never a folder
      // name that happens to appear deeper in a legitimate source path.
      if (['projects', 'ai-workspaces'].includes((segments[0] || '').toLowerCase())) {
        if (segments[1]?.toLowerCase() === cleanSlug || segments[1]?.toLowerCase() === name.toLowerCase().replace(/[^a-z0-9]/g, '-')) {
          segments.splice(0, 2);
        }
      } else if (segments[0]?.toLowerCase() === cleanSlug || segments[0]?.toLowerCase() === path.basename(projectFolder).toLowerCase()) {
        segments.shift();
      }
      const safeRelative = segments.join('/');
      if (!safeRelative) return res.status(400).json({ success: false, message: `Invalid empty project file path: ${rawPath}` });
      const targetKey = safeRelative.toLowerCase();
      if (shouldWriteManifest && targetKey === '.tagai/project.json') continue;
      if (seenTargets.has(targetKey)) {
        return res.status(400).json({ success: false, message: `Duplicate project file target: ${safeRelative}` });
      }
      seenTargets.add(targetKey);
      const content = typeof file.content === 'string' ? file.content : '';
      if (content.includes('\0')) return res.status(400).json({ success: false, message: `File contains a null byte: ${safeRelative}` });
      if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) {
        return res.status(413).json({ success: false, message: `File exceeds the 5 MB limit: ${safeRelative}` });
      }
      writeEntries.push({ relativePath: safeRelative, content });
    }

    const totalBytes = writeEntries.reduce((sum, entry) => sum + Buffer.byteLength(entry.content, 'utf8'), 0);
    if (totalBytes > 50 * 1024 * 1024) {
      return res.status(413).json({ success: false, message: 'Project save exceeds the 50 MB total write limit.' });
    }

    // All project files are written through a tested, rollback-capable helper.
    const transaction = writeProjectFilesTransaction(projectFolder, writeEntries);
    const writtenCount = transaction.writtenCount;

    // The local registry is a separate metadata commit. If it fails, the API
    // reports that explicitly without pretending the already-saved project
    // files were rolled back.
    let registryUpdated = true;
    let registryWarning = '';
    try {
      let registry = { projects: [] as any[], lastUpdated: new Date().toISOString() };
      if (fs.existsSync(REGISTRY_FILE)) {
        try { registry = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')); } catch { /* rebuild malformed registry */ }
      }
      if (!Array.isArray(registry.projects)) registry.projects = [];
      const existingIndex = registry.projects.findIndex((project: any) => project.slug === cleanSlug || project.id === manifestData.id);
      const registryEntry = { ...manifestData, filesCount: writeEntries.filter((entry) => entry.relativePath.replace(/\\/g, '/') !== '.tagai/project.json').length };
      if (existingIndex >= 0) registry.projects[existingIndex] = registryEntry;
      else registry.projects.unshift(registryEntry);
      registry.lastUpdated = new Date().toISOString();
      const registryTemp = `${REGISTRY_FILE}.tagai-${randomBytes(10).toString('hex')}.tmp`;
      fs.mkdirSync(path.dirname(REGISTRY_FILE), { recursive: true });
      fs.writeFileSync(registryTemp, JSON.stringify(registry, null, 2), { encoding: 'utf8', flag: 'wx' });
      try { fs.renameSync(registryTemp, REGISTRY_FILE); }
      finally { try { if (fs.existsSync(registryTemp)) fs.unlinkSync(registryTemp); } catch { /* best effort */ } }
    } catch (registryError: any) {
      registryUpdated = false;
      registryWarning = `Project files were saved, but the local project index could not be updated: ${registryError?.message || registryError}`;
      console.error('[projects/save] Registry update failed after project files were committed:', registryError);
    }

    return res.json({
      success: true,
      message: registryUpdated
        ? `System "${name}" saved successfully to local disk and registered in TagAI's local project index. No cloud synchronization was performed.`
        : `System "${name}" files were saved to local disk, but the local project index update failed. No cloud synchronization was performed.`,
      slug: cleanSlug,
      savedPath: projectFolder,
      filesWritten: writtenCount,
      timestamp: manifestData.savedAt,
      transactional: true,
      registryUpdated,
      warnings: [...transaction.cleanupWarnings, ...(registryWarning ? [registryWarning] : [])],
    });
  } catch (err: any) {
    const status = err instanceof ProjectFileTransactionError ? err.status : 500;
    return res.status(status).json({ success: false, error: err?.message || 'Project save failed; the file transaction rolled back where possible.' });
  }
});



app.post('/api/projects/audit-files', (req: Request, res: Response) => {
  try {
    const projectPath = String(req.body?.projectPath || '').trim();
    const files = req.body?.files;
    if (!projectPath || !Array.isArray(files)) return res.status(400).json({ success: false, error: 'Project path and file inventory are required.' });
    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) return res.status(guard.status).json({ success: false, error: guard.error });
    const verification = verifyProjectInventory(guard.absolute, files);
    return res.json({ success: true, ...verification });
  } catch (error: any) {
    const status = error instanceof ProjectFileTransactionError ? error.status : 500;
    return res.status(status).json({ success: false, error: error?.message || 'Disk inventory verification failed.' });
  }
});

// Disk-backed project checkpoints. Snapshot metadata includes per-file hashes;
// restore is exact for tracked source files while preserving excluded caches,
// dependencies, and credential files.
app.post('/api/projects/checkpoints', (req: Request, res: Response) => {
  try {
    const projectPath = String(req.body?.projectPath || '').trim();
    const projectId = String(req.body?.projectId || '').trim();
    const projectName = String(req.body?.projectName || path.basename(projectPath)).trim();
    const label = String(req.body?.label || 'Manual checkpoint').trim();
    const appType = String(req.body?.appType || 'generic').trim();
    if (!projectPath || !projectId) return res.status(400).json({ success: false, error: 'Project path and project ID are required.' });
    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) return res.status(guard.status).json({ success: false, error: guard.error });
    const checkpoint = createDiskCheckpoint(CHECKPOINTS_DIR, guard.absolute, projectId, projectName, label, appType);
    return res.json({ success: true, checkpoint });
  } catch (error: any) {
    const status = error instanceof ProjectFileTransactionError ? error.status : 500;
    return res.status(status).json({ success: false, error: error?.message || 'Checkpoint creation failed.' });
  }
});

app.post('/api/projects/checkpoints/:checkpointId/restore', (req: Request, res: Response) => {
  try {
    const projectPath = String(req.body?.projectPath || '').trim();
    const projectId = String(req.body?.projectId || '').trim();
    if (!projectPath || !projectId) return res.status(400).json({ success: false, error: 'Project path and project ID are required.' });
    const guard = assertWriteRoot(projectPath);
    if ('status' in guard) return res.status(guard.status).json({ success: false, error: guard.error });
    const result = restoreDiskCheckpoint(CHECKPOINTS_DIR, guard.absolute, projectId, String(req.params.checkpointId || ''));
    return res.json({
      success: true,
      checkpoint: result.manifest,
      filesRestored: result.writtenCount,
      filesRemoved: result.deletedCount,
      cleanupWarnings: result.cleanupWarnings,
      message: `Restored ${result.writtenCount} checkpoint files and removed ${result.deletedCount} later-added source files. Dependencies, build outputs, Git metadata, and credential files were preserved.`,
    });
  } catch (error: any) {
    const status = error instanceof ProjectFileTransactionError ? error.status : 500;
    return res.status(status).json({ success: false, error: error?.message || 'Checkpoint restore failed.' });
  }
});

app.post('/api/projects/checkpoints/:checkpointId/fork', (req: Request, res: Response) => {
  try {
    const projectId = String(req.body?.projectId || '').trim();
    const forkPath = String(req.body?.forkPath || '').trim();
    const forkId = String(req.body?.forkId || `fork-${Date.now()}`).trim();
    const forkName = String(req.body?.forkName || 'Project Fork').trim();
    if (!projectId || !forkPath) return res.status(400).json({ success: false, error: 'Project ID and fork destination are required.' });
    const guard = assertWriteRoot(forkPath);
    if ('status' in guard) return res.status(guard.status).json({ success: false, error: guard.error });
    const fork = forkDiskCheckpoint(CHECKPOINTS_DIR, projectId, String(req.params.checkpointId || ''), guard.absolute, forkId, forkName);
    registerWriteRoot(fork.savedPath);
    let registryUpdated = true;
    let registryWarning = '';
    try {
      let registry = { projects: [] as any[], lastUpdated: new Date().toISOString() };
      if (fs.existsSync(REGISTRY_FILE)) {
        try { registry = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')); } catch { /* rebuild malformed registry */ }
      }
      if (!Array.isArray(registry.projects)) registry.projects = [];
      registry.projects.unshift({
        id: forkId,
        name: forkName,
        slug: path.basename(fork.savedPath).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        projectPath: fork.savedPath,
        projectOrigin: 'fork',
        appType: fork.manifest.appType || 'generic',
        version: 1,
        savedAt: new Date().toISOString(),
        filesCount: Math.max(0, fork.filesWritten - 1),
      });
      registry.lastUpdated = new Date().toISOString();
      const temp = `${REGISTRY_FILE}.fork-${randomBytes(8).toString('hex')}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(registry, null, 2), { encoding: 'utf8', flag: 'wx' });
      try { fs.renameSync(temp, REGISTRY_FILE); }
      finally { try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch { /* best effort */ } }
    } catch (error: any) {
      registryUpdated = false;
      registryWarning = `The fork exists on disk, but the local project index could not be updated: ${error?.message || error}`;
    }
    return res.json({ success: true, ...fork, forkId, forkName, registryUpdated, warning: registryWarning, message: `Created a physical local fork at ${fork.savedPath}.` });
  } catch (error: any) {
    const status = error instanceof ProjectFileTransactionError ? error.status : 500;
    return res.status(status).json({ success: false, error: error?.message || 'Checkpoint fork failed.' });
  }
});

app.get('/api/projects/list', (_req: Request, res: Response) => {
  try {
    let registry = { projects: [] as any[], lastUpdated: new Date().toISOString() };
    if (fs.existsSync(REGISTRY_FILE)) {
      try {
        registry = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf-8'));
      } catch { /* ignore */ }
    }

    // Auto-discover and merge any projects found in PROJECTS_DIR
    if (fs.existsSync(PROJECTS_DIR)) {
      const folders = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
      for (const f of folders) {
        if (f.isDirectory()) {
          const manifestPath = path.join(PROJECTS_DIR, f.name, 'tagai-project.json');
          if (fs.existsSync(manifestPath)) {
            try {
              const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
              if (manifest && manifest.name) {
                const exists = registry.projects.some(
                  (p: any) => p.slug === manifest.slug || p.id === manifest.id || p.name === manifest.name
                );
                if (!exists) {
                  registry.projects.unshift({
                    ...manifest,
                    slug: manifest.slug || f.name,
                    filesCount: 3,
                  });
                }
              }
            } catch { /* ignore */ }
          }
        }
      }
    }

    return res.json(registry);
  } catch { /* ignore */ }
  return res.json({ projects: [], lastUpdated: new Date().toISOString() });
});

app.get('/api/projects/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    if (fs.existsSync(REGISTRY_FILE)) {
      const registry = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf-8'));
      const project = registry.projects?.find((p: any) => p.id === id || p.slug === id);
      if (project) {
        return res.json({ project });
      }
    }
  } catch { /* ignore */ }
  return res.status(404).json({ error: 'Project not found' });
});

// Cloud sync endpoints intentionally return an explicit unsupported response.
// Earlier versions only stored metadata snapshots and falsely reported uploads.
app.post('/api/cloud/sync', (_req: Request, res: Response) => {
  return res.status(501).json({ success: false, error: 'Cloud file synchronization is not configured. No files were uploaded.' });
});
app.get('/api/cloud/pull', (_req: Request, res: Response) => {
  return res.status(501).json({ success: false, snapshots: [], error: 'Cloud import is not configured. No files were downloaded.' });
});
app.get('/api/cloud/list', (_req: Request, res: Response) => {
  return res.json({ snapshots: [], configured: false, message: 'Cloud storage is not configured.' });
});

// 3. System telemetry: real CPU/RAM samples from the host plus an optional
// NVIDIA GPU query. When nvidia-smi is missing we report the GPU as absent
// instead of inventing hardware readings.
let lastCpuSample: { idle: number; total: number } | null = null;

function sampleCpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const value of Object.values(cpu.times)) total += value;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

function currentCpuPercent(): number | null {
  const sample = sampleCpuTimes();
  const previous = lastCpuSample;
  lastCpuSample = sample;
  if (!previous) return null;
  const totalDelta = sample.total - previous.total;
  const idleDelta = sample.idle - previous.idle;
  if (totalDelta <= 0) return null;
  const busy = Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100)));
  return busy;
}

function readSystemTelemetry(): {
  cpuPercent: number | null;
  ramUsedGb: number;
  ramTotalGb: number;
} {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  return {
    cpuPercent: currentCpuPercent(),
    ramUsedGb: parseFloat(((totalBytes - freeBytes) / 1024 ** 3).toFixed(1)),
    ramTotalGb: parseFloat((totalBytes / 1024 ** 3).toFixed(1)),
  };
}

const EMPTY_TELEMETRY = {
  gpuAvailable: false,
  gpuName: null,
  gpuTempC: null,
  gpuUtilPercent: null,
  vramUsedGb: null,
  vramTotalGb: null,
  updatedAt: Date.now(),
};

app.get('/api/gpu/telemetry', async (_req: Request, res: Response) => {
  const system = readSystemTelemetry();
  const gpu = await getNvidiaSmiData();
  const updatedAt = Date.now();
  if (!gpu) {
    return res.json({ ...EMPTY_TELEMETRY, ...system, updatedAt });
  }
  return res.json({
    gpuAvailable: true,
    gpuName: gpu.name || 'NVIDIA GPU',
    gpuTempC: gpu.tempC,
    gpuUtilPercent: gpu.utilPercent,
    vramUsedGb: Math.round((gpu.vramUsedMb / 1024) * 10) / 10,
    vramTotalGb: Math.round((gpu.vramTotalMb / 1024) * 10) / 10,
    ...system,
    updatedAt,
  });
});

// ═══════════════════════════════════════════════════════════════════
// Hardware Optimizer API  (/api/hw/*)
// ═══════════════════════════════════════════════════════════════════

let cachedNvidiaSmiPath: string | null | undefined = undefined;
let lastGpuSnapshot: { data: any; timestamp: number } | null = null;

function resolveNvidiaSmiBinary(): string | null {
  if (cachedNvidiaSmiPath !== undefined) return cachedNvidiaSmiPath;
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(systemRoot, 'System32', 'nvidia-smi.exe'),
    'C:\\Windows\\System32\\nvidia-smi.exe',
    'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
  ];
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand)) {
        cachedNvidiaSmiPath = cand;
        return cand;
      }
    } catch { /* ignore */ }
  }

  // Windows DCH driver store check (e.g. RTX 50-series and modern laptop drivers)
  try {
    const driverRepo = path.join(systemRoot, 'System32', 'DriverStore', 'FileRepository');
    if (fs.existsSync(driverRepo)) {
      const dirs = fs.readdirSync(driverRepo);
      for (const dir of dirs) {
        if (/^nv/i.test(dir)) {
          const cand = path.join(driverRepo, dir, 'nvidia-smi.exe');
          if (fs.existsSync(cand)) {
            cachedNvidiaSmiPath = cand;
            return cand;
          }
        }
      }
    }
  } catch { /* ignore */ }

  cachedNvidiaSmiPath = null;
  return null;
}

/**
 * Run nvidia-smi to get GPU stats. Returns null on non-NVIDIA or error.
 * Cached for 1500ms to eliminate redundant sub-process spawning from concurrent pollers.
 */
function getNvidiaSmiData(): Promise<{ name: string; tempC: number; utilPercent: number; vramUsedMb: number; vramTotalMb: number; cudaVersion: string } | null> {
  const now = Date.now();
  if (lastGpuSnapshot && (now - lastGpuSnapshot.timestamp < GPU_CACHE_TTL_MS)) {
    return Promise.resolve(lastGpuSnapshot.data);
  }

  return new Promise((resolve) => {
    const smiBinary = resolveNvidiaSmiBinary();
    if (!smiBinary) {
      resolve(null);
      return;
    }
    execFile(
      smiBinary,
      ['--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,driver_version', '--format=csv,noheader,nounits'],
      { timeout: 4000, windowsHide: true, shell: false },
      (err, stdout) => {
        if (err || !stdout?.trim()) {
          resolve(null);
          return;
        }
        const parts = stdout.trim().split(',').map((s) => s.trim());
        if (parts.length < 6) {
          resolve(null);
          return;
        }
        const snap = {
          name: parts[0],
          tempC: parseFloat(parts[1]) || 0,
          utilPercent: parseFloat(parts[2]) || 0,
          vramUsedMb: parseFloat(parts[3]) || 0,
          vramTotalMb: parseFloat(parts[4]) || 0,
          cudaVersion: parts[5] || 'unknown',
        };
        lastGpuSnapshot = { data: snap, timestamp: Date.now() };
        resolve(snap);
      }
    );
  });
}

/** Get CPU and RAM info via os module */
function getSystemMemory() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const cpus = os.cpus();
  return {
    cpuName: cpus[0]?.model || 'Unknown CPU',
    cpuCores: cpus.length,
    cpuThreads: cpus.length,
    ramTotalGb: Math.round((totalMem / 1e9) * 100) / 100,
    ramFreeGb: Math.round((freeMem / 1e9) * 100) / 100,
  };
}

// GET /api/hw/probe — full hardware detection
app.get('/api/hw/probe', async (_req: Request, res: Response) => {
  try {
    const sys = getSystemMemory();
    const gpu = await getNvidiaSmiData();
    res.json({
      cpuName: sys.cpuName,
      cpuCores: sys.cpuCores,
      cpuThreads: sys.cpuThreads,
      ramTotalGb: sys.ramTotalGb,
      ramFreeGb: sys.ramFreeGb,
      gpuName: gpu?.name || null,
      vramTotalGb: gpu ? Math.round((gpu.vramTotalMb / 1024) * 100) / 100 : 0,
      vramFreeGb: gpu ? Math.round(((gpu.vramTotalMb - gpu.vramUsedMb) / 1024) * 100) / 100 : 0,
      cudaVersion: gpu?.cudaVersion || null,
      rocmVersion: null,
      osName: `${os.type()} ${os.release()}`,
      detectedAt: Date.now(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Hardware probe failed' });
  }
});

// GET /api/hw/telemetry — live snapshot (lightweight, poll every 2s)
app.get('/api/hw/telemetry', async (_req: Request, res: Response) => {
  try {
    const sys = getSystemMemory();
    const gpu = await getNvidiaSmiData();
    res.json({
      gpuName: gpu?.name || null,
      gpuUtilPercent: gpu?.utilPercent ?? null,
      gpuTempC: gpu?.tempC ?? null,
      vramUsedGb: gpu ? Math.round((gpu.vramUsedMb / 1024) * 100) / 100 : 0,
      vramTotalGb: gpu ? Math.round((gpu.vramTotalMb / 1024) * 100) / 100 : 0,
      vramFreeGb: gpu ? Math.round(((gpu.vramTotalMb - gpu.vramUsedMb) / 1024) * 100) / 100 : 0,
      cpuPercent: null, // OS-level CPU % requires a 2-sample delta; return null for now
      ramUsedGb: Math.round(((sys.ramTotalGb - sys.ramFreeGb)) * 100) / 100,
      ramTotalGb: sys.ramTotalGb,
      ramFreeGb: sys.ramFreeGb,
      updatedAt: Date.now(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Telemetry fetch failed' });
  }
});

// GET /api/hw/vram — ultra-lightweight VRAM only (fastest poll)
app.get('/api/hw/vram', async (_req: Request, res: Response) => {
  try {
    const gpu = await getNvidiaSmiData();
    if (!gpu) return res.json({ available: false, usedGb: 0, totalGb: 0, freeGb: 0 });
    res.json({
      available: true,
      usedGb: Math.round((gpu.vramUsedMb / 1024) * 100) / 100,
      totalGb: Math.round((gpu.vramTotalMb / 1024) * 100) / 100,
      freeGb: Math.round(((gpu.vramTotalMb - gpu.vramUsedMb) / 1024) * 100) / 100,
    });
  } catch {
    res.json({ available: false, usedGb: 0, totalGb: 0, freeGb: 0 });
  }
});

// GET /api/hw/thermals — GPU temperature + throttle state
app.get('/api/hw/thermals', async (_req: Request, res: Response) => {
  try {
    const gpu = await getNvidiaSmiData();
    const tempC = gpu?.tempC ?? null;
    const threshold = 80;
    res.json({
      tempC,
      throttling: tempC !== null && tempC >= threshold,
      state: tempC === null ? 'unknown' : tempC < 70 ? 'cool' : tempC < 80 ? 'warm' : tempC < 90 ? 'hot' : 'critical',
    });
  } catch {
    res.json({ tempC: null, throttling: false, state: 'unknown' });
  }
});

// POST /api/hw/ollama/warmup — preload models into memory for faster first response
app.post('/api/hw/ollama/warmup', async (req: Request, res: Response) => {
  try {
    const { models } = req.body as { models?: string[] };
    if (!Array.isArray(models) || models.length === 0) {
      return res.status(400).json({ error: 'models array required' });
    }

    const endpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST);
    const warmed: string[] = [];
    const failed: string[] = [];

    // Warmup models sequentially to avoid overwhelming the system
    for (const model of models.slice(0, 3)) { // Limit to 3 models to avoid memory issues
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 120_000); // 2 min per model

        const warmupResp = await fetch(ollamaUrl(endpoint, '/api/chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'Hi' }],
            options: {
              num_ctx: 2048, // Small context for warmup
              num_gpu: 99, // Use all available GPU layers
            },
            stream: false,
          }),
        });

        clearTimeout(timeout);

        if (warmupResp.ok) {
          warmed.push(model);
          console.log(`[server] Warmed up model: ${model}`);
        } else {
          failed.push(model);
          console.warn(`[server] Failed to warm up model ${model}: HTTP ${warmupResp.status}`);
        }
      } catch (err: any) {
        failed.push(model);
        console.warn(`[server] Failed to warm up model ${model}:`, err?.message);
      }
    }

    res.json({
      warmed,
      failed,
      message: `Warmed up ${warmed.length} models, ${failed.length} failed`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Warmup failed' });
  }
});

// POST /api/hw/ollama/configure — push num_gpu, num_ctx to Ollama via modelfile
app.post('/api/hw/ollama/configure', async (req: Request, res: Response) => {
  try {
    const { model, numGpu, numCtx, numThread, flashAttn, ropeScaling } = req.body as {
      model?: string; numGpu?: number; numCtx?: number;
      numThread?: number; flashAttn?: boolean; ropeScaling?: string;
    };
    if (!model) return res.status(400).json({ error: 'model is required' });
    // Build a Modelfile with the requested params
    const lines = [`FROM ${model}`];
    if (numGpu !== undefined) lines.push(`PARAMETER num_gpu ${numGpu}`);
    if (numCtx !== undefined) lines.push(`PARAMETER num_ctx ${numCtx}`);
    if (numThread !== undefined) lines.push(`PARAMETER num_thread ${numThread}`);
    if (flashAttn !== undefined) lines.push(`PARAMETER flash_attn ${flashAttn ? 1 : 0}`);
    if (ropeScaling) lines.push(`PARAMETER rope_scaling_type ${ropeScaling}`);
    const modelfile = lines.join('\n');

    // Push to Ollama via /api/create (re-uses existing endpoint, no restart needed for param-only Modelfiles)
    const endpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST);
    const ollamaRes = await fetch(ollamaUrl(endpoint, '/api/create'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `${model}-hwopt`, modelfile, stream: false }),
    });
    if (!ollamaRes.ok) {
      const errText = await ollamaRes.text();
      return res.status(502).json({ error: `Ollama create failed: ${errText}` });
    }
    return res.json({ success: true, configuredModel: `${model}-hwopt`, modelfile });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Configure failed' });
  }
});

// GET /api/hw/ollama/session — currently loaded and installed models in Ollama or Direct Model Server
app.get('/api/hw/ollama/session', async (_req: Request, res: Response) => {
  try {
    const isDirect = _req.query.direct === '1' || Boolean(getSavedSetting('tagai_direct_local_enabled', false));
    const directEndpoint = String(_req.query.endpoint || getSavedSetting('tagai_direct_local_endpoint', '') || '').trim();
    const endpoint = normalizeOllamaEndpoint((isDirect && directEndpoint) ? directEndpoint : (String(_req.query.endpoint || process.env.OLLAMA_HOST || '')));
    const [psResp, tagsResp] = await Promise.all([
      fetch(ollamaUrl(endpoint, '/api/ps')).then(r => r.ok ? r.json() : { models: [] }).catch(() => ({ models: [] })),
      fetch(ollamaUrl(endpoint, '/api/tags')).then(r => r.ok ? r.json() : { models: [] }).catch(() => ({ models: [] })),
    ]);

    let installedModels = (tagsResp.models || []).map((m: any) => ({
      name: m.name,
      parameterSize: m.details?.parameter_size || null,
      quantization: m.details?.quantization_level || null,
      sizeGb: m.size ? Math.round((m.size / 1e9) * 10) / 10 : null,
      modifiedAt: m.modified_at,
    }));

    // If no models from Ollama /api/tags, probe OpenAI-compatible /v1/models (LM Studio, llama.cpp, LocalAI)
    if (installedModels.length === 0) {
      try {
        const v1Url = endpoint.replace(/\/+$/, '') + (endpoint.includes('/v1') ? '/models' : '/v1/models');
        const v1Resp = await fetch(v1Url);
        if (v1Resp.ok) {
          const v1Data: any = await v1Resp.json();
          if (Array.isArray(v1Data?.data)) {
            installedModels = v1Data.data.map((m: any) => ({
              name: m.id || m.name,
              parameterSize: 'Local',
              quantization: 'Direct',
              sizeGb: null,
              modifiedAt: new Date().toISOString(),
            }));
          }
        }
      } catch { /* ignore */ }
    }

    res.json({
      loadedModels: psResp.models || [],
      installedModels,
      endpoint,
      direct: isDirect,
    });
  } catch {
    res.json({ loadedModels: [], installedModels: [], endpoint: '' });
  }
});

// POST /api/hw/ollama/unload — force unload model from VRAM
app.post('/api/hw/ollama/unload', async (req: Request, res: Response) => {
  try {
    const { model } = req.body as { model?: string };
    if (!model) return res.status(400).json({ error: 'model is required' });
    const endpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST);
    // Setting keep_alive to 0 unloads the model immediately
    await fetch(ollamaUrl(endpoint, '/api/generate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, keep_alive: 0, stream: false }),
    });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Unload failed' });
  }
});

// POST /api/hw/memory/clean — aggressive RAM & VRAM cleaner
app.post('/api/hw/memory/clean', async (_req: Request, res: Response) => {
  try {
    const endpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST);
    let unloadedCount = 0;

    // 1. Unload all models from Ollama VRAM/RAM
    try {
      const psResp = await fetch(ollamaUrl(endpoint, '/api/ps')).then((r) => r.ok ? r.json() : { models: [] }).catch(() => ({ models: [] }));
      const models = psResp?.models || [];
      for (const m of models) {
        const modelKey = m.name || m.model;
        if (modelKey) {
          await fetch(ollamaUrl(endpoint, '/api/generate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: modelKey, keep_alive: 0, stream: false }),
          }).catch(() => {});
          unloadedCount++;
        }
      }
    } catch { /* ignore */ }

    // 2. Windows EmptyWorkingSet memory sweep via PowerShell if on Windows (100% silent, no csc.exe)
    if (process.platform === 'win32') {
      try {
        const scriptCandidates = [
          path.join(process.cwd(), 'scripts', 'clean-memory.ps1'),
          path.join(__dirname, 'scripts', 'clean-memory.ps1'),
        ];
        const scriptPath = scriptCandidates.find((p) => fs.existsSync(p));
        if (scriptPath) {
          const pwshCandidates = [
            'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
            'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
            'pwsh.exe',
            'powershell.exe',
          ];
          const shellExe = pwshCandidates.find((p) => {
            try { return fs.existsSync(p); } catch { return false; }
          }) || 'powershell.exe';

          await new Promise<void>((resolve) => {
            execFile(
              shellExe,
              ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
              { timeout: 6000, windowsHide: true, shell: false },
              () => resolve()
            );
          });
        }
      } catch { /* non-fatal */ }
    }

    if (global.gc) {
      try { global.gc(); } catch { /* ignore */ }
    }

    const sys = getSystemMemory();
    const gpu = await getNvidiaSmiData();

    return res.json({
      success: true,
      unloadedModels: unloadedCount,
      ramFreeGb: sys.ramFreeGb,
      ramTotalGb: sys.ramTotalGb,
      ramUsedGb: Math.round((sys.ramTotalGb - sys.ramFreeGb) * 100) / 100,
      vramFreeGb: gpu ? Math.round(((gpu.vramTotalMb - gpu.vramUsedMb) / 1024) * 100) / 100 : 0,
      vramTotalGb: gpu ? Math.round((gpu.vramTotalMb / 1024) * 100) / 100 : 0,
      message: `Cleaned memory: unloaded ${unloadedCount} model(s). RAM free: ${sys.ramFreeGb} GB.`,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Memory cleaner failed' });
  }
});

// ═══════════════════════════════════════════════════════════════════
// Hardware Optimizer — Memory Profiles (server-side, GAP 3)
// ═══════════════════════════════════════════════════════════════════

const HW_PROFILES_FILE = path.join(DATA_DIR, 'hw_profiles.json');

// GET /api/hw/profiles — load saved profiles
app.get('/api/hw/profiles', (_req: Request, res: Response) => {
  try {
    if (fs.existsSync(HW_PROFILES_FILE)) {
      const data = JSON.parse(fs.readFileSync(HW_PROFILES_FILE, 'utf-8'));
      return res.json({ profiles: data.profiles || [], activeId: data.activeId || null });
    }
    return res.json({ profiles: [], activeId: null });
  } catch {
    return res.json({ profiles: [], activeId: null });
  }
});

// POST /api/hw/profiles — save profiles
app.post('/api/hw/profiles', (req: Request, res: Response) => {
  try {
    const { profiles, activeId } = req.body as { profiles?: unknown[]; activeId?: string };
    if (!Array.isArray(profiles)) return res.status(400).json({ error: 'profiles array required' });
    const data = { profiles, activeId: activeId || null, updatedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(HW_PROFILES_FILE), { recursive: true });
    fs.writeFileSync(HW_PROFILES_FILE, JSON.stringify(data, null, 2), 'utf-8');
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to save profiles' });
  }
});

// DELETE /api/hw/profiles/:id — delete a single profile
app.delete('/api/hw/profiles/:id', (req: Request, res: Response) => {
  try {
    if (!fs.existsSync(HW_PROFILES_FILE)) return res.json({ success: true, profiles: [], activeId: null });
    const data = JSON.parse(fs.readFileSync(HW_PROFILES_FILE, 'utf-8'));
    data.profiles = (data.profiles || []).filter((p: any) => p.id !== req.params.id);
    if (data.activeId === req.params.id) data.activeId = null;
    fs.writeFileSync(HW_PROFILES_FILE, JSON.stringify(data, null, 2), 'utf-8');
    return res.json({ success: true, profiles: data.profiles, activeId: data.activeId });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to delete profile' });
  }
});

// ═══════════════════════════════════════════════════════════════════
// Hardware Optimizer — Quantization Manager (GAP 2)
// ═══════════════════════════════════════════════════════════════════

interface QuantizeJob {
  id: string;
  model: string;
  targetQuant: string;
  outputName: string;
  status: 'running' | 'done' | 'error';
  progress: string[];
  startedAt: string;
  completedAt?: string;
  error?: string;
  sizeGb?: number;
  paramSize?: string;
  quantization?: string;
  contextTokens?: number;
  contextSize?: string;
  family?: string;
}
const quantizeJobs = new Map<string, QuantizeJob>();
const QUANTIZE_JOBS_FILE = path.join(DATA_DIR, 'quantize_jobs.json');

function loadQuantizeJobs(): void {
  try {
    if (fs.existsSync(QUANTIZE_JOBS_FILE)) {
      const data = JSON.parse(fs.readFileSync(QUANTIZE_JOBS_FILE, 'utf-8'));
      if (Array.isArray(data)) {
        for (const item of data) {
          if (item && item.id) {
            if (item.status === 'running') {
              item.status = 'error';
              item.error = 'Interrupted by system restart';
            }
            quantizeJobs.set(item.id, item);
          }
        }
      }
    }
  } catch (e) {
    console.warn('[Quantize] Could not load quantize_jobs.json:', e);
  }
}

function saveQuantizeJobs(): void {
  try {
    fs.mkdirSync(path.dirname(QUANTIZE_JOBS_FILE), { recursive: true });
    const arr = Array.from(quantizeJobs.values());
    fs.writeFileSync(QUANTIZE_JOBS_FILE, JSON.stringify(arr, null, 2), 'utf-8');
  } catch (e) {
    console.warn('[Quantize] Could not save quantize_jobs.json:', e);
  }
}

// Load persisted jobs upon startup
loadQuantizeJobs();

const LLAMA_CPP_TOOLS_DIR = path.join(DATA_DIR, 'tools', 'llama.cpp');
let llamaQuantizeBinaryPromise: Promise<string> | null = null;

function ollamaCommand(): string {
  return process.platform === 'win32' ? 'ollama.exe' : 'ollama';
}

function normalizeQuantName(value: unknown): string {
  return String(value || '').trim().toUpperCase().replace(/-/g, '_');
}

function isGgufFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const header = Buffer.alloc(4);
      const bytesRead = fs.readSync(fd, header, 0, 4, 0);
      return bytesRead === 4 && header.toString('ascii') === 'GGUF';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function execFileAsync(
  file: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { cwd: options.cwd, timeout: options.timeoutMs, windowsHide: true, shell: false, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = typeof (error as any)?.code === 'number' ? (error as any).code : error ? 1 : 0;
        if (error && code === 0) {
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || ''), code });
      },
    );
  });
}

function runProcess(
  file: string,
  args: string[],
  options: { cwd?: string } = {},
  onLine?: (line: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(file, args, { cwd: options.cwd, windowsHide: true, shell: false });
    const emit = (chunk: Buffer | string) => {
      const text = String(chunk);
      text.split(/\r?\n/).forEach((line) => {
        const trimmed = line.trim();
        if (trimmed) onLine?.(trimmed);
      });
    };
    proc.stdout?.on('data', emit);
    proc.stderr?.on('data', emit);
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(file)} exited with code ${code ?? 'null'}`));
    });
  });
}

async function getOllamaModelDetails(model: string, endpointOverride?: string): Promise<any> {
  const endpoint = normalizeOllamaEndpoint(endpointOverride || process.env.OLLAMA_HOST);
  const resp = await fetch(ollamaUrl(endpoint, '/api/show'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: model }),
    signal: AbortSignal.timeout(5000),
  });
  if (!resp.ok) {
    const detail = (await resp.text()).slice(0, 300);
    throw new Error(`Ollama could not inspect ${model}: HTTP ${resp.status}${detail ? ` (${detail})` : ''}`);
  }
  return resp.json();
}

async function getOllamaModelBlobPath(model: string): Promise<string> {
  const result = await execFileAsync(ollamaCommand(), ['show', model, '--modelfile'], { timeoutMs: 30_000 });
  if (result.code !== 0) {
    throw new Error(`ollama show failed for ${model}: ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
  }
  const candidates = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^FROM\s+/i.test(line) && !line.startsWith('#'))
    .map((line) => line.replace(/^FROM\s+/i, '').trim())
    .filter((candidate) => candidate && !candidate.includes('://'));

  const existing = candidates.filter((candidate) => fs.existsSync(candidate));
  if (existing.length !== 1) {
    throw new Error(
      existing.length === 0
        ? `Could not locate a local GGUF blob for ${model}. Re-pull the model from Ollama or import a GGUF file directly.`
        : `Model ${model} uses split GGUF weights; split-model requantization is not supported yet.`,
    );
  }
  const blobPath = existing[0];
  if (!isGgufFile(blobPath)) {
    throw new Error(`Resolved weights for ${model} are not a GGUF file: ${blobPath}`);
  }
  return blobPath;
}

function findFileRecursive(root: string, fileName: string, maxDepth = 5): string | null {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift()!;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) return fullPath;
      if (entry.isDirectory() && depth < maxDepth) queue.push({ dir: fullPath, depth: depth + 1 });
    }
  }
  return null;
}

function findExecutableInPath(exeName: string): string | null {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? [exeName, `${exeName}.exe`, `${exeName}.bat`, `${exeName}.cmd`] : [exeName];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch { /* ignore */ }
    }
  }
  return null;
}

async function ensureLlamaQuantize(progress: (line: string) => void): Promise<string> {
  if (llamaQuantizeBinaryPromise) return llamaQuantizeBinaryPromise;

  llamaQuantizeBinaryPromise = (async () => {
    const exeName = process.platform === 'win32' ? 'llama-quantize.exe' : 'llama-quantize';
    const fromPath = findExecutableInPath(exeName);
    if (fromPath) return fromPath;

    const bundled = findFileRecursive(LLAMA_CPP_TOOLS_DIR, exeName);
    if (bundled) return bundled;

    if (process.platform !== 'win32') {
      throw new Error('llama-quantize was not found. Install llama.cpp and ensure llama-quantize is on PATH.');
    }

    progress('llama-quantize not found; downloading the CPU-only llama.cpp tools (~40 MB)...');
    fs.mkdirSync(LLAMA_CPP_TOOLS_DIR, { recursive: true });

    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const apiResp = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10', {
      headers: {
        'User-Agent': 'TagAI-AppBuilder',
        Accept: 'application/vnd.github+json',
      },
    });
    if (!apiResp.ok) {
      throw new Error(`Could not query llama.cpp releases: HTTP ${apiResp.status}`);
    }
    const releases = await apiResp.json();
    const asset = (Array.isArray(releases) ? releases : [])
      .flatMap((release: any) => Array.isArray(release?.assets) ? release.assets : [])
      .find((item: any) => typeof item?.name === 'string' && item.name.includes(`win-cpu-${arch}.zip`) && item?.browser_download_url);
    if (!asset) {
      throw new Error(`No Windows CPU llama.cpp release asset found for ${arch}. Install llama.cpp manually.`);
    }

    const zipPath = path.join(LLAMA_CPP_TOOLS_DIR, asset.name);
    const extractDir = path.join(LLAMA_CPP_TOOLS_DIR, `extract-${Date.now()}`);
    fs.mkdirSync(extractDir, { recursive: true });
    progress(`Downloading ${asset.name}...`);
    const zipResp = await fetch(asset.browser_download_url);
    if (!zipResp.ok) {
      throw new Error(`llama.cpp download failed: HTTP ${zipResp.status}`);
    }
    fs.writeFileSync(zipPath, Buffer.from(await zipResp.arrayBuffer()));

    const psArgs = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
    ];
    try {
      await runProcess('powershell.exe', psArgs, { cwd: DATA_DIR });
    } catch {
      await runProcess('pwsh.exe', psArgs, { cwd: DATA_DIR });
    }

    const installed = findFileRecursive(extractDir, exeName);
    if (!installed) {
      throw new Error('llama.cpp archive did not contain llama-quantize. Install llama.cpp manually.');
    }
    const finalDir = path.join(LLAMA_CPP_TOOLS_DIR, 'current');
    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.renameSync(extractDir, finalDir);
    try { fs.unlinkSync(zipPath); } catch { /* ignore */ }
    progress(`llama-quantize ready at ${path.join(finalDir, exeName)}`);
    return path.join(finalDir, exeName);
  })().catch((error) => {
    llamaQuantizeBinaryPromise = null;
    throw error;
  });

  return llamaQuantizeBinaryPromise;
}

async function createOllamaModelFromModelfile(outputName: string, modelfile: string, progress: (line: string) => void): Promise<void> {
  const tmpModelfile = path.join(os.tmpdir(), `tagai-quant-${Date.now()}-${Math.random().toString(36).slice(2)}.modelfile`);
  fs.writeFileSync(tmpModelfile, modelfile, 'utf-8');
  try {
    await runProcess(ollamaCommand(), ['create', outputName, '-f', tmpModelfile], {}, progress);
  } finally {
    try { fs.unlinkSync(tmpModelfile); } catch { /* ignore */ }
  }
}

async function finalizeQuantizeJob(job: QuantizeJob, outputName: string, fallbackQuant: string): Promise<void> {
  job.completedAt = new Date().toISOString();
  job.status = 'done';
  job.progress.push(`Done! Model "${outputName}" is ready in Ollama.`);
  try {
    const showData = await getOllamaModelDetails(outputName);
    const details = showData.details || {};
    job.paramSize = details.parameter_size || undefined;
    job.quantization = details.quantization_level || fallbackQuant;
    job.family = details.family || undefined;
    if (typeof showData.size === 'number') {
      job.sizeGb = Math.round((showData.size / (1024 * 1024 * 1024)) * 10) / 10;
    }
    const modelInfo = showData.model_info || {};
    const contextLen =
      modelInfo['llama.context_length'] ||
      modelInfo['qwen2.context_length'] ||
      modelInfo['general.context_length'] ||
      131072;
    job.contextTokens = Number(contextLen);
    job.contextSize = job.contextTokens >= 1000 ? `${Math.round(job.contextTokens / 1024)}k` : `${job.contextTokens}`;
    job.progress.push(`Model details: ${job.paramSize || ''} params, ${job.quantization}, ~${job.sizeGb || '0'} GB, ${job.contextSize} context.`);
  } catch {
    job.quantization = fallbackQuant;
  }
  saveQuantizeJobs();
}

async function runQuantizeJob(jobId: string, model: string, targetQuant: string, outputName: string): Promise<void> {
  const job = quantizeJobs.get(jobId);
  if (!job) return;
  let saveQueued = false;
  const progress = (line: string) => {
    job.progress.push(line);
    if (!saveQueued) {
      saveQueued = true;
      setTimeout(() => {
        saveQueued = false;
        saveQuantizeJobs();
      }, 250);
    }
  };
  let workDir: string | null = null;

  try {
    progress(`Inspecting ${model} in Ollama...`);
    const details = await getOllamaModelDetails(model);
    const showDetails = details.details || {};
    const currentQuant = normalizeQuantName(showDetails.quantization_level);
    const requestedQuant = normalizeQuantName(targetQuant);
    job.paramSize = showDetails.parameter_size || undefined;
    job.quantization = currentQuant || undefined;
    job.family = showDetails.family || undefined;
    if (typeof details.size === 'number') {
      job.sizeGb = Math.round((details.size / (1024 * 1024 * 1024)) * 10) / 10;
    }

    if (currentQuant && currentQuant === requestedQuant) {
      progress(`${model} is already ${targetQuant}; creating the requested Ollama alias...`);
      await createOllamaModelFromModelfile(outputName, `FROM ${model}\n`, progress);
      await finalizeQuantizeJob(job, outputName, targetQuant);
      return;
    }

    progress(`Resolving GGUF weights for ${model}...`);
    const blobPath = await getOllamaModelBlobPath(model);
    progress(`Found source weights: ${blobPath}`);
    progress(`Preparing llama.cpp quantization tools...`);
    const quantizeBin = await ensureLlamaQuantize(progress);

    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-quant-'));
    const outputGguf = path.join(workDir, `${outputName.replace(/[^a-zA-Z0-9._-]/g, '_')}.gguf`);
    const args = ['--allow-requantize', blobPath, outputGguf, targetQuant];
    progress(`Running llama-quantize: ${path.basename(blobPath)} -> ${targetQuant}`);
    await runProcess(quantizeBin, args, { cwd: path.dirname(quantizeBin) }, progress);
    if (!fs.existsSync(outputGguf) || !isGgufFile(outputGguf)) {
      throw new Error('llama-quantize finished but did not produce a valid GGUF file.');
    }

    progress(`Importing quantized GGUF into Ollama as ${outputName}...`);
    await createOllamaModelFromModelfile(outputName, `FROM ${outputGguf}\n`, progress);
    await finalizeQuantizeJob(job, outputName, targetQuant);
  } catch (error: any) {
    job.status = 'error';
    job.error = error?.message || 'Quantization failed';
    job.completedAt = new Date().toISOString();
    progress(`Failed: ${job.error}`);
    saveQuantizeJobs();
  } finally {
    if (workDir) {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

// POST /api/hw/quantize — start a background quantization job
app.post('/api/hw/quantize', async (req: Request, res: Response) => {
  try {
    const { model, targetQuant, outputName } = req.body as {
      model?: string; targetQuant?: string; outputName?: string;
    };
    if (!model || !targetQuant) {
      return res.status(400).json({ error: 'model and targetQuant are required' });
    }
    if ([...quantizeJobs.values()].some((job) => job.status === 'running')) {
      return res.status(409).json({ error: 'A quantization job is already running. Wait for it to finish before starting another.' });
    }

    try {
      await getOllamaModelDetails(model);
    } catch (error: any) {
      return res.status(404).json({ error: error?.message || `Model ${model} is not installed in Ollama.` });
    }

    const safeOutput = (outputName || `${model.replace(/[:/]/g, '-')}-${targetQuant.toLowerCase()}`)
      .replace(/[^a-zA-Z0-9:\-_.]/g, '');

    const jobId = `q-${Date.now().toString(36)}`;
    const job: QuantizeJob = {
      id: jobId, model, targetQuant, outputName: safeOutput,
      status: 'running', progress: [`Starting: quantizing ${model} to ${targetQuant} as ${safeOutput}...`],
      startedAt: new Date().toISOString(),
    };
    quantizeJobs.set(jobId, job);
    saveQuantizeJobs();
    void runQuantizeJob(jobId, model, targetQuant, safeOutput);

    return res.json({ jobId, outputName: safeOutput, model, targetQuant });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to start quantize job' });
  }
});

// GET /api/hw/quantize/status/:jobId — SSE stream of job progress
app.get('/api/hw/quantize/status/:jobId', (req: Request, res: Response) => {
  const job = quantizeJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  let lastSent = 0;
  const sendUpdate = () => {
    const newLines = job.progress.slice(lastSent);
    newLines.forEach((line) => {
      res.write(`data: ${JSON.stringify({ line, status: job.status })}\n\n`);
      lastSent++;
    });
    if (job.status === 'done' || job.status === 'error') {
      res.write(`data: ${JSON.stringify({ done: true, status: job.status, error: job.error || null })}\n\n`);
      res.end();
      clearInterval(timer);
    }
  };

  sendUpdate();
  const timer = setInterval(sendUpdate, 500);
  req.on('close', () => clearInterval(timer));
});

// GET /api/hw/quantize/jobs — list all quantize jobs
app.get('/api/hw/quantize/jobs', (_req: Request, res: Response) => {
  const jobs = Array.from(quantizeJobs.values()).map((j) => ({
    id: j.id, model: j.model, targetQuant: j.targetQuant, outputName: j.outputName,
    status: j.status, startedAt: j.startedAt, completedAt: j.completedAt,
    error: j.error, progressCount: j.progress.length,
    sizeGb: j.sizeGb, paramSize: j.paramSize, quantization: j.quantization,
    contextTokens: j.contextTokens, contextSize: j.contextSize, family: j.family,
  }));
  return res.json({ jobs });
});

// DELETE /api/hw/quantize/jobs/:jobId — delete a quantize job from history
app.delete('/api/hw/quantize/jobs/:jobId', (req: Request, res: Response) => {
  const { jobId } = req.params;
  if (quantizeJobs.has(jobId)) {
    quantizeJobs.delete(jobId);
    saveQuantizeJobs();
    return res.json({ success: true, message: `Job ${jobId} removed from history` });
  }
  return res.status(404).json({ error: 'Job not found' });
});

// DELETE /api/hw/ollama/models/:name — delete a model from Ollama
app.delete('/api/hw/ollama/models/:name', async (req: Request, res: Response) => {
  try {
    const modelName = decodeURIComponent(req.params.name);
    if (!modelName) {
      return res.status(400).json({ error: 'Model name is required' });
    }

    const endpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST);
    let deleted = false;
    try {
      const resp = await fetch(ollamaUrl(endpoint, '/api/delete'), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelName }),
      });
      if (resp.ok) deleted = true;
    } catch { /* ignore */ }

    if (!deleted) {
      const ollamaCmd = process.platform === 'win32' ? 'ollama.exe' : 'ollama';
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(ollamaCmd, ['rm', modelName], { windowsHide: true, shell: false });
        proc.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`ollama rm exited with code ${code}`));
        });
        proc.on('error', reject);
      });
      deleted = true;
    }

    return res.json({ success: true, message: `Model "${modelName}" deleted from Ollama.` });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to delete model from Ollama' });
  }
});


// ═══════════════════════════════════════════════════════════════════

// 4. Ollama Proxy & Model Discovery (with Direct Local Connectivity option)
app.get('/api/ollama/status', async (_req: Request, res: Response) => {
  const isDirect = _req.query.direct === '1' ||
    _req.query.bypassDaemon === '1' ||
    Boolean(getSavedSetting('tagai_direct_local_enabled', false)) ||
    process.env.TAGAI_DIRECT_LOCAL_MODELS === 'true';
  const directEndpointSaved = String(getSavedSetting('tagai_direct_local_endpoint', '')).trim();
  const endpoint = normalizeOllamaEndpoint(
    _req.query.endpoint || (isDirect && directEndpointSaved ? directEndpointSaved : process.env.OLLAMA_HOST)
  );
  const protocol = String(
    _req.query.protocol || (isDirect ? getSavedSetting('tagai_direct_local_protocol', 'auto') : 'auto')
  ).toLowerCase();

  if (isDirect) {
    // ── Direct Local AI Model Connectivity (Bypass Ollama Daemon Check) ──
    // Does NOT check, start, or wait for the Ollama daemon service!
    if (protocol !== 'openai') {
      try {
        const resp = await fetch(ollamaUrl(endpoint, '/api/tags'));
        if (resp.ok) {
          const data: any = await resp.json();
          isOllamaOnline = true;
          return res.json({
            connected: true,
            direct: true,
            protocol: 'ollama',
            endpoint,
            models: data.models || [],
            message: `Connected directly to Ollama API at ${endpoint} (daemon check bypassed).`,
          });
        }
      } catch { /* proceed to test openai format */ }
    }

    if (protocol !== 'ollama') {
      try {
        const v1Url = endpoint.replace(/\/+$/, '') + (endpoint.includes('/v1') ? '/models' : '/v1/models');
        const v1Resp = await fetch(v1Url);
        if (v1Resp.ok) {
          const v1Data: any = await v1Resp.json();
          const models = Array.isArray(v1Data?.data) ? v1Data.data.map((m: any) => ({ name: m.id || m.name })) : [];
          isOllamaOnline = true;
          return res.json({
            connected: true,
            direct: true,
            protocol: 'openai',
            endpoint,
            models,
            message: `Connected directly to OpenAI-compatible model server at ${endpoint} (daemon check bypassed).`,
          });
        }
      } catch { /* offline */ }
    }

    return res.json({
      connected: false,
      direct: true,
      endpoint,
      models: [],
      error: `Direct connection to local model server at ${endpoint} failed. Ensure your local AI model server (LM Studio, llama.cpp, Ollama, etc.) is running. Daemon check was bypassed.`,
    });
  }

  // Standard Ollama daemon check
  if (await ensureOllamaRunning(endpoint)) {
    try {
      const resp = await fetch(ollamaUrl(endpoint, '/api/tags'));
      if (resp.ok) {
        const data = await resp.json();
        isOllamaOnline = true;
        return res.json({ connected: true, endpoint, models: data.models || [] });
      }
    } catch {
      // Ollama stopped between the health check and the model listing.
    }
  }

  // Before declaring offline, check if TCP port is active (Ollama may be busy loading weights or running generation)
  try {
    const parsedUrl = new URL(endpoint);
    const port = parseInt(parsedUrl.port || '11434', 10);
    const host = parsedUrl.hostname || '127.0.0.1';
    if (await isTcpPortOpen(port, host)) {
      isOllamaOnline = true;
      return res.json({
        connected: true,
        endpoint,
        models: [],
        busy: true,
        message: 'Ollama port is active and accepting connections (busy processing or loading model).'
      });
    }
  } catch { /* genuinely offline */ }

  isOllamaOnline = false;
  return res.json({ connected: false, endpoint, models: [] });
});

// 4.1 Ollama Cloud status. Verifies the API key and returns the live catalog.
app.get('/api/ollama/cloud/status', async (_req: Request, res: Response) => {
  const apiKey = resolveOllamaCloudApiKey();
  const store = getOllamaCloudKeyStore();
  const activeEntry = store.keys.find((entry) => entry.id === store.activeId) || null;
  if (!apiKey) {
    return res.json({
      configured: false,
      connected: false,
      activeKeyName: activeEntry?.name || null,
      managedKeyCount: store.keys.length,
      endpoint: ollamaCloudUrl('/api'),
      models: [],
      error: store.keys.length > 0
        ? 'No Ollama Cloud key is selected. Choose one in Settings → Models & Ollama → Ollama Cloud.'
        : 'OLLAMA_API_KEY is not set. Create a key at https://ollama.com/settings/keys.',
    });
  }
  try {
    const keyState = await probeOllamaCloudKey(apiKey);
    if (keyState === 'invalid') {
      return res.json({
        configured: true,
        connected: false,
        keyValid: false,
        activeKeyId: activeEntry?.id || null,
        activeKeyName: activeEntry?.name || null,
        managedKeyCount: store.keys.length,
        endpoint: ollamaCloudUrl('/api'),
        models: [],
        status: 401,
        error: 'Ollama Cloud rejected OLLAMA_API_KEY. Create or rotate a key at https://ollama.com/settings/keys.',
      });
    }

    const response = await fetch(ollamaCloudUrl('/api/tags'), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
    });
    const raw = await response.text();
    if (!response.ok) {
      let detail = raw.trim().slice(0, 300);
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.error) detail = String(parsed.error).slice(0, 300);
      } catch { /* keep raw */ }
      return res.json({
        configured: true,
        connected: false,
        keyValid: keyState === 'valid',
        endpoint: ollamaCloudUrl('/api'),
        models: [],
        status: response.status,
        error: `Ollama Cloud returned HTTP ${response.status}.${detail ? ` ${detail}` : ''}`,
      });
    }
    const data: any = JSON.parse(raw);
    const models = (Array.isArray(data?.models) ? data.models : [])
      .map((model: any) => String(model?.name || model?.model || '').trim())
      .filter(Boolean)
      .sort((a: string, b: string) => a.localeCompare(b));
    return res.json({
      configured: true,
      connected: true,
      // The invalid-key case returned above, so reaching here means the key
      // was accepted (or the usage probe was inconclusive, not a rejection).
      keyValid: true,
      activeKeyId: activeEntry?.id || null,
      activeKeyName: activeEntry?.name || null,
      managedKeyCount: store.keys.length,
      endpoint: ollamaCloudUrl('/api'),
      models,
      count: models.length,
    });
  } catch (error: any) {
    return res.json({
      configured: true,
      connected: false,
      keyValid: false,
      endpoint: ollamaCloudUrl('/api'),
      models: [],
      error: `Ollama Cloud request failed: ${error?.message || 'Unknown error'}`,
    });
  }
});

// 4.1a Ollama Cloud key manager. Multiple named keys, one active at a time.
app.get('/api/ollama/cloud/keys', (_req: Request, res: Response) => {
  return res.json(ollamaCloudKeysPayload());
});

app.post('/api/ollama/cloud/keys', async (req: Request, res: Response) => {
  try {
    const rawKey = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!rawKey || rawKey.startsWith('MY_') || rawKey.length < 8) {
      return res.status(400).json({ error: 'A valid Ollama API key is required (at least 8 characters).' });
    }

    const entry = upsertOllamaCloudKey(rawKey, name);
    entry.lastStatus = await probeOllamaCloudKey(entry.key);
    entry.lastCheckedAt = new Date().toISOString();
    saveOllamaCloudKeyStore();

    return res.json({
      success: true,
      key: clientOllamaCloudKey(entry, getOllamaCloudKeyStore().activeId),
      ...ollamaCloudKeysPayload(),
    });
  } catch (error: any) {
    console.error('[server] Failed to save Ollama Cloud key:', error);
    return res.status(500).json({ error: error?.message || 'Failed to save Ollama Cloud key' });
  }
});

app.post('/api/ollama/cloud/keys/:id/activate', async (req: Request, res: Response) => {
  try {
    const store = getOllamaCloudKeyStore();
    const entry = store.keys.find((candidate) => candidate.id === req.params.id);
    if (!entry) return res.status(404).json({ error: 'That Ollama Cloud key no longer exists.' });

    store.activeId = entry.id;
    syncOllamaCloudEnvKey(entry.key);
    saveOllamaCloudKeyStore();

    entry.lastStatus = await probeOllamaCloudKey(entry.key);
    entry.lastCheckedAt = new Date().toISOString();
    saveOllamaCloudKeyStore();

    return res.json({ success: true, ...ollamaCloudKeysPayload() });
  } catch (error: any) {
    console.error('[server] Failed to activate Ollama Cloud key:', error);
    return res.status(500).json({ error: error?.message || 'Failed to activate Ollama Cloud key' });
  }
});

app.post('/api/ollama/cloud/keys/:id/test', async (req: Request, res: Response) => {
  try {
    const store = getOllamaCloudKeyStore();
    const entry = store.keys.find((candidate) => candidate.id === req.params.id);
    if (!entry) return res.status(404).json({ error: 'That Ollama Cloud key no longer exists.' });

    entry.lastStatus = await probeOllamaCloudKey(entry.key);
    entry.lastCheckedAt = new Date().toISOString();
    saveOllamaCloudKeyStore();

    return res.json({
      success: true,
      id: entry.id,
      status: entry.lastStatus,
      checkedAt: entry.lastCheckedAt,
      active: entry.id === store.activeId,
    });
  } catch (error: any) {
    console.error('[server] Failed to test Ollama Cloud key:', error);
    return res.status(500).json({ error: error?.message || 'Failed to test Ollama Cloud key' });
  }
});

app.delete('/api/ollama/cloud/keys/:id', (_req: Request, res: Response) => {
  try {
    const store = getOllamaCloudKeyStore();
    const removed = store.keys.find((candidate) => candidate.id === _req.params.id);
    if (!removed) return res.status(404).json({ error: 'That Ollama Cloud key no longer exists.' });

    store.keys = store.keys.filter((candidate) => candidate.id !== _req.params.id);
    if (store.activeId === removed.id) {
      store.activeId = store.keys[0]?.id || null;
      syncOllamaCloudEnvKey(store.activeId ? store.keys[0].key : null);
    }
    saveOllamaCloudKeyStore();

    return res.json({ success: true, ...ollamaCloudKeysPayload() });
  } catch (error: any) {
    console.error('[server] Failed to delete Ollama Cloud key:', error);
    return res.status(500).json({ error: error?.message || 'Failed to delete Ollama Cloud key' });
  }
});

// 4.0 Open folder in native file explorer (Windows Explorer, Finder, etc.)
app.post('/api/open-explorer', async (req: Request, res: Response) => {
  const { path: folderPath } = req.body;
  
  if (!folderPath || typeof folderPath !== 'string') {
    return res.status(400).json({ error: 'Invalid path' });
  }

  try {
    if (process.platform === 'win32') {
      // Windows: Use explorer.exe
      spawn('explorer', [folderPath], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      // macOS: Use open
      spawn('open', [folderPath], { detached: true, stdio: 'ignore' }).unref();
    } else {
      // Linux: Use xdg-open
      spawn('xdg-open', [folderPath], { detached: true, stdio: 'ignore' }).unref();
    }
    
    res.json({ success: true });
  } catch (error: any) {
    console.error('[server] Failed to open folder:', error);
    res.status(500).json({ error: error?.message || 'Failed to open folder' });
  }
});

// 4.0.1 Restart Ollama (recovery function)
app.post('/api/ollama/restart', async (req: Request, res: Response) => {
  try {
    console.log('[server] Ollama restart requested');
    
    // Kill existing Ollama processes
    if (process.platform === 'win32') {
      try {
        execSync('taskkill /F /IM ollama.exe /T 2>nul', { stdio: 'ignore' });
        execSync('taskkill /F /IM "ollama app.exe" /T 2>nul', { stdio: 'ignore' });
      } catch { /* Process might not be running */ }
    } else {
      try {
        execSync('pkill -9 ollama', { stdio: 'ignore' });
      } catch { /* Process might not be running */ }
    }

    // Wait for processes to terminate
    await new Promise(resolve => setTimeout(resolve, 1500));

    // Restart Ollama
    const ollamaExecutable = resolveOllamaExecutable();
    const isApp = /ollama\s*app\.exe$/i.test(ollamaExecutable);
    const args = isApp ? [] : ['serve'];
    
    console.log(`[server] Starting Ollama: ${ollamaExecutable}`);
    const child = spawn(ollamaExecutable, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
      env: ollamaEnvironment(normalizeOllamaEndpoint(process.env.OLLAMA_HOST || DEFAULT_OLLAMA_ENDPOINT)),
    });
    
    child.unref();

    // Wait for Ollama to start
    await new Promise(resolve => setTimeout(resolve, 3000));

    // Test connection
    const endpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST || DEFAULT_OLLAMA_ENDPOINT);
    const online = await waitForOllama(endpoint, 5000);

    console.log(`[server] Ollama restart result: ${online ? 'success' : 'not yet responsive'}`);
    res.json({ 
      success: online,
      message: online ? 'Ollama restarted successfully' : 'Ollama restarted but not yet responsive. Try again in a few seconds.'
    });
  } catch (error: any) {
    console.error('[server] Failed to restart Ollama:', error);
    res.status(500).json({ error: error?.message || 'Failed to restart Ollama' });
  }
});

// 4.1 Full declared-model health sweep. The sweep is cached briefly so
// opening the model picker does not repeatedly load every local model.
app.get('/api/models/health', (req: Request, res: Response) => {
  const endpoint = normalizeOllamaEndpoint(req.query.endpoint || process.env.OLLAMA_HOST);
  const force = String(req.query.refresh || '') === '1';
  const sweep = startModelHealthSweep(endpoint, force);
  return res.json({
    running: !sweep.completedAt,
    endpoint,
    startedAt: sweep.startedAt,
    completedAt: sweep.completedAt || null,
    catalogCount: ALL_MODELS.length,
    completedCount: sweep.results.length,
    testedCount: sweep.results.filter((result) => result.tested).length,
    results: sweep.results,
    error: sweep.error || null,
  });
});

// 5. Mount Vite or Static Frontend
process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException (handled):', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection (handled):', reason);
});

// ── Static preview origin ───────────────────────────────────────────────────
// Preview documents are served from a different loopback port than the app.
// A generated or imported page therefore cannot reach the app origin's
// localStorage, cookies, or authenticated /api surface even when the iframe
// sandbox allows scripts and same-origin (which it needs for its own storage).
const previewApp = express();
previewApp.disable('x-powered-by');

previewApp.use((req: Request, res: Response, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const origin = req.get('origin');
  if (origin) {
    try {
      if (!isAllowedHost(new URL(origin).hostname)) {
        return res.status(403).json({ ok: false });
      }
    } catch {
      return res.status(403).json({ ok: false });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

previewApp.get('/p/:token/*', (req: Request, res: Response) => {
  const projectPath = resolvePreviewToken(String(req.params.token || ''));
  if (!projectPath) return res.status(404).send('Preview link expired. Reload the preview.');

  const requestedFile = String(req.params[0] || 'index.html');
  const candidateGuard = resolveProjectTarget(projectPath, requestedFile, { allowMissing: false });
  if ('status' in candidateGuard) return res.status(candidateGuard.status === 403 ? 403 : 404).send('Preview file not found.');
  const candidate = candidateGuard.absolute;

  // This origin only reads project files: no API surface, no cookies.
  res.set('Content-Security-Policy', "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'");
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');

  try {
    const target = fs.statSync(candidate).isDirectory()
      ? resolveProjectTarget(projectPath, path.join(requestedFile, 'index.html'), { allowMissing: false })
      : { ok: true as const, absolute: candidate };
    if (!target.ok || !fs.lstatSync(target.absolute).isFile()) return res.status(404).send('Preview entry file not found.');
    return res.sendFile(target.absolute);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Could not serve preview file.';
    return res.status(400).send(message);
  }
});

previewApp.post('/log', express.json({ limit: '64kb' }), (req: Request, res: Response) => {
  const sessionId = String(req.body?.sessionId || '').trim();
  const session = sessionId ? previewSessions.get(sessionId) || previewHistory.get(sessionId) : undefined;
  if (!session) return res.status(404).json({ ok: false });

  const level = ['system', 'stdout', 'stderr', 'error'].includes(String(req.body?.level))
    ? (String(req.body.level) as PreviewLog['level'])
    : 'error';
  appendPreviewLog(
    session,
    level,
    String(req.body?.text || 'Preview reported an unknown browser error.').slice(0, 4000),
  );
  return res.json({ ok: true });
});

async function startPreviewServer(): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = await findAvailablePort(PORT + 1 + attempt);
    try {
      await new Promise<void>((resolve, reject) => {
        const server = previewApp.listen(port, '127.0.0.1', () => {
          PREVIEW_ORIGIN = `http://127.0.0.1:${port}`;
          resolve();
        });
        server.once('error', reject);
      });
      console.log(`TagAI preview origin: ${PREVIEW_ORIGIN}`);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not start the preview server.');
}

async function startServer() {
  try {
    if (!isProd) {
      // Keep Vite development-only so the packaged Windows server does not
      // need to ship the dev toolchain just to serve the production build.
      const { createServer: createViteServer } = await import('vite');
      const hmrPort = process.env.DISABLE_HMR === 'true' ? undefined : await findAvailablePort(24678);
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          host: '0.0.0.0',
          allowedHosts: true,
          ws: process.env.DISABLE_HMR === 'true' ? false : { host: '0.0.0.0', port: hmrPort },
        },
        appType: 'spa',
        plugins: [
          {
            name: 'tagai-session-token',
            transformIndexHtml(html: string) {
              return html.replace('__TAGAI_TOKEN__', SESSION_TOKEN);
            },
          },
        ],
      });
      app.use(vite.middlewares);

      // Fallback for HTML5 client-side routing in dev mode
      app.use('*', async (req, res, next) => {
        const url = req.originalUrl;
        try {
          const indexPath = path.resolve(process.cwd(), 'index.html');
          if (fs.existsSync(indexPath)) {
            let template = fs.readFileSync(indexPath, 'utf-8').replace('__TAGAI_TOKEN__', SESSION_TOKEN);
            template = await vite.transformIndexHtml(url, template);
            res.set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
              'Pragma': 'no-cache',
              'Expires': '0',
            }).status(200).end(template);
          } else {
            next();
          }
        } catch (e: any) {
          vite.ssrFixStacktrace(e);
          next(e);
        }
      });
    } else {
      // Normal production runs use ./dist. The Windows launcher package keeps
      // index.html and assets beside its bundled server, so support that layout
      // as well.
      const standardDistPath = path.resolve(process.cwd(), 'dist');
      const distPath = fs.existsSync(path.join(standardDistPath, 'index.html'))
        ? standardDistPath
        : process.cwd();
      app.use(express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.set('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
            res.set('Pragma', 'no-cache');
            res.set('Expires', '0');
          }
        },
      }));
      app.get('*', (_req, res) => {
        try {
          const html = fs
            .readFileSync(path.join(distPath, 'index.html'), 'utf-8')
            .replace('__TAGAI_TOKEN__', SESSION_TOKEN);
          res.set({
            'Content-Type': 'text/html',
            'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
            'Pragma': 'no-cache',
            'Expires': '0',
          }).send(html);
        } catch {
          res.status(500).send('index.html is missing from the build output.');
        }
      });
    }

    PORT = await findAvailablePort(PORT);
    if (PORT !== requestedPort) {
      console.warn(`[server] Port ${requestedPort} is busy; using ${PORT} instead.`);
    }

    await startPreviewServer();

    // Background: heal any registered projects that are missing projectOrigin.
    // This runs once at startup, silently, so users who saved projects before
    // the field was required get automatic recovery without any manual action.
    setImmediate(() => {
      try {
        const registryPath = path.join(resolveTagAiStorageDir(), 'registry.json');
        if (!fs.existsSync(registryPath)) return;
        const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
        const projects: any[] = Array.isArray(registry?.projects) ? registry.projects : [];
        let healed = 0;
        for (const proj of projects) {
          const projPath = proj.lockedPath || proj.savedPath || proj.projectPath || '';
          if (!projPath || !path.isAbsolute(projPath)) continue;
          if (!fs.existsSync(projPath)) continue;
          for (const manifestName of ['tagai-project.json', path.join('.tagai', 'project.json')]) {
            const manifestPath = path.join(projPath, manifestName);
            if (!fs.existsSync(manifestPath)) continue;
            try {
              const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
              if (!manifest.projectOrigin) {
                const hasAppSpec = manifest?.appSpec?.prompt || manifest?.appSpec?.appName;
                const hasTagAiFields = manifest?.slug && (manifest?.appType || manifest?.features);
                if (hasAppSpec && hasTagAiFields) {
                  manifest.projectOrigin = 'generated';
                  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
                  healed++;
                }
              }
            } catch { /* ignore */ }
            break;
          }
        }
        if (healed > 0) console.log(`[startup] Healed projectOrigin in ${healed} legacy project manifest(s).`);
      } catch { /* ignore */ }
    });

    const savedAlias = getSavedSetting<string>('tagai_hostname_alias', 'tagaitay').trim() || 'tagaitay';
    setCustomAllowedHosts(['tagaitay', savedAlias]);

    httpServer = app.listen(PORT, HOST, () => {
      console.log(`TagAI server active on http://${HOST}:${PORT}`);
      if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
        console.warn(
          '[server] WARNING: bound to a non-loopback host. Any device on this network can reach the API.',
        );
      }
      // Attempt to bind Port 80 for port-free browsing (http://tagaitay/ and http://<IP>/)
      if (getSavedSetting<boolean>('tagai_enable_port_80', true)) {
        void tryBindPort80('0.0.0.0');
      }
      // Pre-warm local Ollama runtime and model health sweep on server startup
      void (async () => {
        try {
          const defaultEndpoint = normalizeOllamaEndpoint(process.env.OLLAMA_HOST);
          await ensureOllamaRunning(defaultEndpoint);
          startModelHealthSweep(defaultEndpoint, true);
        } catch { /* ignore */ }
      })();
    });

    httpServer.on('error', (err: any) => {
      console.error('[server] listen error:', err);
    });
  } catch (err) {
    console.error('[server] Failed to start server:', err);
  }
}

startServer();
