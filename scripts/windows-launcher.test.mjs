import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { waitForServer } from '../native/launcher-health.cjs';

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Windows launcher health check resolves only after HTTP 200', async () => {
  await withServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
  }, async (url) => {
    await waitForServer(url, { maxAttempts: 2, retryDelayMs: 1, requestTimeoutMs: 100 });
  });
});

test('Windows launcher health check retries transient non-200 responses', async () => {
  let calls = 0;
  await withServer((_request, response) => {
    calls += 1;
    response.statusCode = calls === 1 ? 503 : 200;
    response.end();
  }, async (url) => {
    await waitForServer(url, { maxAttempts: 3, retryDelayMs: 1, requestTimeoutMs: 100 });
    assert.equal(calls, 2);
  });
});

test('Windows launcher health check fails after its bounded retry budget', async () => {
  let calls = 0;
  await withServer((_request, response) => {
    calls += 1;
    response.statusCode = 503;
    response.end();
  }, async (url) => {
    await assert.rejects(
      waitForServer(url, { maxAttempts: 2, retryDelayMs: 1, requestTimeoutMs: 100 }),
      /HTTP 503.*attempt 2\/2/,
    );
    assert.equal(calls, 2);
  });
});

test('Windows launcher health check rejects an invalid retry budget', async () => {
  await assert.rejects(waitForServer('http://127.0.0.1:1', { maxAttempts: 0 }), /maxAttempts/);
});
