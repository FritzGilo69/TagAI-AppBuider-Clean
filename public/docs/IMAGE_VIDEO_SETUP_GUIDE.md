# TagAI v1.11.0 local image and video generation — step-by-step guide

This guide is for Windows users running TagAI locally. TagAI is the front end and secure local API bridge; the generation engines and model files are separate installs. TagAI does not download model weights for you.

## 1. Before you start

- Use a Windows 10/11 64-bit PC with an up-to-date NVIDIA driver for the easiest GPU setup. Other supported hardware depends on the engine and model.
- Keep at least 30–50 GB free for an initial model collection; larger video models can require substantially more.
- Start with one engine and one model. Do not install all three engines at once.
- Never expose an engine's unauthenticated web/API port to the public internet. TagAI intentionally only connects to loopback addresses on the same computer.
- Model weights have their own licenses and usage terms. Check the license of each checkpoint, LoRA, VAE, custom node, and workflow before commercial use or redistribution.

## 2. Install and start an image engine

### Option A — SD.Next (simplest prompt-to-image path)

1. Open the [SD.Next GitHub repository](https://github.com/vladmandic/sdnext) and follow its current Windows installation instructions. Use the repository's current documented Python/Git setup rather than copying old third-party install commands.
2. Start SD.Next and download/install a compatible image checkpoint through its model manager or documented model folder process.
3. Confirm its local UI opens at `http://127.0.0.1:7860` (unless you changed its port).
4. Confirm the API docs open at `http://127.0.0.1:7860/docs` and the model list endpoint responds at `/sdapi/v1/sd-models`.
5. If SD.Next uses `--auth`, set both `TAGAI_SDNEXT_USER` and `TAGAI_SDNEXT_PASSWORD` in TagAI's `.env` file. Otherwise leave both blank. The engine check uses these credentials too.
6. Restart TagAI after changing `.env`.

### Option B — InvokeAI (canvas and graph workflows)

1. Follow the official [InvokeAI installation guide](https://invoke.ai/).
2. Start InvokeAI and complete its first-run model setup.
3. Confirm the UI is available at `http://127.0.0.1:9090` (or your configured port).
4. For graph execution, use an **executable graph**, not merely a saved workflow record. InvokeAI's [Workflow Execution API guide](https://invoke.ai/development/guides/workflow-api/) explains the distinction and the `enqueue_batch` request.
5. If using InvokeAI multi-user mode, create/use a bearer token and set `TAGAI_INVOKE_TOKEN` in `.env`.
6. Restart TagAI after changing `.env`.

### Option C — ComfyUI (most flexible; also used for video)

1. Follow the official [ComfyUI installation instructions](https://docs.comfy.org/installation).
2. Start ComfyUI and confirm `http://127.0.0.1:8188` opens.
3. Install the model and any custom nodes required by the workflow. Restart ComfyUI after installing custom nodes.
4. Open the workflow and confirm it runs inside ComfyUI first.
5. Export the workflow in **API format** (not the regular UI workflow format). ComfyUI's [server API routes](https://github.com/Comfy-Org/docs/blob/main/development/comfyui-server/comms_routes.mdx) describe `/prompt`, `/history`, `/view`, and `/interrupt`.
6. In TagAI, select ComfyUI, paste the API workflow JSON, and enter the prompt encoder node ID and text input name. The input is often `text`, `text_g`, or `text_l`, but depends on the workflow.

## 3. Configure TagAI

1. Close TagAI.
2. Open the `.env` file in the TagAI project folder. If it does not exist, copy `.env.example` to `.env`.
3. Set only the engines you installed. Example defaults:

```env
TAGAI_COMFY_URL=http://127.0.0.1:8188
TAGAI_INVOKE_URL=http://127.0.0.1:9090
TAGAI_INVOKE_TOKEN=
TAGAI_SDNEXT_URL=http://127.0.0.1:7860
TAGAI_SDNEXT_USER=
TAGAI_SDNEXT_PASSWORD=
```

4. Keep the host as `127.0.0.1` or `localhost`. TagAI rejects non-loopback engine URLs by design.
5. Save `.env` and start TagAI again.

## 4. Generate your first image with SD.Next

1. Start SD.Next and wait until its model is loaded.
2. Start TagAI and open **Image Studio**.
3. Click **Check engines**. SD.Next should show **Online**.
4. Select **SD.Next**, enter a descriptive prompt, and keep the default 768×768, 25 steps, CFG 7 for your first test.
5. Click **Generate image**. The request waits for SD.Next to finish; large images/models can take several minutes.
6. Review the result and use **Download image** to save it.

## 5. Generate with ComfyUI or InvokeAI

1. First run the workflow successfully inside the engine's own UI.
2. Export/copy the correct API/executable graph JSON.
3. In TagAI Image Studio, choose the engine.
4. Paste the JSON and set the prompt node ID and input key exactly as shown in the graph. TagAI replaces that one selected prompt property; it does not automatically rewrite multiple positive/negative prompt nodes.
5. Enter your prompt and click **Generate image**.
6. Wait for the job to finish. If it fails, inspect the engine console; custom-node errors and missing model files are reported there.
7. Download the returned image.

## 6. Generate video with ComfyUI

1. Install ComfyUI plus the exact video model/workflow requirements (for example, a compatible FramePack or Wan workflow and its custom nodes/weights).
2. Run that workflow successfully in ComfyUI first. Video workflows vary greatly in node layout, memory use, and output type.
3. Export **API format** JSON.
4. Open TagAI's Video Studio panel, paste the JSON, set the prompt node and text input, then submit.
5. TagAI polls the ComfyUI history endpoint and displays supported `videos`, `gifs`, or `images` outputs.
6. Use **Stop generation** to send an interrupt request for this prompt ID. ComfyUI can interrupt a running prompt; a prompt still waiting in the queue may continue. Check ComfyUI queue/history to confirm its final state.
7. Download the output when complete.

## 7. Troubleshooting

- **Engine Offline:** Start the engine first; verify its local URL in a browser; check the port in `.env`; restart TagAI after edits.
- **401/403 from SD.Next:** If SD.Next uses `--auth`, fill both SD.Next username and password variables in `.env`.
- **InvokeAI queue rejects graph:** A saved workflow is not necessarily an executable graph. Export/use the executable graph and check InvokeAI's API docs and console.
- **ComfyUI node validation error:** The workflow may be UI-format rather than API-format, or a custom node/model is missing. Run it in ComfyUI first and export API format.
- **No output shown:** Check that the workflow ends in a supported image/video output node. Unusual custom output nodes may require adapter changes.
- **Generation appears stuck:** The UI times out after 30 minutes for image jobs and 60 minutes for video jobs. Check the engine console and queue before retrying; a UI timeout does not necessarily cancel the upstream task.
- **Out of memory:** Lower resolution, frame count, batch size, or model size; close other GPU workloads; use a model/quantization supported by your GPU. Video models can exceed 8 GB VRAM even with optimizations.

## 8. What this release does not do

- It does not bundle Python, ComfyUI, InvokeAI, SD.Next, custom nodes, checkpoints, or model weights.
- It does not auto-download/install models or discover prompt node IDs.
- It does not upload reference images or support image-to-image/control inputs through the TagAI form yet.
- It does not provide a unified model browser or per-engine model installer.
- A UI polling timeout does not prove the engine stopped the job. The engine may continue running after TagAI stops polling.
- Actual output speed/quality depends on your selected model, settings, drivers, and GPU memory.

## 9. Security notes

TagAI requires its own session token for `/api` calls and only permits engine URLs on loopback. Do not change the engine URLs to public addresses. If you enable remote access to TagAI, protect the machine and network appropriately; local engine ports should remain bound to localhost. SD.Next credentials are stored in the local `.env` file—do not share that file.


## v1.11.0 safety note

TagAI limits JSON responses from the local InvokeAI and ComfyUI endpoints to 8 MiB before parsing. InvokeAI queue result traversal is depth-limited and returns at most 100 safe, unique image references per job. These safeguards protect TagAI's API process from unexpectedly large or malformed engine responses; they do not change the model or workflow requirements.

## v1.13.0 additional ComfyUI safeguards

TagAI validates and clones the API-format workflow before prompt insertion. The workflow must be no larger than 8 MiB and contain between 1 and 5,000 nodes. Prompt text remains limited to 8,000 characters. ComfyUI history results are deduplicated and limited to 100 output references by default; returned status diagnostics are bounded. If a workflow exceeds these limits, simplify the graph or reduce its embedded metadata before submitting.


## v1.13.0 local-generation validation limits

- InvokeAI executable graphs must be at most 8 MiB, contain 1–5,000 nodes, and contain no more than 20,000 edges. If a graph exceeds a limit, remove unused nodes or graph metadata and export it again.
- InvokeAI result inspection stops after 20,000 visited objects, even if an engine returns unusually deep or wide nested result data.
- SD.Next image responses accept PNG, JPEG, and WebP data URIs or raw base64. Invalid base64 is ignored, and each decoded image is limited to 30 MiB. Reduce output dimensions if an image exceeds the limit.
- These are TagAI response-safety limits; they do not replace engine-specific workflow validation or GPU memory requirements.


## v1.14.0 local route verification

The ComfyUI, InvokeAI, and SD.Next API handlers are mounted from `server/localGenerationRouter.ts`. Automated HTTP tests exercise these Express handlers with mocked upstream engine responses. Run `npm ci` followed by `npm test` to execute them. These mocked tests verify TagAI's request validation and response handling; they do not replace a live generation test with installed engines, models, and GPU hardware.


## v1.16.0 media transfer limits

The local ComfyUI and InvokeAI media proxy streams media with a 512 MiB default transfer ceiling. Responses with a larger declared Content-Length are rejected before streaming, and chunked or unknown-length responses are stopped if their actual byte count exceeds the limit. The InvokeAI image proxy accepts PNG, JPEG, WebP, and GIF content types only.


## v1.17.0 regression note

The media proxy rejects filenames containing CR/LF before constructing response headers. Other unsafe header characters, such as quotation marks, are normalized before the filename is placed in Content-Disposition.
