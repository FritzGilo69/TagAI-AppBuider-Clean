import test from 'node:test';
import assert from 'node:assert/strict';
import { saveProjectScaffold } from './projectSaveGate.ts';

test('project scaffold gate returns only after a successful disk save', async () => {
  const calls: string[] = [];
  const payload = await saveProjectScaffold(async (input) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ success: true, savedPath: '/projects/demo', registryUpdated: true }), { status: 200 });
  }, '/api/projects/save', { method: 'POST' });
  assert.deepEqual(calls, ['/api/projects/save']);
  assert.equal(payload.savedPath, '/projects/demo');
});

test('project scaffold gate rejects HTTP failures and API success=false payloads', async () => {
  await assert.rejects(
    () => saveProjectScaffold(async () => new Response(JSON.stringify({ success: false, message: 'disk full' }), { status: 500 }), '/api/projects/save', { method: 'POST' }),
    /disk full/,
  );
  await assert.rejects(
    () => saveProjectScaffold(async () => new Response(JSON.stringify({ success: false, error: 'permission denied' }), { status: 200 }), '/api/projects/save', { method: 'POST' }),
    /permission denied/,
  );
});

test('project scaffold gate rejects non-JSON and unsuccessful responses instead of swallowing them', async () => {
  await assert.rejects(
    () => saveProjectScaffold(async () => new Response('not json', { status: 502 }), '/api/projects/save', { method: 'POST' }),
    /HTTP 502/,
  );
});

test('model follow-up cannot start while the initial scaffold write is still pending', async () => {
  let releaseSave!: (response: Response) => void;
  const pendingResponse = new Promise<Response>((resolve) => { releaseSave = resolve; });
  const order: string[] = [];
  const save = saveProjectScaffold(async () => pendingResponse, '/api/projects/save', { method: 'POST' });
  const followUp = save.then(() => { order.push('model-follow-up'); });
  await Promise.resolve();
  assert.deepEqual(order, [], 'model generation must remain blocked while disk save is unresolved');
  releaseSave(new Response(JSON.stringify({ success: true }), { status: 200 }));
  await followUp;
  assert.deepEqual(order, ['model-follow-up']);
});
