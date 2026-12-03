# TagAI v1.10.0 — Deep image/video integration audit

## Scope

Audited the v1.8.0 source archive and corrected the local generation paths for ComfyUI, InvokeAI, and SD.Next. The work covered server route order, request validation, graph mutation, engine authentication, job polling, output parsing, media retrieval, cancellation semantics, workspace visibility, and shipped setup documentation.

## Findings corrected

1. **InvokeAI prompt was not reliably applied.** The client modified a graph locally, but the server accepted and forwarded the graph without applying the prompt itself. The endpoint now validates the executable graph, validates the selected node/property, deep-copies the graph, and writes the user's prompt to the selected property before enqueueing. This follows InvokeAI's documented executable graph shape, whose node inputs are node properties.
2. **SD.Next authenticated health checks failed.** Generation requests supported Basic authentication, but the engine status probe did not. Both status and generation now use the same Basic-auth helper. Supplying only one credential is rejected.
3. **ComfyUI stop action was global.** It now includes the current `prompt_id` in the interrupt request. This only interrupts an executing prompt; a queued prompt may still need to be managed in ComfyUI's queue.
4. **ComfyUI output parsing was permissive.** Outputs are now normalized to image/video/GIF entries and unsafe filenames/subfolders are discarded.
5. **Completed jobs could appear successful with no media.** Image/video UI now reports a useful error if a completed workflow contains no supported outputs.
6. **Polling used fixed intervals.** Image and video pollers now schedule the next request only after the previous request finishes, avoiding overlapping poll requests.
7. **Media links could appear before protected media had loaded.** Download/preview links are only enabled once TagAI has fetched media through the authenticated API and created an object URL. Media retrieval errors are surfaced.
8. **Workspace controls disappeared after a chat message existed.** Image/video panels are rendered in the populated-message view as well as the empty state.
9. **Media proxy buffered entire outputs in memory.** ComfyUI video/GIF/image and InvokeAI image responses are now streamed through TagAI, upstream fetches are aborted when the browser disconnects, and media responses are marked private/no-store with MIME sniffing disabled. Content lengths are forwarded when supplied.
10. **In-app help links could fail in production.** The Markdown setup guide is copied into `public/docs/` so Vite includes it in build output.

## Automated test matrix

| Area | Cases covered | Result |
|---|---|---|
| InvokeAI graph | valid node/property, missing node, missing property, malformed graph, empty prompt, prototype-key attempt, no input mutation | Passed |
| ComfyUI history | running, completed, execution error, interrupted | Passed |
| ComfyUI outputs | image, video, GIF, unknown prompt, unsafe filename, unsafe subfolder | Passed |
| SD.Next response | raw base64, existing data URI, invalid payload, empty payload, non-string, oversized payload | Passed |
| SD.Next authentication | no credentials, valid credentials, username-only, password-only | Passed |
| Server route wiring | auth/body-parser ordering, local-only URLs, redirect rejection, route presence | Passed |
| UI contracts | InvokeAI prompt fields sent, prompt-scoped interrupt, workspace persistence, help guide shipped | Passed |
| Existing project tests | path security, session security, AI reasoning, workspace utilities | Passed |

Executed with the globally available Node 22 + ts-node ESM loader because project dependencies could not be installed in this environment:

- **129 tests passed, 0 failed** in the runnable test subset.
- The full test command attempted 139 tests; 10 preview smoke tests could not initialize because the `vite` package was unavailable. The remaining 129 passed.
- TypeScript transpilation/syntax pass: 83 TS/TSX files, zero syntax diagnostics.
- Focused typecheck of `server/localGeneration.ts` and its tests passed.
- Full project typecheck could not run because `vite/client` and project dependencies were absent.
- `npm ci` timed out; offline retry failed because the npm cache did not contain required packages. Consequently ESLint and Vite production build remain unverified.

## External API contract review

- ComfyUI official route documentation confirms `/prompt`, `/history/{prompt_id}`, `/view`, `/system_stats`, and `/interrupt`.
- InvokeAI's current Workflow Execution API guide confirms that a saved workflow is not itself an executable graph, and that executable graphs are queued using `/api/v1/queue/default/enqueue_batch`; it also documents the queue item status values and `session.results`.
- SD.Next's API documentation confirms `/docs`, public `/sdapi/` endpoints, HTTP Basic authentication when `--auth` is enabled, and base64 image results from `txt2img`.

## Not claimed as tested

- No real ComfyUI, InvokeAI, or SD.Next process was running in this environment.
- No model checkpoint, LoRA, VAE, ComfyUI custom node, or InvokeAI model was installed or executed.
- No RTX 5070 GPU generation was performed.
- No real generated media file was returned by an upstream engine in this environment.
- No full browser interaction test, production Vite build, full TypeScript typecheck, or ESLint run completed.

## User setup requirements

Follow `docs/IMAGE_VIDEO_SETUP_GUIDE.md` (also shipped at `public/docs/IMAGE_VIDEO_SETUP_GUIDE.md`). Install one backend first, verify it in its own UI/API, configure `.env`, restart TagAI, and use **Check engines** before submitting a generation. Models and engine dependencies are separate installs and their individual licenses apply.


## v1.10.0 follow-up hardening

- SD.Next upstream generation responses are now read through a bounded streaming reader (64 MiB maximum) before JSON parsing. Both declared Content-Length and actual streamed bytes are checked; oversized bodies are cancelled.
- SD.Next non-success response bodies are capped at 64 KiB before being returned as diagnostic text, preventing an upstream error page from becoming an unbounded memory allocation or oversized API response.
- SD.Next diagnostic `info` is limited to 10,000 characters.
- Added tests for valid JSON, malformed JSON, declared-size overflow, streamed-size overflow, and bounded text responses.

### v1.10.0 validation

- Focused runnable test suite: 133 passed, 0 failed.
- This remains a source-level and helper-level test result. It does not establish live ComfyUI, InvokeAI, or SD.Next compatibility, GPU generation, browser end-to-end behavior, full dependency installation, full project typecheck, lint, or production build.
