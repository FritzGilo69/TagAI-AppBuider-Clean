import test from 'node:test';
import assert from 'node:assert/strict';
import { runParallelSpecialistReviews } from './agentSpecialists.ts';

test('specialist reviews run concurrently and preserve role identity', async () => {
  let active = 0;
  let peak = 0;
  const results = await runParallelSpecialistReviews('Add feature X', 'src/app.ts', async (role) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    return role + ' findings';
  });
  assert.equal(peak, 3);
  assert.deepEqual(results.map((item) => item.role), ['architect', 'implementation', 'security']);
  assert.ok(results.every((item) => item.findings.length > 0));
});

test('a failed specialist is isolated and does not discard other reviews', async () => {
  const results = await runParallelSpecialistReviews('Fix bug', 'server.ts', async (role) => {
    if (role === 'security') throw new Error('provider unavailable');
    return role + ' review';
  });
  assert.equal(results.length, 3);
  assert.ok(results.find((item) => item.role === 'security')?.error);
  assert.ok(results.find((item) => item.role === 'architect')?.findings);
  assert.ok(results.find((item) => item.role === 'implementation')?.findings);
});
