import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../context/AppContext.tsx', import.meta.url), 'utf8');

test('AppContext tracks overlapping sendMessage operations and finishes each path exactly once', () => {
  assert.match(source, /createActiveOperationTracker\(setIsStreaming\)/);
  assert.match(source, /const finishChatOperation = activeChatOperationsRef\.current!\.start\(\)/);
  assert.equal((source.match(/finishChatOperation\(\);/g) || []).length, 1,
    'a single promise finally handles normal completion, abort returns, and unexpected errors');
  assert.match(source, /\.finally\(\(\) => \{[\s\S]*?finishChatOperation\(\);/);
  assert.match(source, /Remove only this request's controller/);
});

test('sendMessage allocates unique IDs for user, stream, and assistant messages', () => {
  assert.match(source, /id: createMessageId\('u'\)/);
  assert.match(source, /const liveStreamMessageId = createMessageId\('stream'\)/);
  assert.match(source, /const assistantMessageId = createMessageId\('a'\)/);
  const sendStart = source.indexOf('  const sendMessage = async');
  const sendEnd = source.indexOf('\n  useEffect(() => {\n    if (!pendingModelPrompt', sendStart);
  assert.doesNotMatch(source.slice(sendStart, sendEnd), /id: `(?:u|stream|a)-\$\{Date\.now\(\)\}`/);
});

test('new chat and project chat IDs use collision-resistant IDs', () => {
  assert.match(source, /const newId = createMessageId\(activeWorkspace\[0\]\)/);
  assert.match(source, /const newChatId = createMessageId\('p'\)/);
  assert.match(source, /const newChatId = createMessageId\(targetKind\[0\]\)/);
});
