import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeBenchmark } from './score.mjs';

test('benchmark scorer compares pass rate, median, p90, interventions and cost', () => {
  const summary = summarizeBenchmark([
    { agent: 'TagAI', acceptance_passed: true, duration_seconds: 10, manual_interventions: 0, rollbacks: 0, tool_calls: 4, model_requests: 2, tokens: 100, cost_usd: 0.01 },
    { agent: 'TagAI', acceptance_passed: false, duration_seconds: 30, manual_interventions: 2, rollbacks: 1, tool_calls: 8, model_requests: 4, tokens: 200, cost_usd: 0.02, failure_category: 'tests' },
    { agent: 'OpenCode', acceptance_passed: true, duration_seconds: 20, manual_interventions: 1, rollbacks: 0, tool_calls: 5, model_requests: 3, tokens: null, cost_usd: null },
  ]);
  const tagai = summary.find((item) => item.agent === 'TagAI');
  assert.equal(tagai?.acceptance_pass_rate, 0.5);
  assert.equal(tagai?.median_duration_seconds, 10);
  assert.equal(tagai?.p90_duration_seconds, 30);
  assert.equal(tagai?.manual_interventions, 2);
  assert.equal(tagai?.total_cost_usd, 0.03);
  assert.deepEqual(tagai?.failure_categories, { tests: 1 });
  const opencode = summary.find((item) => item.agent === 'OpenCode');
  assert.equal(opencode?.total_tokens, null);
  assert.equal(opencode?.total_cost_usd, null);
});

test('benchmark scorer rejects empty inputs', () => {
  assert.throws(() => summarizeBenchmark([]), /non-empty array/);
});
