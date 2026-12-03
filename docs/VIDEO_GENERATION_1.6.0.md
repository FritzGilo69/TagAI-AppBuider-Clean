# TagAI v1.6.0 — Local video generation

## Scope
- Adds an authenticated Node.js bridge to a local ComfyUI runtime.
- Adds ComfyUI connectivity check, API-format workflow submission, job-history polling, and safe output viewing.
- Adds a Video Studio panel for prompt, workflow JSON, prompt node ID, and prompt input name.
- Removes the misleading “60 FPS Sim” label; the canvas is explicitly a storyboard preview, not generated footage.
- Does not bundle Python, ComfyUI, model weights, or third-party custom nodes. No paid API is required by this local path.

## Security
- ComfyUI target is restricted to localhost/127.0.0.1/IPv6 loopback.
- Output file references reject traversal and path separators.
- Requests have timeouts and prompt length limits.
- Existing TagAI session authentication applies to all `/api` routes.

## Known limitations
- User must install ComfyUI and a model-specific workflow/custom nodes separately.
- Workflow API JSON and the correct prompt node/input must be supplied. Different model workflows have different node graphs.
- Video/image output types returned by ComfyUI are surfaced; unusual custom output nodes may require adapter support.
- The panel does not yet install model weights, manage ComfyUI processes, upload reference images, cancel queued jobs, or resume jobs after TagAI restarts.
- 8 GB laptop VRAM may require quantized models, offloading, low resolution, and short clips. Generation success depends on workflow, system RAM, thermals, and model license.
- No claim of successful end-to-end GPU generation is made without testing on the target Legion.
