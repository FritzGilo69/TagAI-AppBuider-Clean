import express, { type Request, type Response, type Router } from 'express';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { applyComfyPrompt, applyInvokePrompt, classifyComfyHistoryItem, createClientDisconnectAbortController, extractComfyOutputs, extractInvokeImages, getSdNextAuthorization, normalizeSdNextImages, readJsonLimited, readTextLimited, resolveSafeComfyMediaType, sanitizeInlineMediaFilename, summarizeComfyMessages } from './localGeneration.ts';

export type LocalGenerationRouterOptions = {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Injectable ceiling for streamed engine media; production defaults to 512 MiB. */
  maxMediaBytes?: number;
};

function getLocalEngineBase(env: NodeJS.ProcessEnv, envName: string, fallback: string, label: string): string {
  const raw = env[envName] || fallback;
  const parsed = new URL(raw);
  const host = parsed.hostname.toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host) || !['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${label} must be hosted on this computer (localhost/127.0.0.1).`);
  }
  return parsed.origin;
}

function getComfyBase(env: NodeJS.ProcessEnv): string {
  return getLocalEngineBase(env, 'TAGAI_COMFY_URL', 'http://127.0.0.1:8188', 'ComfyUI');
}

function cancelUpstreamBody(response: globalThis.Response): void {
  void response.body?.cancel().catch(() => undefined);
}

function pipeUpstreamMedia(upstream: globalThis.Response, res: Response, emptyMessage: string, maxBytes: number): Response {
  res.setHeader('cache-control', 'private, no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  if (!upstream.body) return res.status(502).json({ error: emptyMessage });
  const declaredLength = upstream.headers.get('content-length');
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    void upstream.body.cancel().catch(() => undefined);
    return res.status(502).json({ error: 'Upstream media exceeds the transfer size safety limit.' });
  }
  let transferred = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      transferred += chunk.length;
      if (transferred > maxBytes) callback(new Error('Upstream media exceeds the transfer size safety limit.'));
      else callback(null, chunk);
    },
  });
  const source = Readable.fromWeb(upstream.body as any);
  void pipeline(source, limiter, res).catch((error: Error) => {
    if (!res.destroyed && !res.writableEnded) {
      if (!res.headersSent) res.status(502).json({ error: error.message || 'Media transfer failed.' });
      else res.destroy(error);
    }
  });
  return res;
}

export function createLocalGenerationRouter(options: LocalGenerationRouterOptions = {}): Router {
  const router = express.Router();
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const maxMediaBytes = options.maxMediaBytes ?? 512 * 1024 * 1024;
  if (!Number.isSafeInteger(maxMediaBytes) || maxMediaBytes < 1) throw new Error('Invalid local media transfer size limit.');
router.get('/api/image/engines/status', async (_req: Request, res: Response) => {
  const engines = [
    { id: 'comfyui', env: 'TAGAI_COMFY_URL', fallback: 'http://127.0.0.1:8188', label: 'ComfyUI', path: '/system_stats' },
    { id: 'invokeai', env: 'TAGAI_INVOKE_URL', fallback: 'http://127.0.0.1:9090', label: 'InvokeAI', path: '/api/v1/app/version' },
    { id: 'sdnext', env: 'TAGAI_SDNEXT_URL', fallback: 'http://127.0.0.1:7860', label: 'SD.Next', path: '/sdapi/v1/sd-models' },
  ];
  const results = await Promise.all(engines.map(async (engine) => {
    try {
      const base = getLocalEngineBase(env, engine.env, engine.fallback, engine.label);
      const token = engine.id === 'invokeai' ? String(env.TAGAI_INVOKE_TOKEN || '') : '';
      const sdAuth = engine.id === 'sdnext' ? getSdNextAuthorization(String(env.TAGAI_SDNEXT_USER || ''), String(env.TAGAI_SDNEXT_PASSWORD || '')) : undefined;
      const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(sdAuth ? { authorization: sdAuth } : {}) };
      const response = await fetchImpl(`${base}${engine.path}`, { headers, signal: AbortSignal.timeout(3500), redirect: 'error' });
      const result = { id: engine.id, connected: response.ok, status: response.status };
      cancelUpstreamBody(response);
      return result;
    } catch (error: any) { return { id: engine.id, connected: false, error: error?.message || 'Unavailable' }; }
  }));
  return res.json({ engines: results });
});

router.post('/api/image/sdnext/generate', async (req: Request, res: Response) => {
  try {
    const prompt = String(req.body?.prompt || '').trim();
    const negativePrompt = String(req.body?.negativePrompt || '').trim();
    const width = Number(req.body?.width || 768), height = Number(req.body?.height || 768);
    const steps = Number(req.body?.steps || 25), cfgScale = Number(req.body?.cfgScale || 7);
    if (!prompt || prompt.length > 8000 || negativePrompt.length > 8000) return res.status(400).json({ error: 'Prompt is required and must be at most 8,000 characters.' });
    if (![width, height].every(v => Number.isInteger(v) && v >= 256 && v <= 2048 && v % 8 === 0) || !Number.isInteger(steps) || steps < 1 || steps > 100 || !Number.isFinite(cfgScale) || cfgScale < 1 || cfgScale > 30) return res.status(400).json({ error: 'Invalid image dimensions or generation settings.' });
    const base = getLocalEngineBase(env, 'TAGAI_SDNEXT_URL', 'http://127.0.0.1:7860', 'SD.Next');
    const sdAuth = getSdNextAuthorization(String(env.TAGAI_SDNEXT_USER || ''), String(env.TAGAI_SDNEXT_PASSWORD || ''));
    const clientController = createClientDisconnectAbortController(res);
    const response = await fetchImpl(`${base}/sdapi/v1/txt2img`, { method: 'POST', headers: { 'content-type': 'application/json', ...(sdAuth ? { authorization: sdAuth } : {}) }, body: JSON.stringify({ prompt, negative_prompt: negativePrompt, width, height, steps, cfg_scale: cfgScale, batch_size: 1 }), signal: AbortSignal.any([clientController.signal, AbortSignal.timeout(30 * 60 * 1000)]), redirect: 'error' });
    if (!response.ok) {
      const errorText = await readTextLimited(response, 64 * 1024).catch((error: Error) => error.message);
      return res.status(502).json({ error: errorText.slice(0, 2000) || `SD.Next returned HTTP ${response.status}` });
    }
    const data: any = await readJsonLimited(response);
    const images = normalizeSdNextImages(data.images);
    if (!images.length) return res.status(502).json({ error: 'SD.Next returned no valid base64 image data.' });
    const info = typeof data.info === 'string' ? data.info.slice(0, 10000) : '';
    return res.json({ images, info });
  } catch (error: any) { if (res.destroyed) return; return res.status(502).json({ error: error?.message || 'SD.Next image generation failed.' }); }
});

router.post('/api/image/invokeai/enqueue', async (req: Request, res: Response) => {
  try {
    const graph = applyInvokePrompt(req.body?.graph, req.body?.promptNodeId, req.body?.promptInput, req.body?.prompt);
    const base = getLocalEngineBase(env, 'TAGAI_INVOKE_URL', 'http://127.0.0.1:9090', 'InvokeAI');
    const token = String(env.TAGAI_INVOKE_TOKEN || '');
    const clientController = createClientDisconnectAbortController(res);
    const response = await fetchImpl(`${base}/api/v1/queue/default/enqueue_batch`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ batch: { graph, runs: 1, origin: 'tagai-appbuilder' } }), signal: AbortSignal.any([clientController.signal, AbortSignal.timeout(15000)]), redirect: 'error' });
    const data: any = await readJsonLimited(response, 8 *  1024 * 1024).catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: data.detail || data.error || `InvokeAI returned HTTP ${response.status}` });
    const itemId = data.item_ids?.[0];
    if (!itemId) return res.status(502).json({ error: 'InvokeAI did not return a queue item ID.' });
    return res.json({ itemId });
  } catch (error: any) { if (res.destroyed) return; return res.status(502).json({ error: error?.message || 'InvokeAI enqueue failed.' }); }
});

router.get('/api/image/invokeai/view', async (req: Request, res: Response) => {
  try {
    const name = String(req.query.name || '');
    if (!name || name.length > 255 || name.includes('/') || name.includes('\\') || /[\0\r\n]/.test(name) || name.includes('..')) return res.status(400).json({ error: 'Invalid image name.' });
    const base = getLocalEngineBase(env, 'TAGAI_INVOKE_URL', 'http://127.0.0.1:9090', 'InvokeAI');
    const token = String(env.TAGAI_INVOKE_TOKEN || '');
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const response = await fetchImpl(`${base}/api/v1/images/i/${encodeURIComponent(name)}/full`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]), redirect: 'error' });
    if (!response.ok) { cancelUpstreamBody(response); return res.status(502).json({ error: `InvokeAI image unavailable (HTTP ${response.status}).` }); }
    const contentType = (response.headers.get('content-type') || 'image/png').split(';', 1)[0].trim().toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(contentType)) {
      void response.body?.cancel().catch(() => undefined);
      return res.status(502).json({ error: 'InvokeAI returned a non-image response for an image request.' });
    }
    res.setHeader('content-type', contentType);
    return pipeUpstreamMedia(response, res, 'InvokeAI returned an empty image response.', maxMediaBytes);
  } catch (error: any) { return res.status(502).json({ error: error?.message || 'Unable to retrieve InvokeAI image.' }); }
});

router.get('/api/image/invokeai/job/:itemId', async (req: Request, res: Response) => {
  try {
    const itemId = String(req.params.itemId || '');
    if (!/^[a-f0-9-]{8,80}$/i.test(itemId)) return res.status(400).json({ error: 'Invalid InvokeAI queue item ID.' });
    const base = getLocalEngineBase(env, 'TAGAI_INVOKE_URL', 'http://127.0.0.1:9090', 'InvokeAI');
    const token = String(env.TAGAI_INVOKE_TOKEN || '');
    const response = await fetchImpl(`${base}/api/v1/queue/default/i/${encodeURIComponent(itemId)}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(8000), redirect: 'error' });
    const data: any = await readJsonLimited(response, 8 *  1024 * 1024).catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: data.detail || `InvokeAI returned HTTP ${response.status}` });
    const imageOutputs = extractInvokeImages(data.session?.results || []);
    const images = imageOutputs.map((entry) => ({ name: entry.name, url: `/api/image/invokeai/view?name=${encodeURIComponent(entry.name)}` }));
    return res.json({ status: data.status || 'pending', images, error: data.error_message || null });
  } catch (error: any) { return res.status(502).json({ error: error?.message || 'Unable to poll InvokeAI.' }); }
});

router.get('/api/video/comfy/status', async (_req: Request, res: Response) => {
  try {
    const base = getComfyBase(env);
    const response = await fetchImpl(`${base}/system_stats`, { signal: AbortSignal.timeout(4000), redirect: 'error' });
    if (!response.ok) { cancelUpstreamBody(response); return res.status(502).json({ connected: false, error: `ComfyUI returned HTTP ${response.status}` }); }
    const stats: any = await readJsonLimited(response, 8 *  1024 * 1024);
    return res.json({ connected: true, url: base, system: stats.system || null, devices: stats.devices || [] });
  } catch (error: any) {
    return res.status(200).json({ connected: false, error: error?.message || 'ComfyUI is not reachable. Start ComfyUI first.' });
  }
});

router.post('/api/video/comfy/submit', async (req: Request, res: Response) => {
  try {
    const workflow = req.body?.workflow;
    if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) return res.status(400).json({ error: 'A ComfyUI API-format workflow JSON object is required.' });
    const prompt = String(req.body?.prompt || '').trim();
    const nodeId = String(req.body?.promptNodeId || '').trim();
    const inputName = String(req.body?.promptInput || 'text').trim();
    if (!prompt || prompt.length > 8000) return res.status(400).json({ error: 'Prompt is required and must be at most 8,000 characters.' });
    if (!nodeId || !/^\d+$/.test(nodeId) || !inputName || inputName.length > 100) return res.status(400).json({ error: 'Specify the text-encoder node ID and prompt input name from your API workflow.' });
    const graph = applyComfyPrompt(workflow, nodeId, inputName, prompt);
    const base = getComfyBase(env);
    const clientController = createClientDisconnectAbortController(res);
    const response = await fetchImpl(`${base}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: graph }), signal: AbortSignal.any([clientController.signal, AbortSignal.timeout(15000)]), redirect: 'error' });
    const payload: any = await readJsonLimited(response, 8 *  1024 * 1024).catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: payload.error?.message || payload.error || `ComfyUI rejected the workflow (HTTP ${response.status}).`, details: payload });
    if (!payload.prompt_id) return res.status(502).json({ error: 'ComfyUI did not return a prompt_id.', details: payload });
    return res.json({ promptId: payload.prompt_id, number: payload.number, nodeErrors: payload.node_errors || {} });
  } catch (error: any) {
    if (res.destroyed) return;
    return res.status(400).json({ error: error?.message || 'Unable to submit workflow.' });
  }
});

router.post('/api/video/comfy/interrupt', async (req: Request, res: Response) => {
  try {
    const promptId = String(req.body?.promptId || '');
    if (!/^[a-f0-9-]{8,80}$/i.test(promptId)) return res.status(400).json({ error: 'A valid ComfyUI prompt ID is required to interrupt a job.' });
    const response = await fetchImpl(`${getComfyBase(env)}/interrupt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt_id: promptId }), signal: AbortSignal.timeout(5000), redirect: 'error' });
    const ok = response.ok;
    cancelUpstreamBody(response);
    if (!ok) return res.status(502).json({ error: `ComfyUI interrupt returned HTTP ${response.status}` });
    return res.json({ interrupted: true });
  } catch (error: any) { return res.status(502).json({ error: error?.message || 'Unable to interrupt ComfyUI.' }); }
});

router.get('/api/video/comfy/history/:promptId', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.promptId || '');
    if (!/^[a-f0-9-]{8,80}$/i.test(id)) return res.status(400).json({ error: 'Invalid prompt ID.' });
    const response = await fetchImpl(`${getComfyBase(env)}/history/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok) { cancelUpstreamBody(response); return res.status(502).json({ error: `ComfyUI returned HTTP ${response.status}` }); }
    const history: any = await readJsonLimited(response, 8 *  1024 * 1024);
    const item = history[id];
    if (!item) return res.json({ status: 'running', outputs: [] });
    const outputs = extractComfyOutputs(history, id);
    const status = classifyComfyHistoryItem(item);
    return res.json({ status, outputs, messages: summarizeComfyMessages(item.status?.messages), error: status === 'failed' ? 'ComfyUI reported a workflow execution error or interruption. Check the ComfyUI console for node details.' : null });
  } catch (error: any) {
    return res.status(502).json({ error: error?.message || 'Unable to read ComfyUI job status.' });
  }
});

router.get('/api/video/comfy/view', async (req: Request, res: Response) => {
  try {
    const filename = String(req.query.filename || '');
    const subfolder = String(req.query.subfolder || '');
    const type = String(req.query.type || 'output');
    if (!filename || filename.length > 255 || filename.includes('..') || filename.includes('/') || filename.includes('\\') || /[\0\r\n]/.test(filename) || subfolder.length > 512 || subfolder.includes('..') || subfolder.includes('\\') || /[\0\r\n]/.test(subfolder) || subfolder.startsWith('/') || /^[a-z]:/i.test(subfolder) || !['output', 'temp', 'input'].includes(type)) return res.status(400).json({ error: 'Invalid output reference.' });
    const url = new URL(`${getComfyBase(env)}/view`);
    url.searchParams.set('filename', filename); url.searchParams.set('subfolder', subfolder); url.searchParams.set('type', type);
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const response = await fetchImpl(url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), redirect: 'error' });
    if (!response.ok) { cancelUpstreamBody(response); return res.status(502).json({ error: `ComfyUI output unavailable (HTTP ${response.status}).` }); }
    const contentType = resolveSafeComfyMediaType(response.headers.get('content-type'), filename);
    if (!contentType) {
      void response.body?.cancel().catch(() => undefined);
      return res.status(502).json({ error: 'ComfyUI returned an unsupported media content type or filename extension.' });
    }
    res.setHeader('content-type', contentType);
    // Do not forward upstream Content-Length: fetch may transparently decode a body,
    // making the upstream length incorrect for the bytes actually streamed to the client.
    res.setHeader('content-disposition', `inline; filename="${sanitizeInlineMediaFilename(filename)}"`);
    return pipeUpstreamMedia(response, res, 'ComfyUI returned an empty media response.', maxMediaBytes);
  } catch (error: any) { return res.status(502).json({ error: error?.message || 'Unable to retrieve generated media.' }); }
});



  return router;
}
