# TagAI AppBuilder v1.14.0 — Local Generation HTTP Audit

## Scope

This phase addresses the highest-priority v1.13.0 gap: local-generation routes were inline in the main server file and could only be checked through source-contract tests. The routes have now been extracted into an injectable Express router and request-level tests have been added.

## Changes

1. **Route separation:** ComfyUI, InvokeAI, and SD.Next endpoints now live in `server/localGenerationRouter.ts`. The main server mounts this router after `/api` session authentication and JSON parsing, preserving the existing middleware order.
2. **Dependency injection:** `createLocalGenerationRouter` accepts an environment object and `fetch` implementation. Production behavior defaults to `process.env` and native `fetch`; tests can control upstream engine responses without changing production handler code.
3. **HTTP request tests:** `server/local-generation-http.test.ts` starts an Express server, sends actual HTTP requests through the production router, and mocks the upstream engine calls. Coverage includes ComfyUI prompt submission and no-mutation behavior, upstream error mapping, SD.Next settings and Basic authentication, InvokeAI prompt injection and Bearer authentication, path traversal and queue-ID rejection, and loopback-only upstream URL enforcement.
4. **Source-contract tests:** Existing route wiring tests now inspect the extracted router and verify it is mounted after authentication and JSON parsing.

## Verification status

- `npm ci --no-audit --no-fund` was attempted but timed out.
- `npm ci --offline --no-audit --no-fund` failed because the npm cache does not contain the locked `yocto-queue@0.1.0` tarball.
- The HTTP test file was attempted with the globally available TypeScript loader but could not start because Express was not installed in the working tree after the interrupted dependency installation.
- Therefore, **the new HTTP integration tests are implemented but not executed in this environment**.
- Full TypeScript typecheck, ESLint, production build, and live ComfyUI/InvokeAI/SD.Next generation are also not verified.

## Important remaining risks

1. The new test suite mocks upstream engine calls; it does not run actual engine daemons or validate model/workflow compatibility.
2. The tests cover representative HTTP paths but not every route branch. In particular, streaming cancellation under a real client disconnect, large/chunked upstream response handling, all InvokeAI polling states, and timeout races need additional tests.
3. The router is mounted after the existing authentication middleware in `server.ts`; a full server-level test should verify unauthenticated requests remain blocked after all middleware is initialized.
4. The app still needs a clean `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` in a dependency-capable environment.

## Recommended next phase

Run the full pipeline on a machine with registry access, expand HTTP tests for media streaming and cancellation, and add a server bootstrap test for authentication ordering. Then run a manual smoke test against each actual local engine.
