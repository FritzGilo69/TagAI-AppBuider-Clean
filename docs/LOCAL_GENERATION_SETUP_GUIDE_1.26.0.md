# TagAI AppBuilder v1.26.0 — Setup and verification guide

## Requirements
- Node.js 22 LTS and npm.
- Windows 11 x64 to build and run the portable Windows launcher.
- Optional: Ollama, ComfyUI, InvokeAI, and/or SD.Next for local inference and media generation.

## Install from source
1. Extract the ZIP.
2. Open a terminal in `TagAI_AppBuilder`.
3. Run `npm ci`.
4. Copy `.env.example` to `.env` only when configuring optional settings; keep real credentials private.
5. Run `npm run dev` or `npm start`.

## Build the Windows portable package
On a Windows x64 machine, after `npm ci` completes successfully, run:

```bat
npm run build:windows
```

The in-app Windows build instructions direct users to this same canonical script. It builds TagAI AppBuilder itself; it does not automatically package arbitrary imported projects. The packager calculates its Vite/React/Tailwind runtime dependency closure from `package-lock.json` and fails if a required locked package is missing from the installed dependencies. The launcher health-check helper is included and preflighted as a required file. Start the resulting package with `TagAI-Silent.vbs` or `TagAI.bat`.

## Verification commands
```bash
npm run typecheck
npm run lint
npm test
npm run test:preview
npm run build
npm run verify
```

Run `npm run build:windows` and launch the resulting app on Windows x64. Test a second TagAI installation while the first is running to verify multi-instance behavior.

## Local image/video engines
Use `docs/IMAGE_VIDEO_SETUP_GUIDE.md` and `docs/LOCAL_GENERATION_SETUP_GUIDE_1.26.0.md` for engine setup. TagAI does not bundle engine runtimes, custom nodes, or model weights.

## Verification boundary
The v1.26.0 dependency resolver, lockfile closure, and bounded health retry behavior have source-level regression coverage. The available environment could not complete `npm ci`, so full typecheck, lint, Vite build, real Express HTTP integration, and preview smoke tests remain outstanding. Windows x64 packaging/launch, generated-project preview, and live AI-engine/GPU generation also remain outstanding. Do not treat this source-level test pass as a completed Windows release certification.
