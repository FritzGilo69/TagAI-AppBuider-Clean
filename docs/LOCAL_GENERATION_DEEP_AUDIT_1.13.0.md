# TagAI AppBuilder v1.13.0 — Local Generation Deep Audit

## Scope
Continues from v1.12.0. This upgrade targets unbounded or weakly bounded data handling in InvokeAI and SD.Next response paths. It does not claim live engine or GPU verification.

## Findings and fixes

1. **InvokeAI graph size and complexity were not bounded.** The prompt injection helper cloned a graph but did not enforce serialized size, node count, or edge count. It now rejects graphs larger than 8 MiB, graphs outside 1–5,000 nodes, and graphs with more than 20,000 edges. It also handles serialization failures and non-JSON values with a controlled validation error.
2. **InvokeAI result traversal had depth and cycle protection but no global work budget.** A wide response could still force excessive iteration. Traversal now stops after 20,000 visited objects and breaks collection loops when the budget is reached.
3. **SD.Next base64 validation was permissive.** The previous parser accepted strings matching a loose base64 character pattern and did not enforce a decoded-byte ceiling. It now checks the PNG/JPEG/WebP data-URI form or raw base64, rejects malformed/non-canonical encodings, and limits each decoded image to 30 MiB. The existing four-image cap remains.
4. **Documentation and tests were behind the implemented safety limits.** Added regression cases for graph node/edge bounds, SD.Next malformed and over-limit data, and wide InvokeAI result traversal. Updated the in-app setup guide and README.

## Verification performed

- Focused Node/TypeScript regression command: **139 passed, 0 failed**.
- Tests include existing application utility, security, path, local-generation helper, and local-route source-contract suites.
- The 139-test command intentionally ran the utility, security, path, local-generation helper, and local-route source-contract suites. It did not run `server/preview-smoke.test.ts`, which imports Vite and requires the missing project dependencies. The route wiring tests inspect source text; they are not HTTP integration tests.
- Version values in `package.json`, `package-lock.json`, and `metadata.json` are set to `1.13.0`.
- Public and source copies of the local image/video setup guide are kept identical.

## Still not verified / remaining gaps

1. **Actual HTTP integration:** local-generation endpoints are still declared inline in `server.ts`. No HTTP server test drives the real Express handlers against mocked upstream ComfyUI, InvokeAI, and SD.Next servers. This remains the highest-priority next upgrade.
2. **Dependency installation and full verification:** the previous release's `npm ci` attempt timed out. Full `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run verify` must be run in an environment where dependencies install successfully.
3. **Live engines:** no real ComfyUI, InvokeAI, or SD.Next server/model/GPU was available. Workflow compatibility, engine authentication variants, cancellation semantics, and actual media decoding/playback remain unverified.
4. **SD.Next format/content validation:** the parser validates data encoding and size but does not decode image pixels or verify that the payload's magic bytes match its declared MIME type. Browser decoding remains the final format check.
5. **Resource ceilings are per image:** the 30 MiB decoded ceiling applies to each of up to four returned images. The upstream JSON reader also limits the entire response to 64 MiB, but memory use can still be significant for large outputs.

## Recommended next work

Extract the local-generation handlers into an injectable Express router/factory. Inject `fetch`, environment configuration, and timeout behavior. Test real HTTP requests and responses against local mock upstream servers, including authentication, malformed JSON, oversized bodies, redirect rejection, timeouts, client disconnects, media streaming, and status/error mapping. Then complete the full install/typecheck/lint/build pipeline and a manual smoke test with each real engine.
