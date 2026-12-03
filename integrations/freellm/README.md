# FreeLLM integrations for TagAI

TagAI v1.4.0 originally added OpenAI-compatible endpoint adapters for the three requested projects:

| Project | Default endpoint | TagAI model selector | Inference cost |
|---|---|---|---|
| [Devansh-365/FreeLLM](https://github.com/Devansh-365/freellm) | `http://127.0.0.1:3000/v1` | `FreeLLM · free-fast` | Free-tier upstream quota only; configure provider keys in the gateway |
| [CezaryChodun/FreeLLM](https://github.com/CezaryChodun/FreeLLM) | `http://127.0.0.1:3000/v1` | `FreeLLM · all models` | Requires free-tier Gemini/Groq keys; use keys on free plans only |
| [quantumdevelope/freellm](https://github.com/quantumdevelope/freellm) | `http://127.0.0.1:8787/v1` | `FreeLLM · local agent` | Local inference; electricity/hardware costs apply, no hosted API quota |

## Setup

1. Start the chosen upstream project using its own official README. TagAI does not silently install Docker, Go, Python packages, model weights, or API keys.
2. In TagAI → Model Hub → FreeLLM Gateway Connections, set the endpoint and optional gateway bearer key.
3. Select **Save & Test**. TagAI checks `/models` and makes a short real `/chat/completions` request.
4. Select the corresponding FreeLLM model in the model picker.

The endpoint adapter uses OpenAI-compatible `/models` and `/chat/completions` routes. Gateway keys are stored in browser local storage, not in source code. Use HTTPS for non-loopback endpoints; the client rejects remote plain-HTTP endpoints and URLs containing embedded credentials.

## Free-use caveats

- The gateway software licenses do not grant free upstream inference. Devansh-365 and CezaryChodun require provider accounts/keys and their providers' free quotas can change, be exhausted, or be unavailable by region/model.
- CezaryChodun's README explicitly warns that a key on a paid plan can incur charges. Do not use billing-enabled keys if zero-cost operation is required.
- quantumdevelope/freellm is local-first and costs $0 in inference charges only when pointed at a locally hosted model; it requires compatible local inference software and hardware.
- TagAI does not guarantee unlimited access, rotate provider accounts, bypass quotas, or use undocumented anonymous endpoints.

## Test coverage

`src/utils/freeLlm.test.ts` covers URL policy, OpenAI-compatible model discovery, and a chat-completion handshake using a mocked HTTP transport. This is a protocol/unit test, not a live test of upstream providers. Live tests must be run from Model Hub with each gateway running and its own valid free-tier/local configuration.
