/** Consume TagAI's normalized SSE stream and return its terminal completion payload. */
export async function readTagAiChatStream(
  response: Response,
  onDelta: (text: string) => void,
): Promise<Record<string, unknown>> {
  if (!response.body) throw new Error('The model stream did not include a response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: Record<string, unknown> | null = null;
  let terminalEventSeen = false;
  const processFrame = (frame: string) => {
    const eventName = frame.match(/^event:\s*(.+)$/m)?.[1]?.trim();
    const dataLines = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'));
    if (!dataLines.length) return;
    let payload: any;
    try { payload = JSON.parse(dataLines.map((line) => line.slice(5).trim()).join('\n')); }
    catch { throw new Error('The model stream contained malformed event data.'); }
    if (terminalEventSeen) throw new Error('The model stream sent data after its terminal event.');
    if (eventName === 'delta' && typeof payload?.text === 'string') onDelta(payload.text);
    else if (eventName === 'done' && payload && typeof payload === 'object' && !Array.isArray(payload)) {
      finalPayload = payload;
      terminalEventSeen = true;
    }
    else if (eventName === 'error') {
      terminalEventSeen = true;
      throw new Error(payload?.error || 'Streaming request failed.');
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) processFrame(frame);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processFrame(buffer);
  } catch (error) {
    try { await reader.cancel(error); } catch { /* upstream may already be closed or aborted */ }
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!finalPayload) throw new Error('The model stream ended before a completion event was received.');
  return finalPayload;
}
