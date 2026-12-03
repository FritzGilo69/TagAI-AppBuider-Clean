/** Read JSON data fields from an SSE response and emit text using a provider-specific extractor. */
export async function readJsonEventStream(
  response: Response,
  extractText: (payload: any, eventName: string) => string | null,
  onDelta: (text: string) => void,
): Promise<string> {
  if (!response.body) throw new Error('Provider returned an empty streaming body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  const consume = (frame: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const data = dataLines.join('\n');
    if (!data || data === '[DONE]') return;
    let payload: any;
    try { payload = JSON.parse(data); }
    catch { throw new Error('Provider sent malformed streaming data.'); }
    if (payload?.error) throw new Error(String(payload.error?.message || payload.error));
    const text = extractText(payload, eventName);
    if (typeof text === 'string' && text) { output += text; onDelta(text); }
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
  } finally { reader.releaseLock(); }
  if (!output.trim()) throw new Error('Provider completed without returning any text.');
  return output;
}
