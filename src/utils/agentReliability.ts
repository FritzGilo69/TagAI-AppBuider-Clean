/**
 * Retry only transient model transport failures before a response is consumed.
 * A started/partially streamed response must never be silently replaced.
 */
export type AgentFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function retryAfterMs(response: Response, fallbackMs: number): number {
  const header = response.headers.get('retry-after');
  if (!header) return fallbackMs;
  const seconds = Number(header);
  const parsed = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, 10_000) : fallbackMs;
}

function abortError(): Error {
  const error = new Error('The agent request was cancelled.');
  error.name = 'AbortError';
  return error;
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', cancelled);
      resolve();
    }
    function cancelled() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancelled);
      reject(abortError());
    }
    signal?.addEventListener('abort', cancelled, { once: true });
  });
}

export async function fetchAgentModelWithRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  fetchImpl: AgentFetch = fetch,
): Promise<Response> {
  const maxAttempts = 3;
  const retryableStatus = (status: number) => status === 408 || status === 425 || status === 429 || status >= 500;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (init.signal?.aborted) throw abortError();
    let response: Response;
    try {
      response = await fetchImpl(input, init);
    } catch (error: any) {
      if (error?.name === 'AbortError' || attempt === maxAttempts || init.signal?.aborted) throw error;
      await waitForRetry(400 * (2 ** (attempt - 1)), init.signal || undefined);
      continue;
    }
    if (!retryableStatus(response.status) || attempt === maxAttempts) return response;
    const delay = retryAfterMs(response, 400 * (2 ** (attempt - 1)));
    await response.body?.cancel().catch(() => undefined);
    await waitForRetry(delay, init.signal || undefined);
  }
  throw new Error('Agent model request exhausted its retry budget.');
}
