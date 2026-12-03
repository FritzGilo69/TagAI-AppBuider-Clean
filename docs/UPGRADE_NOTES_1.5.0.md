# TagAI AppBuilder 1.5.0 — Security and reliability update

## Fixed

- Hardened write-root validation against symlink traversal. The guard now resolves the deepest existing ancestor and rejects a path that lexically enters an approved project but resolves outside it.
- Added bounded 120-second abort timeouts to FreeLLM model discovery, connection tests, and chat requests. A caller-provided abort signal is preserved.
- Removed simulated cloud-upload progress and fake successful retries.
- Removed fake cloud conflict resolution and synthetic file hashes.
- Disabled metadata-only cloud upload/import endpoints with explicit HTTP 501 responses. `/api/cloud/list` reports that storage is not configured.
- Changed the settings UI and README to state that project files remain local and cloud backup is unavailable.
- Updated package and lockfile version to 1.5.0.

## Remaining limitations

- FreeLLM SSE is still buffered into the existing JSON response consumed by the workspace. The UI does not render tokens incrementally.
- No real OAuth-backed Google Drive, OneDrive, Gmail, or TagAI Cloud file-storage integration exists. The UI's provider settings are not a connection implementation.
- FreeLLM tool/function calling is not implemented by this adapter. Do not assume gateway models can invoke TagAI tools.
- The Devansh and Cezary gateways both default to port 3000; run one on a different mapped port if both are used simultaneously.
- Live upstream model inference was not verified in this environment.

## Verification

- 114/114 automated unit tests passed using the available global TypeScript ESM runner.
- 80 source files transpiled with zero syntax diagnostics.
- Package manifests parse successfully.
- Full `npm run verify`, Vite production build, and dependency-backed typechecking could not be run because project dependencies were not installed and npm registry DNS was unavailable in the environment.
