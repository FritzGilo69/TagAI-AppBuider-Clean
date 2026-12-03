import test from 'node:test';
import assert from 'node:assert/strict';
import { readTagAiChatStream } from './chatStream.ts';

function stream(chunks: string[]) {
  return new Response(new ReadableStream({ start(controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
    controller.close();
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('browser stream reader handles fragmented UTF-8 and emits deltas before completion', async () => {
  const encoder = new TextEncoder();
  const unicode = encoder.encode('event: delta\ndata: {"text":"héllo"}\n\n');
  const response = new Response(new ReadableStream({ start(controller) {
    controller.enqueue(unicode.slice(0, unicode.length - 2));
    controller.enqueue(unicode.slice(unicode.length - 2));
    controller.enqueue(encoder.encode('event: done\ndata: {"text":"héllo","provider":"test"}\n\n'));
    controller.close();
  } }));
  const deltas: string[] = [];
  const result = await readTagAiChatStream(response, (text) => deltas.push(text));
  assert.deepEqual(deltas, ['héllo']);
  assert.equal(result.text, 'héllo');
});

test('browser stream reader accepts CRLF and a final frame without a separator', async () => {
  const result = await readTagAiChatStream(stream([
    'event: delta\r\ndata: {"text":"ok"}\r\n\r\n',
    'event: done\r\ndata: {"text":"ok"}',
  ]), () => {});
  assert.equal(result.text, 'ok');
});

test('browser stream reader reports provider errors, malformed frames and missing completion', async () => {
  await assert.rejects(() => readTagAiChatStream(stream(['event: error\ndata: {"error":"rate limited"}\n\n']), () => {}), /rate limited/);
  await assert.rejects(() => readTagAiChatStream(stream(['event: done\ndata: nope\n\n']), () => {}), /malformed/);
  await assert.rejects(() => readTagAiChatStream(stream(['event: delta\ndata: {"text":"partial"}\n\n']), () => {}), /before a completion/);
});


test('browser stream reader rejects deltas or duplicate completion after terminal event', async () => {
  await assert.rejects(() => readTagAiChatStream(stream([
    'event: done\ndata: {\"text\":\"ok\"}\n\n',
    'event: delta\ndata: {\"text\":\"late\"}\n\n',
  ]), () => {}), /after its terminal event/);
  await assert.rejects(() => readTagAiChatStream(stream([
    'event: done\ndata: {\"text\":\"ok\"}\n\n',
    'event: done\ndata: {\"text\":\"duplicate\"}\n\n',
  ]), () => {}), /after its terminal event/);
});

test('browser stream reader cancels the response body after protocol violations', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: done\ndata: {\"text\":\"ok\"}\n\nevent: delta\ndata: {\"text\":\"late\"}\n\n'));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(() => readTagAiChatStream(new Response(body), () => {}), /after its terminal event/);
  assert.equal(cancelled, true);
});
