# TagAI AppBuilder v1.20.0 — Continued deep audit

## New defects found and fixed

### 1. `npm start` invoked TypeScript directly through Node
The package manifest used `node server.ts`. On the installed Node.js 22.16.0 runtime, `node --check server.ts` fails with `ERR_UNKNOWN_FILE_EXTENSION` for `.ts`. The README recommends Node 22 LTS, so the script was not compatible with the documented runtime range.

**Fix:** `npm start` now runs `tsx server.ts`, matching the existing `npm run dev` / preview execution model.

### 2. `npm run clean` used a POSIX-only command
The script used `rm -rf dist server.js`, which is not available in the default Windows Command Prompt. TagAI documents Windows as a supported platform.

**Fix:** Added `scripts/clean.js`, using Node's built-in `fs.rmSync` with `force` and `recursive`. This is cross-platform and only removes the two generated targets.

### Regression coverage
Added a release-contract test that asserts:
- `start` uses `tsx server.ts`;
- `clean` uses the Node cleanup script;
- the cleanup script exists.

## Checks run in this pass

- Dependency-independent unit and source-contract suite: **148 passed, 0 failed**.
- TypeScript/TSX syntax transpilation: **87 files, 0 diagnostics** (global TypeScript compiler API).
- JavaScript/CJS/MJS syntax: passed with `node --check`.
- `node --experimental-strip-types --check server.ts`: passed, confirming Node's parser accepts the server source when explicitly asked to strip types.
- `scripts/clean.js` smoke test: created dummy `dist/` and `server.js`, ran the script, verified both were removed.
- `npm ci --dry-run --offline --no-audit --no-fund`: lockfile graph resolution completed and reported 364 packages. This is only a dry-run; it did not install dependencies.
- ZIP integrity and release archive exclusions: verified after packaging.

## Still blocked or not yet verified

- Direct online registry probe failed with `EAI_AGAIN` resolving `registry.npmjs.org`.
- `npm run typecheck` is blocked because `vite/client` declarations are not installed.
- `npm run lint` is blocked because ESLint is not installed.
- `npm run build` is blocked because Vite is not installed.
- Full `npm test` cannot execute because the `tsx` package is not installed. The 148 tests above were run through the available global ts-node ESM loader and explicitly exclude `server/local-generation-http.test.ts` and `server/preview-smoke.test.ts`.
- The actual Express-backed HTTP integration tests have not been run against the real Express package. Earlier compatibility-adapter runs are not equivalent to Express and are not counted in the 148.
- Preview/browser smoke tests have not run because Vite is unavailable.
- No actual ComfyUI, InvokeAI, SD.Next model/GPU generation or Windows PowerShell/portable-launcher test is claimed.

## Release decision

v1.20.0 fixes two reproducible cross-platform/runtime command defects and adds regression coverage. The phase remains open: dependency-backed tests, typecheck, lint, production build, actual Express HTTP tests, preview/browser tests, and real engine/Windows hardware tests remain release gates. Do not treat the offline lockfile dry-run or syntax-only transpilation as substitutes for those checks.
