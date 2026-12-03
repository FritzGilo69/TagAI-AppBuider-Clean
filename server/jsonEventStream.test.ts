import test from 'node:test';
import assert from 'node:assert/strict';
import { readJsonEventStream } from './jsonEventStream.ts';

const response = (chunks: string[]) => new Response(new ReadableStream({
  start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close(); },
}));

test('JSON SSE reader handles split Cloudflare response events', async () => {
  const seen: string[] = [];
  const result = await readJsonEventStream(response(['data: {"response":"hel', 'lo"}\n\n', 'data: {"response":" world"}\n\n']), (p) => p.response ?? null, (s) => seen.push(s));
  assert.equal(result, 'hello world');
  assert.deepEqual(seen, ['hello', ' world']);
});

test('JSON SSE reader extracts Cohere text-generation events', async () => {
  const result = await readJsonEventStream(response(['event: text-generation\ndata: {"text":"Hi"}\n\n', 'event: stream-end\ndata: {}\n\n']), (p, event) => event === 'text-generation' ? p.text : null, () => {});
  assert.equal(result, 'Hi');
});

test('JSON SSE reader rejects malformed payloads and empty completions', async () => {
  await assert.rejects(() => readJsonEventStream(response(['data: nope\n\n']), () => null, () => {}), /malformed/);
  await assert.rejects(() => readJsonEventStream(response(['data: {}\n\n']), () => null, () => {}), /without returning/);
});

test('JSON SSE reader cancels the upstream body after malformed provider data', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: malformed\n\n')); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(() => readJsonEventStream(new Response(body), () => null, () => {}), /malformed/);
  assert.equal(cancelled, true);
});



test('JSON SSE reader preserves leading and trailing response whitespace', async () => {
  const deltas: string[] = [];
  const result = await readJsonEventStream(response(['data: {"response":"  exact text\\n"}\n\n']), (p) => p.response ?? null, (delta) => deltas.push(delta));
  assert.equal(result, '  exact text\n');
  assert.equal(deltas.join(''), result);
});
