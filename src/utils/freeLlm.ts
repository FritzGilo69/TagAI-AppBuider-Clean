export type FreeLlmTarget = 'devansh' | 'cezary' | 'quantum';

export interface FreeLlmConfig {
  baseUrl: string;
  apiKey?: string;
}

export interface FreeLlmModel {
  id: string;
  object?: string;
  owned_by?: string;
}

const STORAGE_PREFIX = 'tagai_freellm_';
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

function withTimeout(signal?: AbortSignal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): AbortSignal {
  if (signal) return AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  return AbortSignal.timeout(timeoutMs);
}
export const FREE_LLM_DEFAULTS: Record<FreeLlmTarget, FreeLlmConfig> = {
  devansh: { baseUrl: 'http://127.0.0.1:3000/v1' },
  cezary: { baseUrl: 'http://127.0.0.1:3000/v1' },
  quantum: { baseUrl: 'http://127.0.0.1:8787/v1' },
};

export function normalizeFreeLlmBaseUrl(value: string): string {
  const parsed = new URL(value.trim());
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Gateway URL must use HTTP or HTTPS.');
  if (parsed.username || parsed.password) throw new Error('Do not embed credentials in the gateway URL.');
  if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
    throw new Error('Remote gateways must use HTTPS. HTTP is allowed only for localhost.');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function loadFreeLlmConfig(target: FreeLlmTarget): FreeLlmConfig {
  const fallback = FREE_LLM_DEFAULTS[target];
  try {
    const saved = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}${target}`) || 'null') as Partial<FreeLlmConfig> | null;
    return {
      baseUrl: normalizeFreeLlmBaseUrl(saved?.baseUrl || fallback.baseUrl),
      apiKey: typeof saved?.apiKey === 'string' ? saved.apiKey : '',
    };
  } catch {
    return { ...fallback, apiKey: '' };
  }
}

export function saveFreeLlmConfig(target: FreeLlmTarget, config: FreeLlmConfig): void {
  const baseUrl = normalizeFreeLlmBaseUrl(config.baseUrl);
  localStorage.setItem(`${STORAGE_PREFIX}${target}`, JSON.stringify({ baseUrl, apiKey: config.apiKey || '' }));
}

function headers(config: FreeLlmConfig): HeadersInit {
  const result: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey?.trim()) result.Authorization = `Bearer ${config.apiKey.trim()}`;
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function completionText(value: unknown): string {
  if (!isRecord(value) || !Array.isArray(value.choices)) return '';
  const first = value.choices[0];
  if (!isRecord(first)) return '';
  const message = isRecord(first.message) ? first.message : null;
  const content = message?.content;
  return typeof content === 'string' ? content : '';
}

async function checkedJson(response: Response): Promise<unknown> {
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const record = isRecord(payload) ? payload : {};
    const upstreamError = isRecord(record.error) ? record.error.message : record.error;
    const message = upstreamError || record.message || `HTTP ${response.status}`;
    const error = new Error(String(message)) as Error & { status?: number; retryAfter?: string };
    error.status = response.status;
    error.retryAfter = response.headers.get('retry-after') || undefined;
    throw error;
  }
  return payload;
}

export async function discoverFreeLlmModels(config: FreeLlmConfig, signal?: AbortSignal): Promise<FreeLlmModel[]> {
  const baseUrl = normalizeFreeLlmBaseUrl(config.baseUrl);
  const response = await fetch(`${baseUrl}/models`, { headers: headers(config), signal: withTimeout(signal) });
  const payload = await checkedJson(response);
  if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
  return payload.data.filter((item): item is FreeLlmModel => isRecord(item) && typeof item.id === 'string') as FreeLlmModel[];
}

export async function readOpenAiStream(response: Response): Promise<string> {
  if (!response.body) throw new Error('Gateway returned no streaming response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  const consume = (frame: string) => {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    if (!data || data === '[DONE]') return;
    let event: unknown;
    try { event = JSON.parse(data); }
    catch { throw new Error('Gateway sent malformed streaming data.'); }
    if (!isRecord(event)) throw new Error('Gateway sent an invalid streaming event.');
    if (event.error) {
      const detail = isRecord(event.error) ? event.error.message : event.error;
      throw new Error(String(detail || 'Gateway streaming failed.'));
    }
    if (!Array.isArray(event.choices) || !isRecord(event.choices[0])) return;
    const choice = event.choices[0];
    const delta = isRecord(choice.delta) ? choice.delta.content : undefined;
    const message = isRecord(choice.message) ? choice.message.content : undefined;
    if (typeof delta === 'string') output += delta;
    else if (typeof message === 'string') output += message;
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) consume(frame);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
  } catch (error) {
    try { await reader.cancel(error); } catch { /* upstream may already be closed or aborted */ }
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!output.trim()) throw new Error('Gateway returned no assistant text in its streaming response.');
  return output;
}

export async function testFreeLlmConnection(config: FreeLlmConfig, signal?: AbortSignal): Promise<{ models: number; sampleModel?: string }> {
  const models = await discoverFreeLlmModels(config, signal);
  if (!models.length) throw new Error('Gateway responded, but returned no models.');
  const sample = models.find((model) => /free-fast|free-smart|^local$|^all$/i.test(model.id)) || models[0];
  const url = `${normalizeFreeLlmBaseUrl(config.baseUrl)}/chat/completions`;
  const request = { model: sample.id, messages: [{ role: 'user', content: 'Reply with exactly: TAGAI_CONNECTION_OK' }], max_tokens: 24, temperature: 0 };
  const response = await fetch(url, { method: 'POST', headers: headers(config), signal: withTimeout(signal), body: JSON.stringify(request) });
  const payload = await checkedJson(response);
  const content = completionText(payload);
  if (!content.trim()) throw new Error('Gateway accepted the request but returned no assistant text.');

  const streamResponse = await fetch(url, { method: 'POST', headers: headers(config), signal: withTimeout(signal), body: JSON.stringify({ ...request, stream: true }) });
  if (!streamResponse.ok) await checkedJson(streamResponse);
  const streamedText = await readOpenAiStream(streamResponse);
  if (!streamedText.trim()) throw new Error('Gateway did not return assistant text in its streaming response.');
  return { models: models.length, sampleModel: sample.id };
}


function encodeSse(event: string, payload: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

/** Convert an OpenAI-compatible FreeLLM stream into TagAI's browser SSE contract. */
export function normalizeFreeLlmStreamResponse(
  upstream: Response,
  target: FreeLlmTarget,
  model: string,
): Response {
  let upstreamReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let fullText = '';
      const emitDelta = (delta: string) => {
        if (!delta) return;
        fullText += delta;
        controller.enqueue(encodeSse('delta', { text: delta }));
      };
      try {
        const contentType = upstream.headers.get('content-type') || '';
        if (contentType.includes('text/event-stream')) {
          if (!upstream.body) throw new Error('FreeLLM gateway returned no streaming body.');
          const reader = upstream.body.getReader();
          upstreamReader = reader;
          const decoder = new TextDecoder();
          let buffer = '';
          const consume = (frame: string) => {
            const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
            if (!data || data === '[DONE]') return;
            let payload: any;
            try { payload = JSON.parse(data); } catch { throw new Error('FreeLLM gateway sent malformed streaming data.'); }
            if (payload?.error) throw new Error(String(payload.error?.message || payload.error));
            const choice = payload?.choices?.[0];
            const delta = choice?.delta?.content ?? choice?.message?.content;
            if (typeof delta === 'string') emitDelta(delta);
          };
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const frames = buffer.split(/\r?\n\r?\n/);
              buffer = frames.pop() || '';
              for (const frame of frames) consume(frame);
            }
            buffer += decoder.decode();
            if (buffer.trim()) consume(buffer);
          } catch (error) {
            try { await reader.cancel(error); } catch { /* upstream may already be closed */ }
            throw error;
          } finally { reader.releaseLock(); upstreamReader = undefined; }
        } else {
          const payload: unknown = await upstream.json();
          const text = completionText(payload);
          if (text) emitDelta(text);
        }
        if (!fullText.trim()) throw new Error('FreeLLM gateway returned no assistant text.');
        controller.enqueue(encodeSse('done', {
          text: fullText.trim(), thought: '', model, provider: `FreeLLM (${target})`,
        }));
        controller.close();
      } catch (error: any) {
        try { controller.enqueue(encodeSse('error', { error: error?.message || 'FreeLLM streaming failed.' })); controller.close(); } catch { /* stream was cancelled by the browser */ }
      }
    },
    async cancel(reason) {
      try { await upstreamReader?.cancel(reason); } catch { /* upstream may already have closed */ }
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' } });
}

export async function requestFreeLlmChat(
  target: FreeLlmTarget,
  model: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  signal?: AbortSignal,
): Promise<Response> {
  const config = loadFreeLlmConfig(target);
  const cleanModel = model.replace(/^freellm\//, '');
  const response = await fetch(`${normalizeFreeLlmBaseUrl(config.baseUrl)}/chat/completions`, {
    method: 'POST', headers: headers(config), signal: withTimeout(signal),
    body: JSON.stringify({ model: cleanModel, messages, stream: true }),
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => ({}));
    const record = isRecord(payload) ? payload : {};
    const upstreamError = isRecord(record.error) ? record.error.message : record.error;
    const upstreamCode = isRecord(record.error) ? record.error.code : undefined;
    return new Response(JSON.stringify({ error: upstreamError || record.message || `FreeLLM gateway returned HTTP ${response.status}`, code: upstreamCode }), {
      status: response.status, headers: { 'Content-Type': 'application/json' },
    });
  }
  return normalizeFreeLlmStreamResponse(response, target, cleanModel);
}
