# TagAI v1.7.0 — Local image-generation engines

## Selected upstream repositories

1. **ComfyUI** — https://github.com/Comfy-Org/ComfyUI (GPL-3.0). General workflow engine with a local API, broad model coverage, and image/video support.
2. **InvokeAI** — https://github.com/invoke-ai/InvokeAI (Apache-2.0). Image-focused creative workspace with canvas, graph workflows, model management, and a documented queue API.
3. **SD.Next** — https://github.com/vladmandic/sdnext (verify the exact upstream license in its repository before redistribution). Broad image/video backend with documented REST endpoints, hardware backends, quantization, and offloading.

Fooocus was evaluated but not selected: its upstream README describes limited long-term support with bug fixes only. AUTOMATIC1111 has the highest star count but SD.Next offers a more active multi-backend direction and a modern API for this integration use case. Stars are a popularity signal, not a quality guarantee.

## TagAI integration

- Image Studio includes engine selection and connection status for ComfyUI, InvokeAI, and SD.Next.
- SD.Next: prompt, negative prompt, width, height, steps, and CFG scale are submitted to `/sdapi/v1/txt2img`; returned base64 images are displayed.
- ComfyUI: API-format workflow JSON is submitted to `/prompt`, job history is polled, and returned image outputs are retrieved through the authenticated TagAI proxy.
- InvokeAI: executable graph JSON is queued at `/api/v1/queue/default/enqueue_batch`; job status and image outputs are polled and retrieved through the authenticated proxy. Optional bearer token is configured with `TAGAI_INVOKE_TOKEN`.
- Engine URLs are loopback-only and upstream redirects are rejected.

## Installation and limitations

TagAI does not clone or install upstream projects, Python, model weights, or custom nodes. Install each engine separately, download models under their individual terms, start the engine, then connect from Image Studio. ComfyUI and InvokeAI workflows are model-specific; the graph and prompt node/property must match the exported graph. SD.Next requires a loaded image model and its REST API enabled. No cloud API is used by these local paths.

## Verification status

The existing automated project test suite is run independently. This environment has no running ComfyUI, InvokeAI, or SD.Next model server, so no end-to-end image generation or GPU output is claimed. A real local generation test must be run after installing each engine and its model.
