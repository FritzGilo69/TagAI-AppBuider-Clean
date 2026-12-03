# TagAI Chat Streaming Provider Matrix — v1.27.0

This matrix describes the current ordinary Chat path when the client requests `stream: true`. Project generation/repair and non-chat workspaces intentionally remain buffered to preserve their existing validation and artifact workflows.

## Providers with a normalized incremental Chat stream

| Provider | Upstream protocol | TagAI handling | Local automated coverage |
|---|---|---|---|
| Local Ollama | NDJSON `/api/chat` | Existing Ollama stream adapter | Existing Ollama parser/contract tests |
| Ollama Cloud | NDJSON `/api/chat` | `readOllamaNdjsonStream` | Fragmented NDJSON, final record, errors, empty response |
| Google Gemini | REST `:streamGenerateContent?alt=sse` with `x-goog-api-key` | JSON SSE candidate parts | Parser and route contract tests; live endpoint not run |
| OpenCode Zen | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| Cloudflare Workers AI | JSON SSE events | `readJsonEventStream` reading `response` / `result.response` | JSON event parser + route contract |
| GitHub Models | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| Cohere v1 Chat | Cohere `text-generation` SSE events | `readJsonEventStream` filtering `text-generation` | Event parser + route contract |
| Cerebras | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| OVHcloud AI | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| Kilo Gateway | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| Vireonix | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| Groq | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| OpenRouter | OpenAI-compatible SSE | `readOpenAICompatibleStream` | Shared SSE parser + route contract |
| FreeLLM gateways (Devansh, Cezary, Quantum) | OpenAI-compatible SSE (JSON fallback supported) | `normalizeFreeLlmStreamResponse` emits TagAI `delta` / `done` / `error` events | Fragmented SSE, JSON fallback, malformed stream |

All providers use the same browser-facing `delta`, `done`, and `error` event names. Once the first delta is sent, a later upstream failure is terminal for that stream; TagAI does not attempt a second provider or switch to a JSON response after SSE headers have been sent.

## Still buffered / not covered by this stream path

- Pollinations AI currently returns a complete text response; no streaming protocol has been enabled here.
- Project generation, project repair, and other project-mode workflows remain buffered by design.
- Image and video workspaces remain buffered; their artifact metadata is not a plain text token stream.
- Any third-party FreeLLM gateway that does not implement OpenAI-compatible chat-completion streaming will return a terminal streaming error or require a compatible gateway configuration.

## Verification boundary

The parser tests use synthetic `Response` streams to verify fragmented chunks, UTF-8-safe decoding, CRLF/LF framing, provider errors, malformed payloads, empty output, and final records. Route-contract tests verify the intended provider branches request streaming and use the correct parser. These are not live provider certification tests. Real keys/endpoints, provider account limits, HTTP proxy behavior, Express disconnects, browser rendering, and target Windows/Legion hardware remain unverified in this workspace.
