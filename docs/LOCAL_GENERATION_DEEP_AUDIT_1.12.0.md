# TagAI AppBuilder v1.12.0 — Local Generation Hardening Audit

## Scope
This release continues from v1.11.0 and hardens ComfyUI workflow submission and history response processing. It does not claim live GPU/engine verification.

## Changes
- ComfyUI workflow prompt injection is now centralized in `applyComfyPrompt`.
- The workflow is cloned before modification; caller-owned objects are not mutated.
- The workflow must be an object with 1–5,000 nodes and serialize to no more than 8 MiB.
- Prompt node IDs must be numeric, input names are bounded, and prompt length is capped at 8,000 characters.
- ComfyUI history output extraction now deduplicates references and returns at most 100 items by default (maximum configurable limit 500).
- Filename and subfolder checks reject path separators, traversal, NUL, CR, and LF characters.
- ComfyUI diagnostic messages are limited to the most recent 100 entries, with tag/detail truncation to keep browser responses bounded.

## Tests executed
- Runnable Node/TypeScript test subset: 139 passed, 0 failed.
- Added coverage for valid/invalid ComfyUI workflow prompt injection, no-mutation behavior, output deduplication and limits, and bounded diagnostic messages.
- ZIP integrity and release manifest consistency checked.
- TypeScript/TSX syntax transpilation performed separately.

## Not verified
- `npm ci` did not complete within the five-minute environment limit; full dependency installation remains unavailable.
- No full TypeScript project typecheck, ESLint run, or Vite production build is claimed.
- No real Express HTTP route integration tests were added in this release. Existing route tests include source-contract checks and pure helper tests.
- No running ComfyUI, InvokeAI, or SD.Next instance was available. No real generation, GPU execution, model loading, or media playback was tested.

## Residual risks / next work
1. Extract the local-generation endpoints into an injectable router module and run HTTP-level tests against the actual handlers.
2. Verify engine-specific auth, status, timeout, malformed response, cancellation, and media-stream disconnect behavior with mocked upstream HTTP servers.
3. Perform real engine tests with a ComfyUI workflow, InvokeAI executable graph, and SD.Next model on a machine with the engines installed.
4. Re-run the full `npm run verify` pipeline after dependencies can be installed.
