import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTransfersToLocalOnly } from './syncState.ts';

test('sync migration converts legacy success/cache/failure states to local-only', () => {
  const migrated = normalizeTransfersToLocalOnly([
    { id: 'project-a', name: 'App.tsx', path: 'src/App.tsx', status: 'up-to-date', hash: 'sha256:fake', lastSynced: 'Just now' },
    { id: 'project-b', name: 'README.md', path: 'README.md', status: 'failed', error: 'Old prototype error', progress: 60 },
  ]);
  assert.equal(migrated.length, 2);
  assert.equal(migrated[0].status, 'local-only');
  assert.equal(migrated[0].lastSynced, 'Never synced');
  assert.equal(migrated[0].hash, undefined);
  assert.equal(migrated[1].status, 'local-only');
  assert.equal(migrated[1].error, undefined);
  assert.equal(migrated[1].progress, undefined);
});

test('sync migration removes hard-coded prototype sample transfers', () => {
  const migrated = normalizeTransfersToLocalOnly([
    { id: 't-1', name: 'Sample file', path: '/sample', status: 'up-to-date' },
    { id: 'real-1', name: 'Actual local file', path: 'src/App.tsx', status: 'changed' },
  ]);
  assert.deepEqual(migrated.map((transfer) => transfer.id), ['real-1']);
  assert.equal(migrated[0].status, 'local-only');
});

test('sync migration safely handles invalid or empty persisted data', () => {
  assert.deepEqual(normalizeTransfersToLocalOnly(null), []);
  assert.deepEqual(normalizeTransfersToLocalOnly({}), []);
  assert.deepEqual(normalizeTransfersToLocalOnly([]), []);
});
