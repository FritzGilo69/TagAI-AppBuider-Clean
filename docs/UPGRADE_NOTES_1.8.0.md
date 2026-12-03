# TagAI AppBuilder 1.8.0 — image/video reliability and setup

- Added `docs/IMAGE_VIDEO_SETUP_GUIDE.md` with step-by-step installation, configuration, first-generation, troubleshooting, and security instructions.
- Added optional SD.Next HTTP Basic authentication through `TAGAI_SDNEXT_USER` and `TAGAI_SDNEXT_PASSWORD`.
- Added a ComfyUI interrupt endpoint and Video Studio stop-generation control.
- ComfyUI history now surfaces workflow execution errors as failed jobs instead of polling forever.
- Added finite UI polling windows: 60 minutes for ComfyUI video and 30 minutes for queued image jobs.
- Improved engine status checks so an invalid URL for one engine does not prevent checking the other engines.
- Kept all local engine targets loopback-only and blocked upstream redirects.
- Updated package, lockfile, and metadata version to 1.8.0.

## Verification boundary

The existing automated test suite passes 114 tests. The source was syntax-transpiled. The environment did not have project dependencies installed; `npm ci` timed out, so full typecheck, ESLint, Vite production build, and app-level HTTP integration tests could not be run here. No actual SD.Next, InvokeAI, or ComfyUI server/model/GPU was available. Follow the setup guide to validate against real local engines.
