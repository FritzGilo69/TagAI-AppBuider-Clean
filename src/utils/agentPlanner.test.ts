import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentPlanResponse } from './agentPlanner.ts';

test('agent planner parses a valid JSON plan and bounds its steps', () => {
  const parsed = parseAgentPlanResponse(JSON.stringify({
    summary: 'Create the feature safely.',
    steps: Array.from({ length: 10 }, (_, index) => ({
      title: `Step ${index + 1}`,
      description: 'Implement a small change.',
      verification: 'Run the relevant test.',
    })),
  }));
  assert.equal(parsed.kind, 'plan');
  if (parsed.kind === 'plan') {
    assert.equal(parsed.steps.length, 8);
    assert.equal(parsed.steps[0].verification, 'Run the relevant test.');
  }
});

test('agent planner accepts fenced JSON but never trusts missing verification', () => {
  const parsed = parseAgentPlanResponse('```json\n{"steps":[{"title":"Read files","description":"Inspect relevant source.","verification":"Confirm paths exist."}]}\n```');
  assert.equal(parsed.kind, 'plan');
  assert.throws(() => parseAgentPlanResponse('{"steps":[{"title":"No verification"}]}'), /verification/i);
});

test('agent planner returns clarification requests without fabricated steps', () => {
  const parsed = parseAgentPlanResponse(JSON.stringify({
    needsClarification: true,
    clarifyingQuestions: ['Which database should be used?'],
    steps: [{ title: 'Invented step', verification: 'No execution' }],
  }));
  assert.equal(parsed.kind, 'clarification');
  if (parsed.kind === 'clarification') {
    assert.deepEqual(parsed.questions, ['Which database should be used?']);
  }
});

test('agent planner rejects malformed, oversized, empty and duplicate plans', () => {
  assert.throws(() => parseAgentPlanResponse(''), /empty/i);
  assert.throws(() => parseAgentPlanResponse('not json'), /valid plan JSON/i);
  assert.throws(() => parseAgentPlanResponse('x'.repeat(16_001)), /16 KB/i);
  const parsed = parseAgentPlanResponse(JSON.stringify({ steps: [
    { title: 'Inspect source', verification: 'Confirm source is read.' },
    { title: 'Inspect source', verification: 'Confirm source is read.' },
  ] }));
  assert.equal(parsed.kind, 'plan');
  if (parsed.kind === 'plan') assert.equal(parsed.steps.length, 1);
});
