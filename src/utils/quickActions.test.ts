import assert from 'node:assert/strict';
import test from 'node:test';
import { getContextualQuickActions } from './quickActions.ts';

test('quick actions prefer the closest topic in every workspace', () => {
  const actions = getContextualQuickActions('project', 'make the mobile layout responsive', {
    enabled: true,
    mode: 'related',
    count: 2,
    showOnEmptyWorkspace: true,
  });

  assert.equal(actions.length, 2);
  assert.equal(actions[0].label, 'Make the layout responsive');
});

test('random-related rotation stays inside matching topics before fallbacks', () => {
  const actions = getContextualQuickActions('music', 'add a cinematic sound transition', {
    enabled: true,
    mode: 'random-related',
    count: 2,
    showOnEmptyWorkspace: true,
  }, 'stable-seed');

  assert.equal(actions.length, 2);
  assert.ok(actions.every((action) => ['Suggest sound design', 'Make it more cinematic'].includes(action.label)));
});

test('disabled quick actions return no suggestions', () => {
  assert.deepEqual(
    getContextualQuickActions('chat', 'explain this', {
      enabled: false,
      mode: 'random-related',
      count: 4,
      showOnEmptyWorkspace: true,
    }),
    []
  );
});
