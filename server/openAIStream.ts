/** Read an OpenAI-compatible Server-Sent Events response into text chunks. */
export async function readOpenAICompatibleStream(
  response: Response,
  onDelta: (text: string) => void,
): Promise<string> {
  if (!response.body) throw new Error('Provider returned an empty streaming body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';

  const consumeFrame = (frame: string) => {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    if (!data || data === '[DONE]') return;
    let payload: any;
    try { payload = JSON.parse(data); }
    catch { throw new Error('Provider sent malformed streaming data.'); }
    if (payload?.error) throw new Error(String(payload.error?.message || payload.error));
    const delta = payload?.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) {
      output += delta;
      onDelta(delta);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) consumeFrame(frame);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeFrame(buffer);
  } catch (error) {
    try { await reader.cancel(error); } catch { /* upstream may already be closed */ }
    throw error;
  } finally {
    reader.releaseLock();
  }

  if (!output.trim()) throw new Error('Provider completed without returning any text.');
  return output;
}
