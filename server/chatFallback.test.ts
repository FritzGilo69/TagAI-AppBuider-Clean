import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldTryNextChatModel } from './chatFallback.ts';

test('chat may fall back when the selected model failed before emitting text', () => {
  assert.equal(shouldTryNextChatModel(false), true);
});

test('chat must not append a fallback model after partial streamed output', () => {
  assert.equal(shouldTryNextChatModel(true), false);
});
