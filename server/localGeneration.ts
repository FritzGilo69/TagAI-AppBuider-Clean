/** Pure validation/normalization helpers shared by local image and video routes. */



/** Abort expensive upstream work when the downstream HTTP client disconnects. */
export function createClientDisconnectAbortController(response: {
  on(event: 'close', listener: () => void): unknown;
  readonly writableEnded: boolean;
}): AbortController {
  const controller = new AbortController();
  response.on('close', () => {
    if (!response.writableEnded) controller.abort(new Error('Client disconnected.'));
  });
  return controller;
}

/** Read an upstream response with a hard byte ceiling before parsing or displaying it. */
export async function readTextLimited(response: Response, maxBytes = 64 * 1024 * 1024): Promise<string> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Invalid upstream response size limit.');
  const declaredLength = response.headers.get('content-length');
  const limitLabel = `${Math.ceil(maxBytes / (1024 * 1024))} MB`;
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Upstream response exceeds the ${limitLabel} safety limit.`);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Upstream response exceeds the ${limitLabel} safety limit.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function readJsonLimited(response: Response, maxBytes = 64 * 1024 * 1024): Promise<any> {
  const text = await readTextLimited(response, maxBytes);
  try { return JSON.parse(text); }
  catch { throw new Error('Upstream returned invalid JSON.'); }
}

export type ComfyOutput = {
  nodeId: string;
  type: 'videos' | 'gifs' | 'images';
  filename: string;
  subfolder: string;
  format: 'output' | 'temp' | 'input';
};

export function applyInvokePrompt(graphInput: unknown, nodeIdInput: unknown, inputNameInput: unknown, promptInput: unknown): Record<string, unknown> {
  if (!graphInput || typeof graphInput !== 'object' || Array.isArray(graphInput)) {
    throw new Error('Provide an executable InvokeAI graph object.');
  }
  let serialized: string;
  try { serialized = JSON.stringify(graphInput); }
  catch { throw new Error('The InvokeAI graph must be valid JSON data.'); }
  if (typeof serialized !== 'string') throw new Error('The InvokeAI graph must be valid JSON data.');
  if (serialized.length > 8 * 1024 * 1024) throw new Error('InvokeAI graph exceeds the 8 MB safety limit.');
  const graph = JSON.parse(serialized) as Record<string, any>;
  if (!graph.nodes || typeof graph.nodes !== 'object' || Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw new Error('The InvokeAI graph must contain a nodes object and edges array.');
  }
  const nodeCount = Object.keys(graph.nodes).length;
  if (nodeCount < 1 || nodeCount > 5000) throw new Error('InvokeAI graph must contain between 1 and 5,000 nodes.');
  if (graph.edges.length > 20000) throw new Error('InvokeAI graph cannot contain more than 20,000 edges.');
  const nodeId = String(nodeIdInput ?? '').trim();
  const inputName = String(inputNameInput ?? '').trim();
  const prompt = String(promptInput ?? '').trim();
  if (!nodeId || nodeId.length > 128 || !inputName || inputName.length > 128) {
    throw new Error('Specify a valid prompt node ID and input name.');
  }
  if (!prompt || prompt.length > 8000) throw new Error('Prompt is required and must be at most 8,000 characters.');
  if (!Object.hasOwn(graph.nodes, nodeId) || !graph.nodes[nodeId] || typeof graph.nodes[nodeId] !== 'object' || Array.isArray(graph.nodes[nodeId])) {
    throw new Error(`InvokeAI graph node "${nodeId}" was not found.`);
  }
  if (!Object.hasOwn(graph.nodes[nodeId], inputName)) {
    throw new Error(`InvokeAI graph node "${nodeId}" does not contain input "${inputName}".`);
  }
  graph.nodes[nodeId][inputName] = prompt;
  return graph;
}

export function normalizeSdNextImages(value: unknown, maxDecodedBytes = 30 * 1024 * 1024): string[] {
  if (!Number.isSafeInteger(maxDecodedBytes) || maxDecodedBytes < 1) throw new Error('Invalid SD.Next image size limit.');
  if (!Array.isArray(value)) return [];
  const images: string[] = [];
  for (const entry of value.slice(0, 4)) {
    if (typeof entry !== 'string' || !entry || entry.length > Math.ceil(maxDecodedBytes / 3) * 4 + 128) continue;
    const match = entry.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/i);
    const mime = match ? match[1].toLowerCase() : 'image/png';
    const encoded = match ? match[2] : entry;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 === 1) continue;
    const decoded = Buffer.from(encoded, 'base64');
    if (!decoded.length || decoded.length > maxDecodedBytes) continue;
    const canonical = decoded.toString('base64');
    if (canonical.replace(/=+$/, '') !== encoded.replace(/=+$/, '')) continue;
    images.push(`data:${mime};base64,${encoded}`);
  }
  return images;
}

export function extractComfyOutputs(history: unknown, promptId: string, maxOutputs = 100): ComfyOutput[] {
  if (!Number.isSafeInteger(maxOutputs) || maxOutputs < 1 || maxOutputs > 500) throw new Error('Invalid ComfyUI output limit.');
  if (!history || typeof history !== 'object' || Array.isArray(history)) return [];
  const item = (history as Record<string, any>)[promptId];
  if (!item || typeof item !== 'object') return [];
  const outputs: ComfyOutput[] = [];
  const seen = new Set<string>();
  const nodes = item.outputs && typeof item.outputs === 'object' && !Array.isArray(item.outputs) ? item.outputs : {};
  for (const [nodeId, node] of Object.entries<any>(nodes)) {
    if (!node || typeof node !== 'object' || nodeId.length > 128) continue;
    for (const kind of ['videos', 'gifs', 'images'] as const) {
      const files = Array.isArray(node[kind]) ? node[kind] : [];
      for (const file of files) {
        if (!file || typeof file.filename !== 'string' || !file.filename || file.filename.length > 255 || /[\\/\0\r\n]/.test(file.filename) || file.filename.includes('..')) continue;
        const subfolder = typeof file.subfolder === 'string' ? file.subfolder : '';
        if (subfolder.length > 512 || subfolder.includes('\\') || /[\0\r\n]/.test(subfolder) || subfolder.startsWith('/') || /^[a-z]:/i.test(subfolder) || /(^|\/)\.\.?($|\/)/.test(subfolder)) continue;
        const format = file.type === 'temp' || file.type === 'input' ? file.type : 'output';
        const key = `${nodeId}\0${kind}\0${file.filename}\0${subfolder}\0${format}`;
        if (seen.has(key)) continue;
        seen.add(key);
        outputs.push({ nodeId, type: kind, filename: file.filename, subfolder, format });
        if (outputs.length >= maxOutputs) return outputs;
      }
    }
  }
  return outputs;
}

/** Validate and clone a ComfyUI API workflow before changing its prompt field. */
export function applyComfyPrompt(workflowInput: unknown, nodeIdInput: unknown, inputNameInput: unknown, promptInput: unknown): Record<string, any> {
  if (!workflowInput || typeof workflowInput !== 'object' || Array.isArray(workflowInput)) throw new Error('A ComfyUI API-format workflow JSON object is required.');
  const serialized = JSON.stringify(workflowInput);
  if (serialized.length > 8 * 1024 * 1024) throw new Error('ComfyUI workflow exceeds the 8 MB safety limit.');
  const workflow = JSON.parse(serialized) as Record<string, any>;
  const nodeIds = Object.keys(workflow);
  if (!nodeIds.length || nodeIds.length > 5000) throw new Error('ComfyUI workflow must contain between 1 and 5,000 nodes.');
  const nodeId = String(nodeIdInput ?? '').trim();
  const inputName = String(inputNameInput ?? 'text').trim();
  const prompt = String(promptInput ?? '').trim();
  if (!prompt || prompt.length > 8000) throw new Error('Prompt is required and must be at most 8,000 characters.');
  if (!/^\d+$/.test(nodeId) || nodeId.length > 128 || !inputName || inputName.length > 100) throw new Error('Specify the text-encoder node ID and prompt input name from your API workflow.');
  if (!Object.hasOwn(workflow, nodeId) || !workflow[nodeId]?.inputs || typeof workflow[nodeId].inputs !== 'object' || Array.isArray(workflow[nodeId].inputs) || !Object.hasOwn(workflow[nodeId].inputs, inputName)) throw new Error(`Workflow node ${nodeId} does not contain input "${inputName}".`);
  workflow[nodeId].inputs[inputName] = prompt;
  return workflow;
}

export function summarizeComfyMessages(value: unknown, maxMessages = 100): unknown[] {
  if (!Number.isSafeInteger(maxMessages) || maxMessages < 1 || maxMessages > 500) throw new Error('Invalid ComfyUI message limit.');
  if (!Array.isArray(value)) return [];
  return value.slice(-maxMessages).map((entry) => {
    if (!Array.isArray(entry)) return String(entry).slice(0, 2000);
    const detail = entry[1] && typeof entry[1] === 'object' ? JSON.stringify(entry[1]) : String(entry[1] ?? '');
    let safeDetail: unknown = detail.slice(0, 4000);
    if (detail.length > 4000) safeDetail = `${detail.slice(0, 3990)}…`;
    return [String(entry[0] ?? '').slice(0, 100), safeDetail];
  });
}

export function classifyComfyHistoryItem(item: any): 'running' | 'completed' | 'failed' {
  if (!item || typeof item !== 'object') return 'running';
  const messages = Array.isArray(item.status?.messages) ? item.status.messages : [];
  const failed = messages.some((entry: any) => Array.isArray(entry) && ['execution_error', 'execution_interrupted'].includes(String(entry[0])));
  if (failed) return 'failed';
  return item.status?.completed === true ? 'completed' : 'running';
}


/** Extract only bounded, safe InvokeAI image references from nested queue results. */
export function extractInvokeImages(results: unknown, maxImages = 100): Array<{ name: string }> {
  if (!Number.isSafeInteger(maxImages) || maxImages < 1 || maxImages > 500) throw new Error('Invalid InvokeAI image output limit.');
  const images: Array<{ name: string }> = [];
  const imageNames = new Set<string>();
  const visited = new Set<object>();
  let visitCount = 0;
  const maxVisits = 20_000;
  const visit = (value: unknown, depth = 0): void => {
    if (!value || typeof value !== 'object' || depth > 12 || images.length >= maxImages || visitCount >= maxVisits || visited.has(value as object)) return;
    visited.add(value as object);
    visitCount += 1;
    if (Array.isArray(value)) {
      for (const entry of value) { visit(entry, depth + 1); if (images.length >= maxImages || visitCount >= maxVisits) break; }
      return;
    }
    const item = value as Record<string, any>;
    const name = item.type === 'image_output' && typeof item.image?.image_name === 'string' ? item.image.image_name : '';
    if (name && name.length <= 255 && !/[\\/\0\r\n]/.test(name) && !name.includes('..') && !imageNames.has(name)) {
      imageNames.add(name);
      images.push({ name });
    }
    for (const child of Object.values(item)) {
      if (images.length >= maxImages || visitCount >= maxVisits) break;
      if (child && typeof child === 'object') visit(child, depth + 1);
    }
  };
  visit(results);
  return images;
}

export function getSdNextAuthorization(username: string, password: string): string | undefined {
  if (!username && !password) return undefined;
  if (!username || !password) throw new Error('Configure both TAGAI_SDNEXT_USER and TAGAI_SDNEXT_PASSWORD, or leave both blank.');
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
}


const COMFY_MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.mpeg': 'video/mpeg', '.mpg': 'video/mpeg',
};
const SAFE_COMFY_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/mpeg']);

/** Allow only inert raster-image and common video MIME types for proxied ComfyUI media. */
export function resolveSafeComfyMediaType(raw: string | null, filename: string): string | null {
  const supplied = (raw || '').split(';', 1)[0].trim().toLowerCase();
  if (SAFE_COMFY_MEDIA_TYPES.has(supplied)) return supplied;
  if (!supplied || supplied === 'application/octet-stream' || supplied === 'binary/octet-stream') {
    const dot = filename.lastIndexOf('.');
    const extension = dot >= 0 ? filename.slice(dot).toLowerCase() : '';
    return COMFY_MEDIA_TYPES[extension] || null;
  }
  return null;
}

/** Make a generated filename safe for an ASCII quoted Content-Disposition header. */
export function sanitizeInlineMediaFilename(filename: string): string {
  const safe = filename.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/^[. ]+/, '_').slice(0, 180);
  return safe || 'generated-media';
}
