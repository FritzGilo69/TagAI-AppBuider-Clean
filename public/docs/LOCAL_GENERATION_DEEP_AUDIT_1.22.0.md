# TagAI AppBuilder v1.22.0 — Continued deep audit

## Defect found and fixed

### Portable Windows Vite preview omitted the native Rolldown binding
The Windows packaging allowlist copied Vite 8 and `rolldown`, but omitted `@rolldown/binding-win32-x64-msvc`. Vite 8 uses Rolldown, which requires this platform-native package on Windows x64. The app could start while bundled Vite project previews failed at runtime.

**Fix:** Added the Windows x64 native binding to `scripts/package-exe.js`. Added a release-contract test that verifies the package is present in `package-lock.json`, is marked for Windows x64, and is included in the packaging allowlist.

## Verification performed

- Inspected the actual v1.21.0 archive and Windows packaging script.
- Confirmed lockfile contains `@rolldown/binding-win32-x64-msvc` version 1.2.19 with `os: [win32]` and `cpu: [x64]`.
- Added the package to the Windows package allowlist.
- Added a regression test for the lockfile/platform/package-list contract.
- Dependency-independent Node/TypeScript regression subset: **149 passed, 0 failed**. This includes source-contract, pure helper, utility, path/security, and release metadata tests; it excludes `server/local-generation-http.test.ts` and `server/preview-smoke.test.ts`.
- TypeScript/TSX syntax transpilation: **87 files, 0 syntax diagnostics** (global TypeScript compiler API; syntax-only, not semantic typechecking).
- JavaScript/CJS/MJS syntax: passed with `node --check`.
- Release metadata tests: **5 passed, 0 failed**.
- `npm ci --dry-run --offline --no-audit --no-fund`: lockfile graph resolved 364 packages; this was a dry-run only.
- Actual `npm ci --offline` failed because `yocto-queue@0.1.0` is not cached. Online registry and alternate CDN/mirror DNS probes failed to resolve.
- Full `tsc --noEmit` attempted and blocked by missing `vite/client` declarations. ESLint and Vite are not installed, so lint/build cannot run.
- Verified version consistency, docs copies, archive integrity, and release exclusions.

## Still not verified

The npm registry cannot be resolved from this execution environment (`Could not resolve host: registry.npmjs.org`; alternate mirror and jsDelivr hostnames also fail DNS). The project has no installed `node_modules` and the npm cache is empty. Therefore these are not claimed as passed:

- Full `npm ci` / dependency installation.
- Full semantic TypeScript typecheck and ESLint.
- Vite production build.
- Actual Express-backed HTTP integration suite.
- Vite preview smoke suite.
- Windows launcher and real bundled Vite preview on Windows x64.
- Real ComfyUI, InvokeAI, and SD.Next generation with models/GPU.

The native-binding fix is verified against the committed lockfile and packager source, not by executing a Windows build.

## Release decision

v1.22.0 fixes a concrete Windows preview packaging defect. It is not certified as a complete release because dependency-backed, Windows-host, browser, and live-engine gates remain unexecuted. The phase remains open.
