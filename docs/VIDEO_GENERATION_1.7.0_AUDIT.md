# Video integration audit — v1.7.0

## Defects found and corrected from v1.6.0

- Moved ComfyUI API route registration below the `/api` session-authentication middleware and JSON body parser. Previously the bridge routes were registered before both, allowing unauthenticated access and leaving JSON request bodies unparsed.
- Rejected HTTP redirects on every ComfyUI upstream request so the loopback-only URL restriction cannot be bypassed by an upstream redirect.
- Removed an accidental standalone identifier in the video panel that would have thrown a runtime `ReferenceError` when rendering.
- Added authenticated media retrieval in the browser for ComfyUI outputs. Previously `<video src>`/download requests could not attach TagAI's required custom session header.

## Remaining video limitations

- No ComfyUI instance or GPU is available in this test environment, so a real FreeVideo/FramePack/Wan generation was not executed.
- The bridge still requires a valid API-format workflow, correct text node/input, installed custom nodes, and downloaded model weights.
- It does not install/manage ComfyUI, upload reference images, cancel jobs, or resume jobs after TagAI restarts.
- Unusual custom video output node formats may need further adapter support.

## Verification boundary

The existing 114 automated tests cover project utilities, paths, and security helpers; they do not constitute end-to-end ComfyUI tests. Syntax transpilation and a production build/typecheck must be evaluated separately in an environment with the project's full dependencies installed.
