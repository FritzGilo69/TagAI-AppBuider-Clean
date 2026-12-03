# FreeLLM integrations (TagAI 1.4.0)

TagAI includes adapters for the three requested repositories:

- [Devansh-365/FreeLLM](https://github.com/Devansh-365/freellm) — OpenAI-compatible gateway. Default model selector: `FreeLLM · free-fast`; gateway default URL: `http://127.0.0.1:3000/v1`.
- [CezaryChodun/FreeLLM](https://github.com/CezaryChodun/FreeLLM) — LiteLLM-based quota-aware proxy. Default selector: `FreeLLM · all models`; proxy default URL: `http://127.0.0.1:3000/v1`.
- [quantumdevelope/freellm](https://github.com/quantumdevelope/freellm) — local coding agent exposing an OpenAI-compatible server. Default selector: `FreeLLM · local agent`; default URL: `http://127.0.0.1:8787/v1`.

Only one of the first two gateway services can use host port 3000 at a time. If running both, change one service's published host port and update its endpoint in Model Hub.

## Configure

1. Install and run the selected upstream project by following its own official repository instructions. TagAI does not bundle Docker, Go, Python runtimes, model weights, or upstream API credentials.
2. Open TagAI → Model Hub → **FreeLLM Gateway Connections**.
3. Set the gateway URL and optional bearer key, then press **Save & Test**.
4. The test checks `/models`, a normal chat completion, and an SSE streaming completion. Select the corresponding model in the model picker after the connection test succeeds.

For browser cross-origin requests, configure the gateway's CORS allowlist for the exact TagAI origin. TagAI may select a different port when its preferred port is occupied; pin TagAI's port through its `PORT` environment variable if you need a stable allowlist entry. Do not use `*` for a gateway exposed beyond localhost.

Gateway endpoints must use HTTPS when remote. HTTP is accepted only for loopback URLs. Credentials must be entered in the dedicated key field, not embedded in the URL. TagAI stores these connection settings in browser local storage on the current device.

## Cost and licensing audit

- The gateway software is open-source, but hosted model inference is governed by each upstream provider's own terms, quotas, account eligibility, and model availability.
- Devansh-365 lists Groq, Gemini, Mistral, Cerebras, NVIDIA NIM, Cloudflare Workers AI, GitHub Models, and Ollama. Configure only providers whose current account console explicitly shows a $0/free quota. Its README's combined request-rate claims are estimates, not guarantees.
- CezaryChodun's README describes Gemini and Groq free tiers and explicitly warns that keys attached to paid plans can incur costs. Use only free-plan keys and keep spending/billing disabled where possible.
- quantumdevelope/freellm runs against local inference engines. No hosted API charge is incurred when it uses a model served locally, but the model download, hardware, and electricity are not literally costless.
- TagAI does not promise unlimited requests, bypass provider quotas, rotate accounts, or mark a service as live/available without a successful connection test.

## Security notes

- Do not expose any gateway publicly without authentication and a strict origin allowlist.
- Use loopback endpoints when TagAI and the gateway share a machine.
- The quantumdevelope agent can read/write files and run configured commands. Restrict its workspace and command allowlist; do not point it at sensitive directories.
- The CezaryChodun project is GPL-3.0. TagAI connects to it over HTTP and does not copy its implementation into TagAI. Review license obligations before redistributing a combined deployment.

## What is tested in this source tree

`src/utils/freeLlm.test.ts` uses mocked HTTP responses to test URL validation, OpenAI-compatible model discovery, normal chat completion, SSE streaming, and HTTP 429 retry metadata. These are deterministic adapter tests, not live tests of the upstream cloud services. The Model Hub **Save & Test** action performs live model discovery plus chat and streaming calls against the endpoint configured on the user's device.
