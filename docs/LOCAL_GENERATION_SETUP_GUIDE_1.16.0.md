# TagAI AppBuilder v1.16.0 — Setup and verification guide

## Upgrade safely

1. Back up the previous TagAI folder and `.tagai_storage` data.
2. Extract v1.16.0 into a new folder; do not overwrite the previous release until checks pass.
3. Keep `.env` private. Configure only the local engines you installed.
4. Install dependencies with `npm ci` from the project folder.
5. Run the verification commands below before starting the app.

## Full verification commands

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:preview
```

The pure helper tests run without Express and cover MIME allowlisting and filename sanitization. The HTTP test file starts an Express server and sends real requests through the production local-generation router, while mocking only the external engine responses. It includes ComfyUI, InvokeAI and SD.Next route behavior, session authentication, media size ceilings, browser disconnects, SVG rejection, filename sanitization, and content-length behavior. These tests are included in `npm test` but were not executed in the build environment used to prepare this archive because the npm registry was unreachable.

## Local media proxy safety

- Media proxy default ceiling: 512 MiB per transfer.
- Declared oversized bodies are rejected before streaming; unknown/chunked bodies are counted while streaming.
- InvokeAI images are restricted to PNG, JPEG, WebP and GIF.
- ComfyUI output is restricted to PNG, JPEG, WebP, GIF and supported video types. Octet-stream is accepted only when the output filename has a recognized media extension.
- The proxy does not forward the upstream Content-Length header.
- Inline filenames are normalized before being added to response headers.

## Real engine smoke tests

The HTTP tests mock engine responses; they do not validate installed models or GPU compatibility. On the target computer:

1. Start SD.Next and generate one small image.
2. Start InvokeAI and enqueue an executable graph that returns one image.
3. Start ComfyUI and run a known-good API-format image workflow.
4. Run a known-good ComfyUI video workflow and confirm the output plays/downloads.
5. Cancel a long-running job and verify the upstream engine's final queue state.
6. Try a larger media output and confirm the browser can complete the transfer within the configured limit.

Never expose the local engine API ports directly to the public internet. Keep the engine URLs loopback-only.
