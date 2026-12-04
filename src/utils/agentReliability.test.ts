import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAgentModelWithRetry } from './agentReliability.ts';

test('agent model fetch retries transient HTTP failures and then succeeds', async () => {
  let calls = 0;
  const response = await fetchAgentModelWithRetry('/api/chat', {}, async () => {
    calls += 1;
    return calls < 3 ? new Response('temporary', { status: 503 }) : new Response(JSON.stringify({ text: 'ok' }), { status: 200 });
  });
  assert.equal(calls, 3);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, 'ok');
});

test('agent model fetch honors bounded Retry-After for throttling', async () => {
  let calls = 0;
  const response = await fetchAgentModelWithRetry('/api/chat', {}, async () => {
    calls += 1;
    return calls === 1
      ? new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } })
      : new Response('ok', { status: 200 });
  });
  assert.equal(calls, 2);
  assert.equal(response.status, 200);
});

test('agent model fetch does not retry permanent client errors', async () => {
  let calls = 0;
  const response = await fetchAgentModelWithRetry('/api/chat', {}, async () => {
    calls += 1;
    return new Response('bad request', { status: 400 });
  });
  assert.equal(calls, 1);
  assert.equal(response.status, 400);
});

test('agent model fetch never retries a cancelled request', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await assert.rejects(
    () => fetchAgentModelWithRetry('/api/chat', { signal: controller.signal }, async () => {
      calls += 1;
      return new Response('unused', { status: 200 });
    }),
    { name: 'AbortError' },
  );
  assert.equal(calls, 0);
});
