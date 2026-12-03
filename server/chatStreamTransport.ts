/** Minimal response surface shared by Express and Node HTTP integration tests. */
export interface ChatSseResponse {
  destroyed: boolean;
  writableEnded?: boolean;
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
  flushHeaders?: () => unknown;
  write(chunk: string): unknown;
}

export interface ChatSseWriter {
  readonly started: boolean;
  send(event: string, payload: unknown): boolean;
}

/** Writes the single, JSON-encoded SSE event format used by /api/chat. */
export function createChatSseWriter(
  response: ChatSseResponse,
  signal: AbortSignal,
): ChatSseWriter {
  let started = false;
  let terminal = false;

  return {
    get started() {
      return started;
    },
    send(event: string, payload: unknown) {
      if (response.destroyed || response.writableEnded || signal.aborted || terminal) return false;
      if (event !== 'delta' && event !== 'done' && event !== 'error') return false;
      let serialized: string;
      try {
        serialized = JSON.stringify(payload);
      } catch {
        return false;
      }
      if (serialized === undefined) return false;
      if (!started) {
        // Claim the response exactly once. If any header/flush operation fails,
        // the response cannot safely be retried as a fresh SSE stream.
        started = true;
        try {
          response.status(200);
          response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          response.setHeader('Cache-Control', 'no-cache, no-transform');
          response.setHeader('Connection', 'keep-alive');
          response.flushHeaders?.();
        } catch {
          terminal = true;
          return false;
        }
      }
      try {
        response.write(`event: ${event}\ndata: ${serialized}\n\n`);
      } catch {
        terminal = true;
        return false;
      }
      if (event === 'done' || event === 'error') terminal = true;
      return true;
    },
  };
}

/** Combines browser disconnect cancellation with any provider-specific timeout signal. */
export function createDisconnectAwareFetch(clientSignal: AbortSignal) {
  return (input: string | URL | Request, init: RequestInit = {}) => {
    const signal = init.signal
      ? AbortSignal.any([clientSignal, init.signal])
      : clientSignal;
    return fetch(input, { ...init, signal });
  };
}
