# Unverified Facts and Assumptions

Per Stage 1 rules, any API limits, exact provider rate bounds, or unverified environment constraints are documented here and disabled by default until verified.

| Provider / Feature | Assumption / Fact | Status | Action Taken in TagAI |
| :--- | :--- | :--- | :--- |
| OpenCode Zen | Base URL: `https://opencode.ai/zen/v1` and free model availability | Unverified | Disabled by default in provider catalog; marked for user key configuration |
| Cerebras Free Tier | 30 requests/min, free tier models | Unverified | Free-tier detection rule defaults to unknown until live health probe succeeds |
| Groq Rate Limits | Varies per model (e.g. 30 RPM / 14,400 RPD for llama-3.1-8b-instant) | Unverified | Reads `x-ratelimit-*` headers when present, otherwise relies on conservative local counter |
| Cloudflare Workers AI | 10,000 neurons/day free tier | Unverified | Flagged as unverified; requires Cloudflare Account ID & API Token |
| Google Drive / OneDrive Sync | OAuth scopes and client-side web redirect compatibility in iframe | Unverified | Cloud sync chip hidden until Stage 15 |
| Windows 11 `nvidia-smi` JSON output | VRAM reporting variations across driver updates | Unverified | Server parser handles both CSV and XML/JSON outputs with graceful fallback |


## v1.5.0 implementation status

- Cloud storage integrations (Google Drive, OneDrive, Gmail, TagAI Cloud) are not implemented. The UI must not describe local metadata snapshots as backups. Cloud API endpoints now return HTTP 501 for upload/import and explicitly state that no file transfer occurred.
- Local project inventory is not a cloud backup. Real sync requires provider OAuth, byte transfer, authenticated storage, SHA-256 verification, and restore tests.
- FreeLLM adapter calls now have a bounded 120-second timeout. The current chat adapter still buffers SSE into the existing workspace JSON response; token-by-token UI streaming is not implemented.
- Symlink traversal outside an opened project is rejected by the write-root guard.

- GitHub-hosted Ubuntu CI currently installs bubblewrap but denies creation of the required user/network namespaces (`Resource temporarily unavailable`). The real-runtime integration test probes this capability and explicitly skips when the host blocks it; a skip is not a successful isolation verification. A self-hosted Linux runner that permits unprivileged user namespaces is still required for end-to-end isolation evidence.
- `server/isolatedExecution.ts` contains an experimental Linux bubblewrap runner foundation with sanitized snapshots and resource limits. It is not connected to the agent/API execution path, has not been verified on a real bubblewrap host, and does not provide Windows isolation. Do not enable automated project execution until runtime integration and adversarial boundary tests pass.
- Agent automated checks (`run_check`) are intentionally disabled: invoking project test files, build tools, or configuration without an OS-level sandbox can execute project-controlled code with TagAI's privileges. Manual verification in a trusted terminal is required until an isolated runner is implemented and tested.
- Chat-requested diagnostics no longer launch project scripts or entry points on the TagAI host; they report that runtime execution was skipped and retain static source inspection.
- Preview is fail-closed for projects requiring their own npm scripts, Electron, Python, .NET, Java, Go, Rust, batch files, or native executables. These modes return `ISOLATED_RUNTIME_UNAVAILABLE` instead of launching on the TagAI host. Static previews and the bundled config-free Vite path for generated web projects remain available; neither is an OS sandbox.
