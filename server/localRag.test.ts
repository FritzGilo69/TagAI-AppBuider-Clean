import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { registerWriteRoot } from './paths.ts';
import { indexProjectKnowledge, searchProjectKnowledge } from './localRag.ts';

function project(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-rag-'));
  fs.writeFileSync(path.join(root, 'README.md'), 'alpha architecture and semantic search\n');
  fs.writeFileSync(path.join(root, 'secret.env'), 'should not be indexed');
  const registered = registerWriteRoot(root);
  if ('status' in registered) throw new Error(registered.error);
  return root;
}

function mockFetch(_url: string | URL, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body || '{}'));
  const vectors = (Array.isArray(body.input) ? body.input : [body.input]).map((text: string) =>
    String(text).toLowerCase().includes('alpha') ? [1, 0, 0] : [0, 1, 0]);
  return Promise.resolve(new Response(JSON.stringify({ embeddings: vectors }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
}

test('local RAG indexes eligible project source and documentation without exporting source text', async () => {
  const root = project();
  const previousModel = process.env.TAGAI_EMBED_MODEL;
  try {
    process.env.TAGAI_EMBED_MODEL = 'test-embed';
    const result = await indexProjectKnowledge(root, { fetchImpl: mockFetch });
    assert.equal(result.success, true);
    assert.equal(result.indexedFiles, 1);
    assert.ok(fs.existsSync(path.join(root, '.tagai', 'rag-index.json')));
    const raw = fs.readFileSync(path.join(root, '.tagai', 'rag-index.json'), 'utf8');
    assert.match(raw, /README\.md/);
    assert.doesNotMatch(raw, /secret\.env|should not be indexed/);
  } finally {
    if (previousModel === undefined) delete process.env.TAGAI_EMBED_MODEL; else process.env.TAGAI_EMBED_MODEL = previousModel;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local RAG retrieves the semantically matching chunk', async () => {
  const root = project();
  const previousModel = process.env.TAGAI_EMBED_MODEL;
  try {
    process.env.TAGAI_EMBED_MODEL = 'test-embed';
    await indexProjectKnowledge(root, { fetchImpl: mockFetch });
    const result = await searchProjectKnowledge(root, 'alpha architecture', { fetchImpl: mockFetch });
    assert.equal(result.success, true);
    assert.equal((result.results as any[])[0].path, 'README.md');
    assert.ok((result.results as any[])[0].score > 0.9);
  } finally {
    if (previousModel === undefined) delete process.env.TAGAI_EMBED_MODEL; else process.env.TAGAI_EMBED_MODEL = previousModel;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local RAG indexing is not blocked by a stale temp file from an earlier crash', async () => {
  const root = project();
  const previousModel = process.env.TAGAI_EMBED_MODEL;
  try {
    process.env.TAGAI_EMBED_MODEL = 'test-embed';
    fs.writeFileSync(path.join(root, '.tagai-rag-placeholder'), 'placeholder');
    fs.mkdirSync(path.join(root, '.tagai'));
    fs.writeFileSync(path.join(root, '.tagai', `rag-index.json.${process.pid}.tmp`), 'stale partial write');
    const result = await indexProjectKnowledge(root, { fetchImpl: mockFetch });
    assert.equal(result.success, true);
    assert.ok(fs.existsSync(path.join(root, '.tagai', 'rag-index.json')));
  } finally {
    if (previousModel === undefined) delete process.env.TAGAI_EMBED_MODEL; else process.env.TAGAI_EMBED_MODEL = previousModel;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local RAG rejects corrupted index chunks and dimension mismatches', async () => {
  const root = project();
  const previousModel = process.env.TAGAI_EMBED_MODEL;
  try {
    process.env.TAGAI_EMBED_MODEL = 'test-embed';
    await indexProjectKnowledge(root, { fetchImpl: mockFetch });
    const file = path.join(root, '.tagai', 'rag-index.json');
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    index.chunks[0].embedding = [1, 2];
    fs.writeFileSync(file, JSON.stringify(index));
    await assert.rejects(() => searchProjectKnowledge(root, 'alpha architecture', { fetchImpl: mockFetch }), /dimensions changed/);
    index.chunks[0].embedding = 'invalid';
    fs.writeFileSync(file, JSON.stringify(index));
    await assert.rejects(() => searchProjectKnowledge(root, 'alpha architecture', { fetchImpl: mockFetch }), /index is invalid/);
  } finally {
    if (previousModel === undefined) delete process.env.TAGAI_EMBED_MODEL; else process.env.TAGAI_EMBED_MODEL = previousModel;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local RAG refuses remote embedding endpoints', async () => {
  const root = project();
  const previousUrl = process.env.TAGAI_OLLAMA_URL;
  try {
    process.env.TAGAI_OLLAMA_URL = 'https://example.com';
    await assert.rejects(() => indexProjectKnowledge(root, { fetchImpl: mockFetch }), /loopback Ollama endpoint|loopback Ollama endpoint/);
  } finally {
    if (previousUrl === undefined) delete process.env.TAGAI_OLLAMA_URL; else process.env.TAGAI_OLLAMA_URL = previousUrl;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local RAG refuses symlinked metadata directories', async () => {
  const root = project();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-rag-outside-'));
  const previousModel = process.env.TAGAI_EMBED_MODEL;
  try {
    process.env.TAGAI_EMBED_MODEL = 'test-embed';
    fs.symlinkSync(outside, path.join(root, '.tagai'), 'dir');
    await assert.rejects(() => indexProjectKnowledge(root, { fetchImpl: mockFetch }), /metadata directory/);
  } finally {
    if (previousModel === undefined) delete process.env.TAGAI_EMBED_MODEL; else process.env.TAGAI_EMBED_MODEL = previousModel;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});


test('local RAG skips oversized files and indexes the remaining readable project files', async () => {
  const root = project();
  const previousModel = process.env.TAGAI_EMBED_MODEL;
  try {
    process.env.TAGAI_EMBED_MODEL = 'test-embed';
    fs.writeFileSync(path.join(root, 'huge.ts'), 'x'.repeat(300 * 1024));
    const result = await indexProjectKnowledge(root, { fetchImpl: mockFetch });
    assert.equal(result.indexedFiles, 1);
    assert.equal(result.skippedFiles, 1);
    const index = JSON.parse(fs.readFileSync(path.join(root, '.tagai', 'rag-index.json'), 'utf8'));
    assert.ok(index.chunks.every((chunk: any) => chunk.path === 'README.md'));
  } finally {
    if (previousModel === undefined) delete process.env.TAGAI_EMBED_MODEL; else process.env.TAGAI_EMBED_MODEL = previousModel;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
