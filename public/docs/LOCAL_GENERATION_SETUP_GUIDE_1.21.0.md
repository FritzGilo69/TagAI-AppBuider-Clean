# TagAI AppBuilder v1.21.0 — Setup and verification guide

## Requirements
- Node.js 22 LTS
- npm
- Optional: Ollama, ComfyUI, InvokeAI, and/or SD.Next for local inference and media generation

## Install
1. Extract the ZIP to a writable folder.
2. Open a terminal in the extracted `TagAI_AppBuilder` folder.
3. Run `npm ci`.
4. Copy `.env.example` to `.env` only if you need to configure optional settings. Keep real credentials private.
5. Run `npm run dev` for development or `npm start` for the regular server entry point.
6. Open the localhost URL printed in the terminal.

## Windows
- Double-click `Start-TagAI.bat` for the bundled Windows workflow.
- `npm run clean` is now cross-platform and removes only generated `dist/` and `server.js`.
- The portable Windows launcher build is `npm run build:windows`; it requires installed dependencies and Windows tooling.

## Validation commands
Run these after `npm ci` completes:
```bash
npm run typecheck
npm run lint
npm test
npm run test:preview
npm run build
npm run verify
```

`npm run verify` runs typecheck, lint, the configured automated test script, and the Vite build. Run `npm run test:preview` separately because it starts Vite against a staged smoke-test project.

## Local image/video engines
Use `docs/IMAGE_VIDEO_SETUP_GUIDE.md` and `docs/LOCAL_GENERATION_SETUP_GUIDE_1.21.0.md` for engine setup, model/workflow configuration, and troubleshooting. TagAI does not bundle engine runtimes, custom nodes, or model weights.

## Current verification boundary
The v1.21.0 audit report records exactly which checks ran in the build environment. The npm registry is currently unreachable from that environment, so full dependency-backed typecheck, lint, build, Express HTTP tests, and Vite preview tests remain unverified there. Do not interpret the passing dependency-independent subset as a complete green release pipeline. Live engine/GPU and Windows target-machine tests also require those environments.
