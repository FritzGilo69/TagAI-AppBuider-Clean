import test from 'node:test';
import assert from 'node:assert/strict';
import { createActiveOperationTracker } from './activeOperationTracker.ts';

test('overlapping operations keep the active state until the last operation finishes', () => {
  const states: boolean[] = [];
  const tracker = createActiveOperationTracker((active) => states.push(active));
  const finishFirst = tracker.start();
  const finishSecond = tracker.start();
  assert.equal(tracker.count, 2);
  assert.equal(finishFirst(), 1);
  assert.equal(tracker.count, 1);
  assert.equal(finishSecond(), 0);
  assert.equal(tracker.count, 0);
  assert.deepEqual(states, [true, true, true, false]);
});

test('finishing the same operation twice is idempotent', () => {
  const states: boolean[] = [];
  const tracker = createActiveOperationTracker((active) => states.push(active));
  const finish = tracker.start();
  assert.equal(finish(), 0);
  assert.equal(finish(), 0);
  assert.equal(tracker.count, 0);
  assert.deepEqual(states, [true, false]);
});
