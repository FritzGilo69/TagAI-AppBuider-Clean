# TagAI AppBuilder v1.24.0 — Windows build pipeline audit

## Defects found and fixed

### 1. Windows build could report success after failed copy/package stages
The batch file checked the frontend build and server bundle, but did not immediately check the asset copier, four file-copy commands, or packager. It could continue after a failed copy and print `BUILD COMPLETE!`.

**Fix:** Every build/copy/package stage now checks `errorlevel` immediately and exits through a failure path. The script verifies the generated server bundle, frontend entry point, assets directory, launcher scripts, VBS launcher, and package manifest before displaying success.

### 2. Asset copier accepted missing/empty frontend output
The copier previously called `cpSync` without an explicit preflight for a missing or empty Vite asset directory.

**Fix:** It now rejects missing, non-directory, empty, or unsupported asset entries, creates the destination parent, copies into a clean mirror, and verifies each copied file with SHA-256.

### 3. Packager did not independently validate build artifacts
Running the packager directly could create launcher metadata even when the server bundle, frontend entry point, launcher scripts, or assets were absent.

**Fix:** The packager now validates all required inputs before generating launcher files.

### 4. Bundled Node runtime freshness was inferred from file size
The runtime copy logic treated equal file sizes as proof that the packaged `node.exe` matched the build runtime. Distinct binaries can have equal sizes.

**Fix:** Runtime freshness is now checked using SHA-256 content hashes before and after copying.

## Verification performed

- Dependency-independent regression suite: **153 passed, 0 failed** (includes nine release-contract tests).
- TypeScript/TSX syntax transpilation: **87 files, 0 diagnostics**.
- `node --check scripts/package-exe.js`, `scripts/copy-windows-assets.js`, and `native/windows-launcher.cjs`: passed.
- Asset copier executed against temporary fixtures: nested asset copy passed and empty-source rejection passed; temporary output was removed.
- Metadata consistency, documentation-copy equality, ZIP integrity, and archive exclusions checked.

## Not verified / release blockers

- Full `npm ci`, semantic typecheck, ESLint, Vite production build, Express HTTP integration tests, and Vite preview smoke tests are not verified because dependencies could not be installed in this environment (npm registry DNS failure).
- The Windows batch file, Windows x64 native runtime, Edge app mode, and actual portable package have not been executed on a Windows host.
- Live ComfyUI, InvokeAI, and SD.Next generation with real models/GPU remains untested.

## Release decision

v1.24.0 fixes the identified Windows packaging failure paths, but this is not a certified production release. Keep this phase open until dependency-backed checks, Windows-host build/launch tests, browser smoke tests, and live engine/GPU tests are completed.
