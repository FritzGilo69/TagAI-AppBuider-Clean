# TagAI AppBuilder 1.27.0 — Implementation Progress

**Status: implementation in progress; not a release certification.** The source is based on the v1.26.0 archive. The original archive is preserved separately from this working tree.

## Implemented in this pass

### Filesystem and preview hardening
- Added a project-relative target resolver that rejects traversal, absolute/network paths, Windows alternate data streams/invalid segments, sensitive `.env*` and `.git` targets, and symlink/junction components.
- Applied final-target validation to project file writes, script execution, and static preview file serving.
- Replaced silent `..` stripping in file-write normalization with rejection.
- Fixed project-folder prefix handling so a matching directory name in the middle of a valid path is preserved; only a duplicate leading project-folder prefix is removed.
- Changed project file writes to use a reusable transaction helper: it validates every target first, stages files, backs up originals, detects concurrent target changes, and restores prior files if a commit step fails. It also supports transactional deletions for checkpoint restore.
- Excluded symlinks from preview staging and stopped preview setup from repairing/mutating the real project before copying.
- Constrained preview local-import resolution to the staging root and enabled Vite strict filesystem access without the broad process working-directory allowlist.

### Truthful workspace and sync reporting
- Workspace audit no longer synthesizes a cloud checksum, successful sync status, or "just now" timestamp. It now requires server-side disk verification before reporting a project healthy; a client-only inventory is never counted as verified files.
- A read-only audit no longer reports manifests or Windows packaging files as fixed when it did not create them.
- Missing dependency configuration is counted as a real audit gap.
- Cloud-sync requests now report unavailable instead of claiming a successful upload. Cloud-sync controls are disabled or explicitly marked as preferences; no phantom upload, retry, account authentication, or quota is presented as active.
- Removed hard-coded account identity fallbacks and fake cloud-volume entries from runtime drive discovery.
- Stale saved transfer success/cache states are migrated to local-only; local inventory records no longer claim a computed hash or guessed file size.
- Added disk-backed checkpoints with per-file SHA-256 integrity, a 24-snapshot retention cap, explicit exclusions for credentials/dependencies/build outputs, exact tracked-source restore, and physical fork creation. Restore removes later-added tracked files while preserving excluded folders and secrets. Legacy localStorage-only checkpoints remain clearly identified as local-only and restore as an overlay.
- Added a server-side audit endpoint that checks every supplied file path against actual regular files on disk and reports missing/unsafe paths.
- Empty transfer lists no longer display "all files are up to date".

### 3B readiness
- Replaced the Agent page's canned mission output and fake step-approval completion with a real model-backed structured planner. It requires an available local 3B text model, validates bounded JSON plans, supports clarification questions, and never marks planned steps complete. **It is currently plan-only; server-enforced tool execution is still pending.**
- Added parser tests for malformed/oversized plans, duplicate steps, required verification, and clarification responses.
- The main Ollama server preflight now uses the shared VRAM/RAM estimator and model metadata where available. The request path passes thread count, batch size, GPU-layer override, context, flash attention, mmap, NUMA, seed, and cloud-fallback preference. Other provider adapters and remaining hardware UI settings still need full integration and live verification.
- Added `npm run benchmark:3b`, an opt-in live Ollama evaluation covering decomposition, code generation, debugging, targeted repair, context discipline, and failure recovery.
- Added `docs/3B_MODEL_READINESS.md` with setup and score interpretation.

## Verification performed in this environment

- `node --experimental-strip-types --check server.ts`: passed.
- `node --check` for all `scripts/*.js`, `scripts/*.mjs`, and `native/*.cjs`: passed.
- Combined targeted tests: **108 passed, 0 failed** across filesystem paths, transactional project writes/rollback, disk checkpoint create/restore/fork/integrity, source-contract checks, workspace behavior, hardware estimation, sync-state migration, and 3B planner parsing.
- `npm run benchmark:3b` was attempted and failed with `fetch failed` because no Ollama endpoint was reachable; no live 3B model result is claimed.
- `npm run verify` was attempted; TypeScript stopped immediately because `vite/client` type definitions are unavailable. `npm ci --offline` also failed because required packages are not cached. The full lint/test/build pipeline therefore remains blocked, not passed.
- Focused TypeScript semantic checks for server path/project-file/checkpoint helpers and hardware, planner, sync, workspace, project-language, and reasoning utilities passed. UI files were syntax-checked, but cannot receive a full dependency-backed typecheck here.

## Still not verified / remaining work

- Full dependency installation, complete application semantic typecheck, lint, full package test suite, production build, Express HTTP integration, and browser preview smoke tests. The targeted tests include real temporary-filesystem simulations and source-contract checks, not full HTTP/browser execution.
- Race-free filesystem mutation under concurrent hostile local filesystem changes; the path resolver narrows the check/use window but portable Node path-based operations cannot provide a universal directory-handle transaction guarantee. Preview still has virtual stubs for unresolved local imports and needs a strict no-stub verification mode.
- Checkpoint restore/fork is implemented for tracked source files; full backup of excluded dependency/build/credential folders is intentionally not performed.
- Complete hardware-setting integration across every provider and live verification of the estimator on the target Legion. The main Ollama route now uses the shared estimator, but other provider adapters remain separate.
- Provider-independent streaming, per-task cancellation, and real agent tool execution with server-enforced Ask/Plan/Auto permissions. The Agent page currently generates plans only.
- Real benchmark and compare UI, plus language compiler/typecheck integration.
- Actual Ollama model inference on the user's Legion, including 3B stress runs and GPU/CPU memory measurements.
- Windows x64 packaging, launcher, and installed-package tests.

Do not treat this progress report as proof that the remaining items passed. Keep the v1.27.0 release gate open until the applicable checks are run and the remaining implementation phases are completed.

## Continued implementation — restricted agent tool foundation

### Implemented after the initial 1.27.0 package
- Added `server/agentTools.ts` as a centralized, server-side allowlist for `list_files`, `read_file`, `search_text`, `write_file`, and `run_check`.
- Every tool requires an already-registered TagAI project root and uses canonical project target checks for file access.
- Permission enforcement is server-side: Plan rejects all tools; Ask requires an explicit approval flag from the UI action; Auto permits only the registered bounded tools.
- File writes use the existing transactional project writer and are capped at 512 KB per agent write.
- Read/search operations are bounded by file count, extension allowlist, and file-size limits; symlink entries and dependency/build directories are skipped.
- `run_check` only accepts typecheck/lint/test/build and directly invokes known local tool entrypoints with `node`. It deliberately does not run `npm run`, because project scripts can execute arbitrary shell commands. Arbitrary shell execution remains disabled.
- Added `/api/agent/tool` and connected the Agent page to real project inspection, test, typecheck, and build actions. Plan mode remains non-executing; Ask button actions submit explicit approval; Auto runs the bounded tools.
- Added five focused tests for permission enforcement, project containment, transactional writes, sensitive paths, and command allowlisting.

### Continued-pass verification
- `node --experimental-strip-types --test server/agentTools.test.ts`: **5 passed, 0 failed**.
- Focused TypeScript semantic check for `agentTools.ts`, its tests, and filesystem transaction/path helpers: passed using globally available TypeScript and Node type declarations.
- TypeScript transpilation/syntax checks for `AgentPage.tsx`, `server.ts`, `agentTools.ts`, and its tests: passed.
- Full dependency-backed app typecheck/lint/build and browser HTTP integration remain blocked by the absent project dependencies and are not claimed as passed.

### Still not implemented
- The 3B model does not yet autonomously choose and chain these tool calls. The current UI exposes restricted real tools to the user, while the model planner remains plan-generation only. Next implementation step is a bounded model-to-tool orchestration loop with per-action approval, action/result validation, task cancellation, and execution logs.

### 3B model-to-tool execution loop
- Added a second structured-response parser for one bounded agent action at a time. Unknown tools, malformed JSON, non-string inputs, invalid paths, and unsupported verification commands are rejected before a request reaches the server.
- Auto mode can now run a maximum of eight model/tool turns using the selected local 3B model. The model receives the project inventory and each tool result before choosing its next action.
- The loop creates a disk-backed checkpoint before any tool action. If the run fails, is stopped, or exhausts its action budget, TagAI attempts to restore that checkpoint and reports rollback failure explicitly.
- After any successful file write, a later successful typecheck, test, or build check is required before the agent can declare completion. A check performed before the last write does not count.
- Model output cannot call arbitrary shell commands or install packages. Server tool calls remain project-root restricted, bounded, and independently validated. Tool execution aborts a running verification process when the client disconnects.
- Ask mode remains limited to explicit user-triggered one-shot tools; Plan mode remains read-only. Multi-step autonomous execution is currently Auto-only.

### Expanded verification
- New agent tool + action parser + implementation contract tests: **20 passed, 0 failed**.
- Full dependency-independent suite (180 tests; excluding Express/Vite integration suites and four tests that require the project's TypeScript-aware module resolver): **180 passed, 0 failed**.
- Targeted release metadata and local AI route tests: **32 passed, 0 failed** before the release metadata fixes; then the focused release metadata + local AI routes rerun: **32 passed, 0 failed**.
- Fixed pre-existing release packaging metadata gaps discovered by the suite: restored the blank-secret `.env.example`, synchronized the v1.27.0 README banner, and added matching v1.27.0 source/runtime local-generation setup guides.
- The unfiltered native Node test invocation still cannot pass in this environment: Express and Vite are not installed, and Node's built-in TS stripping does not resolve several extensionless/directory imports the way the project's `tsx` test runner does. This is an environment/runner limitation, not a claim that those suites pass. Full `npm test` under installed dependencies remains required.

### Additional hardening and current counts
- Agent file inventory now omits credential filenames and protected folders; `package.json` and local verification entrypoints are canonicalized before reading/execution to reject symlinked manifests/tools.
- Agent write requests at the HTTP route must include a checkpoint ID that is verified against the exact canonical project path. This prevents the renderer/model from using the write endpoint without a recovery snapshot.
- Auto agent loop rejects completion before any successful tool action, rejects completion immediately after a failed tool action, and requires verification after the most recent successful write.
- Stop/disconnect signals are passed to the fixed verification process so a running compiler/test/build process can be terminated when its client disconnects.
- Current focused agent/checkpoint/contract tests: **32 passed, 0 failed**.
- Current dependency-independent suite: **183 passed, 0 failed**.
- Targeted TypeScript semantic check of the agent tool service, checkpoint service, filesystem transaction/path helpers, and action parser: passed. AgentPage/server transpilation checks: passed.
- Still not live-tested: actual Ollama 3B action selection, real multi-file coding task, browser interaction, full Express endpoint authorization, and Windows process cancellation/rollback.

### Final pass context and suite accounting
- Tuned the Auto agent for small context windows: mission/plan/history are bounded, inventory is capped in the prompt, tool outputs are compacted, and `read_file` supports bounded line windows so the model can page through source instead of loading whole files.
- The agent refuses to treat lint alone as sufficient post-write verification; after the latest write, it requires a successful typecheck, test, or build result.
- Latest dependency-independent suite: **186 passed, 0 failed**. Latest focused agent/checkpoint/contract suite: **32 passed, 0 failed**.
- An unfiltered native Node run executed 201 tests: **186 passed, 15 failed/blocked**. The 15 are attributable to missing Express/Vite packages (HTTP/preview suites) and native Node type-stripping incompatibility with extensionless/directory imports in four test files. The full project `tsx` test suite still needs to be run after dependencies are installed.

- Release metadata + local AI route regression rerun after the `.env.example` and v1.27.0 setup-guide fixes: **29 passed, 0 failed**.


## Continued phase — live model comparison (2026-12-02)

### Implemented
- Replaced the Compare page's prefilled sample answers with empty state; no generated answer is presented before a real provider response.
- Compare now sends the user prompt to each selected model through the existing `/api/chat` route, using the model catalog's provider identity and the saved Ollama/direct-local settings.
- Model calls run independently in parallel; individual provider failures are shown without hiding successful answers. If all fail, the page reports that no usable answer was returned.
- Response text and fenced code are rendered from actual provider output. The former fabricated reasoning traces were removed.
- The previous fixed AI judge and fabricated rubric are removed. Judge Answers now sends the actual candidate outputs to the selected catalog model and validates that its JSON winner is one of the participating models.
- Timing is labeled as total elapsed request time, not TTFT. Throughput is displayed only when the provider supplies a completion-token count and is explicitly marked estimated; otherwise speed is unavailable.
- The judge selector is populated from the current text-model catalog rather than hardcoded model names.

### Verification and limitations
- Source edits were inspected after patching. A TypeScript compiler invocation was attempted, but the project dependencies (React, React DOM, Lucide) are not installed in this workspace; compilation therefore cannot resolve the app dependency graph. It also surfaced existing unrelated AppContext type errors in this dependency-incomplete invocation.
- Full app typecheck, lint, build, browser tests, and live provider comparison/judging remain unverified until dependencies are installed and provider endpoints are available.
- Parallel provider calls may contend for a single local Ollama server; observed latency is a comparative end-to-end request duration, not isolated model TTFT. Token throughput is approximate because it divides provider-reported completion token count by full request duration.


## Continued phase — honest live benchmark requests (2026-12-02)

### Implemented
- Removed seeded benchmark measurements, fake leaderboard rankings, and timer-based simulated progress.
- Benchmark now submits a fixed, repeatable coding prompt to each selected model using the existing `/api/chat` provider route and current local endpoint/hardware settings.
- Requests are run sequentially to avoid intentionally flooding one local Ollama endpoint with concurrent model loads. Progress reflects completed requests, not invented benchmark phases.
- Individual failures are retained as failed rows and shown in an error summary; successful provider responses are counted as request success only.
- Total request elapsed time is shown instead of claiming cold-load or TTFT measurement. Approximate throughput is shown only if the provider reports completion token count.
- Coding score, tool-calling score, cold-load time, and per-process VRAM are explicitly shown as not measured; they are not inferred from a single text response or total GPU telemetry.
- Empty leaderboard now states that there is no verified historical data; CSV export uses N/A for unavailable metrics.

### Verification and limitations
- Full React typecheck/build and browser execution remain blocked by absent node_modules.
- No live provider request was made in this environment. The new flow must be exercised against a running Ollama/cloud provider before it can be called end-to-end verified.
- The benchmark currently measures a single request per model, not a statistically stable performance benchmark. It does not measure true TTFT, cold load, tool-call correctness, coding correctness, or per-process VRAM. Those remain future measurement work.

### Latest focused verification for the continued phase
- `node --experimental-strip-types --test server/agentTools.test.ts src/utils/agentAction.test.ts server/checkpoints.test.ts server/implementation-contract.test.ts`: **32 passed, 0 failed**.
- TypeScript `transpileModule` syntax checks for `ComparePage.tsx` and `BenchmarkPage.tsx`: **passed**.
- `node --experimental-strip-types --check server.ts`: **passed**.
- These checks do not replace full project typecheck/lint/build or browser/provider integration tests.

## Continued phase — main chat cancellation propagation (2026-12-02)

### Implemented
- Replaced the single shared browser `AbortController` slot with a set of active request controllers. Each request registers and removes only its own controller, so one request completing no longer clears another request's cancellation handle.
- Stop now aborts every active main-chat request rather than only whichever request most recently overwrote the shared ref.
- The Express `/api/chat` route now observes response closure. If the browser disconnects before the response completes, it aborts the route's controller.
- All provider fetches inside the main chat route now use a cancellation-aware wrapper. Existing per-request timeout signals are combined with the browser-disconnect signal using `AbortSignal.any`, preserving timeout behavior while allowing client cancellation.
- Provider error/fallback catches stop processing when the client has disconnected, instead of continuing to try fallback providers after the user has stopped waiting.
- Added an implementation-contract test that checks the disconnect listener, signal composition, wrapped upstream calls, and disconnect guard.

### Verification and limitations
- Focused agent/checkpoint/contract/action-parser suite: **33 passed, 0 failed**.
- `node --experimental-strip-types --check server.ts`: passed.
- TypeScript `transpileModule` syntax check for `src/context/AppContext.tsx`: passed.
- No live HTTP disconnect test was possible because Express and provider endpoints are unavailable in this workspace. No true token-by-token streaming was added in this subphase: `/api/chat` still buffers provider output and returns JSON after completion. Main chat SSE streaming and incremental UI rendering remain open work.
- Full semantic app typecheck, lint, production build, browser tests, and Windows process cancellation remain unverified because dependencies and target runtime are unavailable.

## Continued phase — Ollama SSE streaming in main Chat workspace (2026-12-02)

### Implemented
- Main Chat requests now opt into SSE when using the non-project Chat workspace. Project generation/repair remains on the buffered JSON path so source validation and file-write safeguards still run before any result is committed.
- The `/api/chat` route emits `delta` events as Ollama NDJSON content chunks arrive, followed by a `done` event containing the same normalized response metadata (`text`, `thought`, `codeBlock`, `modelName`, and `provider`).
- The browser consumes SSE frames incrementally and updates a temporary assistant message as each text delta arrives. On completion it replaces that temporary entry with the normal finalized assistant message.
- Browser cancellation remains connected to the route's abort controller and upstream Ollama fetch. The candidate fallback loop now exits immediately after disconnect rather than attempting more models.
- Non-Ollama providers and local reasoning paths continue to return JSON; the client supports both response types. No claim is made that all providers stream.
- Added an implementation-contract regression test for SSE headers, delta/final events, client parser wiring, incremental message updates, and disconnect signal composition.

### Verification and limitations
- Focused agent/checkpoint/contract/action-parser suite: **34 passed, 0 failed**.
- `node --experimental-strip-types --check server.ts`: passed.
- TypeScript `transpileModule` syntax check for `src/context/AppContext.tsx`: passed.
- Full app typecheck, lint, production build, Express HTTP integration, browser UI verification, and live Ollama streaming/cancellation were not run because dependencies and a live Ollama endpoint are unavailable in this workspace.
- Streaming is currently enabled only for Ollama in the ordinary Chat workspace. Project-mode generation/repair, Gemini, Groq, OpenRouter, FreeLLM adapters, and image/video paths remain buffered. No TTFT or throughput benchmark claim is made from this implementation-contract test.

## Continued phase — shared OpenAI-compatible provider streaming (2026-12-02)

### Implemented
- Extracted a reusable `readOpenAICompatibleStream()` SSE decoder into `server/openAIStream.ts`.
- The decoder handles fragmented network chunks, UTF-8 split boundaries, LF/CRLF frame separators, `[DONE]`, provider error payloads, malformed JSON, and empty completions. It emits each text delta immediately and returns the normalized full text.
- Groq and OpenRouter now request upstream streaming for eligible ordinary Chat requests and forward deltas through the same TagAI `delta` event; completion metadata is returned through the shared `done` event.
- Project generation/repair remain buffered, preserving the validated project workflow. Other providers and local reasoning adapters remain buffered for now.
- If an upstream stream fails after TagAI has begun sending SSE, the route sends a terminal `error` event and closes the response instead of trying to send a second JSON response after headers have been committed.
- Added unit tests for fragmented SSE frames, CRLF, multiple frames, provider error payloads, malformed frames, empty completion, and provider-route wiring.

### Verification and limitations
- Focused suite including stream decoder, provider-route contract, agent, checkpoint, and implementation-contract tests: **40 passed, 0 failed**.
- `node --experimental-strip-types --check server.ts`: passed.
- Live Groq/OpenRouter credentials, upstream SSE behavior, HTTP/browser integration, and disconnect-under-load have not been tested in this environment. Gemini, Cloudflare, Cerebras, Cohere, OpenCode, FreeLLM, Ollama Cloud, and other adapters are not yet unified or enabled for SSE.
- Full dependency-backed typecheck, lint, complete test suite, and production build remain outstanding because project dependencies are unavailable in this workspace.

## Expanded ordinary-Chat streaming — provider families and FreeLLM (2026-12-02)

- Added `server/jsonEventStream.ts` for Cloudflare Workers AI JSON SSE and Cohere v1 `text-generation` events.
- Added `server/ollamaNdjsonStream.ts` for Ollama Cloud's NDJSON chat stream.
- Enabled OpenAI-compatible streaming for OpenCode Zen, GitHub Models, Cerebras, OVHcloud AI, Kilo Gateway, Vireonix, Groq, and OpenRouter.
- Initially enabled Gemini SDK streaming for ordinary Chat; subsequent hardening migrated both streamed and buffered Gemini requests to cancellable REST calls.
- Updated the FreeLLM gateway helper to convert upstream OpenAI-compatible SSE (or a JSON completion fallback) into TagAI's browser-facing `delta`, `done`, and `error` events. Downstream cancellation is propagated to the upstream reader.
- Extracted `src/utils/chatStream.ts` so the browser SSE parser is independently tested; it handles fragmented UTF-8, LF/CRLF separators, multiple data lines, final decoder flush, final unterminated frames, terminal errors, and missing completion events.
- Restricted server SSE mode to the ordinary Chat workspace; project generation/repair and image/video workspaces remain buffered intentionally.
- Added `docs/STREAMING_PROVIDER_MATRIX_1.27.0.md` documenting each adapter, protocol, parser coverage, and known buffered routes.
- New tests cover fragmented provider events, malformed/empty responses, final NDJSON records, FreeLLM JSON fallback, and FreeLLM downstream cancellation.
- Focused streaming suite: **19 passed, 0 failed**. Expanded dependency-independent regression suite: **205 passed, 0 failed**. New streaming helper TypeScript semantic check passed. `server.ts` syntax check passed.
- Unfiltered native Node suite: **220 total; 205 passed, 15 failed/blocked** due missing Express/Vite and native Node TS-stripping resolver limitations in four unrelated tests. Full `npm run verify` remains unrun because `node_modules` is absent.
- Not tested: real provider credentials/endpoints, first-token timing, Express HTTP/browser rendering, provider cancellation over real networks, Windows x64, or RTX 5070 target hardware. Unit/contract tests do not certify third-party provider protocol compatibility.
- A fresh dependency install was retried with a 30-second fetch timeout and one retry; the overall `npm ci` command exceeded the 120-second execution limit. The partial `node_modules` directory was removed. This environment still cannot run the full dependency-backed `npm run verify`.


## Continued streaming hardening — 2026-12-02

### Defects found and corrected
- A local Ollama candidate could fail after emitting partial text and the fallback loop could append a different model's answer to that partial output. Added an explicit fallback gate: fallback remains available before the first delta; after streaming begins, TagAI sends a terminal error and stops rather than mixing model responses.
- Gemini's SDK async streaming iterator did not expose a consistently available request AbortSignal. Ordinary Chat Gemini streaming now uses the documented REST `:streamGenerateContent?alt=sse` endpoint through the route's disconnect-aware `upstreamFetch`, with the API key sent in the `x-goog-api-key` header rather than the URL. Buffered Gemini calls were subsequently migrated to the REST `:generateContent` endpoint as well, so both request modes share disconnect-aware fetch cancellation.
- OpenAI-compatible SSE, generic JSON SSE, Ollama NDJSON, and FreeLLM gateway readers now cancel their upstream readers when parsing fails, instead of only releasing the reader lock and potentially leaving a provider stream running.

### Verification
- Expanded dependency-independent regression suite: **212 passed, 0 failed**. This excludes the known dependency/runner-blocked files listed in `REMAINING_ISSUES.md`.
- Focused streaming and cancellation suite: **29 passed, 0 failed**.
- Targeted TypeScript semantic check for the stream readers, browser reader, FreeLLM normalizer, and their tests: passed.
- `node --experimental-strip-types --check` for `server.ts` and all new server streaming modules: passed.
- Full `npm ci` retry failed because registry DNS returned `EAI_AGAIN`; npm also reported an internal exit-handler error. The partial `node_modules` directory was removed. Full typecheck/lint/test/build and Express/browser tests remain blocked.

### Still not certified
- No live Gemini, Ollama, FreeLLM, or hosted provider endpoint test was possible.
- No real Express HTTP disconnect, browser progressive-render, or network interruption test was run.
- Provider credentials, account quotas, provider-specific deployment variations, and target Windows/Legion behavior remain unverified.
- This hardening reduces known failure modes but does not close the streaming release gate.


## FreeLLM stream verification hardening (2026-12-02)
The FreeLLM connection-test SSE reader previously ignored malformed JSON frames and did not cancel its upstream reader on parse/provider errors. It now parses OpenAI-compatible frames strictly, handles CRLF/multiline/final unterminated frames, surfaces provider error events, flushes UTF-8 decoding, and cancels upstream on failure. Added three regression tests. Focused streaming suite: 30 passed, 0 failed. `tsc` semantic check passed for `src/utils/freeLlm.ts`. Full project verification remains blocked because `npm ci` timed out and `node_modules` is absent; no live provider/browser claim is made.

## Browser SSE terminal-protocol hardening — 2026-12-02
- [x] The browser reader now enforces a single terminal event: once `done` is received, later deltas or duplicate completion frames are rejected instead of silently mutating a completed response.
- [x] The browser reader cancels its response body when it detects a protocol violation, allowing the fetch stream to unwind and propagate cancellation upstream.
- [x] Added regression tests for late deltas, duplicate completion, and body cancellation after a terminal-protocol violation.
- Focused provider/browser streaming suite: **32 passed, 0 failed**.
- Expanded dependency-independent regression subset: **217 passed, 0 failed**.
- `npm ci --ignore-scripts --no-audit --no-fund` was retried and exceeded the 120-second execution limit; partial `node_modules` was removed. Full dependency-backed typecheck/lint/build and live HTTP/browser/provider certification remain outstanding.

## HTTP SSE transport extraction and integration tests — 2026-12-02

- [x] Extracted the `/api/chat` SSE response writer into `server/chatStreamTransport.ts`; the Express route now delegates status/header initialization and event framing to this shared helper.
- [x] Added real `node:http` integration tests using ephemeral loopback ports for progressive delta delivery, successful terminal completion, terminal error delivery, client-disconnect cancellation, closure of an actual in-flight upstream HTTP response when the downstream browser disconnects, and provider-timeout cancellation while the browser signal remains active.
- [x] Verified that an already-aborted request cannot start headers or write an event, and that writes after disconnect are rejected by the writer.
- [x] Updated source-contract tests to follow the extracted helper rather than requiring the implementation to remain inline in `server.ts`.
- Extracted `createDisconnectAwareFetch()` as well; the Express route uses it to combine browser-disconnect cancellation with provider-specific timeout signals. Loopback upstream HTTP server tests confirm both downstream disconnects and provider-specific timeout signals actually close the upstream response; the timeout test also confirms it does not spuriously abort the separate browser signal.
- Expanded dependency-independent regression suite: **223 passed, 0 failed**.
- `node --experimental-strip-types --check server.ts`, `server/chatStreamTransport.ts`, and `server/chatStreamTransport.test.ts`: passed. A targeted `tsc` semantic check could not start because this workspace has no installed `@types/node`; this is an environment/dependency limitation, not a passing typecheck. These tests exercise the actual HTTP transport helper, not the complete Express `/api/chat` route or real provider adapters.
- [ ] Full Express route integration, timeout simulation through each provider adapter, browser progressive rendering/Stop, live provider cancellation, full dependency-backed `npm run verify`, Windows packaging, and target Legion/Ollama testing remain open.
- Dependency retry on 2026-12-02 (`npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000`) again exceeded the 30-second execution limit; partial `node_modules` was removed. Full dependency-backed checks remain blocked.

## SSE server-writer protocol hardening — 2026-12-02

- [x] The shared server writer now accepts only the documented `delta`, `done`, and `error` events.
- [x] The writer enforces exactly one terminal event (`done` or `error`) and rejects all subsequent events.
- [x] Payload serialization is validated before response headers are committed; circular and `undefined` payloads are rejected without starting the stream.
- [x] The writer refuses writes after the response has ended or the request signal has aborted.
- [x] A synchronous socket-write exception makes the writer terminal, preventing a futile retry on a failed connection.
- [x] Added regression tests for duplicate terminal events, post-terminal deltas/errors, unsupported event names, unserializable payloads, and already-ended responses.
- Expanded dependency-independent regression suite: **227 passed, 0 failed**. The full Express app and provider calls are still not exercised by this suite.

## Local Ollama NDJSON parser unification — 2026-12-02

- [x] Replaced the local Ollama route's permissive inline NDJSON parser (which silently skipped malformed JSON lines) with the same strict `readOllamaNdjsonStream()` reader already used by Ollama Cloud.
- [x] Local Ollama now rejects malformed records, provider error payloads, and empty streamed completions; parser failures cancel the upstream reader.
- [x] The shared callback emits browser deltas only for ordinary Chat; project-mode generation remains buffered at the browser transport layer while still parsing the Ollama NDJSON response strictly.
- [x] Updated the implementation contract test to require use of the shared parser.
- Expanded dependency-independent regression suite after all changes: **227 passed, 0 failed**.
- `node --experimental-strip-types --check server.ts` passed. Full `tsc --noEmit` remains blocked because `vite/client` types are unavailable without installed project dependencies.


## SSE header failure handling and exact streamed-text preservation — 2026-12-02

- [x] The shared SSE writer now fails closed if response status/header/flush setup throws. It marks the stream terminal and refuses retries rather than attempting to write to a partially initialized response.
- [x] OpenAI-compatible, generic JSON SSE, and Ollama NDJSON readers preserve the exact concatenated text in their returned result. They still reject all-whitespace/empty responses, but no longer trim meaningful leading/trailing whitespace and diverge from the deltas already emitted.
- [x] Added regression tests verifying returned terminal text exactly equals concatenated deltas for each provider stream family, including leading spaces and trailing newline.
- Focused parser/transport tests: **15 passed, 0 failed**. Expanded dependency-independent regression suite: **231 passed, 0 failed**. `node --experimental-strip-types --check server.ts`, `server/chatStreamTransport.ts`, and `node --check scripts/benchmark-3b.mjs` passed. These are not a substitute for dependency-backed typecheck/lint/build or full Express/browser/live-provider tests.

## Concurrent Chat operation-state race fix — 2026-12-02

- Fixed the shared `isStreaming` race: each `sendMessage` now obtains its own idempotent completion callback from `createActiveOperationTracker` and releases it through one Promise `.finally()`. The UI remains active until the last overlapping operation finishes; normal completion, abort returns, and unexpected throws all release exactly one operation.
- Added focused unit tests for overlapping operations and duplicate completion, plus an AppContext integration contract test.
- Expanded dependency-independent regression suite: **234 passed, 0 failed**. `node --experimental-strip-types --check` passed for `server.ts` and the shared transport module; `node --check` passed for the 3B benchmark script.
- Attempted the complete raw Node test-file set: **234 passed, 15 failed** because dependencies needed by `local-generation-http.test.ts` and `preview-smoke.test.ts` (including Vite) are not installed. This is not the supported `tsx` test runner. Repeated `npm ci` timed out; partial `node_modules` was removed.
- No full dependency-backed typecheck/lint/build, complete Express/browser E2E, live provider, Windows, or Legion hardware certification is claimed.
- Additional recovery attempt: `canvas.test.ts` passed **3/3** using the globally available `ts-node` ESM loader. `npm ci --offline` confirmed the local npm cache is incomplete (`yocto-queue@0.1.0` is missing); partial `node_modules` was removed.

## Expanded regression: release environment template — 2026-12-02

- Found and fixed a genuine release defect during an unfiltered test discovery pass: `.env.example` was documented and asserted by release tests but missing from the project ZIP. Added a blank, secret-free template for session/local-engine configuration and optional provider credentials. `.gitignore` keeps the template while excluding private environment files.
- `server/local-ai-routes.test.ts` + `server/release-metadata.test.ts`: **29 passed, 0 failed**.
- Broad dependency-independent suite: **234 passed, 0 failed**.
- TypeScript syntax transpilation over 114 `.ts`/`.tsx` source files: **0 syntax diagnostics**. This is not semantic typechecking.
- Full typecheck/lint/build and package-prescribed `tsx` test run remain blocked by missing dependencies and unavailable npm registry/cache. Express/Vite-backed HTTP/preview tests, live provider APIs, browser E2E, Windows package/launch, and Legion hardware remain unverified.

## Concurrent message identity hardening — 2026-12-02

- Found a second concurrency edge case: millisecond-only user/stream/assistant message IDs could collide when sends occurred in the same clock tick, causing stream delta updates or cleanup to affect multiple messages.
- Added `createMessageId()` using `crypto.randomUUID()` with a timestamp + monotonic-sequence fallback for older/insecure browser contexts; all user, streaming, and assistant message IDs in `sendMessage` now use it.
- Added uniqueness coverage for 5,000 generated IDs and AppContext integration-contract checks. Focused release/concurrency/ID suite: **35 passed, 0 failed**. Expanded dependency-independent suite: **237 passed, 0 failed**.
- Final raw-Node test discovery after the message-ID fix: **252 discovered; 237 passed; 15 blocked** (missing Express/Vite packages and Node/ts-node extensionless TS import resolution). The repository's prescribed `tsx --test` runner is not installed in this environment, so the 15 blocked tests are not reported as product failures or passes.
- Extended the same collision-resistant ID helper to newly created chats/projects in `sendMessage`, `createNewChat`, and project creation, preventing rapid chat creation from reusing millisecond-only identifiers.
- Latest short `npm ci` recovery attempt (8-second fetch timeout, 20-second command budget) also timed out; partial `node_modules` was removed. Dependency-backed release checks remain blocked.

## Full regression follow-up: cancellation lifecycle and project-save ordering — 2026-12-02

- Found and fixed a Stop-state defect: `stopStreaming()` previously forced `isStreaming=false` immediately, even though aborted requests might still be unwinding. The active-operation tracker is now the sole owner of the state; each request removes its own controller during final cleanup.
- Moved `sendMessage` cancellation-controller registration ahead of the asynchronous project preflight. All 13 network call sites inside `sendMessage` now use the same abort-aware fetch wrapper, including project inspection, checkpoint, save, cleanup, validation, repair, preview diagnosis, and provider calls. The completion path removes the streaming placeholder rather than committing a success message if Stop was requested.
- Made `createProjectCheckpoint` accept an optional abort signal so a Stop during checkpoint creation can cancel the request without showing a misleading disk-snapshot failure warning.
- Found and fixed a project-creation write-order race: initial scaffold saves were fire-and-forget and could complete after a later model-generated save, overwriting the generated source with the older scaffold. Added `saveProjectScaffold()` and require an explicit HTTP + `{ success: true }` response before starting model generation in both folder-based creation and the locked-path creation branch.
- Folder-based creation now registers the project in local indexes only after the disk save succeeds. Failed saves produce a visible failure message and do not start the model follow-up. The status text no longer claims a cloud upload occurred.
- Found that diagnostic child processes continued after browser disconnect. Extracted `runDiagnosticProcess()` with AbortSignal cancellation, a 15-second default timeout (bounded to 60 seconds), and capped output; both package-script and direct-entry diagnostics use it. Real child-process tests confirm abort terminates the process promptly and output remains bounded.
- Changed type-only imports in `memory.ts`, `quickActions.ts`, and `canvas.test.ts` to explicit `import type`, allowing Node's native TypeScript strip runner to execute these tests without treating erased types as runtime exports.
- Added focused tests for Stop lifecycle, early controller registration, cancellable diagnostic child processes, scaffold-save success/error handling, and the model-follow-up ordering gate.
- Latest broad available regression: **275 passed, 0 failed** across all test files except the two dependency-backed files described below. Full discovery: **286 tests; 275 passed; 11 blocked** — one Express HTTP integration file cannot load because `express` is not installed, and ten preview smoke tests cannot load because `vite` is not installed. A temporary TypeScript extension/directory resolver was used only to run the otherwise-compatible test files with Node's built-in type stripping; this is not the repository's prescribed `tsx --test` runner.
- TypeScript transpilation syntax scan: **122 `.ts`/`.tsx` source/test files, zero syntax diagnostics**. `node --experimental-strip-types --check` passed for `server.ts`, `server/diagnosticProcess.ts`, and `server/chatStreamTransport.ts`; benchmark and cleanup scripts passed `node --check`.
- Dependency recovery was retried on 2026-12-02. npm registry requests failed with `EAI_AGAIN` and npm reported `Exit handler never called`; the partial `node_modules` directory was removed. Global `tsc --noEmit` stops immediately because `vite/client` type definitions are unavailable. Full semantic typecheck, ESLint, production build, Express/Vite tests, live provider checks, browser E2E, Windows package/launch, and target Legion/3B model tests remain unverified.

## Interrupted project-mutation recovery — 2026-12-02

- [x] `createProjectCheckpoint()` now returns the actual disk snapshot ID when one was created, while retaining `null` for local-only or failed snapshots.
- [x] `sendMessage` records when a project update may have changed disk (cleanup, transactional project save, and each source-file write). If Stop or an unexpected error occurs after a possible mutation, it attempts to restore the exact pre-operation disk checkpoint using an independent request that is not cancelled by the already-aborted generation signal.
- [x] Provider failures after a destructive cleanup or write also trigger checkpoint restoration before the user-facing failure is committed.
- [x] Recovery requires an explicit server `{ success: true }` response; HTTP 200 without confirmation is not treated as successful. The user sees the number of restored/removed files, or a CRITICAL warning with the restore error if recovery fails.
- [x] Added `restoreProjectAfterMutation()` and tests for exact checkpoint identity, successful recovery payloads, HTTP failures, and HTTP-200 responses without a success confirmation.
- Latest available regression after rollback hardening: **279 passed, 0 failed** across all tests except the two dependency-backed files. Full discovery: **290 tests; 279 passed; 11 blocked** (one Express HTTP test file and ten Vite preview smoke tests cannot load because those packages are unavailable).
- Latest TypeScript syntax transpilation scan: **124 `.ts`/`.tsx` source/test files, zero syntax diagnostics**. Server/transport/diagnostic helper syntax checks and the benchmark/cleanup script syntax checks passed.
- The rollback tests validate the client recovery helper with mocked HTTP responses; they do not replace the still-pending full Express checkpoint-route integration test or Windows filesystem testing.

## Rollback/UI-state consistency — 2026-12-02

- [x] After a checkpoint restore succeeds, TagAI now re-inspects the restored project folder, rebuilds the project file tree, refreshes its project cache, and updates the visible tree only if the same project is still active. This prevents the disk from being rolled back while the UI continues showing stale deleted/modified files.
- [x] Both provider-failure recovery and outer Stop/unexpected-error recovery use this refresh path; refresh failures are reported separately from disk-restore success.
- [x] Added a source-contract regression ensuring both recovery branches refresh the actual disk inventory.
- Latest available regression: **280 passed, 0 failed**. Full test discovery: **291 tests; 280 passed; 11 blocked** (Express/Vite dependencies unavailable). Syntax scan remains **124 TypeScript/TSX files, zero diagnostics**.

## Project-scoped deferred prompt routing — 2026-12-02

- [x] Found a cross-project race in deferred model generation: if the user switched projects while the scaffold save was pending, the global `pendingModelPrompt` could be consumed by whichever chat happened to be active when the save completed.
- [x] Deferred model prompts now carry their originating project chat ID and only dispatch while that exact project is active in the Project workspace. If the target chat is deleted, stale pending prompts are cleared instead of being delivered to another chat.
- [x] Deferred input-only prompts also carry the originating project chat ID; WorkspacePage populates the input only when that exact project is active.
- [x] Added source-contract regression coverage for both prompt paths and stale-target cleanup.
- Latest available regression before this final routing guard: **281 passed, 0 failed**; full discovery **292 tests; 281 passed; 11 blocked** by missing Express/Vite dependencies. The routing guard itself passed the focused contract test. Syntax scan: 124 TypeScript/TSX files, zero diagnostics.
- Targeted semantic TypeScript check passed for the new `diagnosticProcess`, `projectSaveGate`, and `projectRollback` modules and their tests using the globally available Node type declarations. This does not constitute a full-project semantic typecheck.

## Dependency bootstrap and full-regression entry point — 2026-12-02

- Confirmed Express, Vite, `tsx`, TypeScript, ESLint, and type packages are already declared in `package.json` and represented in the v3 lockfile (371 package entries). This was an installation/network failure, not missing dependency declarations.
- Added `scripts/Install-Dependencies.ps1` with Node version validation, `npm ci --include=dev`, and post-install checks for Express/Vite/test/type/lint tools.
- Added `npm run setup:deps` and `npm run verify:full` scripts; documented Windows setup in README.
- The environment's npm registry requests fail with DNS `EAI_AGAIN`; actual dependency installation could not complete. Partial `node_modules` was removed and is not shipped.
- Regression rerun after bootstrap changes: 255/255 dependency-independent tests passed. A raw all-files Node 22 run discovered 272 tests: 258 passed, 14 failed to load because dependencies are absent (1 Express import, 10 Vite preview tests) or because native Node does not resolve three extensionless TS module imports (`aiReasoning`, `memory`, `quickActions`); the project's declared `tsx` runner is not installed. `npm test` correctly reports `tsx: not found` in this environment.
- `npm ls --package-lock-only --all --depth=0` succeeded; all direct manifest dependencies match the lockfile and key packages are present. Attempted npm installation failed with DNS resolution errors for both the default registry and an alternate mirror.

## Dependency bootstrap verification hardening — 2026-12-02

- Added a dependency-free installed-package audit that checks every direct dependency/devDependency against both `package.json` and exact lockfile versions; detects missing packages, version drift, and manifest/lockfile mismatch.
- Windows installer now checks npm registry reachability before attempting installation, verifies exact installed versions after `npm ci`, and removes partial `node_modules` if installation/verification fails.
- Added `verify:deps` and made `verify:full` fail early if dependencies are missing or mismatched. The project `npm test` command now also runs four bootstrap checker tests.
- Bootstrap checker fixtures: **4/4 passed**. Available project test files under Node's native TS strip runner with temporary extension resolution: **281/281 passed**.
- Package lock consistency: all direct manifest entries match; 370 resolved package entries plus root metadata.
- npm registry probe failed with `EAI_AGAIN`; local npm cache is empty (0 entries). Therefore actual Express/Vite tarballs cannot be downloaded or vendored in this environment. Do not report the 11 Express/Vite tests, `tsx`, full semantic typecheck, ESLint, or production build as passed.

## Dependency archive recovery and missing-template correction — 2026-12-02

- Recovered the latest dependency-audit-hardening-r2 ZIP from the user's Library and resumed from that source.
- Re-discovered a genuine packaging regression: `.env.example` was absent although prior progress notes said it had been restored. Added it with blank credentials and the documented local-engine settings. The two affected regression tests now pass.
- Dependency-independent suite: **255/255 passed**. Dependency bootstrap fixture tests: **4/4 passed**.
- Full raw Node discovery: **276 discovered, 262 passed, 14 blocked**: Express HTTP test cannot load `express`; ten Vite preview tests cannot load `vite`; three extensionless-import test suites require the unavailable `tsx` runner.
- `npm ls --package-lock-only --all --depth=0` confirms all 26 direct dependencies and devDependencies resolve in the lockfile. TypeScript/TSX syntax scan: **125 files, zero syntax errors**.
- npm registry remains unreachable (`EAI_AGAIN`), and npm cache is empty. No incomplete `node_modules` was packaged. Semantic typecheck, lint, production build, live providers, browser E2E, Windows packaging, and target Legion testing remain open.

## Dependency bootstrap resilience — 2026-12-02 (continued)

- Added registry selection to `scripts/Install-Dependencies.ps1` (`-Registry`, `TAGAI_NPM_REGISTRY`), retry/timeout parameters, and explicit `-Offline` mode. Network mode probes the selected registry; offline mode skips the probe and asks npm to use cache only.
- Added `setup:deps:offline`; normal `setup:deps` uses `--prefer-offline`. `verify:deps` now runs the dependency checker and `npm ls --all --omit=optional`, catching missing/invalid transitive packages after installation.
- Extended lockfile checks to top-level package source/integrity metadata. Nested peer-placement entries are intentionally exempt because npm lockfiles can represent them without independent tarball metadata.
- Fixed the dependency checker test fixture to distinguish declared semver ranges from resolved package versions; range-drift test now changes the manifest to a genuinely different range.
- Validation: bootstrap tests **4/4 passed**; broad available dependency-independent regression **259/259 passed**; all 26 direct manifest dependencies match lockfile root and 370 package entries are recorded.
- Registry attempts still fail with `EAI_AGAIN` for both npmjs and npmmirror; npm cache has zero entries. Thus no actual packages were downloaded. Full `npm ci`, `npm ls`, Express/Vite tests, full semantic typecheck, lint, build, live API, browser, and Windows/Legion gates remain unverified.


## Portable offline npm-cache handoff — 2026-12-02

- [x] Added `scripts/Prepare-Offline-Dependencies.ps1` and `npm run prepare:deps:offline-bundle`. On a machine with registry access, it runs `npm ci` against the exact lockfile using a dedicated cache directory, verifies the complete installed tree (`check-dependencies.mjs` and `npm ls`), verifies the npm cache, exports only the npm cache ZIP, and removes `node_modules` after successful export. Failed install or verification does not produce a cache bundle.
- [x] Extended `Install-Dependencies.ps1` with `-CacheDirectory` so a transferred npm cache can be used with `-Offline` on a machine without internet. Added cache paths to `.gitignore` and documented the two-machine handoff.
- [x] Bootstrap fixture tests: **4/4 passed**. Dependency-independent regression: **259/259 passed**. Dependency checker and benchmark script syntax checks passed. ZIP integrity checked after packaging.
- [ ] The actual cache cannot be created in this execution environment: `npm ping` still fails DNS resolution (`EAI_AGAIN` for `registry.npmjs.org`), npm cache has no package artifacts, and PowerShell is not installed here to execute/validate the Windows scripts. Thus no real Express/Vite tarballs are included. The portable-cache workflow is implemented but requires one run on an internet-connected Windows machine; then its resulting cache ZIP can be brought back and consumed offline.


## Offline dependency cache identity hardening — 2026-12-02

- [x] Cache preparation now starts with a clean dedicated cache directory to avoid exporting stale unrelated artifacts.
- [x] A successful cache export includes `TAGAI-OFFLINE-CACHE.json` with the exact source `package-lock.json` SHA-256, project/version, Node/npm versions, registry, and creation timestamp.
- [x] Offline installation validates the tagged cache against the current lockfile and fails before invoking npm if the cache was prepared for a different project lockfile. Untagged generic npm caches remain supported with an explicit warning.
- [ ] PowerShell execution remains unverified in this Linux environment; the script must be exercised on Windows. The actual package registry remains unreachable here (`EAI_AGAIN`), so no authentic Express/Vite packages or full dependency cache can be bundled from this session.

## r6 packaging and regression follow-up — 2026-12-02

- [x] Corrected the r5 packaging omission: `.env.example` is present in r6; private `.env` files remain excluded.
- [x] Rebuilt the source archive and verified ZIP integrity and environment-file exclusions.
- [x] Re-ran the available dependency-independent regression suite after offline-cache identity hardening: **259 passed, 0 failed**. Dependency bootstrap fixtures: **4/4 passed**.
- [ ] The offline PowerShell scripts have not been executed in this Linux environment. They require a Windows PowerShell run on a machine with registry access; actual Express/Vite installation and the full dependency-backed verification pipeline remain blocked until then.


## Offline dependency handoff hardening — 2026-12-02

- Added `scripts/verify-offline-cache.mjs` and four regression tests. Offline installs with an explicit cache directory now require a valid manifest matching project name, version, Node/npm metadata, and exact package-lock SHA-256; malformed or mismatched caches are rejected before `npm ci`.
- Cache export now writes to a temporary ZIP, verifies that the manifest and npm `_cacache` entries are present, and only then atomically replaces the prior bundle. A failed archive build preserves the previous output and leaves installed dependencies intact for diagnosis.
- Updated README with connected-Windows cache creation and offline installation steps.
- Focused tests: 8 passed, 0 failed. PowerShell runtime and actual npm package download remain unavailable in this Linux/DNS-restricted environment.

- Latest broad dependency-independent regression after offline-cache hardening: **263 passed, 0 failed**. TypeScript/TSX syntax scan: **122 source files, 0 diagnostics** using the available global TS 5.8.3. `npm ls --package-lock-only --all --depth=0` resolves all 26 direct dependencies to the lockfile. Full installed-dependency verification remains blocked because no real package tarballs are available in this environment.

## Atomic multi-file model edits and strict validation responses — 2026-12-02

- [x] Found a partial-write defect in the project-update flow: generated files were sent to `/api/fs/write-file` sequentially, and individual failures were swallowed. A multi-file response could therefore leave a partially applied project while the UI continued.
- [x] Added `/api/fs/write-files`, which validates the project root and request shape, enforces bounded entry counts, and delegates the complete set to `writeProjectFilesTransaction`. It reports success only when the full transaction commits; transaction failures return an error after rollback is attempted.
- [x] Changed generated project updates to send all files in one transaction and require an explicit transactional success response with the exact expected file count before updating in-memory project state. A failed or interrupted request enters the existing checkpoint-recovery path.
- [x] Tightened source-validation response handling: malformed/empty HTTP-200 payloads are no longer treated as successful validation or successful automatic repair; the client now requires `ok === true`.
- [x] Added implementation-contract regression coverage for the transactional endpoint, client contract, no silent per-file writes, and strict validation success.
- [x] Focused implementation-contract suite: **14 passed, 0 failed**. Broad dependency-independent regression: **264 passed, 0 failed**. TypeScript/TSX syntax transpilation: **123 source files, 0 syntax diagnostics**. Lockfile-only dependency graph check passed for all 26 direct dependencies.
- [ ] Full Express integration, full semantic typecheck, lint, production build, browser E2E, live providers, Windows x64, and target Legion/3B model validation remain unverified because required dependencies/network/target environments are still unavailable in this runtime.

## Preview diagnostic honesty after transactional edits — 2026-12-02

- [x] Found another false-green path: post-write preview diagnostics silently ignored network/HTTP failures and treated malformed HTTP-200 JSON or missing `issues` as a clean preview.
- [x] The update flow now validates the diagnostic response shape (`ok` boolean plus a well-formed issues array), surfaces an explicit “preview verification incomplete” notice on HTTP/protocol/network failure, and does not swallow user cancellation.
- [x] If the diagnostic service reports failure without a detailed error, the UI now reports a generic blocking issue and offers the reconciliation flow rather than implying the preview is healthy.
- [x] Focused implementation-contract suite: **15 passed, 0 failed**. Broad dependency-independent regression: **265 passed, 0 failed**. TypeScript/TSX syntax transpilation: **123 files, 0 syntax diagnostics**. Lockfile-only dependency graph check passed.
- [ ] Full Express runtime/browser tests, full semantic typecheck, lint, production build, live provider tests, Windows x64 packaging, and RTX 5070/3B validation remain open for the same dependency and target-environment reasons documented above.

## Transactional preview-staging consistency — 2026-12-02

- [x] Found a stale-preview regression introduced by the safer batch-write endpoint: unlike the former single-file endpoint, `/api/fs/write-files` committed project files but did not mirror them into active preview staging directories. The disk project could therefore be current while the visible preview continued showing old code.
- [x] After the project transaction commits, the batch route now safely stages each committed file into matching active preview sessions using canonical project-target checks and temporary-file replacement. Preview staging remains secondary and cannot turn a successful disk transaction into a false failure.
- [x] Preview staging and import-repair failures are now returned separately as `previewWarnings`; the client displays these warnings rather than silently implying that the live preview was refreshed. Transaction cleanup warnings remain separate.
- [x] Per-session warning tracking prevents one broken preview session from suppressing import repair for other healthy sessions.
- [x] Focused project transaction and implementation-contract tests: **25 passed, 0 failed**. Broad available dependency-independent regression: **266 passed, 0 failed**.
- [ ] Express-backed route runtime and browser hot-preview verification remain blocked by missing installed dependencies; this code path has source-contract coverage but has not yet been exercised through a live Express/Vite app.


## GitHub Actions dependency bootstrap — 2026-12-02

- [x] Added `.github/workflows/tagai-offline-dependencies.yml`, a Windows GitHub Actions workflow using Node.js 22.16.0. It now runs automatically on pushes and also supports manual dispatch.
- [x] Removed a redundant second online dependency download: the workflow runs `Prepare-Offline-Dependencies.ps1` once to create the lockfile-bound cache, then proves the same cache with `npm ci --offline` before running `npm run verify:full`.
- [x] Cache artifact upload runs even when offline installation or full project verification fails, provided the initial cache preparation completed; the workflow still ends as failed if verification fails. Artifact availability is not represented as a passing build.
- [x] README now documents automatic push triggering, the one-download/cache-export flow, offline-install proof, and artifact retrieval.
- [x] Workflow structural regression tests: **2 passed**; offline-cache/dependency-bootstrap unit tests: **8 passed**; full available dependency-independent regression: **268 passed, 0 failed**. Workflow YAML parsed successfully with PyYAML 6.0.3; `npm ls --package-lock-only --all --depth=0` resolves all 26 direct dependencies.
- [ ] The workflow has not been run because this session has no access to the user's GitHub repository or GitHub Actions runner. It must be pushed to the repository to execute automatically. The cache artifact and full dependency-backed verification are not yet available.


## Registry fallback recovery — 2026-12-02

- [x] Investigated npm's `replace-registry-host` behavior in current npm documentation. The lockfile contains 364 registry tarball URLs, all pinned to `registry.npmjs.org`; 6 additional nested Tailwind WASM dependencies are bundled inside their parent package and correctly have no independent tarball URL/integrity.
- [x] Updated the Windows cache preparation script to try the official npm registry, npmmirror, Huawei Cloud npm mirror, and Tencent npm mirror in sequence.
- [x] Added `--replace-registry-host=always` so the exact lockfile tarball paths can be fetched from each candidate registry without editing the lockfile. npm verifies package tarballs against lockfile integrity hashes; failed attempts retain cache entries and clean partial `node_modules` before trying the next source.
- [x] Added regression coverage for mirror list, host replacement, retry behavior, and integrity-preserving intent. Bootstrap script tests: **11/11 passed**. Broad dependency-independent regression: **269/269 passed**.
- [ ] This runtime cannot resolve any of the four registry hosts (`curl: Could not resolve host` for npmjs, npmmirror, Huawei, and Tencent). Thus no authentic package tarballs were downloaded here. The GitHub Windows runner must execute the workflow to determine which upstreams are reachable from that runner. PowerShell script execution remains unverified in this Linux runtime.
- [ ] Full offline `npm ci`, semantic typecheck, ESLint, production build, Express/Vite runtime tests, browser E2E, live provider, Windows packaging, and Legion/3B validation remain open.

### r14 dependency-cache registry identity correction
- Deep inspection found a concrete offline-install defect: the cache preparation script records the registry that successfully populated npm's cache, but both the GitHub workflow's offline `npm ci` and the end-user offline installer previously used the default registry URL. npm's cache index is URL-sensitive, so a cache populated through a fallback mirror could be present and valid yet miss lookups when replayed against the default registry URL.
- Updated the offline installer to validate the cache manifest first, then reuse its exact recorded registry and enable `replace-registry-host=always` for offline replay.
- Updated the GitHub workflow's offline verification step to use the exact registry recorded in the generated cache manifest.
- This is a code-level correction; PowerShell/GitHub runner execution remains unverified in this Linux environment.


### r14 dependency-cache registry identity correction
- Deep inspection found a concrete offline-install defect: the cache preparation script records the registry that successfully populated npm's cache, but both the GitHub workflow's offline `npm ci` and the end-user offline installer previously used the default registry URL. npm's cache index is URL-sensitive, so a cache populated through a fallback mirror could be present and valid yet miss lookups when replayed against the default registry URL.
- Updated the offline installer to validate the cache manifest first, then reuse its exact recorded registry and enable `replace-registry-host=always` for offline replay.
- Updated the GitHub workflow's offline verification step to use the exact registry recorded in the generated cache manifest.
- This is a code-level correction; PowerShell/GitHub runner execution remains unverified in this Linux environment.

### r15 offline installer argument-order and cache authenticity hardening — 2026-12-02

- [x] A second-pass review found that the r14 PowerShell installer still froze the default registry into `$npmArgs` before reading the cache manifest. Updating `$Registry` afterward did not update the already-expanded argument string, so the workflow used the correct manifest registry but the end-user installer could still replay against the wrong registry. Moved registry-argument construction until after manifest processing and added a regression assertion for the ordering.
- [x] Hardened `verify-offline-cache.mjs`: it now rejects a manifest-only/empty cache and validates registry URLs as absolute HTTP(S) URLs without embedded credentials, query strings, or fragments.
- [x] Added regression cases for empty `_cacache` data, unsafe/malformed registry metadata, and correct installer argument ordering.
- [x] Bootstrap/cache tests: **14 passed, 0 failed**. Broad available dependency-independent suite: **272 passed, 0 failed** using Node 22 native TypeScript stripping. This is not the project's prescribed `tsx --test` command.
- [ ] PowerShell execution, real cache generation, offline `npm ci`, full semantic typecheck, ESLint, production build, Express/Vite runtime tests, browser E2E, live provider calls, Windows packaging, and Legion/3B hardware checks remain unverified. The Linux runtime still has no installed project dependencies and cannot resolve the npm registries.


## r16 — Offline cache preparation safety hardening
- Restricted destructive cache cleanup to a dedicated first-level `.tagai-*` directory under the project root; project root, source folders, and arbitrary paths are rejected.
- Rejects cache directories and nested contents containing symlinks/junctions/reparse points before recursive deletion.
- Registry candidates must be absolute HTTP(S) URLs without embedded credentials, query strings, or fragments, preventing secrets from being copied into the portable cache manifest.
- Output archive must be `.zip` and cannot overwrite protected project metadata.
- Added static regression tests for these safety guards. PowerShell execution on Windows remains a release gate.

## r17 release-content regression fix — 2026-12-02

- [x] Restored the missing `.env.example` that the README, local-generation setup, and release metadata tests require. The template contains the required local ComfyUI/InvokeAI/SD.Next settings and optional provider keys, with all secrets blank.
- [x] Re-ran the complete available dependency-independent Node 22 test suite: **275 passed, 0 failed** (the previous r16 archive produced 273 passed and 2 failures because the template was absent).
- [x] Focused scripts suite: **17 passed, 0 failed**.
- [ ] Full dependency-backed typecheck, ESLint, Express/Vite integration, and production build remain pending actual installation of the locked packages.

## r18 source-archive packaging correction — 2026-12-02

- [x] Confirmed the previous release archive omitted `.env.example`, despite the file being required by README setup instructions and two release tests. A broad hidden-file exclusion pattern was the cause in the first rebuilt archive.
- [x] Added `scripts/Package-Source.ps1` and `npm run package:source`. The packager enumerates hidden files explicitly, includes `.env.example`, excludes real `.env*` secrets, dependency/cache/build directories, skips reparse-point files, validates archive contents, and only then replaces the destination ZIP.
- [x] Added a regression test for the packager's inclusion/exclusion contract and documented the command.
- [x] Focused script tests: **18 passed, 0 failed**. Broad available dependency-independent suite: **276 passed, 0 failed**. TypeScript/TSX syntax transpilation: **124 files, 0 errors**. Lockfile-only direct dependency resolution: passed.
- [x] Rebuilt and inspected the source ZIP: `.env.example` and the dependency workflow are present; no private `.env` files, `node_modules`, `.git`, or npm cache are included.
- [ ] Full installed-dependency typecheck, ESLint, Express/Vite runtime tests, and production build remain pending because the locked npm packages are still not installed in this network-restricted environment.

## r20 — Lockfile-complete offline cache validation — 2026-12-02

- [x] Found a false-positive in the offline cache verifier: it only checked whether `_cacache` contained any file. A cache with one unrelated/stale content blob could pass validation even when most or all of the 364 lockfile-pinned package tarballs were absent.
- [x] The verifier now reads `package-lock.json`, enumerates every registry package entry with both `resolved` and `integrity`, maps its Subresource Integrity digest to npm's `_cacache/content-v2` layout, and rejects the cache if any required tarball blob is missing.
- [x] Cache preparation invokes the lockfile-complete verifier before creating/exporting the ZIP, so an incomplete cache is not published as a usable offline bundle.
- [x] Added regression coverage proving a cache with a valid manifest and unrelated cache data is rejected when a required lockfile tarball is missing.
- [x] Focused scripts suite: **20 passed, 0 failed**. Broad available dependency-independent regression suite: **278 passed, 0 failed**. TypeScript/TSX syntax transpilation: **122 files, 0 diagnostics**. Lockfile-only graph check: all 26 direct dependencies resolved.
- [ ] Real cache generation, PowerShell execution, offline `npm ci`, semantic TypeScript check, ESLint, production Vite build, Express/Vite integration tests, browser E2E, and Windows/Legion checks remain unverified. The current runtime still has no network access to acquire the 364 real tarballs.

## r21 — Offline cache tarball integrity verification — 2026-12-02

- [x] Found a security/correctness gap in r20: it checked only whether a content-addressed cache file existed at the path derived from the lockfile digest. A truncated, corrupted, or tampered blob placed at that path could still pass the pre-export check.
- [x] The verifier now hashes each cached tarball's actual bytes with the algorithm from its Subresource Integrity entry and compares the result to the exact lockfile digest. It rejects corrupted content, malformed/non-canonical digest metadata, unsupported integrity algorithms, and resolved lockfile packages missing integrity metadata.
- [x] Preserves npm lockfile v3 bundled dependency handling: the six Tailwind WASM nested dependencies marked `inBundle` are not incorrectly treated as independent downloads.
- [x] Added regression tests for tampered tarball bytes, missing integrity metadata, and unsupported/malformed SRI. Focused cache verifier tests: **10/10 passed**; all dependency/cache/packaging script tests: **23/23 passed**.
- [x] Broad available dependency-independent regression suite: **281 passed, 0 failed** using Node 22 native TypeScript stripping.
- [ ] Actual npm tarball acquisition, Windows PowerShell execution, offline `npm ci`, semantic TypeScript check, ESLint, production Vite build, Express/Vite integration tests, browser E2E, live provider tests, and Windows/Legion checks remain unverified. The runtime still cannot reach external package registries.


## r22 — npm cache index replay verification — 2026-12-02

- [x] Found a remaining false-positive in r21: checking the content-addressed tarball blob is not enough for npm offline replay. npm's `make-fetch-happen` cache also needs a valid `index-v5` request-cache entry mapping the exact replay URL to that integrity digest. A blob can exist while the request index is missing, leaving `npm ci --offline` unable to retrieve it.
- [x] Extended the verifier to derive the exact request-cache key npm uses after `replace-registry-host=always`, inspect the real `_cacache/index-v5` location, validate cacache's SHA-1 record checksum, select the strongest lockfile SRI algorithm, and confirm the index entry maps to the expected digest.
- [x] Added regression tests for missing index records and mismatched index integrity.
- [x] Cross-checked the verifier against npm's bundled `cacache` implementation by creating a real cache entry with npm's own `cacache.put`; the verifier accepted the genuine entry. This validates the index path and record format, not a full package install.
- [x] Focused script suite: **25 passed, 0 failed**. Broad available dependency-independent suite: **283 passed, 0 failed**. TypeScript/TSX syntax transpilation: **124 files, 0 diagnostics**. Lockfile-only dependency graph check: passed (all 26 direct dependencies resolve).
- [ ] Real project npm tarballs, Windows PowerShell execution, offline `npm ci`, semantic TypeScript check, ESLint, production Vite build, Express/Vite integration tests, browser E2E, live provider tests, and Windows/Legion checks remain unverified.

## r23 — Platform-aware npm offline cache validation — 2026-12-02

- [x] Found a blocking flaw in r22: its cache completeness check required every platform-specific optional package in the lockfile, including Linux/macOS/Android native binaries that a Windows `npm ci` intentionally skips. A valid Windows cache could therefore never pass verification.
- [x] Cache manifests now record the exact Node runtime platform (`process.platform` and `process.arch`). Cache verification rejects reuse on a different OS/CPU and skips lockfile packages whose declared `os`/`cpu` constraints exclude the recorded target, including npm-style negated constraints.
- [x] Non-bundled, non-link package entries without a resolved tarball URL are now rejected rather than silently skipped. Bundled and link entries remain correctly exempt.
- [x] Added regression tests for platform-specific omissions, cross-platform cache rejection, negated OS/CPU constraints, and missing package resolutions.
- [x] Focused script suite: **29 passed, 0 failed**. Broad available dependency-independent suite: **287 passed, 0 failed** using Node 22 native TypeScript stripping.
- [ ] Actual Windows cache generation, PowerShell execution, offline `npm ci`, semantic typecheck, ESLint, production build, Express/Vite integration, browser E2E, live provider tests, and Legion checks remain unverified. The current runtime still has no registry access to acquire genuine package tarballs.

## r24 — Real npm offline replay end-to-end regression — 2026-12-02

- [x] Added `scripts/offline-cache-e2e.test.mjs`, which starts a temporary local npm registry, creates and publishes a real npm tarball, performs an online npm install into an isolated cache, writes a lockfile-bound cache manifest, and runs the production `verifyOfflineCache` implementation against npm's actual cache layout.
- [x] The test then shuts down the registry (network unavailable) and runs a genuine `npm ci --offline --replace-registry-host=always` using only the populated cache. It verifies the package was restored with the expected contents. This passed against npm 10.9.2 / Node 22.16.0.
- [x] The test is included automatically by the existing `node --test scripts/*.test.mjs` command.
- [x] Full available dependency-independent suite: **288 passed, 0 failed** (30 selected TypeScript test files plus all script tests). Focused scripts suite: **30 passed, 0 failed**.
- [x] TypeScript syntax transpilation: **124 `.ts`/`.tsx` files, 0 syntax diagnostics** using globally available TypeScript 5.8.3. This is syntax-only, not semantic project typechecking.
- [x] `npm ls --package-lock-only --all --depth=0`: passed; all 26 direct dependencies are resolved in the lockfile graph.
- [ ] The test validates npm's real cache format and offline replay with a local fixture package; it does not supply TagAI's 364 external package tarballs. Actual Windows PowerShell cache preparation, full project `npm ci`, `npm run verify:full` (semantic typecheck/lint/full tests/Vite build), Express/Vite runtime tests, browser E2E, provider live tests, and Legion/3B checks remain release gates.

## r25 — core regression runner and Node test compatibility — 2026-12-02

- [x] Full direct `npm ci --include=dev --no-audit --no-fund` was attempted from the r24 extracted source. It could not fetch the first uncached package tarball because the environment returns `EAI_AGAIN` for `registry.npmjs.org`; the command timed out and the partial `node_modules` was removed.
- [x] Ran all dependency-independent suites with Node 22 native TypeScript stripping. Found three tests whose extensionless TypeScript imports cannot be resolved by Node's native runner; fixed them to use explicit `.ts` imports.
- [x] Added `npm run test:core`, a repeatable source-only regression command that discovers and runs all independent TS and `.mjs` tests, while explicitly listing the two Express/Vite-backed suites it excludes.
- [x] `npm run test:core`: **314 passed, 0 failed**. This includes a genuine npm local-registry/offline `npm ci` integration test for the cache mechanism.
- [x] `npm ls --package-lock-only --all --depth=0`: passed; 26 direct dependencies are locked and manifest/lockfile root dependency sections match. TypeScript parser syntax check: 125 files, zero parse errors.
- [ ] Full TagAI dependency install and `npm run verify:full` remain blocked by package-registry DNS/network access in this runtime. Express/Vite integration, semantic TypeScript, ESLint, production build, and Windows PowerShell execution remain unverified; the core runner is not a substitute for these release gates.
- [x] Additional workflow audit found the Windows dependency workflow was bypassing the real `Install-Dependencies.ps1` and invoking raw `npm ci --offline` instead. Changed it to run the exact supported Windows installer against the generated cache, then run `npm run verify:full`; the workflow now uploads a PowerShell transcript for diagnosis.
- [x] Updated the workflow contract tests; YAML parse passed; clean extracted source still runs `npm run test:core` with **314 passed, 0 failed**.
- [ ] GitHub Actions was not triggered because no authenticated repository connection is available in this workspace. This is now an executable Windows verification path, not evidence that the Windows run has succeeded.

## r27 — Fallback-registry host-rewrite regression — 2026-12-02

- [x] Strengthened `scripts/offline-cache-e2e.test.mjs`: the online cache is populated through a temporary mirror registry, then the generated lockfile's tarball host is rewritten to `registry.npmjs.org` while retaining the tarball path. The registry is stopped and genuine `npm ci --offline --replace-registry-host=always --registry=<mirror>` must restore the package solely from cache.
- [x] The production cache verifier now validates the mirror request-cache key derived from an official-registry lockfile URL; the full real npm offline replay passed on Node 22.16.0 / npm 10.9.2.
- [x] `npm run test:core`: **314 passed, 0 failed**. The count includes the strengthened real npm integration test.
- [x] TypeScript syntax parse: **124 files, 0 parse diagnostics** (TypeScript compiler API, TS 5.8.3).
- [ ] Full TagAI dependency installation and `npm run verify:full` are still not executable in this container: public registry DNS fails and the npm cache is empty. `npm run typecheck` was attempted and failed immediately with TS2688 because `vite/client` is unavailable. ESLint, full `tsx` tests, Vite build, Windows PowerShell installer execution, Express/Vite runtime integration, browser E2E, live provider tests, and Legion/3B checks remain unverified. Do not interpret the core suite as full release verification.
- [x] Re-extracted the final r27 archive into a clean directory and reran the full available core suite: **314 passed, 0 failed**. Verified `.env.example` is present and private `.env`, `node_modules`, and npm cache are absent from the archive.


### Windows dependency workflow diagnostics (2026-12-02)
- Preparation and verification are now separate outcome-tracked steps. The preparation transcript is retained even when registry/cache acquisition fails; full offline verification is gated on successful preparation; the final workflow gate fails on either stage.
- Regression: GitHub bootstrap tests 5/5; dependency-independent core suite 315/315. Windows runner execution is still required.

### Project repair routing and validator-output integrity — 2026-12-02
- [x] Fixed the project auto-repair path for all three FreeLLM gateways: retries now use the same direct OpenAI-compatible FreeLLM adapter as the initial request instead of incorrectly sending those providers through `/api/chat`.
- [x] Repair retries now consume TagAI-normalized SSE completion events as well as buffered JSON responses, so streamed FreeLLM repair output is not incorrectly parsed as JSON.
- [x] Repair prompts now include a bounded snapshot of the existing project files and the non-FreeLLM server request carries project-mode context, target file, language, and project path.
- [x] The client now applies the validator's `repairedFiles` code rather than returning/writing the original unguarded candidate. It rejects incomplete, duplicate, malformed, or unexpected validator file sets instead of silently falling back to unapproved source.
- [x] Cancellation during repair is rethrown when the active request was aborted, allowing the existing rollback path to handle it rather than disguising cancellation as an ordinary repair failure.
- [x] Added focused utility tests for exact file matching, Windows path separators/case normalization, guarded-code application, and malformed/incomplete/extra validator output; added a project-repair contract regression.
- Available core regression after these changes: **319 passed, 0 failed**. The two Express/Vite-backed test files remain excluded by the core runner and full `npm test` is still blocked by unavailable dependencies/network.

### r30 source-validation batch integrity

The source-validation endpoint now validates its complete input batch before running per-file checks. Empty/oversized batches, malformed entries, absolute/traversal paths, ambiguous path segments, and case-insensitive duplicate paths are rejected before validation. The route also refuses to report success unless every submitted file produced a validation result. This behavior is covered by a dependency-independent utility test suite. Available core regression: 325/325; TypeScript/TSX parser: 128 files, zero syntax diagnostics. This is not a substitute for the still-pending Express/Vite integration and full dependency-backed verification.
