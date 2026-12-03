# TagAI AppBuilder 1.4.0 upgrade notes

## Changes

- Added three configurable OpenAI-compatible connection profiles for Devansh-365 FreeLLM, CezaryChodun FreeLLM, and quantumdevelope FreeLLM.
- Added Model Hub connection checks for `/models`, a normal chat completion, and server-sent-event streaming; discovered model IDs are displayed in Model Hub.
- Routed chat requests for the three FreeLLM model descriptors through the new adapter. The rest of TagAI's existing `/api/chat` path is unchanged.
- Added URL validation: loopback HTTP is allowed; remote endpoints require HTTPS; URL-embedded credentials are rejected.
- Replaced dynamic `new Function` arithmetic evaluation with a bounded recursive-descent parser.
- Stopped inventing a reasoning chain when a provider does not return one.
- Tightened host validation so private-network Host/Origin values are accepted only when the user explicitly enables LAN mode (or sets `TAGAI_ALLOW_REMOTE=1`).
- Fixed write-root checks to reject protected Windows paths before host-OS path resolution.
- Corrected package and lockfile version/name metadata to TagAI AppBuilder 1.4.0.
- Restored the missing root `server.ts` from the previous TagAI source archive because the November 28 archive's scripts and README referenced it but did not contain it. The restored server passes the current TypeScript typecheck; runtime/preview smoke testing remains blocked by unavailable platform-native build dependencies in this environment.

## Validation performed

- TypeScript `tsc --noEmit`: passed.
- ESLint: zero errors; 403 warnings remain in existing code.
- Focused tests run with Node 22's built-in TypeScript stripping: 22 passed (FreeLLM adapter, arithmetic parser, filesystem path guard, and session/host security tests).
- Full project test suite: not completed. The available `node_modules` snapshot came from Windows and contains `@esbuild/win32-x64`; this Linux runner needs `@esbuild/linux-x64`. Network access to npm returned `EAI_AGAIN`, so a clean platform-specific dependency install was unavailable.
- Production Vite build: not completed for the same environment issue; the extracted dependency tree lacks `@rolldown/binding-linux-x64-gnu`.
- Live cloud-provider tests: not performed because no free-tier provider credentials or running gateway instances were supplied. The Model Hub Save & Test button performs live model discovery, non-streaming chat, and streaming chat against each configured endpoint.

This archive is a source upgrade candidate, not a claim that all live upstream services or the production bundle have been verified in this environment.

## v1.5.0 security and reliability corrections

- Hardened write-root validation by resolving the deepest existing ancestor and rejecting symlink traversal that escapes an opened project.
- Added a bounded 120-second timeout to FreeLLM discovery and chat requests.
- Disabled fake cloud upload/import and conflict-success behavior. The cloud endpoints now explicitly return HTTP 501 until real provider integrations exist; local file inventory is not represented as a completed backup.
- Corrected cloud UI messaging so it does not claim that enabling a toggle uploads or verifies project files.
- Known remaining limitations: FreeLLM SSE is buffered into the existing JSON chat contract rather than rendered token-by-token; no OAuth-backed Google Drive/OneDrive/Gmail storage integration; live upstream gateway testing and dependency-backed build/typecheck require network access and provider services.
