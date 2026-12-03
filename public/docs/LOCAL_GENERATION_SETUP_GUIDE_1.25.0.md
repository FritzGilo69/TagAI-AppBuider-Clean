# TagAI AppBuilder v1.25.0 — Setup and verification guide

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
Run `scripts\build-windows-exe.bat` from a Windows x64 machine after dependencies are installed. The in-app Windows build instructions direct users to this same canonical script; TagAI no longer generates a duplicate batch file that could drift or recurse. This pipeline packages TagAI AppBuilder itself, not arbitrary imported projects. Starting another TagAI installation no longer forcibly terminates existing TagAI Node processes. Start the packaged app with `TagAI-Silent.vbs` or `TagAI.bat`.

## Verification commands
```bash
npm run typecheck
npm run lint
npm test
npm run test:preview
npm run build
npm run verify
```

Run `npm run build:windows` on Windows x64 to verify the portable launcher.

## Local image/video engines
Use `docs/IMAGE_VIDEO_SETUP_GUIDE.md` and `docs/LOCAL_GENERATION_SETUP_GUIDE_1.25.0.md` for engine setup. TagAI does not bundle engine runtimes, custom nodes, or model weights.

## Verification boundary
The v1.25.0 source changes have regression coverage for the duplicated in-app build path and launcher process lifecycle. Do not interpret source-level checks as proof of a successful Windows build. Full npm dependency installation, semantic typecheck, lint, production build, Express integration, preview smoke tests, Windows x64 execution, and live local-engine/GPU generation must be run in their respective environments before calling the release fully verified.
