# TagAI Architecture & Implementation Decisions

This document records architectural, design, and implementation decisions made throughout the stages. Sensible defaults are chosen without interrupting the build process.

## Stage 1 Decisions

1. **CSS Variables & Theming (UI-18)**:
   - Implemented themes directly via CSS variables on `:root` and `[data-theme="..."]`:
     - `dark` (default)
     - `light`
     - `high-contrast`
     - `orbit` (deep cosmic slate with purple/cyan accents)
     - `terminal` (amber on deep black, full monospace styling)
     - `spec` (editorial warm parchment paper with serif headers and navy accents)
   - Stored the active theme in localStorage (`tagai_theme`), defaulting to `dark`.

2. **Full-Viewport Layout & Layout State**:
   - Left sidebar: default width 260px; collapsed width 64px. State persisted in localStorage (`tagai_sidebar_collapsed`).
   - Workspaces group in sidebar: expandable/collapsible, remembering expansion state in localStorage (`tagai_workspaces_expanded`) and active workspace in `tagai_active_workspace`.
   - Right panel: default width 320px, resizable between 240px and 480px with a mouse drag handle, togglable visibility (`tagai_right_panel_open`).
   - Mobile & Tablet layout (<768px): Focus mode with slide-out drawers (left for navigation/workspaces/chats/settings, right for files/context/details).

3. **Workspace Isolation (UI-9, Functional Spec)**:
   - Workspace types: `Project`, `Chat`, `Image`, `Video`, `Music` (Music marked as "Soon").
   - Navigation also features `Model Hub`, `Compare`, `Benchmark`, `Agent`, `Settings`.
   - Chats are strictly categorized by `kind` (`project`, `chat`, `image`, `video`). The right panel lists items filtered strictly by the active workspace kind, preventing any workspace bleed.

4. **Resource Card & Live Telemetry (UI-2.6)**:
   - Configured for the target machine: Windows 11 laptop with NVIDIA RTX 5070 Laptop GPU, 8 GB VRAM.
   - Demo mode generates live fluctuating telemetry every 2 seconds:
     - GPU: RTX 5070 Laptop GPU, 54-62°C, 12-25% utilization
     - VRAM: 0.2 to 2.4 GB / 8 GB (with dynamic 4px progress bar)
     - CPU: 8-22%
     - RAM: 8.4-9.2 GB / 32 GB
   - Bar colors respect thresholds: accent default, warning >= 85%, danger >= 95%.
   - In collapsed mode (64px), displays 3 mini vertical bars with a tooltip.
   - Values appear strictly in the resource card, never in the status bar (per UI-2.6 / UI-11).

5. **Chat Header & Memory Math Popover (UI-4)**:
   - Memory status chip: "Fits GPU" (green), "Offload" (amber), "Too large" (red), "Cloud" (blue).
   - Popover breaks down memory calculation: Weights + KV Cache + Runtime Overhead = Total, compared against 8.0 GB available VRAM, ensuring exact mathematical parity.
   - Zoom controls: 50% to 200% in 10% steps, stored per workspace.
   - Chat title inline editing with Enter to commit, Escape to cancel.

6. **Accessible Tooltips & Zero Modal / Alert Discipline (UI-0)**:
   - Every icon-only button includes accessible `aria-label` and delayed (400ms) tooltip.
   - Zero `window.alert`, `window.confirm`, or modal dialogs used anywhere in the codebase.

7. **Model Picker Popover & Registry (UI-8)**:
   - Built the 520x420 UI-8 Model Picker Popover opening upward from the model chip (and on `Ctrl+M`).
   - Grouped providers into tabs: All, Favorites, Local (Ollama), Groq, Google Gemini, OpenRouter, OpenCode Zen.
   - Added filter chips (Free, Local, Vision, Tools, Thinking, Coder) and capability badges.
   - Enforced Free-only lock with expandable footer explaining hidden paid models.

8. **Zero-Setup & No-Key Cloud Providers (Kilo Gateway, Pollinations AI, OVHcloud AI, Vireonix)**:
   - Added support for 4 instant free-tier providers requiring zero API keys or accounts:
     - **Kilo Gateway**: `kilo-auto/free`, `Cohere North Mini Code`, `Nemotron Ultra 550B`, `GLM-5`, `MiniMax`. Speed: Fast (~100-150 tok/s), Limit: 200 req/hr per IP anonymous.
     - **Pollinations AI**: `GPT-OSS 20B Reasoning (openai-fast)`, text, coding and vision models. Speed: Fast (~80-120 tok/s), Limit: Free community tier with generous hourly rate limits.
     - **OVHcloud AI Endpoints**: `Qwen3-Coder`, `Qwen3.5-9B`, `DeepSeek-R1 Distill`, `Llama`, `Mistral`. Speed: Fast (~60-90 tok/s), Limit: Anonymous 2 req/min per IP/model; Authenticated 400 req/min.
     - **Vireonix**: `Auto router: MiniMax, Nemotron, GLM, Gemma, Llama, Qwen, GPT-OSS`. Speed: High Throughput (~100 tok/s), Limit: 20M input + 200K output tokens/hr/IP with massive 1M context.
   - Added `NO KEY NEEDED` badges and speed indicators in both the Model Picker popover and the full-width Model Hub page table with direct `Use in Project` actions.

9. **Cloud Sync & Remote Storage (UI-3, UI-15, UI-17, Functional Spec 4)**:
   - Wired the top bar Sync chip (`provider icon plus "Synced", "Syncing", or "Offline"`).
   - Provided interactive `SyncChipPopover` displaying provider, connected account (`fransisco02.daguhoy02@gmail.com`), storage usage meter (e.g. 14.8 MB / 15.0 GB), last sync timestamp, conflict/error callouts, and instant "Sync to Cloud Now" button.
   - Built the dedicated `FilesAndSyncSection` satisfying UI-17 with:
     - Summary line (`X of Y files synced`)
     - Storage card with live quota breakdown
     - All 7 specified transfer statuses with icon and label: `Up to date`, `Cached`, `Changed on PC`, `Uploading`, `Waiting for approval`, `Conflict`, and `Failed with Retry`
     - Actionable `Fork` button for conflicts (creating timestamped non-destructive copies)
     - Actionable `Retry` button for failed checksum transfers
     - Actionable `Approve` button for waiting files
     - `Clear cache` button
   - Integrated tabbed switching (`Sessions` vs `Files & Sync`) inside `RightPanel` and the mobile right drawer (<768px).
   - Built the `Storage & Cloud Sync` section in Settings supporting Google Drive (15 GB free tier), Microsoft OneDrive (5 GB free tier), and TagAI Encrypted Cloud (20 GB client-side AES-256 encryption), SHA-256 checksum audit, and email manager.





## Stage 2 & 3 Decisions: Project Creation & App Engine

10. **Project Creation & Windows Path Location Lock (UI-10)**:
    - Built the full-page in-app folder explorer (`ProjectCreationView`) mounted inside the main column (no floating modal per UI-0).
    - Integrated with backend Express routes (`/api/fs/drives`, `/api/fs/list`, `/api/fs/validate`, `/api/fs/mkdir`) to query real Windows NTFS partitions (`C:`, `D:`, `E:`).
    - Enforced path safety rules: rejects drive roots (`C:\`), Windows system directories (`C:\Windows`, `C:\Program Files`), and profile roots.
    - Locked the path upon creation to guarantee atomic, non-destructive file updates.

11. **App & Project Creation Engine with Live App Simulator**:
    - Replaced rigid keyword matching with `detectAppCreationIntent` across all workspaces (`project`, `chat`, `image`, `video`).
    - Detects phrases like "create an app", "create mobile app", "build a calculator app", "create a todo app", "create a weather app", etc.
    - Enforces the user requirement: when creating a project or app, the system asks the user first what path location they desire.
    - Provides prompt callout cards with the extracted app title, a primary "Browse Drives & Choose Folder (UI-10)" button, and one-click quick lock buttons (`C:\Projects\...` and `D:\Workspaces\...`).
    - Once confirmed, the engine:
      - Creates the project workspace session.
      - Locks the folder path.
      - Populates `projectFiles` in the project explorer tree with `src/App.tsx`, `src/components/...`, `types.ts`, `main.tsx`, `package.json`, and `.tagai/project.json`.
      - Mounts the interactive `LiveAppSimulator` directly in the chat message, featuring:
        - Mobile View (phone chassis, dynamic notch, status bar, home indicator, interactive screen) and Desktop View toggle.
        - Working, interactive sub-apps (e.g. calculator calculating math in real-time, todo list adding/checking tasks, notes app, fitness tracker logging steps, weather app switching cities).

12. **Cloud Storage as Project Folder Option & Chat Text Selection / Copy**:
    - Added Cloud storage providers directly into the project folder picker:
      - `G:` Google Drive (`fransisco02.daguhoy02@gmail.com`) mapping to `G:\My Drive\Projects`
      - `O:` Microsoft OneDrive mapping to `O:\OneDrive-Workspaces`
      - `T:` TagAI Vault (Encrypted Cloud) mapping to `T:\TagAI-Vault\Encrypted-Projects`
    - Updated `validateWindowsPath` to recognize Cloud drive paths as safe, active-sync targets.
    - Updated UI-10 left drive panel with clear separation between "Local Drives (NTFS)" and "Cloud Storage (Sync Active)" with provider badges, email identifiers, and capacity meters.
    - Fixed text copy in chatbox:
      - Removed top-level `select-none` from `AppShell` and `ProjectCreationView` containers which was intercepting mouse selection across the DOM.
      - Marked all user bubbles, assistant message explanations, thought traces, code blocks, and composer textarea with `select-text cursor-text`.
      - Added explicit one-click "Copy" buttons with "Copied!" checkmark feedback for user message bubbles, assistant responses, code blocks, and locked folder paths.

13. **Bypass Destination Path Re-Prompting Once Project Path Is Provided**:
    - Fixed redundant folder path prompt: When a project is created or selected, its path location is locked (`currentProjectPath` / `activeChat.projectPath`).
    - The message engine checks `isPathAlreadyLocked`. If true, prompts like "build a calculator", "create a todo app", or "build an e-commerce app" do NOT ask for the path location again.
    - Instead, TagAI immediately builds the application, generates the component files in `src/components/...` under the locked path, updates `projectFiles`, and mounts the interactive live simulator.
    - If the user is outside a project or has not locked a path, the UI-10 folder picker prompt is presented as required.

## Stage 4 Decisions: Canvas Pane, UI-14 Pages, UI-6 Code Blocks & UI-7 Composer

14. **Canvas Pane Implementation (UI-12)**:
    - Built `CanvasPane` between the main column and the right panel, opening automatically upon clicking "Open in Canvas" on any code block.
    - Resizable width (320px to 800px, 40% default) persisted in `localStorage`.
    - 40px header with artifact title, version dropdown (`v1`, `v2`, ...), Preview/Code toggle, Copy, Save, Download, and Close.
    - Sandboxed iframe (`sandbox="allow-scripts"`, zero network access) for HTML, SVG, and component preview.
    - Manual code editor mode with line counts.
    - Interactive "Ask AI to change this" input generating timestamped version increments with quick prompt chips.

15. **Full Code Block Toolset (UI-6)**:
    - Implemented all UI-6 header buttons: Open in Canvas, Run (with simulated execution console and timing), Wrap toggle (soft word wrap), Apply to file (with checkmark confirmation), and Copy.

16. **Composer Enhancements (UI-7)**:
    - Added Slash commands popover triggered by `/` (`/clear`, `/plan`, `/model`, `/compact`, `/canvas`).
    - Added File mention popover triggered by `@` (`@src/App.tsx`, `@src/types.ts`, `@server.ts`, etc.).
    - Added Unload model button (`LogOut`/`Eject` icon) with tooltip `Unload model from memory`, active exclusively for local models.
    - Added Generation settings panel (`Sliders` icon) for Image and Video workspaces with aspect ratio (`1:1`, `16:9`, `9:16`), inference steps slider, seed, and sampler.

17. **Dedicated UI-14 Pages (Compare, Benchmark, Agent)**:
    - **Compare Models (`ComparePage`)**:
      - 2 or 3 columns toggle with individual model pickers, throughput (tok/s), TTFT, and thumbs ratings.
      - Shared prompt input with presets.
      - "Judge" button with judge-model selector, scoring rubric, and winner banner.
    - **Hardware Benchmark (`BenchmarkPage`)**:
      - Multi-select model selector, 4-phase progress bar, results table (cold load, TTFT, sustained throughput, coding score, tool score, VRAM), and Personal Leaderboard tab for RTX 5070 Laptop GPU.
      - CSV export action.
    - **Autonomous Agent (`AgentPage`)**:
      - Full conversation stream with agent reasoning blocks and quick missions.
      - Always-visible Permission Mode chip (`Ask`, `Plan`, `Auto`).
      - Right-side "Run" strip with step counter, interactive plan checklist, active tool invocation cards, and Stop/Approve buttons.

18. **Chat Header Export & Clear Session (UI-4)**:
    - Implemented real browser file downloads for Markdown (`.md`), JSON (`.json`), and HTML (`.html`).
    - Implemented real Clear Chat History action resetting active session messages.

19. **Chat Workspace Isolation (General Knowledge Only)**:
    - The `Chat` workspace is dedicated strictly to general reasoning, conceptual technical discussions, algorithms, math, and general intelligence.
    - App creation prompts, Windows folder location locking, and live mobile simulators are strictly isolated to the `Project` workspace.
    - In `WorkspacePage`, `activeAppPreview` is strictly `null` when outside the `Project` workspace, and the empty state provides direct inspiration prompts for technical Q&A.
    - In `ChatHeader`, the Preview/Chat toggle view switcher only appears in `Project` workspace when an app has been scaffolded.

20. **Local Storage as Default**:
    - TagAI operates in 100% offline local storage by default with zero cloud telemetry.
    - Removed legacy placeholder emails and set `enabled: false` as default in sync configuration.
    - TopBar cloud sync chip remains cleanly hidden until the user explicitly enables cloud sync.

21. **Settings Page Overhaul**:
    - Redesigned `SettingsPage` with modern navigation, custom accessible `ToggleSwitch` controls, theme color preview cards, and instant saved confirmation notices.
    - Added full functional sections: Appearance, Workspaces & Roles, Models & Ollama, Apply to Files & Safety, Storage & Sync, and Shortcuts & About.
    - Updated `StorageSyncSection` with a prominent "Local Device Storage (Default & Active)" hero card.

22. **App Persistence, Cloud Account Management & Reactive Preview Filtering**:
    - **Created App Persistence**: Configured persistent storage for `chats`, `chatMessages`, `projectFiles`, and `currentProjectPath` backed by `localStorage` so apps survive page refreshes and browser restarts. Also registered created projects in cloud sync transfers.
    - **Cloud Account Switcher**: Built an inline account switcher directly inside the TopBar `SyncChipPopover` and `StorageSyncSection` allowing users to switch emails (with 1-click connect) and providers (Google Drive, OneDrive, TagAI Cloud).
    - **Reactive Filter in Live Preview**: Updated `LiveAppSimulator` and `AppContext` message engine so that when a user adds a filter in chat, the simulator immediately activates real-time search and category filtering with visible filter badges and updated component source code.

## Stage 5 Decisions: Live Preview Reactivity & Local/Cloud Storage Persistence

23. **App Creation vs. Iteration Disambiguation**:
    - Resolved the issue where app building prompts (e.g. "build a calculator", "create an inventory system") were falsely captured as incremental text modifications on previously opened sessions.
    - Enhanced `detectAppCreationIntent` to extract dynamic custom system names (e.g. "Inventory Management System", "Customer CRM Portal", "Crypto Portfolio Tracker") and categories (`system`, `ecommerce`, `calculator`, `weather`, `todo`, `notes`, `fitness`).
    - When a user prompts to create or switch to a system, TagAI immediately builds that system, regenerates the component files, updates the file explorer, sets `appType`, updates `appPreview`, and triggers the Live Preview view.

24. **Local Disk Storage & TagAI Storage Engine (`/api/projects/save`)**:
    - Implemented `/api/projects/save` in `server.ts` backed by `.tagai_storage/projects/<slug>`:
      - Writes `tagai-project.json` manifest.
      - Writes component source files (`src/App.tsx`, `src/components/...`).
      - Updates registry index in `.tagai_storage/registry.json`.
    - Implemented `/api/projects/list` and `/api/cloud/sync` with SHA-256 snapshot verification.
    - Mirrored in client localStorage under `tagai_saved_systems` and `tagai_project_files`.

25. **Cloud Sync Integration for Created Systems**:
    - Re-ordered React Context providers so `SyncProvider` wraps `AppProvider`, enabling `useSync()` inside `AppContext`.
    - Every newly created system or feature update automatically calls `registerProjectForSync`, registering all source files in the cloud transfer queue with verified SHA-256 hashes and updating storage quota.

26. **Interactive Live App Simulator Overhaul**:
    - **Scientific Calculator**: Added Normal vs. Scientific mode switch (with Sin, Cos, Tan, Sqrt, Log, Ln, Pi, Power), Calculation Tape history, and memory registers.
    - **Live Weather**: Added interactive city search input (type any city name and press Enter to see dynamic live weather), Celsius/Fahrenheit toggle, 5-day outlook, and air/wind metrics.
    - **Task Manager (Todo)**: Added Priority badges (High, Medium, Low), filter chips (All, Active, Completed, High Priority), and category grouping.
    - **E-Commerce Store**: Added shopping catalog with categories, interactive Cart drawer, live price total calculation, and Checkout simulation.
    - **Universal System Studio**: Dynamic business dashboard for CRM, Inventory, Billing, and Portals with 4 live KPI metrics, Add Record modal, CSV export, and active AI feature toggles.
    - **Storage & Cloud Sync Bar**: Displays real-time local NTFS disk status and cloud provider sync status with manual "Save Checkpoint" and "Sync Now" actions.



