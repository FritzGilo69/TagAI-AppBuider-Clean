# TagAI AppBuilder v1.24.0 — Setup and verification guide

## Requirements
- Node.js 22 LTS and npm.
- Windows 11 x64 for the portable Windows launcher.
- Optional: Ollama, ComfyUI, InvokeAI, and/or SD.Next for local inference and media generation.

## Install from source
1. Extract the ZIP.
2. Open a terminal in `TagAI_AppBuilder`.
3. Run `npm ci`.
4. Copy `.env.example` to `.env` only when configuring optional settings; keep real credentials private.
5. Run `npm run dev` or `npm start`.

## Windows portable launcher
Run `scripts\build-windows-exe.bat` from a Windows x64 machine after dependencies are installed. The packaging script now includes Vite 8's `@rolldown/binding-win32-x64-msvc` native runtime required for bundled project previews. Start the packaged app with `TagAI-Silent.vbs` or `TagAI.bat`.

## Verification commands
```bash
npm run typecheck
npm run lint
npm test
npm run test:preview
npm run build
npm run verify
```

Run `npm run build:windows` on Windows x64 to verify the portable launcher. The Windows-native preview binding is included by the packaging script, but this release audit could not execute a Windows build.

## Local image/video engines
Use `docs/IMAGE_VIDEO_SETUP_GUIDE.md` and `docs/LOCAL_GENERATION_SETUP_GUIDE_1.24.0.md` for engine setup. TagAI does not bundle engine runtimes, custom nodes, or model weights.

## Verification boundary
The v1.24.0 audit reports 150 dependency-independent tests passed, 87 TypeScript/TSX files syntax-checked with zero diagnostics, JavaScript syntax checks passed, and six release-metadata tests passed. It confirms the Windows preview package now includes the Vite config plugin dependency closure and fails packaging if a required dependency is missing. Full npm installation, typecheck, lint, build, actual Express HTTP tests, Vite preview tests, Windows launcher execution, and live engine/GPU tests remain unverified in this environment.


## Windows packaging safety checks in v1.24.0
The Windows build now stops immediately on failed build/copy/package commands and verifies its required output files before showing success. The asset copier rejects empty Vite output and verifies copied file content. The packager independently checks required artifacts and verifies the bundled Node runtime using SHA-256. These safeguards are source- and test-verified here; an actual Windows x64 build still needs to be run on Windows.
