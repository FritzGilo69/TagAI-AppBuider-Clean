import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createChatSseWriter, createDisconnectAwareFetch, type ChatSseResponse } from './chatStreamTransport.ts';

function expressLikeResponse(response: import('node:http').ServerResponse): ChatSseResponse {
  return {
    get destroyed() { return response.destroyed; },
    status(code) { response.statusCode = code; },
    setHeader(name, value) { response.setHeader(name, value); },
    flushHeaders() { response.flushHeaders(); },
    write(chunk) { return response.write(chunk); },
  };
}

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

function close(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function readAll(port: number): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path: '/', method: 'GET' }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode || 0, headers: response.headers, body }));
      response.on('error', reject);
    }).on('error', reject).end();
  });
}

test('HTTP SSE transport sends headers, progressive delta, and one terminal done event', async () => {
  const server = createServer((_request, response) => {
    const controller = new AbortController();
    response.on('close', () => { if (!response.writableEnded) controller.abort(); });
    const writer = createChatSseWriter(expressLikeResponse(response), controller.signal);
    writer.send('delta', { text: 'hello ' });
    writer.send('delta', { text: 'world' });
    writer.send('done', { text: 'hello world', modelName: 'llama3.2:3b' });
    response.end();
  });
  const port = await listen(server);
  try {
    const result = await readAll(port);
    assert.equal(result.status, 200);
    assert.match(String(result.headers['content-type']), /^text\/event-stream/);
    assert.match(String(result.headers['cache-control']), /no-cache/);
    assert.equal(result.body.match(/event: delta/g)?.length, 2);
    assert.equal(result.body.match(/event: done/g)?.length, 1);
    assert.match(result.body, /"text":"hello world"/);
  } finally { await close(server); }
});

test('HTTP SSE transport sends a terminal error after streaming has begun', async () => {
  const server = createServer((_request, response) => {
    const controller = new AbortController();
    const writer = createChatSseWriter(expressLikeResponse(response), controller.signal);
    writer.send('delta', { text: 'partial' });
    writer.send('error', { error: 'upstream interrupted' });
    response.end();
  });
  const port = await listen(server);
  try {
    const result = await readAll(port);
    assert.equal(result.status, 200);
    assert.match(result.body, /event: delta/);
    assert.match(result.body, /event: error\ndata: \{"error":"upstream interrupted"\}/);
    assert.doesNotMatch(result.body, /event: done/);
  } finally { await close(server); }
});

test('HTTP client disconnect aborts the linked upstream signal and prevents later writes', async () => {
  let upstreamAborted = false;
  let resolveAbort!: () => void;
  const aborted = new Promise<void>((resolve) => { resolveAbort = resolve; });
  const server = createServer((_request, response) => {
    const controller = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) controller.abort(new Error('client disconnected'));
    });
    controller.signal.addEventListener('abort', () => {
      upstreamAborted = true;
      resolveAbort();
    }, { once: true });
    const writer = createChatSseWriter(expressLikeResponse(response), controller.signal);
    writer.send('delta', { text: 'first chunk' });
    void aborted.then(() => {
      assert.equal(writer.send('delta', { text: 'must not be sent' }), false);
    });
  });
  const port = await listen(server);
  const client = httpRequest({ host: '127.0.0.1', port, path: '/', method: 'GET' });
  client.on('response', (response) => {
    response.once('data', () => client.destroy());
  });
  client.end();
  try {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([aborted, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('disconnect did not abort upstream')), 1500); })]);
    if (timeout) clearTimeout(timeout);
    assert.equal(upstreamAborted, true);
  } finally { client.destroy(); await close(server); }
});

test('SSE writer does not start or write after an already-aborted request', () => {
  const calls: string[] = [];
  const response = {
    destroyed: false,
    status: (_code: number) => { calls.push('status'); },
    setHeader: (name: string) => { calls.push(`header:${name}`); },
    flushHeaders: () => { calls.push('flush'); },
    write: (_chunk: string) => { calls.push('write'); },
  };
  const controller = new AbortController();
  controller.abort();
  const writer = createChatSseWriter(response, controller.signal);
  assert.equal(writer.send('delta', { text: 'no' }), false);
  assert.equal(writer.started, false);
  assert.deepEqual(calls, []);
});


test('browser disconnect aborts an in-flight fetch and closes the upstream HTTP response', async () => {
  let upstreamClosed = false;
  let resolveUpstreamClosed!: () => void;
  const upstreamClosedPromise = new Promise<void>((resolve) => { resolveUpstreamClosed = resolve; });
  const upstream = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: first\n\n');
    const interval = setInterval(() => response.write('data: more\n\n'), 20);
    response.on('close', () => {
      clearInterval(interval);
      upstreamClosed = true;
      resolveUpstreamClosed();
    });
  });
  const upstreamPort = await listen(upstream);
  const downstream = createServer(async (_request, response) => {
    const controller = new AbortController();
    response.on('close', () => { if (!response.writableEnded) controller.abort(new Error('browser disconnected')); });
    const upstreamFetch = createDisconnectAwareFetch(controller.signal);
    try {
      const upstreamResponse = await upstreamFetch(`http://127.0.0.1:${upstreamPort}/provider`);
      if (!upstreamResponse.body) throw new Error('upstream body missing');
      const reader = upstreamResponse.body.getReader();
      const first = await reader.read();
      if (first.value) response.write(new TextDecoder().decode(first.value));
      await reader.read();
      response.end();
    } catch {
      if (!controller.signal.aborted && !response.destroyed) response.statusCode = 502;
      if (!response.destroyed) response.end();
    }
  });
  const downstreamPort = await listen(downstream);
  const client = httpRequest({ host: '127.0.0.1', port: downstreamPort, path: '/', method: 'GET' });
  client.on('response', (response) => { response.once('data', () => client.destroy()); });
  client.end();
  try {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([upstreamClosedPromise, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('upstream HTTP response remained open after browser disconnect')), 2000); })]);
    if (timeout) clearTimeout(timeout);
    assert.equal(upstreamClosed, true);
  } finally {
    client.destroy();
    await close(downstream);
    await close(upstream);
  }
});

test('provider timeout signal is combined with the browser signal and aborts upstream fetch', async () => {
  let upstreamClosed = false;
  let resolveUpstreamClosed!: () => void;
  const upstreamClosedPromise = new Promise<void>((resolve) => { resolveUpstreamClosed = resolve; });
  const upstream = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: ready\\n\\n');
    const interval = setInterval(() => response.write('data: waiting\\n\\n'), 20);
    response.on('close', () => {
      clearInterval(interval);
      upstreamClosed = true;
      resolveUpstreamClosed();
    });
  });
  const port = await listen(upstream);
  const clientController = new AbortController();
  const timeoutController = new AbortController();
  const upstreamFetch = createDisconnectAwareFetch(clientController.signal);
  try {
    const response = await upstreamFetch(`http://127.0.0.1:${port}/provider`, { signal: timeoutController.signal });
    assert.equal(response.status, 200);
    timeoutController.abort(new Error('provider timeout'));
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([upstreamClosedPromise, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('provider timeout signal did not close upstream response')), 2000); })]);
    if (timeout) clearTimeout(timeout);
    assert.equal(upstreamClosed, true);
    assert.equal(clientController.signal.aborted, false);
  } finally {
    clientController.abort();
    await close(upstream);
  }
});


test('SSE writer rejects duplicate terminal events and data after completion', () => {
  const writes: string[] = [];
  const response: ChatSseResponse = {
    destroyed: false,
    status() {},
    setHeader() {},
    write(chunk) { writes.push(chunk); },
  };
  const writer = createChatSseWriter(response, new AbortController().signal);
  assert.equal(writer.send('delta', { text: 'first' }), true);
  assert.equal(writer.send('done', { text: 'complete' }), true);
  assert.equal(writer.send('delta', { text: 'late' }), false);
  assert.equal(writer.send('done', { text: 'duplicate' }), false);
  assert.equal(writer.send('error', { error: 'late error' }), false);
  assert.equal(writes.length, 2);
  assert.match(writes[1], /event: done/);
});

test('SSE writer rejects unsupported event names and unserializable payloads', () => {
  const writes: string[] = [];
  const response: ChatSseResponse = {
    destroyed: false,
    status() {},
    setHeader() {},
    write(chunk) { writes.push(chunk); },
  };
  const writer = createChatSseWriter(response, new AbortController().signal);
  assert.equal(writer.send('message', { text: 'not an allowed event' }), false);
  assert.equal(writer.send('delta', undefined), false);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(writer.send('delta', circular), false);
  assert.equal(writes.length, 0);
  assert.equal(writer.started, false);
});

test('SSE writer does not write to an already-ended response', () => {
  const writes: string[] = [];
  const response: ChatSseResponse = {
    destroyed: false,
    writableEnded: true,
    status() {},
    setHeader() {},
    write(chunk) { writes.push(chunk); },
  };
  const writer = createChatSseWriter(response, new AbortController().signal);
  assert.equal(writer.send('delta', { text: 'late' }), false);
  assert.equal(writer.started, false);
  assert.equal(writes.length, 0);
});


test('SSE writer becomes terminal if the underlying response write throws', () => {
  let writes = 0;
  const response: ChatSseResponse = {
    destroyed: false,
    status() {},
    setHeader() {},
    write() { writes += 1; throw new Error('socket write failed'); },
  };
  const writer = createChatSseWriter(response, new AbortController().signal);
  assert.equal(writer.send('delta', { text: 'first' }), false);
  assert.equal(writer.send('error', { error: 'retry' }), false);
  assert.equal(writes, 1);
});


test('SSE writer becomes terminal if response header setup or flush throws', () => {
  let writes = 0;
  const response: ChatSseResponse = {
    destroyed: false,
    status() {},
    setHeader() {},
    flushHeaders() { throw new Error('headers already sent'); },
    write() { writes += 1; },
  };
  const writer = createChatSseWriter(response, new AbortController().signal);
  assert.equal(writer.send('delta', { text: 'first' }), false);
  assert.equal(writer.started, true);
  assert.equal(writer.send('error', { error: 'retry' }), false);
  assert.equal(writes, 0);
});
