# Local Image and Video Generation — TagAI v1.12.0

## Before starting
TagAI connects to locally hosted engines; it does not download models or install GPU runtimes for you.

- ComfyUI: default `http://127.0.0.1:8188` (image/video workflows)
- InvokeAI: default `http://127.0.0.1:9090` (image workflows)
- SD.Next: default `http://127.0.0.1:7860` (txt2img)

Start the engine you intend to use before opening the corresponding TagAI panel. Confirm its own web interface/API is reachable on the same computer.

## Configure optional connection settings
Copy the relevant settings from `.env.example` into `.env` only when you need a non-default local port or authentication. SD.Next username and password must either both be configured or both left blank. InvokeAI bearer token is optional and must match the token configured in InvokeAI.

## Generate with SD.Next
1. Start SD.Next and load a checkpoint/model in SD.Next.
2. Open TagAI's Image Generation panel.
3. Check engine status and select SD.Next.
4. Enter a prompt; optionally set negative prompt, dimensions, steps, and CFG scale.
5. Generate and wait for the result. Large images may take time.
6. If generation fails, inspect the SD.Next console and confirm the API is enabled.

## Generate with InvokeAI
1. Start InvokeAI and open its workflow editor.
2. Prepare an executable graph with the positive prompt node configured.
3. Identify the node ID and the direct property name containing the prompt (for example, `value` on the relevant string node).
4. In TagAI, choose InvokeAI, supply the graph and the exact prompt node/property identifiers, then enqueue.
5. Wait for the queue item to complete; generated image results appear when available.

## Generate with ComfyUI
1. Start ComfyUI.
2. Export an API-format workflow (not the normal UI workflow JSON).
3. Identify the text encoder node ID and prompt input key (commonly `text`).
4. Open TagAI's Video panel, select/paste the API workflow, and provide the prompt node/input.
5. Submit the job and wait for status polling to report completion.
6. Download or preview returned media outputs.

## Troubleshooting
- Engine offline: start it and confirm the configured loopback URL/port.
- Authentication failure: check `.env` credentials and restart TagAI.
- Workflow rejected: use the engine's API-format/executable workflow and verify node/input names.
- Job timeout: TagAI's polling timeout does not guarantee upstream cancellation; inspect the engine queue.
- Missing outputs: inspect the engine console and verify the workflow actually saves supported media.

## Safety limits in v1.12.0
ComfyUI workflows are limited to 8 MiB and 5,000 nodes. Prompt text is limited to 8,000 characters. ComfyUI history output references are capped at 100 by default; diagnostics are truncated to bounded lengths.
