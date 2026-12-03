# Upgrade notes — TagAI AppBuilder 1.6.0

- Added real local ComfyUI video-generation integration: connectivity check, API workflow submission, job polling, generated media playback, and download.
- Added the ComfyUI Video Studio panel. Users can use API-format workflows for FreeVideo/MiniMax H3, FramePack, Wan 2.2, and other installed ComfyUI-compatible workflows.
- Restricted ComfyUI proxy targets to loopback addresses and added request timeouts, prompt limits, workflow validation, and output-reference validation.
- Re-labelled the cinematic canvas as a storyboard preview rather than generated footage.
- Updated package, lockfile, metadata, and documentation version to 1.6.0.

No model weights, Python runtime, ComfyUI installation, or custom nodes are bundled. The app does not claim that a model is installed or that a generation succeeded until ComfyUI returns a completed job and output.
