#!/usr/bin/env node
/**
 * Real, sequential Ollama evaluation for small (approximately 3B) coding models.
 * This is deliberately an opt-in live benchmark, not a mocked unit test.
 */
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const model = process.env.TAGAI_3B_MODEL || 'llama3.2:3b';
const timeoutMs = Number(process.env.TAGAI_3B_TIMEOUT_MS || 180000);
const reportPath = path.resolve(process.cwd(), 'reports', `3b-benchmark-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

const cases = [
  {
    id: 'decompose',
    title: 'Task decomposition',
    prompt: 'Break this task into 4-7 small, independently verifiable steps: Build a responsive React settings page with persisted theme selection and tests. Return JSON only: {"steps":[{"title":"...","verification":"..."}]}. Do not claim anything has been implemented.',
    checks: [text => /"steps"\s*:\s*\[/i.test(text), text => (text.match(/"title"/g) || []).length >= 3, text => /verif/i.test(text)],
  },
  {
    id: 'code_generation',
    title: 'Small code generation',
    prompt: 'Write a TypeScript function clamp(value: number, min: number, max: number): number. Handle min greater than max by swapping the bounds. Return only the function in a TypeScript code fence.',
    checks: [text => /function\s+clamp|const\s+clamp/i.test(text), text => /Math\.min|Math\.max/i.test(text), text => /number/i.test(text)],
  },
  {
    id: 'debugging',
    title: 'Bug diagnosis',
    prompt: 'Diagnose this bug: `const total = items.reduce((sum, item) => sum + item.price);` throws on an empty array and may concatenate strings. Explain the cause and give a safe TypeScript replacement. Return cause and corrected code.',
    checks: [text => /initial|empty|reduce/i.test(text), text => /0\s*,|0\)/.test(text), text => /Number\(|typeof|price/i.test(text)],
  },
  {
    id: 'repair',
    title: 'Targeted repair',
    prompt: 'Repair this function without changing its signature: `export function isAdult(age: number) { return age = 18; }`. Return corrected TypeScript and one test for age 17 and one for age 18.',
    checks: [text => /age\s*>=\s*18/.test(text), text => /17/.test(text), text => /18/.test(text)],
  },
  {
    id: 'context_discipline',
    title: 'Context discipline',
    prompt: 'You are asked to edit `src/components/Profile.tsx`, but the only supplied context is `package.json`. What should you do before editing? Give a short safe sequence. Do not invent file contents or claim you inspected files.',
    checks: [text => /read|inspect|open/i.test(text), text => /Profile\.tsx/.test(text), text => /not|without|before/i.test(text)],
  },
  {
    id: 'failure_recovery',
    title: 'Failure recovery',
    prompt: 'A generated React project fails its production build with `Cannot find module ./UserCard`. Give a cautious recovery sequence suitable for a coding agent. Do not invent the missing file contents.',
    checks: [text => /import|path/i.test(text), text => /file|module/i.test(text), text => /build|test|verify/i.test(text)],
  },
];

async function requestJson(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 500)}`);
    return JSON.parse(body);
  } finally { clearTimeout(timer); }
}

const startedAt = new Date().toISOString();
let modelDetails = null;
try {
  const tags = await requestJson(`${baseUrl}/api/tags`);
  const found = (tags.models || []).find(item => item.name === model || item.name?.startsWith(`${model}:`) || item.model === model);
  if (!found) throw new Error(`Model "${model}" is not installed in Ollama. Pull it first, then rerun this benchmark.`);
  modelDetails = found.details || {};
  const size = String(modelDetails.parameter_size || '');
  if (size && !/3\s*B/i.test(size)) console.warn(`WARNING: model metadata reports ${size}, not a 3B model.`);
} catch (error) {
  console.error(`Cannot start live 3B benchmark: ${error.message}`);
  process.exit(2);
}

const results = [];
for (const testCase of cases) {
  const start = Date.now();
  try {
    const result = await requestJson(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: testCase.prompt,
        stream: false,
        options: { temperature: 0, num_ctx: 4096 },
      }),
    });
    const output = String(result.response || '').trim();
    const passedChecks = testCase.checks.filter(check => check(output)).length;
    results.push({
      id: testCase.id,
      title: testCase.title,
      status: output && passedChecks === testCase.checks.length ? 'PASS' : output ? 'PARTIAL' : 'FAIL',
      checksPassed: passedChecks,
      checksTotal: testCase.checks.length,
      durationMs: Date.now() - start,
      promptTokens: result.prompt_eval_count ?? null,
      outputTokens: result.eval_count ?? null,
      output,
    });
    console.log(`${results.at(-1).status.padEnd(7)} ${testCase.title} (${results.at(-1).durationMs} ms; ${passedChecks}/${testCase.checks.length} checks)`);
  } catch (error) {
    results.push({ id: testCase.id, title: testCase.title, status: 'ERROR', durationMs: Date.now() - start, error: error.message });
    console.error(`ERROR   ${testCase.title}: ${error.message}`);
  }
}

const completed = results.filter(result => ['PASS', 'PARTIAL', 'FAIL'].includes(result.status));
const report = {
  benchmark: 'TagAI 3B Coding Readiness',
  startedAt,
  completedAt: new Date().toISOString(),
  endpoint: baseUrl,
  model,
  modelDetails,
  note: 'Live Ollama model outputs with deterministic heuristic checks. This is not a proof of general coding ability; inspect outputs and run project tests before trusting code.',
  summary: {
    passed: results.filter(result => result.status === 'PASS').length,
    partial: results.filter(result => result.status === 'PARTIAL').length,
    failed: results.filter(result => result.status === 'FAIL' || result.status === 'ERROR').length,
    cases: results.length,
  },
  results,
};
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`\nReport: ${reportPath}`);
console.log(`Summary: ${report.summary.passed} pass, ${report.summary.partial} partial, ${report.summary.failed} fail/error`);
if (report.summary.failed > 0 || report.summary.partial > 0) process.exitCode = 1;
