import test from 'node:test';
import assert from 'node:assert/strict';
import { probeBearerModelsEndpoint, probeGeminiModelsEndpoint } from './providerHealth.ts';

test('provider catalog probe reports reachable endpoints without claiming inference', async () => {
  const result = await probeBearerModelsEndpoint('Groq', 'https://api.groq.com/openai/v1/models', 'secret', async (_url, init) => {
    assert.equal(init?.method, 'GET');
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer secret');
    assert.equal(init?.redirect, 'error');
    return new Response('{}', { status: 200 });
  });
  assert.deepEqual(result, {
    status: 'online',
    tested: true,
    reason: 'Groq model catalog responded with HTTP 200; inference has not been tested.',
  });
});

test('provider catalog probe distinguishes rejected credentials and rate limits', async () => {
  const rejected = await probeBearerModelsEndpoint('Cerebras', 'https://api.cerebras.ai/v1/models', 'key', async () => new Response('', { status: 401 }));
  const limited = await probeBearerModelsEndpoint('OpenRouter', 'https://openrouter.ai/api/v1/models', 'key', async () => new Response('', { status: 429 }));
  assert.equal(rejected?.status, 'offline');
  assert.match(rejected?.reason || '', /rejected the configured credentials/);
  assert.equal(limited?.status, 'online');
  assert.match(limited?.reason || '', /rate-limited/);
});

test('provider probes never call the network without a configured key', async () => {
  let calls = 0;
  const fetcher = async () => { calls += 1; return new Response('{}'); };
  assert.equal(await probeBearerModelsEndpoint('Groq', 'https://api.groq.com/openai/v1/models', '', fetcher), null);
  assert.equal(await probeGeminiModelsEndpoint(null, fetcher), null);
  assert.equal(calls, 0);
});

test('Gemini probe uses its API key header rather than exposing it in the URL', async () => {
  const result = await probeGeminiModelsEndpoint('gemini-secret', async (url, init) => {
    assert.equal(String(url), 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1');
    assert.equal((init?.headers as Record<string, string>)['x-goog-api-key'], 'gemini-secret');
    return new Response('{}', { status: 200 });
  });
  assert.equal(result?.status, 'online');
});
