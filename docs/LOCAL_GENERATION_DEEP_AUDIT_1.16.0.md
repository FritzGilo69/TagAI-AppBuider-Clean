# TagAI AppBuilder v1.16.0 — Final local-generation hardening audit

## Source and scope

- Source archive: TagAI AppBuilder v1.15.0.
- Release target: v1.16.0.
- Scope: local ComfyUI, InvokeAI, and SD.Next adapter routes, media proxy behavior, request authentication wiring, regression tests, release metadata, and package integrity.

## Defects found and fixed during this pass

1. **Active SVG could pass the ComfyUI media proxy.** The previous content-type check accepted every `image/*` type, including `image/svg+xml`. The proxy now allows only PNG, JPEG, WebP, GIF, and a defined set of video MIME types. For `application/octet-stream`, it infers a safe MIME type only from a known output extension; otherwise it rejects the response.
2. **InvokeAI SVG responses were not explicitly rejected.** InvokeAI image proxy now uses the same explicit raster-image allowlist (PNG, JPEG, WebP, GIF).
3. **Upstream Content-Length was forwarded to downstream clients.** Fetch can transparently decode an upstream body, making the upstream Content-Length inappropriate for the streamed bytes. The proxy no longer forwards that header; it streams the body and lets the downstream server frame it.
4. **Inline output filenames were inserted into a quoted response header with only partial sanitization.** The filename is now restricted to a short ASCII-safe character set before it is placed in Content-Disposition.
5. **Some status/error media responses were not explicitly canceled when their body was unused.** Added cancellation for unused response bodies in engine status checks, media errors, ComfyUI status errors, and interrupt responses.
6. **A regression source-contract test expected the old Content-Length expression.** Updated it to assert that the upstream length is inspected for the size limit and is not forwarded downstream.
7. **The media MIME and filename policy needed dependency-independent coverage.** Moved these pure helpers into `localGeneration.ts` and added direct tests for SVG/HTML rejection, known octet-stream extensions, filename delimiter/control-character cleanup, and length bounds.

## Changes in v1.16.0

- Strict ComfyUI media MIME allowlist and known-extension fallback for octet-stream.
- Strict InvokeAI raster-image MIME allowlist.
- Safe inline filename normalization.
- No forwarding of upstream Content-Length to media clients.
- Explicit cancellation of upstream bodies when a route does not consume them.
- New HTTP tests for SVG rejection, filename sanitization, and downstream Content-Length behavior.
- Updated package, lockfile, metadata, README, and setup documentation to version 1.16.0.

## Verification performed

- Existing regression command (Node 22 with globally installed ts-node ESM loader): **141 passed, 0 failed**.
- TypeScript/TSX syntax transpilation: **86 files, 0 syntax diagnostics**.
- Version fields in package.json, package-lock.json, and metadata.json: all 1.16.0.
- Documentation public copy: byte-identical to source copy.
- ZIP integrity: checked at packaging.

## Verification blocked by environment

- `npm ci --no-audit --no-fund` was attempted and timed out. The npm log shows registry fetch failures with `EAI_AGAIN` while retrieving a locked package (`@tailwindcss/oxide-wasm32-wasi`).
- The installed dependency tree is incomplete and does not contain Express/tsx/Vite/ESLint. Therefore the actual HTTP integration tests (including newly added tests), full `npm run typecheck`, `npm run lint`, `npm run build`, and preview smoke test could not be executed.
- The 141 passing tests are the dependency-independent regression subset; they do **not** include `server/local-generation-http.test.ts`.
- No running ComfyUI, InvokeAI, or SD.Next engine/model was available, so actual image/video generation, GPU behavior, and real workflow compatibility remain unverified.

## Release decision

The code and package are prepared as v1.16.0, but a fully green release gate cannot be claimed in this network-restricted environment. Before treating the project as fully verified or moving to a feature phase, run the complete pipeline on a machine with npm registry access:

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:preview
```

Then run real smoke tests against each supported local engine on the target hardware. A clean static audit cannot prove compatibility with every model, custom node, GPU driver, OS, or third-party engine version.
