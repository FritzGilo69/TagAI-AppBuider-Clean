import test from 'node:test';
import assert from 'node:assert/strict';
import { readOpenAICompatibleStream } from './openAIStream.ts';

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('OpenAI SSE reader handles fragmented frames and emits incremental deltas', async () => {
  const received: string[] = [];
  const response = sseResponse([
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo 🌍"}}]}\n\n',
    'data: [DONE]\n\n',
  ]);
  const text = await readOpenAICompatibleStream(response, (delta) => received.push(delta));
  assert.equal(text, 'Hello 🌍');
  assert.deepEqual(received, ['Hel', 'lo 🌍']);
});

test('OpenAI SSE reader handles CRLF and multiple data lines in one frame', async () => {
  const received: string[] = [];
  const response = sseResponse([
    'data: {"choices":[{"delta":{"content":"A"}}]}\r\n\r\n' +
    'data: {"choices":[{"delta":{"content":"B"}}]}\r\n\r\n',
  ]);
  assert.equal(await readOpenAICompatibleStream(response, (delta) => received.push(delta)), 'AB');
  assert.deepEqual(received, ['A', 'B']);
});

test('OpenAI SSE reader rejects provider errors and malformed frames', async () => {
  await assert.rejects(
    readOpenAICompatibleStream(sseResponse(['data: {"error":{"message":"rate limited"}}\n\n']), () => {}),
    /rate limited/,
  );
  await assert.rejects(
    readOpenAICompatibleStream(sseResponse(['data: not-json\n\n']), () => {}),
    /malformed streaming data/,
  );
});

test('OpenAI SSE reader rejects empty completions', async () => {
  await assert.rejects(
    readOpenAICompatibleStream(sseResponse(['data: [DONE]\n\n']), () => {}),
    /without returning any text/,
  );
});

test('OpenAI SSE reader cancels the upstream body when parsing fails', async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: malformed\n\n')); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
  await assert.rejects(() => readOpenAICompatibleStream(response, () => {}), /malformed/);
  assert.equal(cancelled, true);
});



test('OpenAI SSE reader preserves leading and trailing response whitespace', async () => {
  const response = sseResponse(['data: {"choices":[{"delta":{"content":"  exact text\\n"}}]}\n\n']);
  const deltas: string[] = [];
  const result = await readOpenAICompatibleStream(response, (delta) => deltas.push(delta));
  assert.equal(result, '  exact text\n');
  assert.equal(deltas.join(''), result);
});
