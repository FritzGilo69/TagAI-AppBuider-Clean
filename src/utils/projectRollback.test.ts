import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreProjectAfterMutation } from './projectRollback.ts';

test('project rollback sends the exact checkpoint identity and returns restore confirmation', async () => {
  let requestedUrl = '';
  let requestedBody: any;
  const payload = await restoreProjectAfterMutation(async (input, init) => {
    requestedUrl = String(input);
    requestedBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ success: true, filesRestored: 4, filesRemoved: 2 }), { status: 200 });
  }, 'checkpoint/a', '/projects/demo', 'project-1');
  assert.equal(requestedUrl, '/api/projects/checkpoints/checkpoint%2Fa/restore');
  assert.deepEqual(requestedBody, { projectPath: '/projects/demo', projectId: 'project-1' });
  assert.equal(payload.filesRestored, 4);
  assert.equal(payload.filesRemoved, 2);
});

test('project rollback surfaces a failed restore instead of claiming recovery', async () => {
  await assert.rejects(
    () => restoreProjectAfterMutation(async () => new Response(JSON.stringify({ success: false, error: 'snapshot hash mismatch' }), { status: 409 }), 'checkpoint-1', '/projects/demo', 'project-1'),
    /snapshot hash mismatch/,
  );
});


test('project rollback rejects HTTP 200 when the server does not confirm success', async () => {
  await assert.rejects(
    () => restoreProjectAfterMutation(async () => new Response(JSON.stringify({ message: 'restore skipped' }), { status: 200 }), 'checkpoint-1', '/projects/demo', 'project-1'),
    /Checkpoint restore failed/,
  );
});
