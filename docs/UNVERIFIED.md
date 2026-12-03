# Unverified Facts and Assumptions

Per Stage 1 rules, any API limits, exact provider rate bounds, or unverified environment constraints are documented here and disabled by default until verified.

| Provider / Feature | Assumption / Fact | Status | Action Taken in TagAI |
| :--- | :--- | :--- | :--- |
| OpenCode Zen | Base URL: `https://opencode.ai/zen/v1` and free model availability | Unverified | Disabled by default in provider catalog; marked for user key configuration |
| Cerebras Free Tier | 30 requests/min, free tier models | Unverified | Free-tier detection rule defaults to unknown until live health probe succeeds |
| Groq Rate Limits | Varies per model (e.g. 30 RPM / 14,400 RPD for llama-3.1-8b-instant) | Unverified | Reads `x-ratelimit-*` headers when present, otherwise relies on conservative local counter |
| Cloudflare Workers AI | 10,000 neurons/day free tier | Unverified | Flagged as unverified; requires Cloudflare Account ID & API Token |
| Google Drive / OneDrive Sync | OAuth scopes and client-side web redirect compatibility in iframe | Unverified | Cloud sync chip hidden until Stage 15 |

## Runtime isolation verification

- The latest GitHub Actions run for commit `a4957158da4308206993a0fe3a2fb20c39b15d72` completed successfully on Ubuntu 24.04. The real bubblewrap boundary and timeout integration test step passed, along with production browser smoke tests and the production dependency advisory audit. The Windows job passed typecheck, lint, all tests, production build, and Windows launcher packaging; Linux-only sandbox integration steps are not run on Windows.
- `server/isolatedExecution.ts` provides an experimental Linux bubblewrap runner with sanitized project and dependency snapshots, network and namespace isolation, read-only dependencies/runtime, process/resource limits, bounded output, and timeout supervision. It is not connected to the agent/API execution path. Passing CI integration tests is useful evidence, but adversarial race, aggregate disk quota, and production workload testing remain incomplete.
- Automated project execution through agent `run_check` remains disabled. Do not connect the runner to agent or preview paths until adversarial boundary tests, aggregate storage limits, cleanup guarantees, and operational monitoring are complete.
- Chat-requested diagnostics do not launch project scripts or entry points on the TagAI host; they report that runtime execution was skipped and retain static source inspection.
- Preview is fail-closed for projects requiring their own npm scripts, Electron, Python, .NET, Java, Go, Rust, batch files, or native executables. These modes return `ISOLATED_RUNTIME_UNAVAILABLE` instead of launching on the TagAI host. Static previews and the bundled config-free Vite path for generated web projects remain available; neither is an OS sandbox.

## Windows Sandbox

- `server/windowsSandboxConfig.ts` generates a restrictive Windows Sandbox configuration: networking, clipboard, printer, audio, video, and vGPU integration are disabled; Protected Client is enabled; memory is bounded; only a disposable writable workspace and optional read-only dependency/runtime/runner snapshots are mapped.
- This is configuration generation only. No Windows guest launcher, guest-side command protocol, exit-status handoff, process-tree timeout supervisor, output collection, cleanup verification, or aggregate storage quota is implemented. Windows project execution remains unavailable and must fail closed. Never map the user's original project directory.
- Windows Sandbox availability depends on supported Windows editions, enabled virtualization/features, and host policy. A Windows launcher build passing CI does not establish that Windows Sandbox is available or that guest isolation works.
