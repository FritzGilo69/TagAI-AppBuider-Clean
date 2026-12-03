import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import { assertWriteRoot, hasDeniedPathParts, resolveProjectTarget } from './paths.ts';

const INDEX_DIR = '.tagai';
const INDEX_FILE = 'rag-index.json';
const ALLOWED_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.md', '.json', '.css', '.html', '.py', '.yml', '.yaml', '.toml', '.txt']);
const MAX_FILES = 100;
const MAX_CHUNKS = 300;
const MAX_EMBEDDING_DIMENSIONS = 4096;
const MAX_INDEX_BYTES = 32 * 1024 * 1024;
const CHUNK_CHARS = 1400;
const CHUNK_OVERLAP = 180;

type RagChunk = { path: string; text: string; embedding: number[] };
type RagIndex = { version: 1; projectPath: string; model: string; createdAt: string; chunks: RagChunk[] };
type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

function embeddingConfig(): { baseUrl: string; model: string } {
  const raw = process.env.TAGAI_OLLAMA_URL?.trim() || 'http://127.0.0.1:11434';
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('TAGAI_OLLAMA_URL must be a valid loopback Ollama URL.'); }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(host) || url.username || url.password || url.search || url.hash) {
    throw new Error('Local RAG sends source text only to a loopback Ollama endpoint. Remote embedding endpoints are blocked.');
  }
  const model = (process.env.TAGAI_EMBED_MODEL || 'nomic-embed-text').trim();
  if (!/^[a-zA-Z0-9._:/-]{1,120}$/.test(model)) throw new Error('TAGAI_EMBED_MODEL contains unsupported characters.');
  return { baseUrl: url.origin, model };
}

async function embed(texts: string[], fetchImpl: FetchLike, baseUrl: string, model: string): Promise<number[][]> {
  const response = await fetchImpl(new URL('/api/embed', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`Local embedding request failed (HTTP ${response.status}). Install the configured embedding model in Ollama.`);
  const payload = await response.json() as { embeddings?: unknown };
  if (!Array.isArray(payload.embeddings) || payload.embeddings.length !== texts.length) throw new Error('Ollama returned an invalid embedding batch.');
  const vectors = payload.embeddings.map((vector: unknown) => {
    if (!Array.isArray(vector) || vector.length < 2 || vector.length > MAX_EMBEDDING_DIMENSIONS || !vector.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('Ollama returned a malformed embedding vector.');
    }
    return vector as number[];
  });
  const dimensions = vectors[0]?.length;
  if (!dimensions || vectors.some((vector) => vector.length !== dimensions)) throw new Error('Ollama returned inconsistent embedding dimensions.');
  return vectors;
}

function safeIndexPath(root: string): string {
  const directory = path.join(root, INDEX_DIR);
  if (fs.existsSync(directory)) {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The project RAG metadata directory is not a safe regular directory.');
  } else {
    fs.mkdirSync(directory, { recursive: false });
  }
  const file = path.join(directory, INDEX_FILE);
  if (fs.existsSync(file) && (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink())) {
    throw new Error('The project RAG index is not a safe regular file.');
  }
  return file;
}

const RAG_SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', '.tagai', '.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker']);
const MAX_SOURCE_FILE_BYTES = 256 * 1024;

function collectEligibleFiles(root: string): string[] {
  const output: string[] = [];
  const visit = (directory: string, relativeDirectory = '') => {
    if (output.length >= MAX_FILES) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (output.length >= MAX_FILES) break;
      if (entry.isSymbolicLink()) continue;
      const relative = relativeDirectory ? path.join(relativeDirectory, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (!RAG_SKIP_DIRS.has(entry.name.toLowerCase())) visit(path.join(directory, entry.name), relative);
        continue;
      }
      if (!entry.isFile() || !ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      const target = resolveProjectTarget(root, relative, { allowMissing: false });
      if ('status' in target || hasDeniedPathParts(target.absolute)) continue;
      const stat = fs.lstatSync(target.absolute);
      if (stat.isFile() && !stat.isSymbolicLink()) output.push(relative.split(path.sep).join('/'));
    }
  };
  visit(root);
  return output;
}

function splitChunks(source: string): string[] {
  const normalized = source.replace(/\r\n/g, '\n').trim();
  const chunks: string[] = [];
  let offset = 0;
  while (offset < normalized.length && chunks.length < MAX_CHUNKS) {
    const end = Math.min(normalized.length, offset + CHUNK_CHARS);
    const text = normalized.slice(offset, end).trim();
    if (text) chunks.push(text);
    if (end >= normalized.length) break;
    offset = Math.max(offset + 1, end - CHUNK_OVERLAP);
  }
  return chunks;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]; normA += a[i] * a[i]; normB += b[i] * b[i];
  }
  return normA && normB ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
}

export async function indexProjectKnowledge(
  projectPath: string,
  options: { fetchImpl?: FetchLike } = {},
): Promise<Record<string, unknown>> {
  const fetchImpl = options.fetchImpl || fetch;
  const config = embeddingConfig();
  const rootGuard = assertWriteRoot(projectPath);
  if ('status' in rootGuard) throw new Error(rootGuard.error);
  const root = rootGuard.absolute;
  const files = collectEligibleFiles(root);
  const chunks: Array<{ path: string; text: string }> = [];
  let skippedFiles = 0;
  for (const file of files) {
    const fileChunkStart = chunks.length;
    try {
      const target = resolveProjectTarget(root, file, { allowMissing: false });
      if ('status' in target) throw new Error(target.error);
      const stat = fs.lstatSync(target.absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SOURCE_FILE_BYTES) throw new Error('File is not eligible for local indexing.');
      const lines = fs.readFileSync(target.absolute, 'utf8').split(/\\r?\\n/);
      for (let page = 0; page < 10 && page * 120 < lines.length && chunks.length < MAX_CHUNKS; page += 1) {
        const pageText = lines.slice(page * 120, (page + 1) * 120).join('\\n');
        for (const part of splitChunks(pageText)) {
          if (chunks.length >= MAX_CHUNKS) break;
          chunks.push({ path: file, text: part });
        }
      }
    } catch {
      // Skip unreadable or changed files without discarding useful project content.
      chunks.splice(fileChunkStart);
      skippedFiles += 1;
    }
  }
  if (!chunks.length) throw new Error('No eligible project source or documentation files were found to index.');
  const vectors: number[][] = [];
  for (let offset = 0; offset < chunks.length; offset += 12) {
    vectors.push(...await embed(chunks.slice(offset, offset + 12).map((chunk) => chunk.text), fetchImpl, config.baseUrl, config.model));
  }
  const index: RagIndex = {
    version: 1,
    projectPath: root,
    model: config.model,
    createdAt: new Date().toISOString(),
    chunks: chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] })),
  };
  const file = safeIndexPath(root);
  const serialized = JSON.stringify(index);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_INDEX_BYTES) {
    throw new Error('The generated local RAG index exceeds the 32 MB safety limit. Reduce the indexed project size or embedding dimensions.');
  }
  // Use a unique temp name so a crash-leftover file cannot block future indexing.
  const temp = `${file}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } catch (error) {
    try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch { /* best-effort temp cleanup */ }
    throw error;
  }
  return { success: true, indexedFiles: new Set(chunks.map((chunk) => chunk.path)).size, indexedChunks: chunks.length, skippedFiles, model: config.model, createdAt: index.createdAt, storage: path.relative(root, file).split(path.sep).join('/') };
}

export async function searchProjectKnowledge(
  projectPath: string,
  query: string,
  options: { topK?: number; fetchImpl?: FetchLike } = {},
): Promise<Record<string, unknown>> {
  const cleanQuery = query.trim();
  if (!cleanQuery || cleanQuery.length > 1000) throw new Error('RAG search query must contain 1–1000 characters.');
  const rootGuard = assertWriteRoot(projectPath);
  if ('status' in rootGuard) throw new Error(rootGuard.error);
  const root = rootGuard.absolute;
  const file = safeIndexPath(root);
  if (!fs.existsSync(file)) throw new Error('This project has no local knowledge index yet. Run tagai_rag_index first.');
  const indexStat = fs.lstatSync(file);
  if (!indexStat.isFile() || indexStat.isSymbolicLink() || indexStat.size > MAX_INDEX_BYTES) {
    throw new Error('The local RAG index is not a safe regular file or exceeds the 32 MB safety limit.');
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as RagIndex;
  if (
    parsed.version !== 1 ||
    parsed.projectPath !== root ||
    !Array.isArray(parsed.chunks) ||
    parsed.chunks.length > MAX_CHUNKS ||
    parsed.chunks.some((chunk) =>
      !chunk ||
      typeof chunk.path !== 'string' ||
      typeof chunk.text !== 'string' ||
      chunk.text.length > CHUNK_CHARS ||
      !Array.isArray(chunk.embedding) ||
      chunk.embedding.length < 2 ||
      chunk.embedding.length > MAX_EMBEDDING_DIMENSIONS ||
      !chunk.embedding.every((value) => typeof value === 'number' && Number.isFinite(value))
    )
  ) {
    throw new Error('The local RAG index is invalid or belongs to a different project.');
  }
  const config = embeddingConfig();
  if (parsed.model !== config.model) throw new Error(`The index uses ${parsed.model}; current embedding model is ${config.model}. Re-index this project.`);
  const [queryVector] = await embed([cleanQuery], options.fetchImpl || fetch, config.baseUrl, config.model);
  if (parsed.chunks.some((chunk) => chunk.embedding.length !== queryVector.length)) {
    throw new Error('The local embedding dimensions changed. Re-index this project before searching.');
  }
  const requestedTopK = options.topK ?? 5;
  if (!Number.isInteger(requestedTopK) || requestedTopK < 1 || requestedTopK > 10) throw new Error('RAG topK must be an integer from 1 to 10.');
  const topK = requestedTopK;
  const results = parsed.chunks
    .map((chunk) => ({ path: chunk.path, text: chunk.text, score: cosineSimilarity(queryVector, chunk.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => ({ ...item, text: item.text.slice(0, 1200) }));
  return { success: true, query: cleanQuery, model: config.model, results };
}
