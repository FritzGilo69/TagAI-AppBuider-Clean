# TagAI AppBuilder v1.14.0 — Upgrade and Test Guide

## Upgrade

1. Back up your existing TagAI project and `.tagai_storage` data.
2. Extract the v1.14.0 archive into a new folder; do not overwrite a running installation.
3. Install the dependencies with `npm ci` from the project folder.
4. Start TagAI with `npm run dev`.
5. Open the local URL printed in the terminal.

## Run automated checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

The new local-generation HTTP tests run as part of `npm test`. They create a temporary Express server, issue HTTP requests to TagAI's real route handlers, and replace only the external engine fetch calls with deterministic mock responses.

## What the new HTTP tests establish

- ComfyUI submission validates the workflow, injects the prompt into the selected node, and does not mutate the caller's workflow object.
- ComfyUI upstream errors map to a controlled gateway response.
- SD.Next rejects invalid dimensions and forwards configured Basic authentication.
- InvokeAI injects the selected prompt and forwards the configured Bearer token.
- Unsafe media paths and malformed InvokeAI job IDs are rejected before any upstream request.
- Non-loopback engine URLs are refused.

## What they do not establish

The tests do not prove that installed engines, models, custom nodes, workflows, GPU drivers, or generated media are compatible. They also do not fully test streaming disconnects or all timeout races. Run a separate live generation smoke test on the target machine.
