/** Read Ollama's newline-delimited JSON chat stream. */
export async function readOllamaNdjsonStream(response: Response, onDelta: (text: string) => void): Promise<string> {
  if (!response.body) throw new Error('Ollama returned an empty streaming body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  const consume = (line: string) => {
    if (!line.trim()) return;
    let payload: any;
    try { payload = JSON.parse(line); } catch { throw new Error('Ollama sent malformed streaming data.'); }
    if (payload?.error) throw new Error(String(payload.error));
    const delta = payload?.message?.content;
    if (typeof delta === 'string' && delta) { output += delta; onDelta(delta); }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) consume(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
  } catch (error) {
    try { await reader.cancel(error); } catch { /* upstream may already be closed */ }
    throw error;
  } finally { reader.releaseLock(); }
  if (!output.trim()) throw new Error('Ollama completed without returning any text.');
  return output;
}
