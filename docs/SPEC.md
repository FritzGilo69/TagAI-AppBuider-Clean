# TagAI Specification

## 1. Platform Rules (Summary)
Web React + TypeScript app with Node.js backend targeting local Windows 11 RTX 5070 Laptop GPU with automatic Demo mode fallback in preview/disconnected environments.

## 2. Product Summary (Summary)
TagAI is a professional AI workspace (Codex/Antigravity/Claude style) for local Ollama and free cloud models with Project, Chat, Image, Video, Model Hub, Compare, Benchmark, Agent, and Settings workspaces.

## 3. UI SPECIFICATION (Verbatim)

UI-0 GLOBAL RULES
- Fonts: Inter 14 px for UI text; JetBrains Mono 13 px for code. Icons: lucide-react only, 18 px in buttons, 20 px in the sidebar. No emoji anywhere. Spacing on a 4 px grid. Corner radius: 8 px controls, 12 px cards, 16 px composer.
- Every icon-only button has an aria-label and a tooltip that appears after 400 ms. Every clickable element shows a hover background and a visible keyboard focus ring (2 px accent outline).
- All colors come from CSS variables (UI-18). Never hardcode colors in components.
- The page never scrolls; only the message list, the chat list, file tree, popover lists and page bodies scroll internally.
- Loading uses skeleton placeholders (grey rounded bars with a slow shimmer), never full-screen spinners. Empty lists show an empty state (icon, one headline, one sentence, one button).

UI-1 APP SHELL
- Full-viewport CSS grid. Columns: sidebar (260 px, collapsed 64 px) | main (flexible) | optional Canvas pane (UI-12) | right panel (320 px, resizable 240-480 px, can be hidden). Rows: top bar 48 px | content | status bar 28 px.
- The sidebar spans all rows on the left. The top bar spans the main column and the right panel. The status bar spans the main column and the right panel.
- Dividers between regions are 1 px lines using --border.

UI-2 LEFT SIDEBAR (260 px)
- UI-2.1 Header row (48 px): a hamburger button at the left (click: collapse the sidebar to 64 px icon-only or expand it), then the TagAI mark (a simple tag-shaped icon, not any existing brand logo), then the text "TagAI" in 18 px semibold.
- UI-2.2 Navigation list below the header, each item 40 px tall, 8 px radius, 12 px left padding, a 20 px icon, 14 px label, 12 px gap. Hover: light background. Active item: stronger background and semibold label.
- UI-2.3 "Workspaces" group header (label stored in one constant so it can be renamed): a chevron icon that rotates 90 degrees, the label, clicking toggles the group. Children (indented 24 px, animated height change over 200 ms): Project (folder icon), Chat (message-square icon), Image (image icon), Video (video icon), Music (music icon; greyed, not clickable, a small "Soon" badge on the right, tooltip "Coming soon"). The expanded/collapsed state and the last active workspace are remembered. When the group is collapsed, its header shows the icon and name of the active workspace and is highlighted.
- UI-2.4 Below the group, in this order: Model Hub (store icon), Compare (columns icon), Benchmark (gauge icon), Agent (bot icon). The items below the Workspaces group move down when it expands and move back up when it collapses.
- UI-2.5 Flexible empty space.
- UI-2.6 Resource card (bordered 12 px card with 8 px padding, 12 px text) above Settings. Row 1: GPU name (for example "RTX 5070 Laptop GPU"), temperature in C, utilization percent. Row 2: label "VRAM", a 4 px progress bar and "0.2/8 GB". Row 3: label "CPU", a bar and percent. Row 4: label "RAM", a bar and "8.4/32 GB". Values refresh every 2 seconds. Bar color: accent normally, warning above 85 percent, danger above 95 percent. Hovering the card shows a tooltip with details. In collapsed mode only three tiny vertical bars show, with the tooltip. In API-only mode (no local Ollama) the GPU and VRAM rows are hidden. These numbers appear ONLY here, never in the status bar.
- UI-2.7 Settings item (gear icon) pinned at the very bottom, same style as other items.
- Collapsed mode (64 px): only icons, with tooltips showing the label. Clicking the Workspaces icon opens a small flyout listing the five workspaces.

UI-3 TOP BAR (48 px, across main column and right panel)
- Left: the page title in 16 px semibold ("Project", "Chat", "Image", "Video", "Model Hub", "Compare", "Benchmark", "Agent" or "Settings").
- Right, in this order: a "Demo" chip (only in Demo mode), a sync chip (provider icon plus "Synced", "Syncing" or "Offline"; hidden until cloud storage is enabled), a mode chip ("Host" or "Cloud"; hidden until remote access is enabled), the theme button (sun icon in dark theme, moon icon in light theme; click toggles dark and light), and the Show/Hide right panel button (panel-right icon; tooltip "Show/hide search and project panel"; there is NO settings icon in the top bar).

UI-4 CHAT HEADER ROW (inside the main column, 44 px, only on Project, Chat, Image and Video pages)
- Left: the chat title in 14 px semibold. Click it to edit inline; Enter saves, Escape cancels. Next to it ONE status chip: a colored dot and short text such as "Fits GPU" (green), "Offload" (amber), "Too large" (red) or "Cloud" (blue). Hovering or clicking the chip opens a small popover (not a dialog) with the memory math: weights + KV cache + runtime overhead = total, versus available VRAM. The numbers must add up.
- Right: zoom-out button (minus-magnifier icon), a "100%" button (click resets to 100 percent), zoom-in button (plus-magnifier icon). Zoom range 50 to 200 percent in 10 percent steps, also Ctrl plus mouse wheel over the messages; it scales only the message area and is remembered per workspace. Then ONE collapse/expand toggle button (chevrons-up-down icon; tooltip "Collapse all messages" or "Expand all messages"). Then a "..." button opening a menu: Export (Markdown, JSON, HTML), Clear chat, Rename, Private chat (toggle), and "Open project in explorer" (Project only).
- There is no regenerate button here.

UI-5 MESSAGE LIST
- A scrolling area; the content column is centered with a maximum width of 820 px and 24 px vertical padding.
- Empty state (no messages): centered message-circle icon (48 px, muted), headline "Start a conversation" (18 px semibold), text "Type a message below and press Enter to send." (14 px muted).
- UI-5.1 User message: right-aligned bubble, tinted background (--user-bubble), 12 px radius, 8 px by 12 px padding, maximum 75 percent width. Attachment chips (file name, small icon, size) sit above the text; image attachments show a 64 px thumbnail that opens a large preview inline over the list when clicked. On hover a small toolbar appears under the bubble: Copy, Edit and resend, Branch, Rewind to here, Delete.
- UI-5.2 Assistant message: full width, no bubble. Header line (12 px, muted): model icon (16 px), model name, provider name, a "Local" or "Cloud" badge, a "Free" or "Paid" badge, latency, tokens per second. When Auto-Route chose the model, a small info icon shows a tooltip "why this model" (for example "code task, fits GPU, fast"). Below the header: the content blocks (UI-6). On hover a toolbar appears at the top-right of the message: Copy, Regenerate, Branch, Rewind to here, Thumbs up, Thumbs down, Pin, Delete.
- UI-5.3 Collapsed mode (set by the header toggle or the per-message arrow at the left of each header): the message shows ONLY its first 2 lines as plain text (formatting stripped), with a fade at the bottom edge and a "Show more" link. Code blocks, tables and images collapse to a one-line label such as "Code (VB.NET, 42 lines)". A message that is still streaming is never collapsed.
- UI-5.4 While a reply streams: a blinking caret at the end of the text; the send button becomes a stop button.
- UI-5.5 "Jump to latest" pill (arrow-down icon plus text) floats at the bottom center of the list when the user has scrolled up; clicking it scrolls down. Auto-scroll happens only if the user was already at the bottom.
- UI-5.6 Error bubble: full width, 12 px radius, 1 px danger-colored border, light danger background, an alert-circle icon, a bold one-sentence title (what happened), a one-sentence next step, a row of buttons chosen from Retry, Switch model, Use fallback, Start Ollama, Add key and Ask AI to fix, and an expandable "Details" section with sensitive data removed. Warnings (fit, quota, thermal) use the same layout with the warning color and a triangle icon. Error bubbles are saved in the chat but are never sent to the model as context.
- Context-compacted notice: a thin centered line "Context compacted. Show original" (not an error).

UI-6 CONTENT BLOCKS INSIDE ASSISTANT MESSAGES
- Markdown: headings H1-H6 (sizes 24/20/18/16/14/14), bold, italic, strikethrough, inline code (mono, tinted background, 4 px radius), block quotes (left border), ordered, unordered and task lists, horizontal rules, links (open in a new tab only for http or https), tables (bordered, header row tinted, horizontal scroll inside the block), footnotes, images. Never render raw HTML or scripts; never show raw asterisks, hashes or backticks.
- Code block: 8 px radius bordered box. Header bar 32 px: language label on the left (and a file path when the fence has title="path"), on the right icon buttons: Copy, Apply to file, Insert, Run (only for supported languages), Wrap toggle, Collapse (shown above 30 lines), Open in Canvas. Body: mono 13 px with syntax highlighting, line numbers optional, horizontal scroll. Copy changes its icon to a check for 1.5 seconds.
- Diff block: like a code block but added lines have a green tint and "+" gutter, removed lines a red tint and "-" gutter.
- Thinking block: a collapsed row "Thought for 8 s" with a chevron and a brain icon; expanding shows the reasoning in muted italic text. Collapsed by default when finished, expanded while streaming.
- Plan card: bordered card titled "Plan" with a checklist; each step shows a status icon (pending circle, spinner, check, x) and text; footer buttons "Approve and run" and "Edit".
- Tool call card: single row (icon, tool name, short argument summary, status spinner or check or x, duration) that expands to show truncated output with a "Show more" link.
- File change card: file path, "+12 -3" counts, an expandable diff, and buttons Apply, Reject, Open file, Undo (which ones appear depends on the state: Pending, Applied, Rejected, Failed, Conflict). In Ask mode the card is pending with Apply and Apply all; in Auto mode it appears already Applied with Undo and "Switch to Ask". A footer link "Always apply for this chat".
- Terminal card: mono output on a dark background, a copy button, an exit-code badge.
- Sources chips: small numbered chips [1] [2]; hovering shows title and domain or file path; clicking opens the source.
- Image block: a thumbnail grid; click opens a large view; buttons Save, Copy, Regenerate, Variation. Video block: a video element with play, pause and progress, plus Save.
- Artifact card: a bordered card with a title, type badge and "Open in Canvas".

UI-7 COMPOSER (bottom of the main column)
- A bordered card with a 16 px radius, 12 px padding, 24 px margin to the sides, maximum width 820 px, centered.
- UI-7.1 Queue row (only when messages are queued): small removable chips with the queued text and an edit action; a "Steer now" button.
- UI-7.2 Attachment row (only when files are attached): chips with name, size and an x button; images show a 40 px thumbnail.
- UI-7.3 Text area: auto-grows from 1 to 8 lines, then scrolls. Placeholder: "Ask anything, @ to mention, / for actions (Shift+Enter for newline, Enter to send)...". Enter sends; Shift+Enter inserts a newline; Up arrow on an empty box recalls the previous prompt. Dropping or pasting files or images attaches them. Typing "@" opens a file mention popover above the caret; typing "/" opens a slash command popover (clear, compact, plan, model, and custom commands).
- UI-7.4 Toolbar row, left to right: Attach button (paperclip). Auto-Route button (round, 32 px, accent-purple background, wand icon; tooltip exactly "Auto-Route: Automatically select optimal model based on task (code, reasoning, fast)"; toggled on = filled, off = outlined). Model chip (bordered pill: a status dot, the model name, small muted "3.2B Q4_K_M" and "1.9 GB", a caret; clicking opens the Model picker, UI-8, upward). Regenerate button (refresh icon). Unload model button (eject icon; tooltip "Unload model from memory"; hidden for cloud models). Permission-mode chip (shield icon = "Ask", map icon = "Plan", bolt icon = "Auto"; clicking cycles the mode; tooltip explains the current mode). Flexible space. Send button (circle, 36 px, accent background with an arrow-up icon; grey when the text area is empty; becomes a square stop icon while streaming).
- UI-7.5 In the Image and Video workspaces a "Generation settings" button (sliders icon) opens an inline panel above the composer with size or aspect ratio, steps, seed, negative prompt, count (and duration and resolution for video); only options the selected model supports are shown.

UI-8 MODEL PICKER POPOVER (opens upward from the model chip)
- 520 px wide, 420 px high, 12 px radius, border, shadow. Top: a search input (magnifier icon, placeholder "Search models"). Below it: filter chips (Free, Local, Vision, Tools, Thinking, Coder, and in Image/Video workspaces only the matching generation chips).
- Left column (140 px): vertical tabs, each with an icon and a count badge: Recent, Favorites, Auto, Local, then one tab per provider group (for example OpenRouter, OpenCode Zen, Gemini, Groq) that has visible models. Empty tabs are hidden. The last used tab is remembered.
- Right list: rows 44 px tall: provider or model-family icon, model name, a "Free" badge, context size, small capability icons (eye = vision, wrench = tools, brain = thinking, code = coder), a health dot, a star for favorite. The selected model has a check mark. Clicking a row selects it and closes the popover. If the provider has no key, the row shows an inline "Add key" button instead of selecting.
- The list depends on the workspace: Project and Chat show text and vision models, Image shows only image-generation models, Video only video-generation models. When the Free-only lock is on, non-free models do not appear; a footer line says "N hidden non-free models. Why?" which expands inline to explain.
- Keyboard: Ctrl+M opens it; arrow keys move; Tab and Shift+Tab switch tabs; Enter selects; Escape closes.

UI-9 RIGHT PANEL (320 px)
- UI-9.1 Top row: a search input (magnifier icon; placeholder "Search projects", "Search chats", "Search images" or "Search videos" depending on the active workspace) and a circular "+" button that creates a new item of the active workspace type (in Project it starts project creation, UI-10).
- UI-9.2 List of items for the ACTIVE workspace only (never mixing workspaces): each row has the title (14 px semibold, single line with ellipsis), a second line with relative time and the model name (12 px muted), 12 px padding. The selected row has a tinted background. On hover a "..." button appears with Rename, Pin, Export, Delete (inline Undo). Pinned items appear first under a "Pinned" label. Image and Video rows show a small thumbnail. The list is virtualized. Empty state: icon and "No chats yet" with a "New chat" button.
- UI-9.3 "Project Workspace" section (ONLY in the Project workspace) below a draggable divider: a header row with a folder icon, the title "Project Workspace", and icon buttons: Collapse all, Expand all, Open in explorer, Refresh. Below it the file tree: rows with a checkbox, a chevron for folders, a file icon and the name; checked files are included in the AI context; files excluded by .gitignore or binary files are hidden. A footer line shows "12 files, about 8.4k tokens of 8k budget" (turns amber when over budget). The project path is shown read-only at the top of the section with a copy button; there is NO way to edit it.
- In the Chat, Image and Video workspaces the chat list uses the full height and there is no Project Workspace section.

UI-10 PROJECT CREATION (full-page view in the main column, no dialog)
- Triggered by "+" in the Project workspace (or the "Create project" button in an empty state). Title "Choose a project folder". Because a browser cannot give real paths, this is an in-app folder browser served by the Node server (Demo mode shows a fake tree): a breadcrumb path bar (read-only text), a "Drives" list on the left, a folder list on the main area (folder icon, name, "Open" on double click), and a footer with the selected path and two buttons: "Use this folder" and "Cancel".
- Validation is shown inline under the path: the folder must exist and be writable, must not be a drive root, the user profile root or a system folder, and must not already belong to, or sit inside, another project. A project name field (default: folder name) sits above the footer.
- After "Use this folder" the project is created and its path is LOCKED. If the folder later disappears or is renamed, the project page shows an inline "Folder not found" state with a "Relocate..." button that opens this same browser; relocation checks a .tagai/project.json marker holding the project id, is logged, and is blocked while a reply or an apply is running. Projects are identified by an id, not by their path.

UI-11 STATUS BAR (28 px, 12 px text, muted)
- Left: the active workspace name. Right, separated by thin dividers: last reply speed ("42 tok/s"), context use ("1.2k/8k"), provider and quota state (for example "Groq: 80 percent used, resets in 14 min"), a "Local" or "Cloud" badge, and "2 background tasks" when tasks run. No GPU numbers here.

UI-12 CANVAS PANE (between the main column and the right panel)
- Opens when the user clicks "Open in Canvas" or an Artifact card; 40 percent width, resizable, remembered. Header (40 px): artifact title, a version dropdown (v1, v2...), Copy, Save, Download, Close. Below: a Preview / Code toggle. Preview renders HTML, SVG, Markdown, Mermaid, tables and images inside a sandboxed iframe (sandbox attribute, no network, no parent access). Each AI edit creates a new version; the user can edit manually; an "Ask AI to change this" input sits at the bottom. Render errors show inline in the pane and are reported back to the model.

UI-13 MODEL HUB PAGE
- Top row: a search input, filter chips (Free, Local, Cloud, Vision, Tools, Thinking, Coder, Image gen, Video gen, Fits my GPU), a Sort dropdown (Recommended, Newest, Context, Speed on my hardware) and a Cards/List toggle.
- Left rail (200 px): provider tabs with icon, name and model count, plus an "All" tab.
- Main area: a provider header (icon, name, key status "Key added" or "No key", health dot, free-tier note "verify at signup", Signup link, privacy notice link, quota bar, buttons Add key, Test connection, Refresh) followed by a grid of model cards (min 260 px). Model card: provider icon and name, badges (Free, Local or Cloud), context size, capability icons, GPU fit label ("Fits GPU", "Offload", "Too large"), "verified 2 h ago", and buttons "Use in chat", "Add to fallback chain", "Install" (local models; shows a progress bar with pause, resume, cancel while pulling) and "Details".
- Add key opens an inline row inside the provider header (password input, Save, Cancel); keys are sent to the server and never stored in the browser.
- Errors and warnings on this page appear inline at the top of the main area in the same style as UI-5.6.

UI-14 COMPARE, BENCHMARK, AGENT PAGES
- Compare: 2 or 3 columns, each with its own model picker button at the top and the streaming answer below (same renderer as chat) plus tokens per second; one shared prompt box at the bottom; a "Judge" button with a judge-model picker; thumbs ratings under each answer.
- Benchmark: a model picker (multi-select), a "Run benchmark" button, a progress bar, and a results table (model, load time, time to first token, tokens per second, coding quiz score, tool-calling score) with a "Personal leaderboard" tab.
- Agent: the same layout as chat plus a right-side "Run" strip showing the plan, step list, a step counter and a Stop button; a permission-mode chip is always visible.

UI-15 SETTINGS PAGE
- Two panes: a 220 px list of sections (General, Appearance, Workspaces, Apply to files, Permissions, Providers, Models, Memory, Connectors, Skills and commands, Hooks, Scheduled tasks, Web and research, Voice, Privacy, Storage, Remote access, Performance, Shortcuts, About) and the selected section on the right with a 720 px maximum width. Each setting is a labeled row with a short description and a switch, dropdown, slider or input. Changes save immediately and show a small "Saved" text next to the control (no toast).
- Apply to files section: a segmented control "Ask every time" (default) / "Auto-apply", per-project overrides list, protected paths list, verify-after-apply switch (off), backup location and retention.
- Models section: "Free models only" switch (default ON), "Allow paid models" switch (default OFF, disabled while the lock is on), monthly spend cap input.
- Appearance section: theme cards (Light, Dark, High Contrast, Orbit, Terminal, Spec) with a live preview, font pickers, density, accent color, and import or export of a theme file.
- About: states that TagAI sends no telemetry and nothing leaves the PC except calls to providers the user configured; lists open-source licenses.

UI-16 IMAGE AND VIDEO WORKSPACES
- Same layout as Chat. The picker shows only generation models. Assistant messages contain Image or Video blocks. A running job shows a progress bar with Cancel inside the message; jobs survive a page reload. If no eligible model exists, the empty state says "No image models available" with a button to the Model Hub filtered by Image gen.

UI-17 PHONE AND TABLET LAYOUT (under 768 px width; same app, PWA)
- Focus mode: only the top bar and the main content are visible. Top bar (48 px): a menu button at the left (opens the left drawer), the chat title with the model icon (tap opens the model picker as a bottom sheet), a connection dot, and a panel button at the right (opens the right drawer).
- Left drawer: slides over the content from the left (82 percent width, dim backdrop, 200 ms): the Workspaces list, search, the chat list and Settings. Right drawer: slides from the right: the project file tree, attachments, context meter, model and chat settings, and a "Files and sync" section (summary line, storage card, transfers with progress, per-file status rows with icon and text for Up to date, Cached, Changed on PC, Uploading, Waiting for approval, Conflict, Failed with Retry, and a Clear cache button). Only one drawer is open at a time; swiping from the edge, tapping the backdrop or the back gesture closes it. Opening or closing never loses scroll position, draft text or a running reply.
- The top bar hides while scrolling down and returns when scrolling up. Touch targets are at least 48 px. On a phone Enter inserts a newline and the Send button sends. The Canvas opens full screen. From 768 to 1024 px the right panel can be pinned; from 1024 px the desktop layout applies.

UI-18 THEME TOKENS (CSS variables on the root, switched by a data-theme attribute)
- Dark: --bg #0f1115, --sidebar #131620, --surface #171b26, --surface-2 #1e2330, --border #2a3040, --text #e6e8ee, --muted #98a0b3, --accent #6c7cff, --accent-contrast #ffffff, --user-bubble #222a3d, --success #22c55e, --warning #f59e0b, --danger #ef4444, --info #38bdf8.
- Light: --bg #ffffff, --sidebar #f7f7f9, --surface #ffffff, --surface-2 #f1f2f5, --border #e3e5ea, --text #14161c, --muted #5b6270, --accent #4f46e5, --accent-contrast #ffffff, --user-bubble #eef0f6, --success #16a34a, --warning #d97706, --danger #dc2626, --info #0284c7. The active sidebar item uses --surface-2.
- High Contrast: black background, white text, 2 px borders, yellow accent. Orbit, Terminal and Spec are original themes (no brand names or logos) with their own palettes, fonts and chat styles (for example Terminal uses monospace for all chat text and flat bordered blocks; Spec uses a serif chat font and wide spacing). A theme is a JSON file with colors, fonts, sizes, chat style (flat or bubbles), code block style and radius; adding one needs no code change.

UI-19 STATES, MOTION, KEYBOARD
- Animations 150-200 ms, disabled when the OS asks for reduced motion. Shortcuts: Ctrl+1..4 switch workspace, Ctrl+, Settings, Ctrl+K command palette (an inline overlay list, commands and navigation only), Ctrl+M model picker, Ctrl+F search inside the chat, Ctrl+Alt+B toggle the right panel, Ctrl+Alt+P cycle the permission mode. Keyboard-only use must be possible everywhere; dialogs do not exist, popovers trap focus and close on Escape.

## 4. Functional Spec (Summary)
Governs workspace isolation, automatic background titling, heuristic Auto-Route, sandboxed atomic file application with undo/redo, provider descriptors, free-only lock, fit estimator, context compaction, and safe tool execution.

## 5. Security and Privacy (Summary)
Enforces loopback binding (127.0.0.1), prompt-injection guards on untrusted file and web content, client-free secret handling, zero telemetry, and hardened safe defaults.

## 6. Stages (Summary)
Incremental 16-stage delivery model starting with Stage 1 (App shell, design system, UI-0 to UI-4, UI-9, UI-11, UI-18, UI-19, docs, demo state) preserving backwards compatibility across every step.

## 7. Acceptance Criteria (Summary)
Strict zero-markdown-bleed and no-dialog/no-toast interface, absolute workspace chat isolation, locked project paths, and functional demo mode across all components.
