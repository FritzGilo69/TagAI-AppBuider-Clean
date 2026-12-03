import test from 'node:test';
import assert from 'node:assert/strict';
import { createMessageId } from './messageIds.ts';

test('message IDs remain unique for rapid concurrent message creation', () => {
  const ids = Array.from({ length: 5000 }, () => createMessageId('stream'));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id.startsWith('stream-')));
});

test('message ID prefixes remain isolated', () => {
  const userId = createMessageId('user');
  const assistantId = createMessageId('assistant');
  assert.notEqual(userId, assistantId);
  assert.match(userId, /^user-/);
  assert.match(assistantId, /^assistant-/);
});
