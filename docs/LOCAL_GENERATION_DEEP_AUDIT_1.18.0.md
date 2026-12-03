# TagAI AppBuilder v1.18.0 — Local-generation audit continuation

## Scope

Continued the v1.17.0 audit with emphasis on request cancellation, local-engine adapter safety, regression coverage, and release packaging. No live image/video engine is installed in this environment, so provider runtime compatibility remains a target-machine check.

## New issue found and fixed

Long-running generation/enqueue calls did not consistently stop upstream work when a browser client disconnected. The media download routes already cancelled their upstream requests, but the SD.Next generation, InvokeAI enqueue, and ComfyUI submit routes could continue consuming GPU/engine resources after the client had gone away.

Changes:
- Added `createClientDisconnectAbortController`, which aborts only when the response closes before it has finished writing.
- Combined disconnect cancellation with the existing route-specific timeout for SD.Next (30 minutes), InvokeAI enqueue (15 seconds), and ComfyUI submit (15 seconds).
- Suppressed error responses when the downstream response is already destroyed, avoiding attempts to write a JSON error to a disconnected socket.
- Added unit coverage proving unfinished responses abort and normally completed responses do not.
- Added source-contract coverage ensuring all three long-running routes use the disconnect signal.

## Additional project/test issues fixed

- The README referenced `.env.example`, but the file was absent from the source archive. Added a documented, secret-free template with blank provider credentials, safe localhost defaults, and all three local image/video engine settings. Added a regression test that verifies the template exists and that credential values remain blank.
- A focused semantic TypeScript check exposed incorrect inferred `flatMap` union types in two workspace tests. Added explicit `ProjectFileNode` typing so the flattened generated project tree has a stable type. Replaced a real-looking account email in a test fixture with the reserved `example.invalid` domain.
- Added a regression test for the README's `.env.example` contract.

## Verification performed

- Targeted regression suite: **156 passed, 0 failed** across the application utility tests, path/security tests, local-generation helper tests, route source-contract tests, and 12 local-generation HTTP scenarios. The HTTP scenarios were run over real Node HTTP sockets using a temporary, minimal Express-API compatibility adapter because Express itself is not installed; the adapter was removed and is not included in the ZIP. This validates the route handlers and exercised HTTP behavior, but is not a substitute for rerunning against the real Express package. The 144 dependency-independent tests were rerun separately after the `.env.example` and TypeScript test-fixture fixes; the 12 HTTP scenarios had passed in the immediately preceding run with the same route code.
- TypeScript/TSX syntax parsing: **86 files, 0 syntax diagnostics** using the globally installed TypeScript 5.8.3 transpiler API.
- Semantic typecheck of `src/utils/*.ts`, `src/data/*.ts`, and `src/types/*.ts` (including utility tests): passed with global TypeScript 5.8.3.
- Semantic typecheck of local-generation helpers/router plus security/path modules: passed using a temporary minimal Express type declaration because real Express types are not installed. This is a scoped typecheck, not the full application check.
- JavaScript/CJS/MJS syntax checks: all project JS-family files passed `node --check`.
- `npm ci --dry-run --offline`: passed lockfile graph resolution (364 packages reported for installation); this was a dry run and installed nothing.
- Actual `npm ci --offline`: blocked with `ENOTCACHED` on the first uncached package tarball. The temporary test adapter was not retained in the project.
- `npm test`: blocked because the project `tsx` executable is not installed.
- `npm run typecheck`: blocked with TS2688 because `vite/client` is not installed.
- `npm run lint`: blocked because the `eslint` executable is not installed.
- `npm run build`: blocked because the `vite` executable is not installed.
- `npm run test:preview`: blocked because the `tsx` executable is not installed.
- Version metadata: package manifest, lockfile root, and metadata set to 1.18.0.
- Dependency installation: blocked. DNS lookup for `registry.npmjs.org` fails with `EAI_AGAIN`; no cached Express, Vite, React, tsx, or ESLint project dependencies are present.

## Still blocked / not claimed as passed

- Full `npm ci` and complete dependency graph installation
- Actual Express-backed HTTP integration suite (`server/local-generation-http.test.ts`); its route scenarios passed under the temporary compatibility adapter, but real Express itself remains unavailable
- Preview smoke suite (requires Vite and React)
- Full semantic TypeScript typecheck
- ESLint
- Vite production build
- Browser end-to-end tests against the built UI
- Live ComfyUI, InvokeAI, and SD.Next API/model/GPU tests
- Windows packaging and launcher execution on Windows 11 / NVIDIA hardware

These are not being marked as passed. The environment currently cannot fetch npm dependencies, does not expose an NVIDIA GPU runtime, does not have PowerShell installed, and does not contain the local engines or model weights. No mock engine result is represented as a live provider test.

## Security and adapter checks reviewed

- Engine endpoints are restricted to loopback hosts and redirects are rejected.
- API routes are mounted after session authentication and JSON body parsing is bounded.
- Prompt/graph structures, history output counts, and JSON response sizes have explicit bounds.
- ComfyUI/InvokeAI image proxies reject SVG and other non-allowlisted media types.
- Media streams have a 512 MiB ceiling, do not forward potentially stale upstream Content-Length, and abort on client disconnect.
- Filenames and output references reject path traversal and header-control characters.
- Long-running generation/enqueue requests now abort on client disconnect as well as timeout.

## Release decision

v1.18.0 is an audit continuation with additional verified regression coverage. It is **not certified as a fully verified production release** until dependency-backed, browser, live-engine, and Windows target-machine checks pass.
