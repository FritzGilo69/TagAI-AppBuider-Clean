# TagAI AppBuilder v1.19.0 — Local generation setup and verification

This guide covers the ComfyUI, InvokeAI, and SD.Next local image/video adapters. TagAI proxies requests to engines running on the same computer. TagAI does not bundle model weights or install the engines automatically.

## 1. Install and start an engine

- **SD.Next** (image generation): start SD.Next with its API enabled; default address is `http://127.0.0.1:7860`.
- **InvokeAI** (image generation): start InvokeAI; default address is `http://127.0.0.1:9090`.
- **ComfyUI** (image and video workflows): start ComfyUI; default address is `http://127.0.0.1:8188`.

Use the engine's own documentation for installation, model placement, custom nodes, and workflow compatibility. Video workflows such as Wan/FramePack/other custom-node graphs are engine-specific; TagAI submits the API-format workflow but cannot guarantee every third-party node pack.

## 2. Configure optional endpoints and credentials

Copy `.env.example` to `.env` in the project root, then fill only the credentials you use. Keep unused keys blank and never share or commit `.env`. The template contains localhost defaults for the three local engines.

TagAI defaults to loopback addresses above. Optional environment variables:

- `TAGAI_SDNEXT_URL`, `TAGAI_SDNEXT_USER`, `TAGAI_SDNEXT_PASSWORD`
- `TAGAI_INVOKE_URL`, `TAGAI_INVOKE_TOKEN`
- `TAGAI_COMFY_URL`

Configured engine URLs must resolve to a loopback hostname/address. Do not expose an engine port to the public internet. SD.Next username and password must either both be set or both be blank.

## 3. Generate an image

1. Open TagAI's Image workspace.
2. Select the running engine and choose **Check engines**.
3. For SD.Next, enter a prompt and adjust width/height (multiples of 8 from 256 to 2048), steps (1–100), and CFG (1–30).
4. For ComfyUI or InvokeAI, paste the engine's executable/API workflow graph and enter the text node ID and input property to replace.
5. Select **Generate image** and wait for the engine result. Check the engine console if the graph fails or returns no image node.

## 4. Generate video with ComfyUI

1. Export the workflow from ComfyUI in **API format**.
2. Paste the JSON into TagAI's Video workspace.
3. Enter the text-encoder node ID and input key (often `text`, `text_g`, or `text_l`; inspect your workflow rather than assuming).
4. Submit. TagAI polls the ComfyUI history endpoint and retrieves the resulting media through its authenticated local proxy.
5. Use **Stop generation** to send an interrupt for the submitted prompt ID. ComfyUI may only interrupt a job after it starts executing.

## 5. Cancellation and resource handling

TagAI now aborts the upstream HTTP request when the browser disconnects during SD.Next generation, InvokeAI enqueue, or ComfyUI submission. This prevents an abandoned HTTP request from continuing to consume server-side resources where the engine honors HTTP cancellation. This does not guarantee that an engine has cancelled a job already accepted into its internal queue. Use the engine's own queue controls for that case.

## 6. Verification commands

From the extracted project folder on a machine with registry access:

```powershell
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:preview
```

Then perform a live smoke test for each installed engine: check status, submit a small supported image/workflow, poll to completion, view/download the result, test an invalid workflow, test unavailable-engine handling, and close the browser tab during a long request to confirm the client request is cancelled. Keep the engine console open to verify whether the engine itself stops or merely drops the HTTP connection.

## 7. Known verification boundary

The v1.19.0 audit report lists the checks actually run in the build environment and the checks that remain blocked. Do not interpret source-level or mock tests as live engine/GPU tests. The dependency-backed pipeline must be completed on a machine that can install the exact locked dependencies.
