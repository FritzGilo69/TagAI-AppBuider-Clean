import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFreeLlmStreamResponse } from './freeLlm.ts';

async function readEvents(response: Response) {
  const text = await response.text();
  return text.split(/\r?\n\r?\n/).filter(Boolean).map((frame) => ({
    event: frame.match(/^event:\s*(.+)$/m)?.[1],
    data: JSON.parse(frame.split(/\r?\n/).find((line) => line.startsWith('data:'))!.slice(5).trim()),
  }));
}

test('FreeLLM SSE is normalized to incremental TagAI deltas and a final event', async () => {
  const upstream = new Response(new ReadableStream({ start(c) {
    c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hel'));
    c.enqueue(new TextEncoder().encode('lo"}}]}\n\ndata: {"choices":[{"delta":{"content":" world"}}]}\n\ndata: [DONE]\n\n'));
    c.close();
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
  const events = await readEvents(normalizeFreeLlmStreamResponse(upstream, 'devansh', 'test-model'));
  assert.deepEqual(events.map((event) => event.event), ['delta', 'delta', 'done']);
  assert.equal(events[2].data.text, 'Hello world');
  assert.equal(events[2].data.provider, 'FreeLLM (devansh)');
});

test('FreeLLM JSON fallback emits one delta and completion', async () => {
  const upstream = Response.json({ choices: [{ message: { content: 'Complete answer' } }] });
  const events = await readEvents(normalizeFreeLlmStreamResponse(upstream, 'quantum', 'model-x'));
  assert.deepEqual(events.map((event) => event.event), ['delta', 'done']);
  assert.equal(events[0].data.text, 'Complete answer');
});

test('FreeLLM empty and malformed streams emit a terminal error', async () => {
  const malformed = new Response('data: nope\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  const events = await readEvents(normalizeFreeLlmStreamResponse(malformed, 'cezary', 'model-y'));
  assert.equal(events.at(-1)?.event, 'error');
  assert.match(events.at(-1)?.data.error, /malformed/);
});

test('FreeLLM downstream cancellation cancels the upstream reader', async () => {
  let cancelled = false;
  const upstream = new Response(new ReadableStream<Uint8Array>({
    pull() { return new Promise(() => {}); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  const normalized = normalizeFreeLlmStreamResponse(upstream, 'devansh', 'cancel-test');
  await normalized.body?.cancel('user stopped');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cancelled, true);
});

test('FreeLLM connection-test reader handles CRLF, multiline frames, and final unterminated data', async () => {
  const { readOpenAiStream } = await import('./freeLlm.ts');
  const response = new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"CRLF"}}]}\r\n\r\n'));
    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":" final"}}]}'));
    controller.close();
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
  assert.equal(await readOpenAiStream(response), 'CRLF final');
});

test('FreeLLM connection-test reader rejects malformed and provider error frames', async () => {
  const { readOpenAiStream } = await import('./freeLlm.ts');
  const malformed = new Response('data: not-json\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  await assert.rejects(() => readOpenAiStream(malformed), /malformed/);
  const providerError = ResponseFromText('data: {"error":{"message":"rate limited"}}\n\n');
  await assert.rejects(() => readOpenAiStream(providerError), /rate limited/);
});

function ResponseFromText(text: string): Response {
  return new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });
}

test('FreeLLM connection-test reader cancels upstream after malformed frames', async () => {
  const { readOpenAiStream } = await import('./freeLlm.ts');
  let cancelled = false;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: broken\n\n')); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  await assert.rejects(() => readOpenAiStream(response), /malformed/);
  assert.equal(cancelled, true);
});
