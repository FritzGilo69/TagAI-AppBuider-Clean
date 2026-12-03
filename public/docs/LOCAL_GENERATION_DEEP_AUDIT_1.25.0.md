# TagAI AppBuilder v1.25.0 — Windows launcher and workflow audit

## Defects found and fixed

### 1. In-app Windows build instructions bypassed the canonical build safeguards
The app's Windows packaging response embedded a second batch script that rebuilt and copied files directly. It omitted the current fail-fast checks and could drift from `scripts/build-windows-exe.bat`.

**Fix:** The in-app response no longer generates a second batch file at the canonical script's own path. It directs users to the existing `npm run build:windows` command, which invokes the single fail-closed script. This avoids both stale duplicate logic and accidental self-recursion. A regression test prevents a duplicate generated build script from returning.

### 2. In-app packaging response claimed to package arbitrary imported projects
The response labeled the TagAI-specific Windows launcher as ready for whichever project was open, showed the target project's path, and marked fictitious file changes and validation steps as applied. The build pipeline actually packages the TagAI AppBuilder workspace and cannot automatically package an unrelated imported project.

**Fix:** The response now explicitly limits the pipeline to the TagAI AppBuilder workspace, states that arbitrary imported projects need their own compatible build configuration, removes fictitious `fileChanges`, and leaves the Windows-host execution step pending rather than claiming it was tested.

### 3. Launcher startup could terminate other active TagAI installations
The launcher queried all Windows Node processes and forcibly terminated processes whose executable path or command line matched broad TagAI patterns. Starting a second installation could therefore interrupt a user's already-running workspace.

**Fix:** Removed process-wide stale-server termination. The launcher now relies on its existing localhost port discovery and selects another available port without killing unrelated or separately launched TagAI instances.

### 4. Server spawn errors waited for the readiness timeout
The child process emitted an `error` event when the executable could not start, but the readiness promise only rejected on process exit or after 30 seconds.

**Fix:** The readiness promise now rejects immediately on the child's `error` event and preserves the actionable error message in the launcher log.

### 5. Edge browser-mode nonzero exit did not trigger fallback
The app-mode branch had a default-browser fallback for Edge startup errors, but the normal browser-mode branch only handled the `error` event and ignored nonzero process exits.

**Fix:** Browser mode now logs a nonzero Edge exit and requests the default browser as a fallback.

## Verification performed

- Added regression tests for single-source-of-truth in-app build instructions, truthful imported-project scope, non-destructive multi-instance startup, immediate spawn-error rejection, and browser-mode fallback.
- `node --check native/windows-launcher.cjs`, `scripts/package-exe.js`, and `scripts/copy-windows-assets.js`: passed.
- Dependency-independent regression suite: **155 passed, 0 failed**. TypeScript/TSX syntax transpilation: **87 files, 0 diagnostics**. Version consistency and documentation parity: passed; ZIP integrity: pending archive creation.

## Not verified / release blockers

- Full `npm ci`, semantic TypeScript typecheck, ESLint, Vite production build, Express HTTP integration tests, and Vite preview smoke tests are not certified in this environment because npm registry access was unavailable in the previous audit environment.
- Windows batch execution, Windows x64 native bindings, Edge app mode, multi-instance behavior on Windows, and portable launcher execution require a Windows host and remain unverified here.
- Live ComfyUI, InvokeAI, and SD.Next generation with actual models and GPU hardware remains untested.

## Release decision

v1.25.0 fixes five additional source-level Windows launcher/workflow defects. This is not a claim that the Windows release is fully verified. Keep the phase open until dependency-backed checks and Windows-host end-to-end tests have actually run.
