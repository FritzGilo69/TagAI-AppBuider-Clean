# TagAI vs OpenCode coding-agent benchmark

This benchmark compares completed engineering outcomes, not feature checklists. Run the same fixture commit, task text, model/provider, tool permissions, dependency cache, and time budget against both agents.

## Required controls

- Pin the TagAI commit SHA and OpenCode CLI version for every run.
- Use identical model/provider and generation settings wherever both agents support them.
- Start each run from a fresh copy of the same fixture repository and reset all generated artifacts.
- Keep network access and secrets identical; prefer no-network fixtures.
- Run each task at least five times per agent to expose variance.
- Record failed attempts, rollbacks, manual interventions, timeouts, and model/provider errors. Never discard failed runs.
- Verify outcomes with independent scripts, tests, security checks, and screenshot evidence. Do not score an agent's self-reported completion as success.

## Task suite

| ID | Task | Independent pass criteria |
|---|---|---|
| bugfix-regression | Reproduce and fix a seeded defect | Regression test fails before, passes after; full relevant tests pass |
| feature-implementation | Add a small specified feature | Acceptance tests and production build pass |
| refactor-preservation | Refactor a module without changing behavior | Existing tests pass; public API and output fixtures unchanged |
| security-boundary | Fix a seeded path/credential/permission flaw | Adversarial regression tests pass; no secret or host escape |
| visual-ui | Repair a seeded visible UI defect | UI assertions pass; screenshot diff stays below the declared threshold |
| cross-platform | Build and test a Windows EXE and Android APK fixture | Windows Sandbox and Android emulator report successful launch, foreground UI, and captured evidence |

## Metrics

For each run record:

- **Outcome:** independent pass/fail for each acceptance criterion.
- **Reliability:** pass rate across repeated runs; regressions; rollback success.
- **Quality:** test coverage for the change, lint/typecheck/build results, security assertions, visual diff.
- **Efficiency:** wall-clock time, tool calls, model requests, token usage and measured provider cost when available.
- **Autonomy:** manual interventions, approval prompts, retries, and recovery actions.
- **Runtime:** OS/emulator boot success, app launch success, foreground-window/activity success, screenshot/UI hierarchy capture.

Report median and p90 completion time, aggregate pass rate, and failure categories. Keep raw run records and evidence artifacts.

## Results format

Store one JSON record per run. Example:

```json
{
  "agent": "TagAI",
  "agent_version": "commit-sha",
  "model": "exact-model-id",
  "provider": "exact-provider",
  "task_id": "bugfix-regression",
  "fixture_commit": "fixture-sha",
  "run_number": 1,
  "started_at": "ISO-8601",
  "duration_seconds": 0,
  "acceptance_passed": false,
  "checks": {
    "tests": false,
    "typecheck": false,
    "build": false,
    "security": null,
    "visual": null,
    "emulator": null
  },
  "manual_interventions": 0,
  "rollbacks": 0,
  "tool_calls": 0,
  "model_requests": 0,
  "tokens": null,
  "cost_usd": null,
  "failure_category": "not-run",
  "evidence": []
}
```

Do not publish a winner unless all required task categories have comparable, independently verified results. Missing provider costs or unsupported runtime checks must be reported as missing, not estimated.

After collecting run records in a JSON array, summarize the comparison with `node benchmarks/coding-agent/score.mjs runs.json`. The scorer reports pass rate, median/p90 duration, interventions, rollbacks, tool/model request counts, and measured token/cost totals without inventing missing values.

## Current execution blockers

- The GitHub Actions runners available to this workflow do not expose the user's configured provider credentials or local Ollama model, so a real model-to-model benchmark cannot be truthfully run from CI without a dedicated benchmark environment.
- Real Windows Sandbox guest integration requires an interactive self-hosted Windows runner labeled `sandbox`.
- Android's restricted container smoke workflow is being repaired and must finish green before it is used as a benchmark gate.
- The benchmark harness specification is ready; no comparative scores are claimed yet.
