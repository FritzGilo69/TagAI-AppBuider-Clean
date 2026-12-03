# TagAI AppBuilder v1.15.0 — Remaining Gap Fix Audit

## Scope

This release addresses the remaining local-generation risks identified in the v1.14.0 audit: unbounded media streaming, weak media MIME validation, lack of a production middleware request test, and missing real client-disconnect cancellation coverage.

## Implemented

1. Added a 512 MiB default media streaming ceiling for ComfyUI and InvokeAI media proxy routes. The limit is injectable in tests and validated at router construction.
2. Rejects oversized declared Content-Length values before streaming.
3. Adds a streaming byte counter for chunked/unknown-length responses and aborts the transfer when the limit is exceeded.
4. Uses Node's `pipeline()` to coordinate stream completion and propagate errors across upstream, limiter, and downstream response.
5. Restricts InvokeAI image media types to PNG, JPEG, WebP, and GIF.
6. Adds HTTP tests that mount the actual `requireSession` middleware before the production router, checking 401 without a token and success with the session token.
7. Adds HTTP tests for declared/streamed size ceilings and browser disconnect cancellation.

## Verification performed

- Existing non-Express regression suite: **139 passed, 0 failed**.
- TypeScript/TSX syntax transpilation: **86 files, 0 syntax diagnostics**.
- New HTTP tests: implemented but **not executed** because dependency installation could not complete.
- `npm ci --no-audit --no-fund`: timed out in this environment.
- Full typecheck, ESLint, production build, and real ComfyUI/InvokeAI/SD.Next engine smoke tests: not verified.

## Remaining limitations

The byte ceiling is intentionally generous for large video outputs; deployments with limited memory/disk/network should lower it through the router option when embedding the router. The normal server currently uses the 512 MiB default. The new tests need to be run in an environment with registry access and the project's locked dependencies. Actual engine compatibility still requires live engine/model testing.

## Recommended next steps

1. Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` on a machine with registry access.
2. Perform a full-server authentication and API smoke test from the packaged launcher.
3. Run real ComfyUI image/video, InvokeAI image, and SD.Next image jobs, including a large video transfer.
