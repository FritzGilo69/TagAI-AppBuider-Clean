import fs from 'node:fs';

export function summarizeBenchmark(records) {
  if (!Array.isArray(records) || records.length === 0) throw new Error('Benchmark input must be a non-empty array of run records.');
  const agents = [...new Set(records.map((record) => record.agent).filter(Boolean))].sort();
  const percentile = (values, fraction) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
  };
  return agents.map((agent) => {
    const runs = records.filter((record) => record.agent === agent);
    const durations = runs.map((record) => Number(record.duration_seconds)).filter((value) => Number.isFinite(value) && value >= 0);
    const passed = runs.filter((record) => record.acceptance_passed === true).length;
    const failures = {};
    for (const run of runs) {
      if (run.acceptance_passed !== true) {
        const category = run.failure_category || 'unspecified';
        failures[category] = (failures[category] || 0) + 1;
      }
    }
    const tokenValues = runs.map((record) => Number(record.tokens)).filter((value) => Number.isFinite(value) && value >= 0);
    const costValues = runs.map((record) => Number(record.cost_usd)).filter((value) => Number.isFinite(value) && value >= 0);
    return {
      agent,
      runs: runs.length,
      acceptance_pass_rate: passed / runs.length,
      median_duration_seconds: percentile(durations, 0.5),
      p90_duration_seconds: percentile(durations, 0.9),
      manual_interventions: runs.reduce((sum, run) => sum + (Number(run.manual_interventions) || 0), 0),
      rollbacks: runs.reduce((sum, run) => sum + (Number(run.rollbacks) || 0), 0),
      total_tool_calls: runs.reduce((sum, run) => sum + (Number(run.tool_calls) || 0), 0),
      total_model_requests: runs.reduce((sum, run) => sum + (Number(run.model_requests) || 0), 0),
      total_tokens: tokenValues.length ? tokenValues.reduce((sum, value) => sum + value, 0) : null,
      total_cost_usd: costValues.length ? Number(costValues.reduce((sum, value) => sum + value, 0).toFixed(6)) : null,
      failure_categories: failures,
    };
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const inputPath = process.argv[2];
  if (!inputPath) {
    process.stderr.write('Usage: node benchmarks/coding-agent/score.mjs <runs.json>\n');
    process.exitCode = 2;
  } else {
    const records = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    process.stdout.write(JSON.stringify(summarizeBenchmark(records), null, 2) + '\n');
  }
}
