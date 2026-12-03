# TagAI AppBuilder v1.23.0 — Continued Windows packaging audit

## Defects found and fixed

### 1. Portable Vite preview omitted Vite config plugins and their runtime closure
The Windows packager included Vite and Rolldown but omitted `@vitejs/plugin-react` and `@tailwindcss/vite`, both imported by the repository's `vite.config.ts`. It also omitted Tailwind's runtime dependencies and the Windows x64 native Oxide package. Generated-project previews load the repository Vite config, so the packaged preview could fail during config loading even though the main app starts.

**Fix:** Added the two Vite config plugins, Tailwind runtime packages, their required dependency closure, and `@tailwindcss/oxide-win32-x64-msvc` to the Windows package list. Added a release-contract test that verifies every required package is pinned and listed for packaging.

### 2. Packager silently skipped missing dependencies
The packaging loop previously continued when a required package was absent from the build machine's `node_modules`. That could create a launcher package that reported success while lacking runtime dependencies.

**Fix:** Packaging now throws a clear error when a required Windows preview dependency is missing. Build on Windows x64 after `npm ci` so the platform-specific optional native packages are installed.

### 3. Packager could silently retain stale dependencies after copy failures
When copying a dependency failed but a previous packaged copy existed, the packager logged a warning and continued. A new server/config could therefore be paired with an old native package.

**Fix:** Copy errors now fail the packaging step. A stale dependency is never accepted as a successful refresh.

## Verification performed

- Dependency-independent Node/TypeScript regression subset: **150 passed, 0 failed**.
- Includes new release-contract coverage for the Vite config plugin dependency closure, lockfile entries, and fail-fast packaging behavior.
- `node --check scripts/package-exe.js`: passed.
- `node --check native/windows-launcher.cjs`: passed.
- Full TypeScript/TSX syntax transpilation and JavaScript syntax scans are rerun during packaging audit; results are recorded in the accompanying audit summary.
- Release metadata, docs-copy equality, ZIP integrity, and archive exclusions checked.

## Not verified / release blockers

- npm registry is unreachable from this environment; required packages cannot be installed here.
- Full semantic typecheck, ESLint, Vite production build, actual Express HTTP tests, and Vite preview smoke tests remain unverified.
- The Windows x64 package has not been built or executed on Windows. The native package inclusion is verified against lockfile and source only.
- Live ComfyUI, InvokeAI, and SD.Next generation with models/GPU remains untested.

## Release decision

v1.23.0 fixes three reproducible Windows preview packaging defects and adds regression coverage. It is not a certified production release. The phase remains open until dependency-backed, Windows-host, browser, and live-engine gates are executed.
