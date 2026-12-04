# TagAI AppBuilder

> **Release status:** v1.27.0 implementation is in progress and is **not release-certified**. See [docs/UNVERIFIED.md](./docs/UNVERIFIED.md) for dependency-backed, Windows x64, browser, and live-model checks that remain open.


**Version 1.27.0** — implementation in progress

TagAI is a local Node.js/TypeScript AI-assisted workspace application.

## Reusable project agent skills

TagAI supports project-local reusable agent workflows in `.tagai/skills/`. Add either a folder containing `SKILL.md` or a standalone Markdown file:

```text
.tagai/
  skills/
    code-review/
      SKILL.md
    test-guidance.md
```

A skill can begin with a short description and then provide the workflow:

```markdown
---
description: Review changes for correctness and regressions
---
# Code review

- Inspect the relevant implementation and tests.
- Check edge cases and security boundaries.
- Report findings with file paths and concrete evidence.
```

The Agent can discover skills with `list_skills` and load a relevant workflow with `read_skill`. Skill files are read-only to the agent, limited to 64 KB, and symbolic links are ignored or rejected. Skills are project instructions, not a security boundary: they cannot grant extra tools or override TagAI safety and permission rules. The same discovery and read operations are exposed through TagAI's local MCP server.

## Requirements

- Node.js 20.19+ or 22.12+ (Node.js 22 LTS recommended)
- npm
- Optional: Ollama for local model inference

## Creating a clean source ZIP

On Windows, run `npm run package:source` from the project root. The packager explicitly includes the hidden `.env.example` template, excludes real `.env` files, dependencies, build output, local caches, `.tagai_storage` credentials/settings/conversation data, and `.tagai` project/RAG metadata, and inspects the resulting ZIP before replacing the output archive.

## Install and run

1. Extract this project folder.
2. Open a terminal in the folder.
3. Install dependencies: `npm ci`
4. Copy `.env.example` to `.env` only if you need environment configuration. Keep `.env` private and never include it in shared archives.
5. Start TagAI: `npm run dev`
6. Follow the terminal's local URL. Do not expose TagAI to a network you do not trust.

## Important feature status

Cloud backup providers are not yet connected. TagAI keeps project files locally and does not claim that cloud upload, Gmail import, OneDrive import, or conflict resolution has completed. FreeLLM SSE responses are currently buffered before display; token-by-token UI streaming is not yet available. The Agent page supports planning and bounded tool-driven execution with a selectable configured text model (local or connected provider), project-scoped tools, checkpoint-before-write, post-write inspection, and rollback attempts. Reusable project skills can guide workflows through `.tagai/skills/`. It does not expose arbitrary shell commands or host package installation; a separately configured Android emulator action can install and launch project APKs remotely. Allowlisted test, build, and typecheck checks can run through the Linux bubblewrap isolation backend on Linux hosts that permit the required namespaces, using disposable project/dependency snapshots, no network, bounded resources, and bounded output. Windows and macOS agent checks fail closed. GitHub-hosted Linux runners currently deny the required namespace setup, so CI verifies fail-closed behavior rather than a successful sandbox execution. The Android emulator can now be configured as a remote agent tool for real APK installation and launch; see [docs/ANDROID_EMULATOR_INTEGRATION.md](docs/ANDROID_EMULATOR_INTEGRATION.md). Android screenshot and UI-hierarchy capture now feed a vision-model review into the agent loop when a vision-capable model is configured; iterative repair remains subject to successful rebuild, reinstall, and follow-up screenshot verification. TagAI can now dispatch and monitor the real Windows Sandbox EXE/MSI workflow when a server-side GitHub Actions token and interactive `sandbox` runner are configured; see [docs/WINDOWS_EMULATOR_INTEGRATION.md](docs/WINDOWS_EMULATOR_INTEGRATION.md). Guest screenshot artifacts are not yet fed automatically into the vision repair loop. Live provider/model performance still needs target-machine testing.

## Dependency installation and offline transfer

The Windows bootstrap is `scripts/Install-Dependencies.ps1`. It installs the exact `package-lock.json` tree, then checks direct package versions and the complete npm dependency tree. If the target Windows computer has internet access, run `npm ci` or `npm run setup:deps` from the project root.

If this execution environment cannot reach npm, the preferred workaround is the included GitHub Actions workflow `.github/workflows/tagai-offline-dependencies.yml`:

1. Put this exact TagAI source tree in a GitHub repository (private is fine) and push it. GitHub Actions must be enabled. The workflow runs automatically on pushes; no manual dispatch is required. It can also be started from **Actions → TagAI dependency verification and offline cache → Run workflow**. The cache-preparation script tries the official npm registry first, then npmmirror, Huawei Cloud npm mirror, and Tencent npm mirror. It uses npm’s `replace-registry-host=always` so lockfile tarball URLs can be served by the selected mirror; npm still checks every tarball against the lockfile integrity hash. Failed attempts retain valid npm cache entries and continue to the next registry.
2. The Windows runner uses Node.js 22.16.0 and performs one online install to populate a portable npm cache tied to the exact `package-lock.json` hash.
3. It exports the cache, then proves it by running `npm ci --offline` against that cache and `npm run verify:full`. The cache artifact is uploaded even if offline verification or project checks fail, provided cache creation itself succeeded. A failed verification still fails the workflow.
4. Download the workflow artifact named `tagai-npm-offline-cache-<commit>` from the completed run. The workflow retains it for 14 days.
5. Transfer that artifact alongside the exact same TagAI source ZIP, extract the cache ZIP into a folder, then run from the TagAI project root: `./scripts/Install-Dependencies.ps1 -Offline -CacheDirectory <extracted-cache-folder>`.
6. Run `npm run verify:full` locally after the offline install.

The workflow intentionally preserves and uploads a valid dependency cache even when project verification fails, so the missing packages can still be brought back to the offline development machine. The job nevertheless ends in failure if offline installation or project checks fail. Cache upload is not represented as proof that tests passed. If GitHub Actions is unavailable, an internet-connected Windows PC can still run `npm run prepare:deps:offline-bundle` as described above.

Do not reuse a cache bundle with a different TagAI archive or modified lockfile. The cache ZIP contains npm's own integrity-checked cache, not `node_modules`; npm still verifies package integrity when extracting cached artifacts. It remains portable across compatible Windows Node/npm installations. See the official [npm cache documentation](https://docs.npmjs.com/cli/commands/npm-cache/) and [npm ci documentation](https://docs.npmjs.com/cli/npm-ci/).

## Validation

- `npm run typecheck` — TypeScript validation
- `npm run lint` — ESLint
- `npm run test` — automated tests

The local-generation adapters are covered by focused unit/source-contract tests and HTTP regression tests. The current build environment has no npm registry DNS access, so real Express-backed tests and the complete dependency-backed release pipeline still require a machine with the locked dependencies installed. See the latest audit report for exact results; mocked or source-contract tests are not represented as live engine verification.
- `npm run build` — production front-end build
- `npm run verify` — runs all four checks

## Windows

Use `Start-TagAI.bat` for the bundled Windows workflow, or run the commands above in a terminal. Windows packaging scripts are under `scripts/` and `docs/WINDOWS_EXE.md`.

## FreeLLM integrations

TagAI supports the Devansh-365 FreeLLM gateway, CezaryChodun FreeLLM proxy, and quantumdevelope local coding agent through OpenAI-compatible endpoints. Setup, quota caveats, security notes, and test coverage are documented in [docs/FREELLM.md](docs/FREELLM.md). Hosted free tiers are quota-limited and require eligible upstream credentials; local inference requires local hardware and a model runtime.

## Configuration and data

Copy the shipped `.env.example` to `.env` as a template; fill only the values you use and never copy real secrets into source control. Runtime data, credentials, logs, local snapshots, and user projects should remain outside source-distribution archives. Review `docs/` for project specifications and testing guidance.

## Security

TagAI can run local project processes and should be treated as a trusted local application. Keep it bound to localhost unless network access is intentionally enabled. Do not run untrusted generated scripts or expose the service to public networks. Managed provider credentials are migrated out of the project `.env` file into TagAI's private data store. On Windows, those stores are encrypted with the current user's DPAPI profile. On macOS, TagAI uses AES-256-GCM with its encryption key held in the user's Keychain. On Linux, TagAI uses AES-256-GCM with the key held in the user's Secret Service keyring when `secret-tool` is installed; if the binary is absent, the legacy restrictive-permissions file fallback remains. Keychain/Secret Service failures fail closed rather than silently downgrading a configured native store. Protect the operating-system account that owns the TagAI data directory.

## Local AI Video Generation (v1.6.0)

TagAI now includes a real local ComfyUI bridge in Video Studio. It does not fabricate MP4 URLs or claim a canvas animation is generated video. Start ComfyUI on `127.0.0.1:8188`, install a compatible workflow/model (for example FreeVideo, FramePack, or Wan 2.2), export the workflow with **Save (API Format)**, then paste the JSON into Video Studio. Set the prompt text-encoder node ID and input name and submit. TagAI polls the ComfyUI job history and displays/downloads returned video or GIF outputs.

The bridge is intentionally restricted to loopback ComfyUI addresses to prevent arbitrary remote URL proxying. Set `TAGAI_COMFY_URL` to another loopback port if needed. Model weights are not bundled; their downloads, storage, and model-specific licenses remain the user's responsibility. A successful HTTP submission is not proof that a workflow's custom nodes or model weights are installed; ComfyUI reports those errors when executing the workflow.


## Local image generation (v1.7.0)

Image Studio now includes local adapters for three open-source image-generation backends:

- **ComfyUI** (`http://127.0.0.1:8188`): API-format workflow submission and output retrieval.
- **InvokeAI** (`http://127.0.0.1:9090`): executable graph queue submission and image retrieval. Set `TAGAI_INVOKE_TOKEN` if InvokeAI authentication is enabled.
- **SD.Next** (`http://127.0.0.1:7860`): direct `txt2img` REST generation with prompt, negative prompt, dimensions, steps, and CFG scale.

Override local ports with `TAGAI_COMFY_URL`, `TAGAI_INVOKE_URL`, and `TAGAI_SDNEXT_URL`. All engine URLs are restricted to loopback addresses; redirects are rejected. TagAI does not bundle the engines, Python runtimes, model weights, or custom nodes. Model weights have their own licenses and hardware requirements. ComfyUI and InvokeAI require a compatible executable workflow/graph; SD.Next requires a loaded model and its public API enabled.


## Local image and video generation

See [`docs/IMAGE_VIDEO_SETUP_GUIDE.md`](docs/IMAGE_VIDEO_SETUP_GUIDE.md) for step-by-step installation and configuration of ComfyUI, InvokeAI, and SD.Next, first image/video generation, troubleshooting, and security guidance.


## Deep audit corrections (v1.14.0)

- InvokeAI image generation now injects the prompt into the selected executable-graph node property before queueing. The node ID and input property are explicitly configurable in Image Studio.
- SD.Next Basic authentication is applied to both engine health checks and generation requests; configure both username and password or neither.
- ComfyUI interrupt requests include the active prompt ID rather than issuing an unscoped global interrupt.
- ComfyUI job outputs are normalized and unsafe file references are discarded; completed jobs without supported outputs are reported as errors instead of silently appearing successful.
- Image/video polling uses sequential timers to avoid overlapping status requests. Polling timeouts are clearly distinguished from upstream job cancellation.
- Image and video controls remain available while their workspace has an existing conversation.
- The setup guide is shipped under `public/docs/` so the in-app help links work in a production build.

The automated suite can verify validation, graph mutation, output parsing, authentication construction, route wiring, and security guards. Real generation still requires the matching local engine, model weights, custom nodes, and GPU; this repository does not claim those external runtime combinations have been exercised on every machine.


## v1.13.0 upstream response and graph hardening

- InvokeAI executable graphs are now limited to 8 MiB, 5,000 nodes, and 20,000 edges before prompt injection and queue submission.
- InvokeAI nested queue results have a global 20,000-object visit budget in addition to cycle, depth, and output-count limits.
- SD.Next image strings are checked for valid base64 structure and canonical encoding, and decoded payload size is limited to 30 MiB per image.
- InvokeAI and ComfyUI JSON responses in the local image/video routes now use an 8 MiB bounded streaming reader before parsing.
- InvokeAI nested queue results are traversed with cycle protection and a depth limit; only safe image names are returned, duplicates are removed, and at most 100 image references are exposed per job.
- Regression tests cover bounded route-reader wiring, malformed/oversized JSON helper behavior, safe InvokeAI result extraction, duplicate references, and output-count limits.

The focused regression command completed with 139 passing tests and zero failures. The 84-file TypeScript/TSX syntax transpilation pass reported zero syntax diagnostics. A full dependency install timed out again, so full project typecheck, ESLint, production build, and live HTTP/browser/GPU engine tests remain unverified. Source-inspection route tests are not equivalent to live HTTP integration tests.


## v1.14.0 local-generation route testability

- Local ComfyUI, InvokeAI, and SD.Next routes now live in `server/localGenerationRouter.ts`, mounted after the main API session-authentication middleware and JSON parser.
- The router accepts injected environment values and a fetch implementation, while production defaults continue to use `process.env` and the native `fetch`.
- Added HTTP-level tests that start an Express app, issue real HTTP requests to the production router, and mock only the upstream engine responses. Cases cover prompt injection without mutation, upstream error mapping, SD.Next settings and Basic auth, InvokeAI Bearer auth, traversal rejection, invalid queue IDs, and loopback URL enforcement.
- These tests require the project dependencies to be installed (`npm ci`). They were added but could not be run in this environment because `npm ci` timed out and the local npm cache is missing at least one locked package.


## v1.16.0 local media proxy hardening

- Streamed ComfyUI and InvokeAI media now have a configurable byte ceiling (512 MiB by default).
- Declared oversized media is rejected before streaming; chunked/unknown-length media is stopped when the actual byte count exceeds the ceiling.
- Media streaming uses `pipeline()` so source, limiter, and client response errors propagate through one managed stream.
- InvokeAI images are restricted to PNG, JPEG, WebP, and GIF. ComfyUI media uses an explicit raster/video MIME allowlist; SVG and unknown octet-stream formats are rejected.
- Upstream `Content-Length` is no longer forwarded to the browser, avoiding incorrect framing when fetch transparently decodes a response. Inline filenames are normalized before entering response headers.
- Unused upstream response bodies are canceled. Added helper tests for media MIME allowlisting and filename sanitization, plus HTTP integration tests for SVG rejection and media headers.
- Dependency-independent regression subset: 141 passed, 0 failed. TypeScript/TSX syntax transpilation: 86 files, 0 diagnostics.
- Full HTTP integration suite, typecheck, lint, build, preview smoke test, and live engine tests remain unverified because npm registry access failed with `EAI_AGAIN`; do not interpret the focused subset as a complete green release pipeline.

## v1.18.0 local-generation cancellation and regression fixes

- SD.Next generation, InvokeAI enqueue, and ComfyUI submit now cancel their upstream HTTP request when the browser disconnects; their existing route timeouts remain in force.
- Error handling avoids attempting to write a JSON response after the client socket has already been destroyed.
- Added unit and HTTP regression coverage for disconnect cancellation. Corrected the Content-Disposition test to validate the exact safe quoted filename parameter rather than rejecting the required header delimiters.
- Targeted regression run: 155 passed, 0 failed. The 12 HTTP scenarios were run over Node HTTP using a temporary Express-API compatibility adapter because the real Express dependency could not be installed; this is not a substitute for a rerun with real Express.
- 86 TypeScript/TSX files parsed with zero syntax diagnostics; project JavaScript-family files passed `node --check`.
- Full `npm ci`, semantic typecheck, lint, Vite build, preview smoke tests, and live local-engine/GPU tests remain blocked or unverified in this environment. See [the v1.26.0 deep audit](docs/LOCAL_GENERATION_DEEP_AUDIT_1.26.0.md) and [v1.26.0 setup guide](docs/LOCAL_GENERATION_SETUP_GUIDE_1.26.0.md) for exact boundaries.


## v1.19.0 release metadata and documentation consistency

- Corrected the README's displayed version, which had remained at 1.16.0 while the package, lockfile, and application metadata had advanced.
- Added an automated release-metadata contract test so the README, package manifest, lockfile root, and `metadata.json` must agree on the version.
- Rechecked the shipped environment template and local-generation documentation copies.
- The release remains an audit continuation, not a certified production release: full dependency-backed typecheck/lint/build/Express/preview checks and live engine/Windows tests remain explicitly outstanding where the environment cannot run them.


## v1.20.0 cross-platform command fixes

- `npm start` now launches the TypeScript server through `tsx`, instead of asking Node.js to load `.ts` directly. Supported Node.js versions are 20.19+ and 22.12+.
- `npm run clean` now uses a Node.js filesystem script instead of POSIX `rm -rf`, making the clean command work on Windows as well as macOS/Linux.
- Added a release-contract regression test for both command definitions.


## v1.21.0 release documentation contract

- Fixed a stale setup-guide reference and made the release test derive documentation paths from the active package version.
- README audit/setup links were updated to the v1.21.0 documents in that release.
- This historical release remained an audit continuation; dependency-backed and hardware-backed release gates were not represented as passed.


## v1.24.0 Windows hardening

### Preview packaging fix

- The portable Windows package now includes `@rolldown/binding-win32-x64-msvc`, required by Vite 8 on Windows x64.
- A release-contract test verifies that the native binding exists in the lockfile and is included by the Windows packager.
- This packaging contract is statically verified here; a real Windows launcher/preview run remains unverified until tested on Windows.

### Preview dependency hardening

The portable Windows package now includes the Vite React/Tailwind config plugins and their required runtime dependency closure, including Tailwind's Windows x64 native Oxide package. Packaging now fails if a required dependency is missing or cannot be refreshed; it no longer silently skips or retains stale packages. See [the v1.24.0 deep audit](docs/LOCAL_GENERATION_DEEP_AUDIT_1.24.0.md).


### Fail-closed Windows build hardening

The Windows build now checks every build, copy, and packaging command immediately, verifies required output artifacts before reporting success, and fails when Vite assets are missing or empty. Asset copies are SHA-256 verified. The packager preflights required files and validates the bundled Node runtime by content hash rather than file size, preventing equal-size stale runtimes from being accepted. See the [v1.24.0 deep audit](docs/LOCAL_GENERATION_DEEP_AUDIT_1.24.0.md).


## v1.25.0 Windows launcher lifecycle and workflow fixes

The in-app Windows build response now delegates to the canonical fail-closed `scripts\build-windows-exe.bat` instead of presenting a second, weaker copy of the build sequence. The native launcher no longer kills other running TagAI processes when starting another installation; it selects an available localhost port instead. Server spawn failures now reject startup immediately rather than waiting for the 30-second readiness timeout, and Edge browser-mode nonzero exits trigger the default-browser fallback. See [the v1.25.0 deep audit](docs/LOCAL_GENERATION_DEEP_AUDIT_1.25.0.md).


## v1.26.0 portable preview dependency and launcher readiness fixes

The Windows packager now derives the complete Vite/React/Tailwind preview dependency closure from `package-lock.json` instead of relying on a manually maintained partial list. This removes two nonexistent package requirements (`clsx` and `tailwind-merge`) that could make Windows packaging fail, while ensuring transitive packages such as scheduler and source-map helpers are included. The launcher now stops health polling after 60 non-200 responses instead of retrying indefinitely. See the [v1.26.0 deep audit](docs/LOCAL_GENERATION_DEEP_AUDIT_1.26.0.md).


### Provider streaming

Ordinary Chat supports incremental SSE rendering for local Ollama, Ollama Cloud, Gemini, OpenCode Zen, Cloudflare Workers AI, GitHub Models, Cohere, Cerebras, OVHcloud AI, Kilo Gateway, Vireonix, Groq, OpenRouter, and configured OpenAI-compatible FreeLLM gateways. Pollinations and project/image/video workflows remain buffered. See [`docs/STREAMING_PROVIDER_MATRIX_1.27.0.md`](docs/STREAMING_PROVIDER_MATRIX_1.27.0.md) for protocols and verification limits. Live provider and browser certification is still outstanding; parser tests do not certify third-party endpoint behavior.

## Installing dependencies for tests and builds

The source archive intentionally does not bundle `node_modules` (which is platform-specific and substantially increases archive size). The complete dependency manifest and exact lockfile are included. Express, Vite, `tsx`, TypeScript, ESLint, React tooling, and the other runtime/test/build dependencies are declared and locked.

On Windows, install Node.js 20.19+ or 22.12+ and run PowerShell from the project root:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\Install-Dependencies.ps1
npm run verify:full
```

Or run `npm run setup:deps` from a terminal with npm available. The Windows installer accepts `-Registry <url>` (or `TAGAI_NPM_REGISTRY`) for an approved npm mirror, `-Offline` when the complete package tarballs already exist in npm's local cache, and `-CacheDirectory <path>` to use a transferable cache folder. If this build environment cannot reach npm, use a separate internet-connected Windows/Node machine: extract the source ZIP, run `npm run prepare:deps:offline-bundle` (or `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/Prepare-Offline-Dependencies.ps1`), and transfer the generated `TagAI-npm-offline-cache.zip` back with the source. Extract that cache ZIP and install with `.\scripts\Install-Dependencies.ps1 -Offline -CacheDirectory <extracted-cache-folder>`. Before exporting, the preparation script verifies every lockfile-pinned tarball byte against its SRI digest and confirms the corresponding npm `_cacache/index-v5` request-cache record is present and points to that digest; it also verifies the complete installed tree. It writes a `TAGAI-OFFLINE-CACHE.json` manifest containing the SHA-256 of the exact `package-lock.json`, then removes `node_modules` so only the cache is transferred. The offline installer checks that hash before using a tagged cache and rejects a cache built for a different project lockfile. `npm run setup:deps:offline` provides the equivalent cache-only install against the default npm cache; it will fail clearly if any tarball is missing. The installer verifies direct dependency versions and runs `npm ls --all --omit=optional` to detect missing/invalid transitive packages. If installation or verification fails, it removes partial `node_modules` so it cannot be mistaken for a usable setup. `npm run verify:deps` performs the same installed-tree checks; `npm run verify:full` then runs typecheck, lint, tests, and the production build. `npm test` also runs the dependency-bootstrap checker tests. A registry or complete local npm cache is required to obtain the locked package files. The archive deliberately does not include partial or platform-specific `node_modules`.


## MCP and local semantic project search

TagAI includes a loopback-only, authenticated MCP endpoint at `/mcp`. MCP clients
can use read-only project inspection, Git inspection, and local semantic search
tools. The semantic index is built with Ollama's local embedding API; install an
embedding model such as `nomic-embed-text` in Ollama before running
`tagai_rag_index`. Set `TAGAI_EMBED_MODEL` to select another installed embedding
model and `TAGAI_OLLAMA_URL` only to a loopback Ollama URL. Source text is sent
only to that local Ollama endpoint and the index is stored in the selected project's
hidden `.tagai/rag-index.json` metadata file. Re-index after significant source
changes. The MCP endpoint is local-only and requires the current session token in
the `x-tagai-token` header; do not expose it to an untrusted network.

