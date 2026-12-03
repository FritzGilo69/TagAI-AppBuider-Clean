# TagAI Testing Guide

## Stage 1 Verification & Manual Test Steps

### Demo Mode Verification (AI Studio Preview)
TagAI starts in Demo mode automatically with a visible "Demo" chip in the top right.

1. **Sidebar Collapse & Expand (UI-2.1, UI-2.7)**:
   - Click the hamburger icon in the top-left header row (48px).
   - Verify sidebar collapses smoothly to 64px icon-only mode.
   - In collapsed mode, hover over icons to verify tooltips appear after 400ms.
   - Hover over the mini resource card at the bottom of the collapsed sidebar: notice the 3 vertical bars and detailed tooltip.
   - Click the hamburger icon again to restore the 260px sidebar.

2. **Workspaces Group Toggle (UI-2.3)**:
   - Click the "Workspaces" header row. Verify the chevron rotates 90 degrees and the children animate closed over 200ms.
   - When collapsed, notice the header shows the active workspace icon and name with highlight.
   - Click again to expand.
   - Notice the items below ("Model Hub", "Compare", "Benchmark", "Agent") smoothly slide up and down.
   - Notice "Music" is greyed out with a "Soon" badge and a "Coming soon" tooltip.

3. **Workspace Isolation & Right Panel (UI-3, UI-9)**:
   - Switch between "Project", "Chat", "Image", and "Video" workspaces.
   - Verify the top bar title updates ("Project", "Chat", etc.).
   - Verify the right panel search placeholder updates ("Search projects", "Search chats", etc.).
   - Verify the chat list only shows chats belonging to the active workspace (strict isolation; no mixing).
   - In "Project" workspace, verify the "Project Workspace" section appears below the chat list with folder tree, file counts, and token budget ("12 files, about 8.4k tokens of 8k budget").
   - In "Chat", "Image", and "Video", verify the Project Workspace section is hidden and the chat list occupies the full height.

4. **Right Panel Resize & Toggle (UI-1, UI-9)**:
   - Drag the left border handle of the right panel: verify smooth resizing constrained between 240px and 480px.
   - Click the panel-right icon in the top bar (or press `Ctrl+Alt+B`): verify the right panel collapses and expands.

5. **Chat Header & Memory Math Popover (UI-4)**:
   - In any chat workspace (Project, Chat, Image, Video), double click / click the chat title to edit it inline.
   - Press Escape to cancel or Enter to save.
   - Click the status chip (e.g. "Fits GPU" green dot): verify the popover opens displaying:
     `Weights + KV Cache + Runtime Overhead = Total vs Available VRAM` with accurate math.
   - Test zoom buttons: click `-` to scale down to 90%, 80%, etc., click `+` to zoom in, click `100%` to reset.
   - Click the `...` menu button in the chat header to verify export options and actions.

6. **Themes & UI Tokens (UI-18)**:
   - Click the theme toggle icon in the top bar to switch between Dark and Light mode.
   - Or open Command Palette (`Ctrl+K`) or Settings (`Ctrl+,`) to preview high-contrast, orbit, terminal, and spec themes.
   - Verify every element uses CSS variables with zero hardcoded hex colors.

7. **Status Bar (UI-11)**:
   - Verify status bar shows 28px height, active workspace name on left, reply speed ("42 tok/s"), context use ("1.2k/8k"), provider quota ("Groq: 80 percent used, resets in 14 min"), "Local" badge, and "2 background tasks".
   - Confirm NO GPU numbers appear in the status bar (they are exclusively in the sidebar resource card).

8. **Model Picker Popover (UI-8)**:
   - Click the model chip in the composer toolbar (or press `Ctrl+M`).
   - Verify the 520x420 popover opens upward with tabs (All, Favorites, Local, Groq, Gemini, OpenRouter, OpenCode Zen).
   - Test filter chips: Free, Local, Vision, Tools, Thinking, Coder.
   - Click any model (e.g. `llama3.2:3b` or `deepseek-r1:8b`) to select it; verify composer chip updates name, param size, quant, and VRAM.
   - Verify the "Why?" link in the footer explains the Free-only lock.

9. **Automated Unit Tests**:
   - Run tests for core logic (memory calculations, workspace isolation filters, theme tokens):
     ```bash
     npx --yes tsx --test src/utils/memory.test.ts src/utils/workspace.test.ts
     ```

10. **Zero-Setup Cloud Providers & Model Hub Page**:
    - Open Model Hub from the left sidebar.
    - Verify the table renders all 4 zero-setup providers: **Kilo Gateway**, **Pollinations AI**, **OVHcloud AI E**, and **Vireonix**.
    - Verify the emerald `NO KEY NEEDED` badges, speeds (~100-150 tok/s, ~80-120 tok/s, ~60-90 tok/s, ~100 tok/s), and rate limit descriptions.
    - Click `Use in Project` on any row (e.g. Kilo Gateway or Vireonix): verify it switches the active model to the zero-key cloud model and navigates smoothly back to the Project workspace with the model chip updated.
    - Click the model chip in the composer: verify the newly added provider tabs (Kilo Gateway, Pollinations AI, OVHcloud AI, Vireonix) appear with `NO KEY` badges on each model.

11. **Cloud Sync Verification (UI-3, UI-15, UI-17)**:
    - Locate the TopBar Sync chip next to the Demo chip: verify it displays the Cloud icon and "Synced" status.
    - Click the Sync chip: verify the popover opens with account email (`fransisco02.daguhoy02@gmail.com`), Google Drive provider, storage meter (14.8 MB / 15 GB), and last sync time.
    - Click "Panel" or switch the Right Panel tab from "Sessions" to "Files & Sync":
      - Verify the summary line ("X of Y synced").
      - Verify the storage card with live quota breakdown.
      - Verify all 7 UI-17 transfer statuses: `Up to date`, `Cached`, `Changed on PC`, `Uploading`, `Waiting for approval`, `Conflict`, and `Failed with Retry`.
      - Test clicking "Fork" on `App.tsx (checkpoint)`: verify it safely creates a timestamped copy preserving the local file.
      - Test clicking "Retry" on `vector-embeddings-cache.bin`: verify it re-uploads and succeeds.
      - Test "Clear cache" button: verify cached status.
    - On mobile / small viewports (<768px): open the right drawer and verify the Files & Sync view slides out smoothly.
    - Press `Ctrl+K` to open the Command Palette and select "Sync to Cloud Now" or "Open Files & Sync Drawer".
    - Navigate to Settings -> "Storage & Cloud Sync": verify provider selector, account email editor, safe fork policy, and SHA-256 hash verification.
    - Run the automated unit tests:
      ```bash
      npx --yes tsx --test src/utils/memory.test.ts src/utils/workspace.test.ts src/utils/sync.test.ts src/utils/canvas.test.ts
      ```

12. **Canvas Pane Verification (UI-12 & UI-6)**:
    - In any project chat message, locate a code block.
    - Click "Canvas" (Layers icon) in the code block header.
    - Verify the Canvas pane slides out at 40% width between the main workspace and the right panel.
    - Drag the left border handle: verify smooth resizing from 320px to 800px.
    - Toggle between "Preview" (sandboxed iframe) and "Code" (editor).
    - Type a modification prompt in the "Ask AI to change this" input (e.g. "Add dark mode styling"):
      - Verify version dropdown increments to `v2` with updated code.
    - Test the "Download" button to verify the file downloads to your PC.
    - Test the "Run" button in any code block header to verify local execution simulation.

13. **Compare Models Page Verification (UI-14)**:
    - Click "Compare" in the left sidebar.
    - Test switching between "2 Columns" and "3 Columns".
    - Change models in the column headers (e.g. `qwen2.5-coder:7b` vs `llama3.2:3b`).
    - Type or select a prompt and click "Run Comparison": observe side-by-side answers, tok/s, and TTFT.
    - Click "Judge Answers": verify the AI Judge crowns a winner, provides reasoned justification, and breaks down rubric scores.

14. **Hardware Benchmark Page Verification (UI-14)**:
    - Click "Benchmark" in the left sidebar.
    - Click multi-select chips to choose models to benchmark.
    - Click "Run Benchmark": observe the 4-phase progress bar (cold load, throughput burst, coding quiz, tool calling).
    - Review the Benchmark Results table and switch to the "Personal Leaderboard" tab.
    - Click "Export CSV" to download the benchmark report.

15. **Autonomous Agent Page Verification (UI-14)**:
    - Click "Agent" in the left sidebar.
    - Verify the Permission Mode chip (`Ask`, `Plan`, `Auto`) is always visible.
    - Review the right-side "Run" strip with step counter (e.g. "Step 3 of 5"), active tool execution card, and interactive plan checklist.
    - Test assigning a new mission or clicking "Approve and Run Step".

16. **Session Export Verification (UI-4)**:
    - Click `...` in the Chat Header of any session.
    - Click "Markdown (.md)", "JSON", or "HTML document" to verify instant file export and download.
    - Click "Clear chat history" to verify clean session reset.




### Real Mode (When run locally on Windows 11 / Laptop)
1. Export project from AI Studio or clone repository.
2. Run `npm install`.
3. Ensure Ollama is running (`ollama serve` on `http://127.0.0.1:11434`).
4. Run `npm run dev`.
5. The local Node server detects Ollama and live GPU via `nvidia-smi`, switching from Demo to Real mode.


## v1.5.0 caveats

Cloud backup/import must be treated as unavailable. Do not mark files synced or advertise SHA-256 verification until a real provider integration transfers file bytes and verifies the received content. FreeLLM response buffering remains a known limitation; the adapter does not yet provide incremental UI token rendering.


## Production browser smoke tests

The GitHub Actions Ubuntu job installs a pinned Playwright test runner and Chromium
after the production build, then runs the browser smoke suite:

```powershell
npm install --no-save --package-lock=false @playwright/test@1.56.1
npx playwright install chromium
npm run test:e2e
```

The suite launches the built application through TagAI's production preview server.
It checks that the SPA renders, the health endpoint responds, and protected API
routes reject requests without the per-session token. It does not replace full
feature-by-feature UI workflows or real-provider/hardware tests.


## MCP server integration

TagAI exposes a stateless, authenticated MCP HTTP endpoint at `/mcp`. It implements
JSON-RPC initialization, ping, tool discovery, and tool calls for project-scoped,
read-only inspection. Available tools are `tagai_list_files`, `tagai_read_file`,
`tagai_search_text`, `tagai_git_status`, `tagai_git_diff`, and `tagai_git_log`.

The endpoint uses the same per-session credential as TagAI's API. MCP clients must
send that credential in the `x-tagai-token` header and use the local TagAI server URL. The token
is generated for the running TagAI session; do not publish it or expose the endpoint
to an untrusted network. No file-writing, shell, package-install, network, or Git
mutation tools are exposed. The endpoint is stateless and currently supports JSON
responses over HTTP POST; it does not provide server-sent event streaming or remote
MCP server/client orchestration.

