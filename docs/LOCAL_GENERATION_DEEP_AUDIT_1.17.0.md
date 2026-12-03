# TagAI AppBuilder v1.17.0 — Continued local-generation audit

## Scope

Continued from the v1.16.0 release candidate. This pass rechecked the ComfyUI, InvokeAI, and SD.Next local-generation adapter paths, the media proxy regression tests, release metadata, and the available verification environment.

## Additional defect found and corrected

The v1.16.0 HTTP regression test attempted to prove filename-header sanitization by sending a filename containing both a quote and CR/LF, while expecting HTTP 200. The route correctly rejects CR/LF during input validation, so the test's expected status contradicted the implementation and would fail when the Express integration suite finally ran.

The test now separates the two cases:

1. A CR/LF filename must return HTTP 400 before response-header construction.
2. A quote-only filename is accepted as a media reference, and the generated Content-Disposition value must not contain quote or control characters.

No production route behavior was weakened to satisfy the test.

## Verification performed

- Dependency-independent regression suite: **141 passed, 0 failed** using the globally available Node 22 + ts-node loader. This is a partial suite and excludes the Express HTTP integration tests and preview smoke tests.
- TypeScript/TSX parser check: **86 files, 0 syntax diagnostics**.
- Preview smoke suite attempted: blocked because the project dependency `vite` is not installed; its test hooks fail during module resolution.
- Full `tsc --noEmit` attempted: blocked immediately because `vite/client` type definitions are unavailable.
- npm registry reachability checked with `npm ping`: DNS resolution failed with `EAI_AGAIN registry.npmjs.org`.
- Package lock, package manifest, and metadata version fields updated consistently to 1.17.0.

## Still not verified — release gate remains open

The following are not marked as passed:

- `npm ci` / complete dependency installation
- Express HTTP integration tests (`server/local-generation-http.test.ts`)
- Complete `npm test` including all server tests
- Full TypeScript typecheck
- ESLint
- Vite production build
- Preview smoke tests
- Live ComfyUI image and video generation with installed workflows/custom nodes/models
- Live InvokeAI graph enqueue and image retrieval
- Live SD.Next image generation, including configured authentication
- Windows launcher/package execution and target-machine GPU/driver compatibility

These checks require the locked npm dependencies and/or a target machine with the respective local engines and model assets. The current environment has no npm registry DNS access and no Express, Vite, tsx, or ESLint installation. Fabricating a substitute framework or marking skipped checks as passed would not be reliable verification.

## Commands to complete the release gate

Run from the extracted v1.17.0 project directory on a machine with registry access:

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:preview
```

Then perform the real-engine smoke tests in `docs/LOCAL_GENERATION_SETUP_GUIDE_1.17.0.md`.

## Release decision

v1.17.0 contains the corrected HTTP test expectation and is packaged as an audit continuation. It is **not certified as a fully verified release** until the blocked dependency-backed and real-engine checks are executed.
