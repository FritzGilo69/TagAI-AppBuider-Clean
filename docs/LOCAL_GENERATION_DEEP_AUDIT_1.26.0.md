# TagAI AppBuilder v1.26.0 — Windows packaging dependency and launcher readiness audit

## Newly discovered defects

### 1. Windows packaging required packages that do not exist in the lockfile
The v1.25.0 packager still had a hand-maintained list containing `clsx` and `tailwind-merge`. Neither package exists in this project's lockfile, and neither is imported by the current source. The packager therefore failed its own required-dependency preflight even after a successful `npm ci`.

### 2. The manually maintained dependency list could omit future transitive dependencies
The list copied known packages, but it did not calculate the full dependency graph. A new transitive dependency of Vite, the React plugin, Tailwind, React DOM, or esbuild could be absent from the portable package while the packager still considered its list complete.

### 3. Nested dependency paths were not represented by the flat list
npm lockfiles can contain nested `node_modules` package entries when versions conflict. Copying only top-level package names is not sufficient to recreate those resolution paths in a portable package.

### 4. Launcher readiness could retry forever on repeated non-200 health responses
The launcher incremented its retry counter after an HTTP response other than 200 but did not check the retry ceiling in that branch. A server that remained alive while consistently returning a non-200 health response could leave startup waiting indefinitely.

## Fixes in v1.26.0

- Added `scripts/windows-preview-dependencies.js`, which resolves the Windows x64 preview package dependency closure from `package-lock.json`.
- The resolver includes required dependencies and compatible optional dependencies, respects OS/CPU restrictions, resolves nested npm package locations, and fails closed if a required dependency is absent from the lockfile.
- Removed the phantom `clsx` and `tailwind-merge` requirements. The resolver now includes transitive packages such as `@jridgewell/resolve-uri` and `scheduler` when they are part of the locked dependency graph.
- Updated `scripts/package-exe.js` to copy the calculated dependency closure instead of relying on a second hand-maintained dependency list. Missing installed package directories and copy errors remain fatal.
- Extracted health polling into `native/launcher-health.cjs`. It retries transient failures, accepts a later HTTP 200, and rejects after a configurable finite attempt budget. The canonical Windows build script copies this helper into the portable package, and the packager preflights it as a required artifact.
- Added regression tests for lockfile closure, missing required dependency failure, Windows x64 platform filtering, health recovery after transient 503 responses, and a hard stop after the configured retry budget.

## Verification performed

- Dependency-independent test subset: **160 passed, 0 failed**.
- TypeScript/TSX syntax transpilation: **85 files, 0 syntax diagnostics**. This is syntax validation, not semantic typechecking.
- `node --check` passed for `scripts/package-exe.js`, `scripts/windows-preview-dependencies.js`, `scripts/copy-windows-assets.js`, `native/windows-launcher.cjs`, and `native/launcher-health.cjs`.
- Version contract tests passed; source/public audit and setup guide copies are byte-identical.
- A packager simulation using temporary fixture packages copied all **45/45** calculated dependency entries and generated the Windows package manifest and VBS launcher. A negative simulation removed Vite and confirmed packaging failed with the expected missing-dependency error. This validates the packaging copy logic, not actual native package execution on Windows.
- The dependency resolver was run against the committed lockfile and produced a 45-entry Windows x64 dependency closure. It includes the required Windows x64 Rolldown and Tailwind native packages and excludes incompatible Windows ARM64/Linux/macOS native packages.
- The project ZIP will be integrity-tested after archive creation.

## Not verified — release blockers

- `npm ci` was attempted but timed out in this environment. `node_modules` was removed afterward so no partial installation is included in the release archive.
- Because dependencies could not be installed, full semantic TypeScript typecheck, ESLint, Vite production build, real Express HTTP integration tests, and Vite preview smoke tests were not run.
- The Windows batch build, Windows x64 native package loading, actual portable launcher, Edge app mode, and generated-project preview still require a Windows x64 host.
- Live Ollama, ComfyUI, InvokeAI, SD.Next, model downloads, and RTX/GPU generation have not been run as part of this pass.

## Release decision

v1.26.0 fixes a deterministic Windows packaging blocker and a launcher readiness hang, with regression tests for both. **The audit phase is still open.** Do not treat the passing dependency-independent suite or syntax transpilation as proof of a successful Windows release. The remaining dependency-backed and host-specific gates must be completed before the phase can honestly be declared finished.
