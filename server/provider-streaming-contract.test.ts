import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

test('Groq and OpenRouter opt into upstream SSE only for eligible chat requests', () => {
  const groqStart = source.indexOf('https://api.groq.com/openai/v1/chat/completions');
  const routerStart = source.indexOf('https://openrouter.ai/api/v1/chat/completions');
  assert.notEqual(groqStart, -1);
  assert.notEqual(routerStart, -1);
  assert.ok(source.slice(groqStart, groqStart + 4000).includes('stream: streamRequested'));
  assert.ok(source.slice(routerStart, routerStart + 4000).includes('stream: streamRequested'));
  assert.match(source, /readOpenAICompatibleStream\(groqResp/);
  assert.match(source, /readOpenAICompatibleStream\(openRouterResp/);
});

test('hosted provider streams use the same normalized delta and completion events', () => {
  assert.match(source, /sendChatEvent\('delta', \{ text: chunk \}\)/);
  assert.match(source, /completeStreamResponse\(\{[\s\S]{0,300}provider: 'Groq'/);
  assert.match(source, /completeStreamResponse\(\{[\s\S]{0,300}provider: 'OpenRouter'/);
  assert.match(source, /sendChatEvent\('error', \{ error: err\?\.message \|\| 'Groq streaming failed\.'/);
  assert.match(source, /sendChatEvent\('error', \{ error: err\?\.message \|\| 'OpenRouter streaming failed\.'/);
});

test('additional compatible providers opt into normalized SSE streaming', () => {
  for (const [provider, responseVar] of [
    ['OpenCode Zen', 'openCodeResp'],
    ['GitHub Models', 'ghResp'],
    ['Cerebras', 'cerebrasResp'],
    ['OVHcloud AI', 'ovhResp'],
    ['Kilo Gateway', 'kiloResp'],
  ]) {
    const start = source.indexOf(`if (selectedModel?.provider === '${provider}')`);
    assert.notEqual(start, -1, `${provider} route exists`);
    const end = source.indexOf('\n    // ', start + 10);
    const block = source.slice(start, end < 0 ? undefined : end);
    assert.match(block, /stream: streamRequested/, `${provider} requests upstream streaming`);
    assert.ok(block.includes(`readOpenAICompatibleStream(${responseVar}`), `${provider} uses OpenAI SSE parser`);
    assert.match(block, /completeStreamResponse\(/, `${provider} emits terminal done event`);
  }
});

test('Gemini, Cloudflare, Cohere and Ollama Cloud use provider-specific stream readers', () => {
  assert.match(source, /streamGenerateContent\?alt=sse/);
  assert.match(source, /readJsonEventStream\(/);
  assert.match(source, /readJsonEventStream\(cfResp/);
  assert.match(source, /readJsonEventStream\(cohereResp/);
  assert.match(source, /readOllamaNdjsonStream\(cloudResp/);
});

test('server enables SSE only for the ordinary Chat workspace', () => {
  assert.match(source, /req\.body\?\.stream === true && \(req\.body\?\.workspace \|\| 'chat'\) === 'chat' && req\.body\?\.options\?\.projectMode !== true/);
});

test('Ollama Cloud and Vireonix use native streaming paths', () => {
  const cloudStart = source.indexOf("if (selectedModel?.provider === 'Ollama Cloud')");
  const cloudEnd = source.indexOf('\n    // ', cloudStart + 10);
  const cloudBlock = source.slice(cloudStart, cloudEnd);
  assert.match(cloudBlock, /stream: streamRequested/);
  assert.match(cloudBlock, /readOllamaNdjsonStream\(cloudResp/);
  const vireonixStart = source.indexOf("if (selectedModel?.provider === 'Vireonix')");
  const vireonixEnd = source.indexOf('\n    // ', vireonixStart + 10);
  const vireonixBlock = source.slice(vireonixStart, vireonixEnd);
  assert.match(vireonixBlock, /stream: streamRequested/);
  assert.match(vireonixBlock, /readOpenAICompatibleStream\(vireonixResp/);
});


test('Gemini ordinary-chat streaming uses the cancellable REST fetch path', () => {
  const geminiStart = source.indexOf('if (isRealKey && selectedGeminiModel)');
  const geminiEnd = source.indexOf("// 2. Local", geminiStart);
  const geminiBlock = source.slice(geminiStart, geminiEnd);
  assert.match(geminiBlock, /streamGenerateContent\?alt=sse/);
  assert.match(geminiBlock, /await upstreamFetch\(/);
  assert.match(geminiBlock, /readJsonEventStream\(/);
  assert.doesNotMatch(geminiBlock, /generateContentStream\(/);
  assert.match(geminiBlock, /:generateContent`/);
  assert.match(geminiBlock, /x-goog-api-key/);
});

test('local Ollama candidate failures stop after any partial response was streamed', () => {
  assert.match(source, /shouldTryNextChatModel\(chatStreamWriter.started\)/);
  assert.match(source, /stopped rather than mixing another model's answer into it/);
});
