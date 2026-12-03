import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  applyComfyPrompt,
  applyInvokePrompt,
  classifyComfyHistoryItem,
  createClientDisconnectAbortController,
  extractComfyOutputs,
  extractInvokeImages,
  getSdNextAuthorization,
  normalizeSdNextImages,
  readJsonLimited,
  readTextLimited,
  resolveSafeComfyMediaType,
  sanitizeInlineMediaFilename,
  summarizeComfyMessages,
} from './localGeneration.ts';

test('InvokeAI prompt is applied to the selected executable graph node property', () => {
  const original = { id: 'graph', nodes: { 'positive-prompt': { id: 'positive-prompt', type: 'string', value: 'old prompt' } }, edges: [] };
  const result = applyInvokePrompt(original, 'positive-prompt', 'value', 'new prompt');
  assert.equal((result.nodes as any)['positive-prompt'].value, 'new prompt');
  assert.equal((original.nodes as any)['positive-prompt'].value, 'old prompt', 'input graph must not be mutated');
});

test('InvokeAI graph rejects missing node, missing property, malformed graph, and empty prompt', () => {
  const graph = { nodes: { n1: { value: 'old' } }, edges: [] };
  assert.throws(() => applyInvokePrompt(graph, 'missing', 'value', 'hello'), /not found/);
  assert.throws(() => applyInvokePrompt(graph, 'n1', 'missing', 'hello'), /does not contain/);
  assert.throws(() => applyInvokePrompt({ nodes: [] }, 'n1', 'value', 'hello'), /nodes object and edges array/);
  assert.throws(() => applyInvokePrompt({ nodes: {}, edges: [] }, 'n1', 'value', 'hello'), /between 1 and 5,000 nodes/);
  assert.throws(() => applyInvokePrompt({ nodes: Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`n${i}`, {}])), edges: [] }, 'n0', 'value', 'hello'), /between 1 and 5,000 nodes/);
  assert.throws(() => applyInvokePrompt({ nodes: { n1: {} }, edges: Array(20001).fill({}) }, 'n1', 'value', 'hello'), /20,000 edges/);
  assert.throws(() => applyInvokePrompt(graph, 'n1', 'value', ' '), /Prompt is required/);
  assert.throws(() => applyInvokePrompt(graph, '__proto__', 'value', 'hello'), /not found/);
});

test('ComfyUI history classifies running, completed, execution error, and interruption', () => {
  assert.equal(classifyComfyHistoryItem(undefined), 'running');
  assert.equal(classifyComfyHistoryItem({ status: { completed: false, messages: [] } }), 'running');
  assert.equal(classifyComfyHistoryItem({ status: { completed: true, messages: [] } }), 'completed');
  assert.equal(classifyComfyHistoryItem({ status: { completed: true, messages: [['execution_error', {}]] } }), 'failed');
  assert.equal(classifyComfyHistoryItem({ status: { completed: false, messages: [['execution_interrupted', {}]] } }), 'failed');
});

test('ComfyUI output extraction handles image/video/gif and rejects unsafe references', () => {
  const history = { p1: { outputs: {
    '1': { images: [{ filename: 'image.png', subfolder: 'renders', type: 'output' }, { filename: '../secret.png' }] },
    '2': { videos: [{ filename: 'clip.mp4', subfolder: '', type: 'output' }] },
    '3': { gifs: [{ filename: 'preview.gif', subfolder: 'tmp', type: 'temp' }] },
    '4': { images: [{ filename: 'bad.png', subfolder: '../escape', type: 'output' }, { filename: 'win.png', subfolder: 'folder\\..\\escape', type: 'output' }, { filename: 'drive.png', subfolder: 'C:/escape', type: 'output' }] },
  } } };
  assert.deepEqual(extractComfyOutputs(history, 'p1'), [
    { nodeId: '1', type: 'images', filename: 'image.png', subfolder: 'renders', format: 'output' },
    { nodeId: '2', type: 'videos', filename: 'clip.mp4', subfolder: '', format: 'output' },
    { nodeId: '3', type: 'gifs', filename: 'preview.gif', subfolder: 'tmp', format: 'temp' },
  ]);
  assert.deepEqual(extractComfyOutputs(history, 'unknown'), []);
});

test('SD.Next images preserve data URIs and wrap raw base64; invalid and oversized entries are ignored', () => {
  assert.deepEqual(normalizeSdNextImages(['YWJj', 'data:image/jpeg;base64,Zm9v', 'not base64', '', 7, 'x'.repeat(40 * 1024 * 1024 + 1)]), [
    'data:image/png;base64,YWJj',
    'data:image/jpeg;base64,Zm9v',
  ]);
  assert.deepEqual(normalizeSdNextImages(null), []);
  assert.deepEqual(normalizeSdNextImages(['A===', 'YWJj$%', 'YQ', 'YQ=='], 2), ['data:image/png;base64,YQ', 'data:image/png;base64,YQ==']);
  assert.deepEqual(normalizeSdNextImages(['YWJj'], 2), []);
  assert.throws(() => normalizeSdNextImages([], 0), /Invalid SD.Next image size limit/);
});

test('SD.Next Basic authentication requires both credentials and encodes correctly', () => {
  assert.equal(getSdNextAuthorization('', ''), undefined);
  assert.equal(getSdNextAuthorization('user', 'pass'), `Basic ${Buffer.from('user:pass').toString('base64')}`);
  assert.throws(() => getSdNextAuthorization('user', ''), /both TAGAI_SDNEXT_USER and TAGAI_SDNEXT_PASSWORD/);
  assert.throws(() => getSdNextAuthorization('', 'pass'), /both TAGAI_SDNEXT_USER and TAGAI_SDNEXT_PASSWORD/);
});


test('SD.Next upstream JSON reader accepts bounded JSON responses', async () => {
  const response = new Response(JSON.stringify({ images: ['YWJj'] }), { headers: { 'content-type': 'application/json' } });
  assert.deepEqual(await readJsonLimited(response, 1024), { images: ['YWJj'] });
});

test('SD.Next upstream JSON reader rejects oversized declared and streamed bodies', async () => {
  const declared = new Response('{"ok":true}', { headers: { 'content-length': '100' } });
  await assert.rejects(() => readJsonLimited(declared, 10), /exceeds the 1 MB safety limit/);
  const streamed = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"message":"this is too long"}')); controller.close(); },
  }));
  await assert.rejects(() => readJsonLimited(streamed, 8), /exceeds the 1 MB safety limit/);
});

test('SD.Next upstream JSON reader rejects malformed JSON', async () => {
  await assert.rejects(() => readJsonLimited(new Response('{broken'), 1024), /invalid JSON/);
});

test('upstream text reader enforces the same declared and streamed response ceiling', async () => {
  await assert.rejects(() => readTextLimited(new Response('x'.repeat(100), { headers: { 'content-length': '100' } }), 10), /exceeds the 1 MB safety limit/);
  await assert.rejects(() => readTextLimited(new Response('x'.repeat(100)), 10), /exceeds the 1 MB safety limit/);
  assert.equal(await readTextLimited(new Response('upstream error'), 1024), 'upstream error');
});


test('InvokeAI result extraction limits count, depth, duplicate references, and unsafe image names', () => {
  const results = [
    { type: 'image_output', image: { image_name: 'safe.png' } },
    { type: 'image_output', image: { image_name: '../escape.png' } },
    { type: 'image_output', image: { image_name: 'folder\\image.png' } },
    { type: 'image_output', image: { image_name: 'second.webp' } },
    { type: 'image_output', image: { image_name: 'safe.png' } },
  ];
  assert.deepEqual(extractInvokeImages(results), [{ name: 'safe.png' }, { name: 'second.webp' }]);
  assert.equal(extractInvokeImages(Array.from({ length: 150 }, (_, i) => ({ type: 'image_output', image: { image_name: `img-${i}.png` } }))).length, 100);
  assert.throws(() => extractInvokeImages([], 0), /Invalid InvokeAI image output limit/);
  const cyclic: any = { type: 'container' }; cyclic.self = cyclic;
  assert.deepEqual(extractInvokeImages(cyclic), []);
  const wide: any = {};
  for (let i = 0; i < 20001; i++) wide[`n${i}`] = {};
  wide.last = { type: 'image_output', image: { image_name: 'too-late.png' } };
  assert.deepEqual(extractInvokeImages(wide), [], 'traversal must stop at its global visit budget');
});


test('ComfyUI workflow prompt injection validates shape, bounds, and does not mutate input', () => {
  const original = { '6': { class_type: 'CLIPTextEncode', inputs: { text: 'old', clip: ['1', 0] } }, '1': { class_type: 'CheckpointLoaderSimple', inputs: {} } };
  const updated = applyComfyPrompt(original, '6', 'text', 'new prompt');
  assert.equal(updated['6'].inputs.text, 'new prompt');
  assert.equal(original['6'].inputs.text, 'old');
  assert.throws(() => applyComfyPrompt([], '6', 'text', 'x'), /workflow JSON object/);
  assert.throws(() => applyComfyPrompt({ '6': { inputs: {} } }, '6', 'text', 'x'), /does not contain input/);
  assert.throws(() => applyComfyPrompt({ '6': { inputs: { text: '' } } }, '__proto__', 'text', 'x'), /text-encoder node/);
  assert.throws(() => applyComfyPrompt({ '6': { inputs: { text: '' } } }, '6', 'text', ' '), /Prompt is required/);
  assert.throws(() => applyComfyPrompt({ '6': { inputs: { text: '' } } }, '6', 'text', 'x'.repeat(8001)), /8,000 characters/);
});

test('ComfyUI output extraction deduplicates and enforces a strict output ceiling', () => {
  const files = Array.from({ length: 250 }, (_, i) => ({ filename: `image-${i}.png`, subfolder: '', type: 'output' }));
  const history = { p: { outputs: { '1': { images: [...files, files[0], { filename: 'bad\\name.png' }, { filename: 'line\\nfeed.png' }] } } } };
  assert.equal(extractComfyOutputs(history, 'p').length, 100);
  assert.equal(extractComfyOutputs(history, 'p', 10).length, 10);
  assert.throws(() => extractComfyOutputs(history, 'p', 0), /Invalid ComfyUI output limit/);
});

test('ComfyUI status messages are bounded and truncated without invalid JSON parsing', () => {
  const messages = Array.from({ length: 150 }, (_, i) => ['progress', { text: 'x'.repeat(5000), i }]);
  const safe = summarizeComfyMessages(messages);
  assert.equal(safe.length, 100);
  assert.ok(String((safe[0] as any)[1]).length <= 4001);
  assert.throws(() => summarizeComfyMessages([], 0), /Invalid ComfyUI message limit/);
});


test('ComfyUI media MIME allowlist rejects SVG and safely infers known octet-stream formats', () => {
  assert.equal(resolveSafeComfyMediaType('image/svg+xml', 'unsafe.svg'), null);
  assert.equal(resolveSafeComfyMediaType('text/html', 'payload.mp4'), null);
  assert.equal(resolveSafeComfyMediaType('application/octet-stream', 'clip.mp4'), 'video/mp4');
  assert.equal(resolveSafeComfyMediaType('application/octet-stream', 'unknown.bin'), null);
  assert.equal(resolveSafeComfyMediaType(' IMAGE/PNG; charset=binary ', 'image.png'), 'image/png');
});

test('inline media filenames are ASCII-safe and bounded', () => {
  assert.equal(sanitizeInlineMediaFilename('clip\"\r\n.mp4'), 'clip___.mp4');
  assert.equal(sanitizeInlineMediaFilename('../../unsafe.svg'), '__.._unsafe.svg');
  assert.equal(sanitizeInlineMediaFilename(''), 'generated-media');
  assert.equal(sanitizeInlineMediaFilename('a'.repeat(250)).length, 180);
});


test('client disconnect abort controller cancels unfinished responses but not normal completion', () => {
  const disconnected = Object.assign(new EventEmitter(), { writableEnded: false });
  const disconnectedController = createClientDisconnectAbortController(disconnected);
  disconnected.emit('close');
  assert.equal(disconnectedController.signal.aborted, true);

  const completed = Object.assign(new EventEmitter(), { writableEnded: true });
  const completedController = createClientDisconnectAbortController(completed);
  completed.emit('close');
  assert.equal(completedController.signal.aborted, false);
});
