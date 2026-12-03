# TagAI AppBuilder v1.13.0 — Upgrade and Setup Guide

## Upgrade from v1.12.0
1. Stop the currently running TagAI server.
2. Keep a backup of your existing `.tagai_storage` folder and `.env` file. These may contain projects, settings, and local credentials; do not share them.
3. Extract the v1.13.0 ZIP into a new folder rather than overwriting a running installation.
4. If you use custom environment settings, copy only the required entries from your old `.env` into the new folder. Never replace the new `.env.example` with a file containing secrets in a shared archive.
5. Open a terminal in the extracted project folder and run `npm ci`.
6. Start TagAI with `npm run dev`.
7. Open the local URL printed by the terminal and confirm the application loads.
8. Reconnect or configure local AI engines as described below. Model files are not included in the TagAI ZIP.

## Optional local image/video engines

| Engine | Default URL | TagAI environment setting |
|---|---|---|
| ComfyUI | `http://127.0.0.1:8188` | `TAGAI_COMFY_URL` |
| InvokeAI | `http://127.0.0.1:9090` | `TAGAI_INVOKE_URL` |
| SD.Next | `http://127.0.0.1:7860` | `TAGAI_SDNEXT_URL` |

All engine URLs must resolve to loopback addresses. InvokeAI may use `TAGAI_INVOKE_TOKEN`. SD.Next Basic authentication requires both `TAGAI_SDNEXT_USER` and `TAGAI_SDNEXT_PASSWORD`, or neither.

## New v1.13.0 limits
- InvokeAI graph: maximum 8 MiB, 5,000 nodes, and 20,000 edges.
- InvokeAI queue-result traversal: maximum 20,000 visited objects, in addition to depth and output limits.
- SD.Next: maximum 30 MiB decoded size per returned image; malformed base64 is discarded.

If a graph or image exceeds a limit, simplify the graph or lower output resolution. These limits are safety bounds, not estimates of what a GPU can generate.

## Verify the installation
Run these commands from the project folder:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Or run `npm run verify` to execute the complete configured pipeline. A passing helper test suite does not prove a local engine, model, GPU, or workflow is operational. Test each optional engine separately with its own UI/API and then with TagAI.

## Known limitations
- The v1.13.0 release's automated tests do not yet send HTTP requests through the actual Express local-generation handlers.
- A full dependency install, project typecheck, lint, production build, and live engine/GPU generation must be verified on the target machine.
- TagAI does not bundle ComfyUI, InvokeAI, SD.Next, Python, custom nodes, or model weights.
