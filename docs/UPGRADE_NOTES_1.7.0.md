# Upgrade notes — TagAI AppBuilder 1.7.0

- Fixed ComfyUI bridge route ordering so session authentication and JSON parsing run before the bridge endpoints.
- Rejected upstream redirects on all local ComfyUI requests.
- Fixed a runtime stray identifier in the video panel and authenticated video media fetching.
- Added Image Studio engine selection for ComfyUI, InvokeAI, and SD.Next.
- Added SD.Next `txt2img`, InvokeAI executable-graph queue/poll/image retrieval, and ComfyUI image workflow/output retrieval.
- Added loopback-only engine URL validation and optional InvokeAI bearer-token support.
- Added image-generation and video-audit documentation.
- Updated package, lockfile, and metadata versions to 1.7.0.

No model weights or upstream engine installations are bundled. End-to-end GPU generation remains unverified until tested on a machine with the relevant engine and models installed.
