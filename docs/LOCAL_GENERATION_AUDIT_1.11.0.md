# TagAI AppBuilder v1.11.0 — focused hardening and audit report

## Release base

This release is based on the recovered v1.10.0 archive. Existing ComfyUI, InvokeAI, and SD.Next integration changes are retained.

## Findings and changes

### 1. Unbounded upstream JSON parsing in InvokeAI and ComfyUI routes

The previous release applied a 64 MiB streaming limit to SD.Next generation responses, but several InvokeAI and ComfyUI routes still called `response.json()` directly. A compromised, misconfigured, or malfunctioning local engine could return an unexpectedly large JSON body and cause high memory use in the TagAI server.

**Correction:** local engine JSON responses for InvokeAI enqueue, InvokeAI job polling, ComfyUI status, ComfyUI submission, and ComfyUI history now pass through `readJsonLimited` with an 8 MiB maximum. The reader checks a declared Content-Length and the actual streamed byte count before parsing. Existing SD.Next generation limits remain in place.

### 2. Unbounded InvokeAI output-reference extraction

InvokeAI queue results are nested structures. The old traversal was depth-limited but did not cap the number of output references and did not reject unsafe image names at extraction time.

**Correction:** added `extractInvokeImages`, which has cycle protection, a maximum traversal depth of 12, a maximum of 100 image references, duplicate-name elimination, and validation rejecting path separators, control characters, `..`, and overlong names.

## Validation performed

- Focused regression suite: **135 passed, 0 failed**.
- Targeted local image/video tests: **21 passed, 0 failed**.
- TypeScript/TSX syntax transpilation: **84 files, 0 syntax diagnostics**.
- Version metadata: `package.json`, both root lockfile version fields, and `metadata.json` updated to `1.11.0`.
- Setup guide copied to `public/docs/` for the production static asset path.

### Test command

```bash
TS_NODE_TRANSPILE_ONLY=true TS_NODE_COMPILER_OPTIONS='{"module":"NodeNext","moduleResolution":"NodeNext","allowImportingTsExtensions":true}' node --experimental-specifier-resolution=node --loader /opt/nvm/versions/node/v22.16.0/lib/node_modules/ts-node/esm.mjs --test src/utils/*.test.ts server/paths.test.ts server/security.test.ts server/local-ai-routes.test.ts server/local-generation.test.ts
```

## Not verified — important limitations

- `npm ci --no-audit --no-fund` timed out after 300 seconds.
- Full `npm run typecheck`, `npm run lint`, and `npm run build` were therefore not completed.
- The existing `local-ai-routes.test.ts` checks source wiring and route contracts; it is **not** a live HTTP integration test. The planned extraction of an injectable route factory and HTTP-level tests is still outstanding.
- No live ComfyUI, InvokeAI, or SD.Next engine was available. No model weights, custom nodes, GPU generation, browser workflow, or real media transfer was exercised.
- This release does not claim full end-to-end verification.

## Recommended next engineering step

Extract the local generation endpoints into an injectable Express router/factory, then run HTTP tests against an ephemeral local server with a mocked upstream engine. After those tests pass, validate actual workflows against installed ComfyUI, InvokeAI, and SD.Next instances.
