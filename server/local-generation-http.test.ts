import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer, type Server } from 'node:http';
import { createLocalGenerationRouter } from './localGenerationRouter.ts';
import { requireSession, SESSION_TOKEN } from './security.ts';

const servers: Server[] = [];
async function startApp(fetchImpl: typeof fetch, env: NodeJS.ProcessEnv = {}) {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(createLocalGenerationRouter({ fetchImpl, env }));
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

test('HTTP: ComfyUI submit validates request and forwards a cloned prompt workflow', async () => {
  let forwarded: any;
  const base = await startApp(async (input, init) => {
    assert.equal(String(input), 'http://127.0.0.1:8188/prompt');
    forwarded = JSON.parse(String(init?.body));
    return json({ prompt_id: '12345678-abcd', number: 4, node_errors: {} });
  }, { TAGAI_COMFY_URL: 'http://127.0.0.1:8188' });

  const invalid = await fetch(`${base}/api/video/comfy/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflow: [], prompt: 'hello' }) });
  assert.equal(invalid.status, 400);
  const workflow = { '1': { class_type: 'CLIPTextEncode', inputs: { text: 'old prompt' } } };
  const response = await fetch(`${base}/api/video/comfy/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflow, promptNodeId: '1', promptInput: 'text', prompt: 'new prompt' }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { promptId: '12345678-abcd', number: 4, nodeErrors: {} });
  assert.equal(forwarded.prompt['1'].inputs.text, 'new prompt');
  assert.equal(workflow['1'].inputs.text, 'old prompt', 'route must not mutate caller-owned workflow');
});

test('HTTP: ComfyUI upstream errors become bounded 502 responses', async () => {
  const base = await startApp(async () => json({ error: { message: 'workflow rejected' } }, 400), { TAGAI_COMFY_URL: 'http://127.0.0.1:8188' });
  const response = await fetch(`${base}/api/video/comfy/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflow: { '1': { inputs: { text: '' } } }, promptNodeId: '1', prompt: 'test' }) });
  assert.equal(response.status, 502);
  assert.match((await response.json() as any).error, /workflow rejected/);
});

test('HTTP: SD.Next validates settings before contacting engine and forwards Basic auth', async () => {
  let request: RequestInit | undefined;
  const base = await startApp(async (_input, init) => { request = init; return json({ images: [Buffer.from('tiny-image').toString('base64')], info: 'ok' }); }, {
    TAGAI_SDNEXT_URL: 'http://127.0.0.1:7860', TAGAI_SDNEXT_USER: 'user', TAGAI_SDNEXT_PASSWORD: 'pass',
  });
  const invalid = await fetch(`${base}/api/image/sdnext/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'x', width: 255 }) });
  assert.equal(invalid.status, 400);
  const valid = await fetch(`${base}/api/image/sdnext/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'a test' }) });
  assert.equal(valid.status, 200);
  assert.equal(new Headers(request?.headers).get('authorization'), `Basic ${Buffer.from('user:pass').toString('base64')}`);
  const body = await valid.json() as any;
  assert.equal(body.images.length, 1);
  assert.equal(body.info, 'ok');
});

test('HTTP: InvokeAI enqueue injects prompt and bearer token, rejects malformed graphs', async () => {
  let sent: any;
  let authorization = '';
  const base = await startApp(async (_input, init) => { sent = JSON.parse(String(init?.body)); authorization = new Headers(init?.headers).get('authorization') || ''; return json({ item_ids: ['item-123'] }); }, {
    TAGAI_INVOKE_URL: 'http://127.0.0.1:9090', TAGAI_INVOKE_TOKEN: 'secret-token',
  });
  const bad = await fetch(`${base}/api/image/invokeai/enqueue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ graph: { nodes: {}, edges: [] }, prompt: 'hello' }) });
  assert.equal(bad.status, 502);
  const good = await fetch(`${base}/api/image/invokeai/enqueue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ graph: { nodes: { n1: { prompt: '' } }, edges: [] }, promptNodeId: 'n1', promptInput: 'prompt', prompt: 'hello' }) });
  assert.equal(good.status, 200);
  assert.deepEqual(await good.json(), { itemId: 'item-123' });
  assert.equal(sent.batch.graph.nodes.n1.prompt, 'hello');
  assert.equal(authorization, 'Bearer secret-token');
});

test('HTTP: media routes reject traversal and invalid queue IDs before upstream fetch', async () => {
  let calls = 0;
  const base = await startApp(async () => { calls += 1; return json({}); }, { TAGAI_INVOKE_URL: 'http://127.0.0.1:9090', TAGAI_COMFY_URL: 'http://127.0.0.1:8188' });
  const invoke = await fetch(`${base}/api/image/invokeai/view?name=${encodeURIComponent('../secret.png')}`);
  assert.equal(invoke.status, 400);
  const comfy = await fetch(`${base}/api/video/comfy/view?filename=${encodeURIComponent('../secret.png')}`);
  assert.equal(comfy.status, 400);
  const job = await fetch(`${base}/api/image/invokeai/job/not-a-valid-id`);
  assert.equal(job.status, 400);
  assert.equal(calls, 0);
});

test('HTTP: engine URLs cannot be redirected to non-loopback hosts', async () => {
  const base = await startApp(async () => { throw new Error('fetch must not run'); }, { TAGAI_COMFY_URL: 'http://example.com:8188' });
  const response = await fetch(`${base}/api/video/comfy/status`);
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  assert.equal(payload.connected, false);
  assert.match(payload.error, /hosted on this computer/);
});


test('HTTP: production session middleware blocks unauthenticated local-generation requests', async () => {
  const app = express();
  app.use('/api', requireSession);
  app.use(express.json({ limit: '10mb' }));
  app.use(createLocalGenerationRouter({
    env: { TAGAI_COMFY_URL: 'http://127.0.0.1:8188' },
    fetchImpl: async () => json({ system: {}, devices: [] }),
  }));
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = `http://127.0.0.1:${address.port}/api/video/comfy/status`;
  const denied = await fetch(url);
  assert.equal(denied.status, 401);
  const allowed = await fetch(url, { headers: { 'x-tagai-token': SESSION_TOKEN } });
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json() as any).connected, true);
});

test('HTTP: media proxy enforces declared and streamed byte ceilings', async () => {
  let includeLength = true;
  const app = express();
  app.use(express.json());
  app.use(createLocalGenerationRouter({
    env: { TAGAI_COMFY_URL: 'http://127.0.0.1:8188' },
    maxMediaBytes: 4,
    fetchImpl: async () => includeLength
      ? new Response(new Uint8Array([1, 2, 3, 4, 5]), { headers: { 'content-type': 'video/mp4', 'content-length': '5' } })
      : new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            controller.enqueue(new Uint8Array([4, 5]));
            controller.close();
          },
        }), { headers: { 'content-type': 'video/mp4' } }),
  }));
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = `http://127.0.0.1:${address.port}/api/video/comfy/view?filename=sample.mp4&type=output`;
  const declared = await fetch(url);
  assert.equal(declared.status, 502);
  assert.match((await declared.json() as any).error, /size safety limit/i);

  includeLength = false;
  const streamed = await fetch(url);
  assert.equal(streamed.status, 200);
  await assert.rejects(() => streamed.arrayBuffer());
});


test('HTTP: media proxy aborts the upstream request when the browser disconnects', async () => {
  let signal: AbortSignal | undefined;
  let markStarted!: () => void;
  let markAborted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const aborted = new Promise<void>((resolve) => { markAborted = resolve; });
  const app = express();
  app.use(express.json());
  app.use(createLocalGenerationRouter({
    env: { TAGAI_COMFY_URL: 'http://127.0.0.1:8188' },
    fetchImpl: async (_input, init) => {
      signal = init?.signal as AbortSignal;
      markStarted();
      return await new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          markAborted();
          reject(new Error('upstream request aborted'));
        }, { once: true });
      });
    },
  }));
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const clientController = new AbortController();
  const pending = fetch(`http://127.0.0.1:${address.port}/api/video/comfy/view?filename=clip.mp4&type=output`, { signal: clientController.signal });
  await started;
  clientController.abort();
  await assert.rejects(() => pending);
  await Promise.race([aborted, new Promise((_, reject) => setTimeout(() => reject(new Error('upstream abort was not observed')), 1500))]);
  assert.equal(signal?.aborted, true);
});


test('HTTP: ComfyUI media proxy rejects active SVG and sanitizes inline filenames', async () => {
  let contentType = 'image/svg+xml';
  const app = express();
  app.use(createLocalGenerationRouter({
    env: { TAGAI_COMFY_URL: 'http://127.0.0.1:8188' },
    fetchImpl: async () => new Response('<svg/>', { headers: { 'content-type': contentType, 'content-length': '6' } }),
  }));
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/api/video/comfy/view`;
  const rejected = await fetch(`${base}?filename=payload.svg&type=output`);
  assert.equal(rejected.status, 502);
  assert.match((await rejected.json() as any).error, /unsupported media/i);

  contentType = 'video/mp4';
  const headerInjection = await fetch(`${base}?filename=${encodeURIComponent('clip\r\n.mp4')}&type=output`);
  assert.equal(headerInjection.status, 400, 'reject CR/LF before constructing response headers');

  const accepted = await fetch(`${base}?filename=${encodeURIComponent('clip".mp4')}&type=output`);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get('content-type'), 'video/mp4');
  assert.equal(accepted.headers.get('content-length'), null, 'do not forward a potentially stale upstream length');
  assert.equal(accepted.headers.get('content-disposition'), 'inline; filename="clip_.mp4"', 'quote input must be replaced while valid header delimiters remain');
});

test('HTTP: SD.Next generation aborts its upstream request when the browser disconnects', async () => {
  let upstreamSignal: AbortSignal | undefined;
  let markStarted!: () => void;
  let markAborted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const aborted = new Promise<void>((resolve) => { markAborted = resolve; });
  const base = await startApp((_input, init) => {
    upstreamSignal = init?.signal as AbortSignal;
    markStarted();
    return new Promise<Response>((_resolve, reject) => {
      upstreamSignal?.addEventListener('abort', () => {
        markAborted();
        reject(new DOMException('Upstream request aborted after client disconnect.', 'AbortError'));
      }, { once: true });
    });
  }, { TAGAI_SDNEXT_URL: 'http://127.0.0.1:7860' });

  const client = new AbortController();
  const pending = fetch(`${base}/api/image/sdnext/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'disconnect regression test' }),
    signal: client.signal,
  });
  await started;
  client.abort();
  await assert.rejects(() => pending);
  await Promise.race([aborted, new Promise((_, reject) => setTimeout(() => reject(new Error('upstream generation was not aborted')), 1500))]);
  assert.equal(upstreamSignal?.aborted, true);
});

test('HTTP: InvokeAI image proxy rejects SVG even when upstream labels it as an image', async () => {
  const app = express();
  app.use(createLocalGenerationRouter({
    env: { TAGAI_INVOKE_URL: 'http://127.0.0.1:9090' },
    fetchImpl: async () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
  }));
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/image/invokeai/view?name=image.png`);
  assert.equal(response.status, 502);
  assert.match((await response.json() as any).error, /non-image/i);
});
