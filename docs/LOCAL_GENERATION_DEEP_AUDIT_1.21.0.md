# TagAI AppBuilder v1.21.0 — Continued deep audit

## New defects found and fixed

### 1. Release-metadata test checked an obsolete guide
The release contract test hard-coded the v1.19.0 setup-guide paths. It therefore continued passing while the current v1.20.0 setup guide could drift or disappear without detection.

**Fix:** The test now derives both documentation paths from `package.json` version, asserts both files exist, checks their contents match, and verifies the guide identifies the active release.

### 2. Current setup guide linked to an obsolete guide
The v1.20.0 setup guide referred readers to the v1.19.0 local-generation guide. The README also pointed to v1.18.0 audit and setup documentation despite the project being v1.20.0.

**Fix:** Corrected the v1.20.0 cross-reference, generated matching v1.21.0 source/runtime setup guides, and updated README links to the current audit and setup guide.

## Verification performed in this pass

- Inspected the v1.20.0 ZIP source and release metadata.
- Confirmed the old test hard-coded v1.19.0 documentation while v1.20.0 guides existed.
- Confirmed the v1.20.0 setup guide contained a stale v1.19.0 cross-reference.
- Updated package, lockfile, metadata, README, and current-version documentation to v1.21.0.
- Added dynamic documentation-path assertions to the release contract test.
- Dependency-independent regression suite (including source-contract and release-metadata tests): **148 passed, 0 failed**. Command used the globally available ts-node ESM loader with specifier resolution; it deliberately excludes Express HTTP integration and Vite preview tests.
- TypeScript/TSX syntax transpilation: **87 files, 0 syntax diagnostics** using the globally installed TypeScript compiler API. This is syntax-only, not semantic typechecking.
- JavaScript/CJS/MJS syntax checks passed with `node --check`.
- Both v1.21.0 source/runtime setup-guide and deep-audit copies compare byte-for-byte.
- ZIP integrity check passed; archive scan found no `node_modules`, `dist`, `.git`, `.tagai_storage`, `scratch`, logs, or `.env`.
- Dependency installation was retried but timed out; dependency-backed test, full typecheck, lint, build, Express integration, and Vite preview results remain unverified.

## Release decision

v1.21.0 contains documentation/release-contract fixes. It is not certified as a complete production release. Full dependency-backed checks, real Express HTTP tests, Vite preview/build, Windows target testing, and live ComfyUI/InvokeAI/SD.Next generation remain open.
