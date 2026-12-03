import test from 'node:test';
import assert from 'node:assert/strict';
import { readOllamaNdjsonStream } from './ollamaNdjsonStream.ts';

test('Ollama NDJSON stream handles fragmented records and final unterminated record', async () => {
  const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"message":{"content":"hel')); c.enqueue(new TextEncoder().encode('lo"},"done":false}\n{"message":{"content":" world"},"done":true}')); c.close(); } });
  const seen: string[] = [];
  assert.equal(await readOllamaNdjsonStream(new Response(body), (v) => seen.push(v)), 'hello world');
  assert.deepEqual(seen, ['hello', ' world']);
});

test('Ollama NDJSON stream rejects error and empty streams', async () => {
  const make = (line: string) => new Response(line);
  await assert.rejects(() => readOllamaNdjsonStream(make('{"error":"bad"}\n'), () => {}), /bad/);
  await assert.rejects(() => readOllamaNdjsonStream(make('{"done":true}\n'), () => {}), /without returning/);
});

test('Ollama NDJSON reader cancels the upstream body after malformed records', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('{bad-json}\n')); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(() => readOllamaNdjsonStream(new Response(body), () => {}), /malformed/);
  assert.equal(cancelled, true);
});



test('Ollama NDJSON reader preserves leading and trailing response whitespace', async () => {
  const deltas: string[] = [];
  const result = await readOllamaNdjsonStream(new Response('{"message":{"content":"  exact text\\n"},"done":true}\n'), (delta) => deltas.push(delta));
  assert.equal(result, '  exact text\n');
  assert.equal(deltas.join(''), result);
});
