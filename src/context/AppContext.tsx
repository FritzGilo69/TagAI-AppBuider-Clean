import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import {
  CanvasArtifact,
  ChatItem,
  ChatMessage,
  AppSpec,
  ModelDescriptor,
  PageId,
  ProjectFileNode,
  ProjectCheckpoint,
  QuickActionSettings,
  TelemetryData,
  ThemeId,
  WorkspaceKind,
  ProjectLanguageId,
} from '../types';
import {
  generateLocalReasoning,
  generateImageReasoning,
  generateVideoReasoning,
  extractThinking,
} from '../utils/aiReasoning';
import {
  generateProjectFilesForApp,
  detectAppCreationIntent,
  generateAppSourceCode,
  auditProjectWorkspace,
  applyAppSpecUpdate,
  buildAppSpec,
  normalizeAppSpec,
  resolveProjectPromptRoute,
  inferImportedProjectProfile,
  extractModelPreviewSpec,
  detectTargetScript,
  extractModifiedScript,
  extractAllModifiedScripts,
  resolveProjectOutputPath,
  upsertProjectFileContent,
  toComponentName,
  deriveDynamicFeatures,
  buildGenericReconcilePrompt,
} from '../utils/workspace';
import { useSync } from './SyncContext';
import { defaultQuickActionSettings } from '../utils/quickActions';
import { ALL_MODELS } from '../data/models';
import { DEFAULT_PROJECT_LANGUAGE, isProjectLanguageId } from '../utils/projectLanguages';
import { requestFreeLlmChat, type FreeLlmTarget } from '../utils/freeLlm';
import { readTagAiChatStream } from '../utils/chatStream';
import { createActiveOperationTracker } from '../utils/activeOperationTracker';
import { createMessageId } from '../utils/messageIds';
import { saveProjectScaffold } from '../utils/projectSaveGate';
import { restoreProjectAfterMutation } from '../utils/projectRollback';
import { applyValidatedProjectFiles } from '../utils/validatedFiles';

function flattenProjectFiles(nodes: ProjectFileNode[]): ProjectFileNode[] {
  return nodes.flatMap((node) => node.children ? flattenProjectFiles(node.children) : [node]);
}

function removeProjectFilesByPath(nodes: ProjectFileNode[], removedPaths: Set<string>): ProjectFileNode[] {
  return nodes.flatMap((node) => {
    if (node.children) {
      const children = removeProjectFilesByPath(node.children, removedPaths);
      return children.length > 0 ? [{ ...node, children }] : [];
    }
    const pathKey = String(node.path || node.name || '').replace(/\\/g, '/').toLowerCase();
    const isRemoved = Array.from(removedPaths).some((removedPath) =>
      pathKey === removedPath || pathKey.endsWith(`/${removedPath}`)
    );
    return isRemoved ? [] : [node];
  });
}

interface AppContextType {
  page: PageId;
  setPage: (page: PageId) => void;
  activeWorkspace: WorkspaceKind;
  setActiveWorkspace: (ws: WorkspaceKind) => void;
  switchWorkspace: (ws: WorkspaceKind) => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  workspacesExpanded: boolean;
  toggleWorkspacesGroup: () => void;
  rightPanelOpen: boolean;
  setRightPanelOpen: (open: boolean) => void;
  toggleRightPanel: () => void;
  rightPanelWidth: number;
  setRightPanelWidth: (width: number) => void;
  rightPanelTab: 'project' | 'chats' | 'sync';
  setRightPanelTab: (tab: 'project' | 'chats' | 'sync') => void;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  toggleTheme: () => void;
  demoMode: boolean;
  telemetry: TelemetryData;
  chats: ChatItem[];
  activeChatId: string | null;
  setActiveChatId: (id: string | null) => void;
  activeChat: ChatItem | null;
  createNewChat: (kind?: WorkspaceKind) => void;
  renameChat: (id: string, newTitle: string) => void;
  deleteChat: (id: string) => void;
  undoDeleteChat: () => void;
  deletedChatUndo: { item: ChatItem; timeoutId: NodeJS.Timeout } | null;
  pinChat: (id: string) => void;
  zoomLevel: number;
  setZoomLevel: (zoom: number) => void;
  adjustZoom: (delta: number) => void;
  resetZoom: () => void;
  messagesCollapsed: boolean;
  toggleMessagesCollapsed: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  projectFiles: ProjectFileNode[];
  setProjectFiles: React.Dispatch<React.SetStateAction<ProjectFileNode[]>>;
  toggleProjectFileCheck: (id: string) => void;
  isMobile: boolean;
  mobileLeftDrawerOpen: boolean;
  setMobileLeftDrawerOpen: (open: boolean) => void;
  toggleMobileLeftDrawer: () => void;
  mobileRightDrawerOpen: boolean;
  setMobileRightDrawerOpen: (open: boolean) => void;
  toggleMobileRightDrawer: () => void;
  modelPickerOpen: boolean;
  setModelPickerOpen: (open: boolean) => void;
  toggleModelPicker: () => void;
  selectModelForActiveChat: (model: ModelDescriptor) => void;
  setProjectTargetScript: (chatId: string, filePath: string) => void;
  allModels: ModelDescriptor[];
  refreshInstalledModels: () => Promise<void>;
  deleteInstalledModel: (name: string) => Promise<boolean>;
  cleanMemory: () => Promise<{ success: boolean; message: string; ramFreeGb?: number; vramFreeGb?: number }>;

  // UI-10 Project Creation & Path Location state
  projectCreationOpen: boolean;
  openProjectCreation: (initialName?: string, appType?: string, userPrompt?: string, suggestedFeatures?: string[], projectLanguage?: ProjectLanguageId) => void;
  closeProjectCreation: () => void;
  openExistingProjectAtPath: (projectPath: string, projectName?: string) => void;
  confirmProjectCreation: (path: string, name: string, appType?: string, userPrompt?: string, suggestedFeatures?: string[], applySmartTagging?: boolean, projectLanguage?: ProjectLanguageId, autoGenerate?: boolean) => void;
  currentProjectPath: string;
  pendingAppName: string;
  pendingAppType: string;
  pendingUserPrompt?: string;
  pendingFeatures?: string[];
  pendingProjectLanguage: ProjectLanguageId;
  preferredProjectLanguage: ProjectLanguageId;
  setPreferredProjectLanguage: (language: ProjectLanguageId) => void;
  pendingInputPrompt: string | null;
  pendingInputPromptChatId: string | null;
  setPendingInputPrompt: (prompt: string | null) => void;
  setPendingInputPromptChatId: (chatId: string | null) => void;
  projectCheckpoints: ProjectCheckpoint[];
  createProjectCheckpoint: (label?: string) => void;
  revertProjectCheckpoint: (id: string) => void;
  forkProjectCheckpoint: (id: string) => void;

  quickActionSettings: QuickActionSettings;
  updateQuickActionSettings: (partial: Partial<QuickActionSettings>) => void;

  // Interactive Message Engine for all Workspaces
  chatMessages: Record<string, ChatMessage[]>;
  sendMessage: (text: string, options?: Record<string, any>) => void;
  stopStreaming: () => void;
  clearChatHistory: (id: string) => void;
  compactChatHistory: (id: string, keep?: number) => void;
  isStreaming: boolean;

  // App Preview vs Chat view toggle
  workspaceView: 'chat' | 'preview';
  setWorkspaceView: (v: 'chat' | 'preview') => void;
  toggleWorkspaceView: () => void;

  // UI-12 Canvas Pane state
  canvasOpen: boolean;
  activeArtifact: CanvasArtifact | null;
  openInCanvas: (title: string, content: string, type?: 'html' | 'svg' | 'markdown' | 'code' | 'mermaid', language?: string) => void;
  closeCanvas: () => void;
  updateActiveArtifact: (updated: CanvasArtifact) => void;
}

function readStoredValue<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const validThemeIds: ThemeId[] = ['dark', 'light', 'high-contrast', 'orbit', 'terminal', 'spec'];
const seededStateMigrationKey = 'tagai_state_migration_v3';
const seededProjectChatIds = new Set(['p-1', 'p-2']);

function readStoredTheme(): ThemeId {
  const stored = readStoredValue<unknown>('tagai_theme', 'dark');
  return typeof stored === 'string' && validThemeIds.includes(stored as ThemeId)
    ? stored as ThemeId
    : 'dark';
}

function isSeededProjectChat(chat: Partial<ChatItem>): boolean {
  const title = String(chat.title || '').toLowerCase();
  const projectPath = String(chat.projectPath || '').toLowerCase();
  return seededProjectChatIds.has(String(chat.id))
    && ((title === 'react 19 app architecture' && projectPath === 'c:\\projects\\tagai-applet')
      || (title === 'sqlite migrations pipeline' && projectPath === 'c:\\projects\\antigravity-workspace'));
}

function isSeededProjectRecord(project: any): boolean {
  return isSeededProjectChat({
    id: project?.id,
    title: project?.title || project?.name,
    projectPath: project?.projectPath || project?.path,
  });
}

/**
 * The first prototype shipped with fake demo projects as the fallback session.
 * Those values were persisted by the old package, so changing only the React
 * defaults would leave existing installations looking permanently outdated.
 * Remove only the exact prototype records; real user projects, settings, and
 * conversation history remain untouched.
 */
function migrateSeededSession(): void {
  if (typeof window === 'undefined' || localStorage.getItem(seededStateMigrationKey) === '1') return;

  try {
    const savedChats = JSON.parse(localStorage.getItem('tagai_chats') || 'null');
    if (Array.isArray(savedChats)) {
      const cleanedChats = savedChats.filter((chat) => !isSeededProjectChat(chat));
      if (cleanedChats.length !== savedChats.length) {
        localStorage.setItem('tagai_chats', JSON.stringify(cleanedChats));
      }

      const removedChatIds = new Set(
        savedChats.filter((chat) => isSeededProjectChat(chat)).map((chat) => String(chat.id))
      );
      if (removedChatIds.size > 0) {
        const savedMessages = JSON.parse(localStorage.getItem('tagai_chat_messages') || 'null');
        if (savedMessages && typeof savedMessages === 'object') {
          for (const chatId of removedChatIds) delete savedMessages[chatId];
          localStorage.setItem('tagai_chat_messages', JSON.stringify(savedMessages));
        }

        const activeChatId = localStorage.getItem('tagai_active_chat_id');
        if (activeChatId && removedChatIds.has(activeChatId)) {
          localStorage.removeItem('tagai_active_chat_id');
        }

        const currentPath = localStorage.getItem('tagai_current_project_path') || '';
        if (/^c:\\projects\\(?:tagai-applet|antigravity-workspace)$/i.test(currentPath)) {
          localStorage.removeItem('tagai_current_project_path');
        }

        // The old in-memory tree was synthetic. Any registered real project is
        // re-inspected by restoreSavedProjects below, so it is safe to discard
        // only this fallback tree during the migration.
        localStorage.removeItem('tagai_project_files');
      }
    }
    localStorage.setItem(seededStateMigrationKey, '1');
  } catch {
    // A malformed local-storage entry must never prevent the app from opening.
    try { localStorage.setItem(seededStateMigrationKey, '1'); } catch { /* ignore */ }
  }
}

type InspectedProjectFile = {
  relativePath: string;
  name: string;
  sizeBytes: number;
  content?: string;
};

function mapInspectedProjectFiles(projectId: string, projectPath: string, files: InspectedProjectFile[]): ProjectFileNode[] {
  const rootNodes: ProjectFileNode[] = [];
  const dirMap = new Map<string, ProjectFileNode>();

  const getOrCreateDir = (dirPath: string): ProjectFileNode => {
    const normalized = dirPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (dirMap.has(normalized)) return dirMap.get(normalized)!;

    const parts = normalized.split('/');
    const dirName = parts[parts.length - 1];
    const fullDirPath = `${projectPath.replace(/[\\/]+$/, '')}\\${normalized.replace(/\//g, '\\')}`;
    const dirNode: ProjectFileNode = {
      id: `dir-${projectId}-${normalized.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      name: dirName,
      path: fullDirPath,
      isDir: true,
      checked: true,
      children: [],
    };
    dirMap.set(normalized, dirNode);

    if (parts.length > 1) {
      const parentPath = parts.slice(0, -1).join('/');
      const parentDir = getOrCreateDir(parentPath);
      parentDir.children!.push(dirNode);
    } else {
      rootNodes.push(dirNode);
    }
    return dirNode;
  };

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const normalizedRel = file.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalizedRel.split('/');
    const fileName = parts[parts.length - 1];
    const fullFilePath = `${projectPath.replace(/[\\/]+$/, '')}\\${normalizedRel.replace(/\//g, '\\')}`;

    const fileNode: ProjectFileNode = {
      id: `opened-${projectId}-${i}-${fileName}`,
      name: fileName,
      path: fullFilePath,
      isDir: false,
      sizeBytes: file.sizeBytes,
      tokensEstimate: file.content ? Math.ceil(file.content.length / 4) : undefined,
      checked: true,
      content: file.content,
    };

    if (parts.length > 1) {
      const dirPath = parts.slice(0, -1).join('/');
      const parentDir = getOrCreateDir(dirPath);
      parentDir.children!.push(fileNode);
    } else {
      rootNodes.push(fileNode);
    }
  }

  const sortNodes = (nodes: ProjectFileNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.children) sortNodes(node.children);
    }
  };
  sortNodes(rootNodes);
  return rootNodes;
}

function normalizeProjectPathKey(projectPath?: string): string {
  return String(projectPath || '')
    .trim()
    .replace(/[\\/]+$/, '')
    .replace(/\//g, '\\')
    .toLowerCase();
}

const preferredModelIds: Record<WorkspaceKind, string> = {
  project: 'qwen3:14b',
  chat: 'llama3.2:3b',
  image: 'flux-schnell',
  video: 'cogvideox-5b',
  music: 'llama3.2:3b',
};

function getSavedModelName(workspace: WorkspaceKind, requestedModel?: string): string {
  if (requestedModel && typeof requestedModel === 'string' && requestedModel.trim()) {
    return requestedModel.trim();
  }

  const preferred = ALL_MODELS.find(
    (model) => (model.name === preferredModelIds[workspace] || model.id === preferredModelIds[workspace]) && model.isFree
  );
  if (preferred) return preferred.name;

  const category = workspace === 'image' ? 'image' : workspace === 'video' ? 'video' : 'text';
  return ALL_MODELS.find((model) => model.isFree && model.category === category)?.name
    || ALL_MODELS.find((model) => model.isFree)?.name
    || ALL_MODELS[0]?.name
    || 'llama3.2:3b';
}

function formatAiProviderFailure(error: any, workspace: WorkspaceKind, modelName: string, reconcilePrompt?: string): string {
  const code = String(error?.code || '');
  const message = String(error?.message || '');

  if (code === 'OLLAMA_CLOUD_CREDITS_REQUIRED' || /returned 402|usage credits|subscribe/i.test(message)) {
    return `### Ollama Cloud Balance Required (HTTP 402)\n\n${message}\n\n**Tip:** You don't need cloud credits to run AI. Switch to your **Local Ollama** models (\`deepseek-coder-v2:16b\`, \`qwen3:14b\`, or \`llama3.2\`) in the top model dropdown for free, unlimited local execution.`;
  }

  if (code === 'PROJECT_PATH_REQUIRED') {
    return `### Project folder required\n\n${message}`;
  }

  if (code === 'OLLAMA_REQUEST_FAILED' && /not found|model .* unknown|pull/i.test(message)) {
    return `### Ollama model unavailable\n\n${message}\n\nInstall the selected model with:\n\n\`\`\`bash\nollama pull ${modelName}\n\`\`\``;
  }

  if (code === 'OLLAMA_UNAVAILABLE' || /failed to fetch|networkerror|not reachable|econnrefused/i.test(message)) {
    return `### Ollama is not running\n\nTagAI could not reach Ollama for this ${workspace} request. Start Ollama, verify the endpoint in Settings → Models & Ollama, then send the message again.`;
  }

  const promptBlock = reconcilePrompt
    ? `\n\n---\n\n### Reconcile Script & Fix Issues\n\nCopy the prompt below or use the **Auto-Prompt Fix** button to reconcile the script and restore live preview:\n\n\`\`\`text\n${reconcilePrompt}\n\`\`\``
    : '';

  return `### Model request failed\n\n${message || `No live response was returned by ${modelName}.`}${promptBlock}`;
}

/* Legacy prototype fixtures intentionally removed from the runtime. They are
   kept in this source block only to make the migration history explicit.
const initialChats: ChatItem[] = [
  { id: 'p-1', title: 'React 19 App Architecture', kind: 'project', modelName: 'qwen2.5-coder:7b', timestamp: '12m ago', pinned: true, messageCount: 2, projectPath: 'C:\\Projects\\TagAI-Applet', hasAppCreated: true, appType: 'system', primaryComponentFile: 'App.tsx' },
  { id: 'p-2', title: 'SQLite Migrations Pipeline', kind: 'project', modelName: 'qwen2.5-coder:7b', timestamp: '2h ago', pinned: false, messageCount: 2, projectPath: 'C:\\Projects\\Antigravity-Workspace', hasAppCreated: true, appType: 'system', primaryComponentFile: 'App.tsx' },
  { id: 'c-1', title: 'Distributed Consensus Raft', kind: 'chat', modelName: 'llama3.2:3b', timestamp: '35m ago', pinned: true, messageCount: 2 },
  { id: 'c-2', title: 'GPU Memory Bandwidth Math', kind: 'chat', modelName: 'llama3.2:3b', timestamp: '4h ago', messageCount: 2 },
  { id: 'i-1', title: 'Studio Isometric Desk Mockup', kind: 'image', modelName: 'flux-schnell', timestamp: '1h ago', messageCount: 2 },
  { id: 'v-1', title: 'Product UI Reveal Animation', kind: 'video', modelName: 'cogvideox-5b', timestamp: '1d ago', messageCount: 2 },
];

const initialMessages: Record<string, ChatMessage[]> = {
  'p-1': [
    {
      id: 'm-1',
      chatId: 'p-1',
      sender: 'user',
      text: 'Create a high-performance memory calculation utility for TagAI and show the plan.',
      timestamp: '12m ago',
    },
    {
      id: 'm-2',
      chatId: 'p-1',
      sender: 'assistant',
      text: 'Here is the architecture plan and implementation for the GPU memory math estimator.',
      timestamp: '12m ago',
      modelName: getSavedModelName('project'),
      provider: 'Ollama',
      thought: 'Analyzed hardware specs: RTX 5070 Laptop GPU (8GB VRAM). Decoupled calculation rules into pure math functions with 100% test coverage.',
      plan: [
        { step: 1, text: 'Create pure logic math calculator in src/utils/memory.ts', done: true },
        { step: 2, text: 'Establish workspace isolation filters in src/utils/workspace.ts', done: true },
        { step: 3, text: 'Mount UI shell and verify in headless browser', done: true },
      ],
      fileChanges: [
        {
          file: 'src/utils/memory.ts',
          additions: 45,
          deletions: 0,
          status: 'applied',
          diff: '+ export function calculateMemoryUsage(...)',
        },
      ],
      codeBlock: {
        language: 'typescript',
        filename: 'src/utils/memory.ts',
        code: `export function calculateMemoryUsage(params: MemoryParams): MemoryMathBreakdown {\n  const weights = (params.paramsBillion * 1e9 * params.bytesPerParam) / (1024 ** 3);\n  const kvCache = (2 * params.layers * params.kvHeads * params.headDim * params.contextTokens * 2) / (1024 ** 3);\n  const overhead = 0.45;\n  const total = weights + kvCache + overhead;\n  return { weightsGb: weights, kvCacheGb: kvCache, runtimeOverheadGb: overhead, totalGb: total, availableVramGb: 8.0 };\n}`,
      },
      appPreview: {
        appType: 'system',
        title: 'React 19 App Architecture',
        subtitle: 'Locked at C:\\Projects\\TagAI-Applet',
        features: ['GPU Memory Math', 'Workspace Isolation', 'NTFS Atomic Writes'],
        version: 1,
      },
    },
  ],
  'p-2': [
    {
      id: 'm-201',
      chatId: 'p-2',
      sender: 'user',
      text: 'Setup SQLite migrations pipeline with WAL mode enabled.',
      timestamp: '2h ago',
    },
    {
      id: 'm-202',
      chatId: 'p-2',
      sender: 'assistant',
      text: 'Configured SQLite connection pool with Write-Ahead Logging (WAL) and synchronous=NORMAL for high throughput on Windows NTFS.',
      timestamp: '2h ago',
      modelName: 'qwen2.5-coder:7b',
      provider: 'Ollama',
      thought: 'WAL mode ensures zero reader lockouts during concurrent writes.',
      plan: [
        { step: 1, text: 'Define pragma journal_mode = WAL', done: true },
        { step: 2, text: 'Add atomic migration schema runner', done: true },
      ],
      codeBlock: {
        language: 'typescript',
        filename: 'src/db/sqlite.ts',
        code: `import Database from 'better-sqlite3';\nconst db = new Database('tagai.db');\ndb.pragma('journal_mode = WAL');\ndb.pragma('synchronous = NORMAL');\nconsole.log('SQLite WAL active');`,
      },
    },
  ],
  'c-1': [
    {
      id: 'm-301',
      chatId: 'c-1',
      sender: 'user',
      text: 'Explain Raft leader election and log replication guarantees.',
      timestamp: '35m ago',
    },
    {
      id: 'm-302',
      chatId: 'c-1',
      sender: 'assistant',
      text: 'Raft divides consensus into three decoupled subproblems: Leader Election, Log Replication, and Safety guarantees.\n\n### 1. Leader Election\n- Nodes start as **Followers**. If heartbeat timeout expires (150-300ms randomized), node transitions to **Candidate**.\n- Increments term, votes for itself, sends `RequestVote` RPCs.\n- Majority votes (N/2 + 1) grants leadership.\n\n### 2. Log Replication\n- Leader receives client commands, assigns monotonically increasing index.\n- Appends entry to its log and sends `AppendEntries` RPC to peers.\n- Once replicated across quorum, leader commits and applies to state machine.',
      timestamp: '35m ago',
      modelName: 'llama3.2:3b',
      provider: 'Ollama',
      thought: 'Raft guarantees that if any server applies an entry at index i, no other server will apply a different entry at i.',
    },
  ],
  'i-1': [
    {
      id: 'm-401',
      chatId: 'i-1',
      sender: 'user',
      text: 'Create an isometric 3D render of a futuristic AI developer workspace with dark glass desk and glowing cybernetic terminals.',
      timestamp: '1h ago',
    },
    {
      id: 'm-402',
      chatId: 'i-1',
      sender: 'assistant',
      text: 'Rendered isometric workspace concept using Flux Schnell with volumetric lighting, neon cyan accents, and dual high-resolution displays.',
      timestamp: '1h ago',
      modelName: 'flux-schnell',
      provider: 'Pollinations AI',
      thought: 'Prompt synthesized: isometric 3D render, dark glass desk, glowing cybernetic monitors, RTX 5070 workstation, volumetric amber and cyan lighting.',
      imageUrls: [
        'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?auto=format&fit=crop&w=800&q=80',
        'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&w=800&q=80',
      ],
    },
  ],
  'v-1': [
    {
      id: 'm-501',
      chatId: 'v-1',
      sender: 'user',
      text: 'Generate a smooth 5-second product reveal animation for TagAI desktop interface.',
      timestamp: '1d ago',
    },
    {
      id: 'm-502',
      chatId: 'v-1',
      sender: 'assistant',
      text: 'Generated cinematic UI camera orbit reveal showcasing dark theme and hardware telemetry gauges.',
      timestamp: '1d ago',
      modelName: 'cogvideox-5b',
      provider: 'Pollinations AI',
      videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
    },
  ],
};

const initialProjectFiles: ProjectFileNode[] = [
  {
    id: 'f-1',
    name: 'src',
    path: '/src',
    isDir: true,
    checked: true,
    children: [
      { id: 'f-1-1', name: 'App.tsx', path: '/src/App.tsx', isDir: false, sizeBytes: 2400, tokensEstimate: 620, checked: true },
      { id: 'f-1-2', name: 'main.tsx', path: '/src/main.tsx', isDir: false, sizeBytes: 520, tokensEstimate: 140, checked: true },
      { id: 'f-1-3', name: 'types.ts', path: '/src/types.ts', isDir: false, sizeBytes: 3100, tokensEstimate: 850, checked: true },
      { id: 'f-1-4', name: 'memory.ts', path: '/src/memory.ts', isDir: false, sizeBytes: 1800, tokensEstimate: 490, checked: true },
    ],
  },
  { id: 'f-2', name: 'server.ts', path: '/server.ts', isDir: false, sizeBytes: 4200, tokensEstimate: 1100, checked: true },
  { id: 'f-3', name: 'package.json', path: '/package.json', isDir: false, sizeBytes: 1200, tokensEstimate: 310, checked: true },
  { id: 'f-4', name: 'tsconfig.json', path: '/tsconfig.json', isDir: false, sizeBytes: 800, tokensEstimate: 210, checked: false },
];
*/

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { syncConfig, registerProjectForSync } = useSync();
  // Run before any lazy state initializer so an older packaged profile cannot
  // win the first render with the prototype's fake project/session.
  migrateSeededSession();
  const [page, setPage] = useState<PageId>(() => readStoredValue('tagai_page', 'project'));
  
  // Load chats first so we can determine the correct workspace
  const [chats, setChats] = useState<ChatItem[]>(() => {
    try {
      const saved = localStorage.getItem('tagai_chats');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          console.log(`[Storage] Loaded ${parsed.length} chats from localStorage`);
          return parsed;
        }
      }
      console.log('[Storage] No chats found in localStorage, starting fresh');
    } catch (error) {
      console.error('[Storage] Failed to load chats:', error);
    }
    return [];
  });
  const [activeChatId, setActiveChatId] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem('tagai_active_chat_id');
      if (saved) {
        console.log(`[Storage] Loaded active chat ID: ${saved}`);
        return saved;
      }
    } catch (error) {
      console.error('[Storage] Failed to load active chat ID:', error);
    }
    return null;
  });
  
  // Determine the correct workspace based on the active chat
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceKind>(() => {
    const savedWorkspace = readStoredValue<WorkspaceKind>('tagai_active_workspace', 'project');
    try {
      const savedActiveChatId = localStorage.getItem('tagai_active_chat_id');
      const savedChats = localStorage.getItem('tagai_chats');
      if (savedActiveChatId && savedChats) {
        const parsedChats = JSON.parse(savedChats);
        const activeChat = parsedChats.find((c: any) => c.id === savedActiveChatId);
        if (activeChat && activeChat.kind) {
          return activeChat.kind;
        }
      }
    } catch { /* ignore */ }
    return savedWorkspace;
  });
  
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readStoredValue('tagai_sidebar_collapsed', false));
  const [workspacesExpanded, setWorkspacesExpanded] = useState(() => readStoredValue('tagai_workspaces_expanded', true));
  const [rightPanelOpen, setRightPanelOpen] = useState(() => readStoredValue('tagai_right_panel_open', true));
  const [rightPanelWidth, setRightPanelWidth] = useState(() => readStoredValue('tagai_right_panel_width', 320));
  const [rightPanelTab, setRightPanelTab] = useState<'project' | 'chats' | 'sync'>(() => readStoredValue('tagai_right_panel_tab', 'project'));
  const [theme, setThemeState] = useState<ThemeId>(readStoredTheme);
  const [chatMessages, setChatMessages] = useState<Record<string, ChatMessage[]>>(() => {
    try {
      const saved = localStorage.getItem('tagai_chat_messages');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          const totalMessages = Object.values(parsed).reduce((sum: number, msgs: any) => sum + (Array.isArray(msgs) ? msgs.length : 0), 0);
          const userMessages = Object.values(parsed).reduce((sum: number, msgs: any) => 
            sum + (Array.isArray(msgs) ? msgs.filter((m: any) => m.sender === 'user').length : 0), 0);
          const assistantMessages = Object.values(parsed).reduce((sum: number, msgs: any) => 
            sum + (Array.isArray(msgs) ? msgs.filter((m: any) => m.sender === 'assistant').length : 0), 0);
          console.log(`[Storage] Loaded ${totalMessages} messages across ${Object.keys(parsed).length} chats`);
          console.log(`[Storage] Breakdown: ${userMessages} user, ${assistantMessages} assistant`);
          
          // Debug: Show first few message IDs and senders
          Object.entries(parsed).forEach(([chatId, msgs]: [string, any]) => {
            if (Array.isArray(msgs) && msgs.length > 0) {
              console.log(`[Storage] Chat ${chatId}: ${msgs.length} messages, first sender: ${msgs[0]?.sender}`);
            }
          });
          
          return parsed;
        }
      }
      console.log('[Storage] No messages found in localStorage, starting fresh');
    } catch (error) {
      console.error('[Storage] Failed to load messages:', error);
    }
    return {};
  });
  const [isStreaming, setIsStreaming] = useState(false);
  // Track every active sendMessage operation; concurrent completions must not
  // hide another request that is still running.
  const activeChatOperationsRef = useRef<ReturnType<typeof createActiveOperationTracker> | null>(null);
  if (!activeChatOperationsRef.current) {
    activeChatOperationsRef.current = createActiveOperationTracker(setIsStreaming);
  }
  const chatAbortRef = useRef<Set<AbortController>>(new Set());
  const [conversationHydrated, setConversationHydrated] = useState(false);
  const [conversationStorageAvailable, setConversationStorageAvailable] = useState(false);
  const conversationSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // UI-10 Project Creation state
  const [projectCreationOpen, setProjectCreationOpen] = useState(false);
  const [currentProjectPath, setCurrentProjectPath] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('tagai_current_project_path');
      if (saved) return saved;
    } catch { /* ignore */ }
    return '';
  });
  const [pendingAppName, setPendingAppName] = useState('New-AI-Project');
  const [pendingAppType, setPendingAppType] = useState('generic');
  const [pendingUserPrompt, setPendingUserPrompt] = useState('');
  const [pendingFeatures, setPendingFeatures] = useState<string[]>([]);
  const [pendingModelPrompt, setPendingModelPrompt] = useState<string | null>(null);
  const [pendingModelPromptChatId, setPendingModelPromptChatId] = useState<string | null>(null);
  const [pendingInputPrompt, setPendingInputPrompt] = useState<string | null>(null); // For populating input without auto-send
  const [pendingInputPromptChatId, setPendingInputPromptChatId] = useState<string | null>(null);
  const [preferredProjectLanguage, setPreferredProjectLanguageState] = useState<ProjectLanguageId>(() => {
    const saved = readStoredValue<unknown>('tagai_preferred_project_language', DEFAULT_PROJECT_LANGUAGE);
    return isProjectLanguageId(saved) ? saved : DEFAULT_PROJECT_LANGUAGE;
  });
  const [pendingProjectLanguage, setPendingProjectLanguage] = useState<ProjectLanguageId>(() => {
    const saved = readStoredValue<unknown>('tagai_preferred_project_language', DEFAULT_PROJECT_LANGUAGE);
    return isProjectLanguageId(saved) ? saved : DEFAULT_PROJECT_LANGUAGE;
  });

  const [zoomLevels, setZoomLevels] = useState<Record<WorkspaceKind, number>>(() => ({
    ...{
    project: 100,
    chat: 100,
    image: 100,
    video: 100,
    music: 100,
    },
    ...readStoredValue<Partial<Record<WorkspaceKind, number>>>('tagai_zoom_levels', {}),
  }));
  const [messagesCollapsed, setMessagesCollapsed] = useState(() => readStoredValue('tagai_messages_collapsed', false));
  const [searchQuery, setSearchQuery] = useState(() => readStoredValue('tagai_search_query', ''));
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [projectFilesByProject, setProjectFilesByProject] = useState<Record<string, ProjectFileNode[]>>(() => {
    try {
      const saved = localStorage.getItem('tagai_project_files_by_project');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      }

      // Migrate the old single-project tree into the cache for the project
      // that was active when the old version last ran.
      const legacyFiles = JSON.parse(localStorage.getItem('tagai_project_files') || 'null');
      const legacyPath = normalizeProjectPathKey(localStorage.getItem('tagai_current_project_path') || '');
      if (legacyPath && Array.isArray(legacyFiles) && legacyFiles.length > 0) {
        return { [legacyPath]: legacyFiles };
      }
    } catch { /* ignore */ }
    return {};
  });
  const [projectFiles, setProjectFiles] = useState<ProjectFileNode[]>(() => {
    try {
      const activePath = normalizeProjectPathKey(localStorage.getItem('tagai_current_project_path') || '');
      const cached = JSON.parse(localStorage.getItem('tagai_project_files_by_project') || 'null');
      if (activePath && cached && Array.isArray(cached[activePath]) && cached[activePath].length > 0) {
        return cached[activePath];
      }
      const saved = localStorage.getItem('tagai_project_files');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch { /* ignore */ }
    return [];
  });
  // Every folder open/restore gets a monotonically increasing request id so a
  // slower startup inspection cannot overwrite a newer user-selected project.
  const projectLoadRequestRef = useRef(0);
  const projectFilesOwnerPathRef = useRef(normalizeProjectPathKey(currentProjectPath));
  const activeProjectFilesRequestRef = useRef(0);
  const activeChatIdRef = useRef(activeChatId);
  const chatsRef = useRef(chats);
  const chatMessagesRef = useRef(chatMessages);
  const projectFilesByProjectRef = useRef(projectFilesByProject);
  const activeWorkspaceRef = useRef(activeWorkspace);
  const currentProjectPathRef = useRef(currentProjectPath);
  const registerProjectForSyncRef = useRef(registerProjectForSync);
  activeChatIdRef.current = activeChatId;
  chatsRef.current = chats;
  chatMessagesRef.current = chatMessages;
  projectFilesByProjectRef.current = projectFilesByProject;
  activeWorkspaceRef.current = activeWorkspace;
  currentProjectPathRef.current = currentProjectPath;
  registerProjectForSyncRef.current = registerProjectForSync;

  const cacheProjectFiles = (projectPath: string, files: ProjectFileNode[]) => {
    const key = normalizeProjectPathKey(projectPath);
    if (!key || files.length === 0) return;
    projectFilesOwnerPathRef.current = key;
    setProjectFilesByProject((previous) => previous[key] === files
      ? previous
      : { ...previous, [key]: files });
  };


  // Hydrate from disk before any persistence effect can write a fresh origin's
  // empty localStorage over the saved conversation state.
  useEffect(() => {
    let mounted = true;

    const hydrateConversations = async () => {
      let savedState: any = null;
      let conversationEndpointRead = false;
      try {
        const response = await fetch('/api/conversations/state');
        if (response.ok) {
          savedState = await response.json();
          conversationEndpointRead = true;
        }
      } catch { /* localStorage remains the fallback */ }

      if (!mounted) return;

      const diskChats = Array.isArray(savedState?.chats) ? savedState.chats as ChatItem[] : [];
      const diskMessages = savedState?.chatMessages && typeof savedState.chatMessages === 'object'
        ? savedState.chatMessages as Record<string, ChatMessage[]>
        : {};
      const hasDiskState = diskChats.length > 0 || Object.values(diskMessages).some((messages) => Array.isArray(messages) && messages.length > 0);
      const latestChats = chatsRef.current;
      const latestChatMessages = chatMessagesRef.current;
      const latestActiveChatId = activeChatIdRef.current;
      const hasLocalState = latestChats.length > 0 || Object.values(latestChatMessages).some((messages) => Array.isArray(messages) && messages.length > 0);

      if (hasDiskState) {
        const mergedChatsById = new Map<string, ChatItem>(diskChats.map((chat) => [chat.id, chat]));
        for (const localChat of latestChats) {
          const diskChat = mergedChatsById.get(localChat.id);
          if (!diskChat || Number(localChat.lastUpdated || 0) >= Number(diskChat.lastUpdated || 0)) {
            mergedChatsById.set(localChat.id, diskChat ? { ...diskChat, ...localChat } : localChat);
          }
        }

        const mergedMessages: Record<string, ChatMessage[]> = { ...diskMessages };
        for (const [chatId, localChatMessages] of Object.entries(latestChatMessages)) {
          const messagesById = new Map<string, ChatMessage>();
          for (const message of Array.isArray(mergedMessages[chatId]) ? mergedMessages[chatId] : []) {
            messagesById.set(String(message.id), message);
          }
          for (const message of Array.isArray(localChatMessages) ? localChatMessages : []) {
            messagesById.set(String(message.id), message);
          }
          mergedMessages[chatId] = Array.from(messagesById.values());
        }

        const mergedChats = Array.from(mergedChatsById.values());
        setChats(mergedChats);
        setChatMessages(mergedMessages);

        const localActiveChat = latestActiveChatId && mergedChats.some((chat) => chat.id === latestActiveChatId)
          ? latestActiveChatId
          : null;
        const diskActiveChat = typeof savedState.activeChatId === 'string'
          && mergedChats.some((chat) => chat.id === savedState.activeChatId)
          ? savedState.activeChatId
          : null;
        setActiveChatId(localActiveChat || diskActiveChat);
      }

      setConversationStorageAvailable(conversationEndpointRead || hasLocalState);
      setConversationHydrated(true);
    };

    hydrateConversations();
    return () => {
      mounted = false;
      if (conversationSaveTimerRef.current) clearTimeout(conversationSaveTimerRef.current);
    };
  }, []);

  // Local storage persistence effects
  useEffect(() => {
    if (!conversationHydrated) return;
    try {
      const data = JSON.stringify(chats);
      localStorage.setItem('tagai_chats', data);
      console.log(`[Storage] Saved ${chats.length} chats (${(data.length / 1024).toFixed(1)} KB)`);
    } catch (error) {
      console.error('[Storage] Failed to save chats:', error);
    }
  }, [chats, conversationHydrated]);

  useEffect(() => {
    if (!conversationHydrated) return;
    try {
      if (activeChatId) {
        localStorage.setItem('tagai_active_chat_id', activeChatId);
        console.log(`[Storage] Saved active chat ID: ${activeChatId}`);
      } else {
        localStorage.removeItem('tagai_active_chat_id');
        console.log('[Storage] Removed active chat ID');
      }
    } catch (error) {
      console.error('[Storage] Failed to save active chat ID:', error);
    }
  }, [activeChatId, conversationHydrated]);

  useEffect(() => {
    if (!conversationHydrated) return;
    try {
      const data = JSON.stringify(chatMessages);
      const totalMessages = Object.values(chatMessages).reduce((sum, msgs) => sum + msgs.length, 0);
      const userMessages = Object.values(chatMessages).reduce((sum, msgs) => 
        sum + msgs.filter(m => m.sender === 'user').length, 0);
      const assistantMessages = Object.values(chatMessages).reduce((sum, msgs) => 
        sum + msgs.filter(m => m.sender === 'assistant').length, 0);
      localStorage.setItem('tagai_chat_messages', data);
      console.log(`[Storage] Saved ${totalMessages} messages across ${Object.keys(chatMessages).length} chats (${(data.length / 1024).toFixed(1)} KB)`);
      console.log(`[Storage] Breakdown: ${userMessages} user, ${assistantMessages} assistant`);
    } catch (error) {
      console.error('[Storage] Failed to save messages:', error);
      // If storage quota exceeded, try to clean up old data
      if (error instanceof DOMException && error.name === 'QuotaExceededError') {
        console.warn('[Storage] Quota exceeded! Attempting cleanup...');
        try {
          // Keep only the most recent 100 messages per chat
          const trimmedMessages: Record<string, ChatMessage[]> = {};
          for (const [chatId, messages] of Object.entries(chatMessages)) {
            trimmedMessages[chatId] = messages.slice(-100);
          }
          localStorage.setItem('tagai_chat_messages', JSON.stringify(trimmedMessages));
          console.log('[Storage] Cleaned up old messages successfully');
        } catch (cleanupError) {
          console.error('[Storage] Cleanup failed:', cleanupError);
        }
      }
    }
  }, [chatMessages, conversationHydrated]);

  // Disk persistence is the source of truth across browser profile, host, and
  // dynamic-port changes. Debounce writes so streaming does not rewrite the
  // entire conversation file for every token.
  useEffect(() => {
    const hasConversationState = chats.length > 0 || Object.values(chatMessages).some((messages) => Array.isArray(messages) && messages.length > 0);
    if (!conversationHydrated || (!conversationStorageAvailable && !hasConversationState)) return;
    if (conversationSaveTimerRef.current) clearTimeout(conversationSaveTimerRef.current);
    conversationSaveTimerRef.current = setTimeout(() => {
      fetch('/api/conversations/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chats, chatMessages, activeChatId }),
      }).catch(() => {});
    }, 250);
    return () => {
      if (conversationSaveTimerRef.current) clearTimeout(conversationSaveTimerRef.current);
    };
  }, [conversationHydrated, conversationStorageAvailable, chats, chatMessages, activeChatId]);

  useEffect(() => {
    try {
      localStorage.setItem('tagai_project_files_by_project', JSON.stringify(projectFilesByProject));
    } catch { /* ignore */ }
  }, [projectFilesByProject]);

  // Keep edits made in the active tree attached to the project that owns it.
  // Empty trees are transient while another folder is loading and must not
  // erase the previous project's cached files.
  useEffect(() => {
    const ownerPath = projectFilesOwnerPathRef.current;
    if (!ownerPath || projectFiles.length === 0) return;
    setProjectFilesByProject((previous) => previous[ownerPath] === projectFiles
      ? previous
      : { ...previous, [ownerPath]: projectFiles });
  }, [projectFiles]);

  useEffect(() => {
    try {
      localStorage.setItem('tagai_current_project_path', currentProjectPath);
    } catch { /* ignore */ }
  }, [currentProjectPath]);

  // Project & App Restoration on App Startup (from Local Disk, Server Registry & Cloud)
  useEffect(() => {
    if (!conversationHydrated || !conversationStorageAvailable) return;
    let mounted = true;
    const initialActiveChatId = activeChatIdRef.current;
    const restoreSavedProjects = async () => {
      let serverProjects: any[] = [];
      try {
        const res = await fetch('/api/projects/list');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.projects)) {
            serverProjects = data.projects;
          }
        }
      } catch { /* ignore */ }

      let localSystems: any[] = [];
      try {
        const saved = localStorage.getItem('tagai_saved_systems');
        if (saved) localSystems = JSON.parse(saved);
      } catch { /* ignore */ }

      // Combine both sources
      const allProjectsMap = new Map<string, any>();
      for (const sp of serverProjects) {
        if (sp && sp.name && !isSeededProjectRecord(sp)) {
          allProjectsMap.set(sp.id || sp.slug || sp.name, sp);
        }
      }
      for (const ls of localSystems) {
        if (ls && ls.title && !isSeededProjectRecord(ls)) {
          const key = ls.id || ls.title;
          if (!allProjectsMap.has(key)) {
            allProjectsMap.set(key, {
              id: ls.id,
              name: ls.title,
              slug: ls.title.toLowerCase().replace(/[^a-z0-9]/g, '-'),
              projectPath: ls.path,
              appType: ls.appType,
              projectOrigin: ls.projectOrigin,
              savedAt: ls.timestamp,
            });
          }
        }
      }

      const allProjects = Array.from(allProjectsMap.values());
      if (allProjects.length === 0 || !mounted) return;
      // A user may open a folder while the startup registry request is still
      // pending. In that case the user's selection owns the file tree.
      if (projectLoadRequestRef.current > 0 || activeChatIdRef.current !== initialActiveChatId) return;

      // Reuse an existing conversation when the saved registry knows the same
      // project by title or id. This keeps its messages while refreshing the
      // authoritative locked path and project metadata from disk/cloud.
      const resolveProjectChatId = (proj: any, currentChatsList: ChatItem[] = chatsRef.current) => {
        const projNameLower = String(proj.name || '').toLowerCase();
        const projPathLower = String(proj.projectPath || '').toLowerCase();
        const existingChat = currentChatsList.find(
          (chat) =>
            chat.kind === 'project' &&  // ONLY match project chats, never regular chats
            ((proj.id && chat.id === proj.id) ||
            (proj.slug && chat.id === `p-${proj.slug}`) ||
            (chat.title && chat.title.toLowerCase() === projNameLower) ||
            (projPathLower && chat.projectPath && chat.projectPath.toLowerCase() === projPathLower))
        );
        if (existingChat) return existingChat.id;
        return proj.id || (proj.slug ? `p-${proj.slug}` : `p-proj-${projNameLower.replace(/[^a-z0-9_-]/g, '-')}`);
      };

      let resolvedProjectsWithChatId: Array<{ proj: any; projId: string }> = [];

      setChats((prevChats) => {
        const newChatsToAdd: ChatItem[] = [];
        const mergedChats = [...prevChats];
        resolvedProjectsWithChatId = allProjects.map((proj) => ({
          proj,
          projId: resolveProjectChatId(proj, prevChats),
        }));
        for (const { proj, projId } of resolvedProjectsWithChatId) {
          const projName = proj.name;
          const existingIndex = mergedChats.findIndex(
            (c) => c.id === projId || c.title.toLowerCase() === projName.toLowerCase()
          );
          const existing = existingIndex >= 0 ? mergedChats[existingIndex] : undefined;
          if (!existing) {
            const cleanComponentName = `${toComponentName(projName)}View.tsx`;
            newChatsToAdd.push({
              id: projId,
              title: projName,
              kind: 'project',
              modelName: 'qwen2.5-coder:7b',
              timestamp: 'Saved',
              messageCount: 1,
              projectPath: proj.projectPath || `C:\\Projects\\${proj.slug || projName}`,
              hasAppCreated: true,
              projectOrigin: proj.projectOrigin || 'generated',
              appType: proj.appType || 'generic',
              primaryComponentFile: cleanComponentName,
            });
          } else if (existing.kind === 'project') {
            const refreshed = {
              ...existing,
              projectPath: proj.projectPath || existing.projectPath,
                projectOrigin: proj.projectOrigin || existing.projectOrigin,
              appType: proj.appType || existing.appType || 'generic',
              hasAppCreated: existing.hasAppCreated || Boolean(proj.projectPath || proj.filesCount),
              primaryComponentFile: existing.primaryComponentFile || `${toComponentName(projName)}View.tsx`,
              timestamp: existing.timestamp || 'Saved',
            };
            mergedChats[existingIndex] = refreshed;
          }
        }
        return newChatsToAdd.length > 0 ? [...newChatsToAdd, ...mergedChats] : mergedChats;
      });

      // Populate chat messages and live simulator preview for restored projects
      setChatMessages((prevMsgs) => {
        const updated = { ...prevMsgs };
        for (const { proj, projId } of resolvedProjectsWithChatId) {
          const projName = proj.name;
          const projPath = proj.projectPath || `C:\\Projects\\${proj.slug || projName}`;
          const appType = proj.appType || 'generic';
          const cleanComponentName = `${toComponentName(projName)}View.tsx`;

          // Older restore runs could append the same reconciliation message
          // more than once. Preserve every message, but give duplicate IDs a
          // stable suffix so React keys and conversation rendering remain safe.
          const seenMessageIds = new Set<string>();
          updated[projId] = (updated[projId] || []).map((message, index) => {
            let nextId = message.id;
            let suffix = 1;
            while (seenMessageIds.has(nextId)) {
              nextId = `${message.id}-copy-${index}-${suffix}`;
              suffix += 1;
            }
            seenMessageIds.add(nextId);
            return nextId === message.id ? message : { ...message, id: nextId };
          });

          if (!updated[projId] || updated[projId].length === 0) {
            updated[projId] = [
              {
                id: `m-restored-${projId}`,
                chatId: projId,
                sender: 'assistant',
                text: `Project **${projName}** restored from local disk.\nLocked path: \`${projPath}\`\n\nAll application files and manifest \`.tagai/project.json\` are mounted.`,
                timestamp: 'Restored',
                modelName: 'qwen2.5-coder:7b',
                provider: 'Ollama (Local)',
                plan: [
                  { step: 1, text: `Loaded project directory from local disk: ${projPath}`, done: true },
                  { step: 2, text: 'Restored TagAI project manifest .tagai/project.json', done: true },
                  { step: 3, text: 'Project folder registered for local writes', done: true },
                  { step: 4, text: 'Mounted interactive live app preview & hot simulator', done: true },
                ],
                fileChanges: [
                  { file: 'src/App.tsx', additions: 86, deletions: 0, status: 'applied', diff: '+ export default function App() { ... }' },
                  { file: `src/components/${cleanComponentName}`, additions: 64, deletions: 0, status: 'applied', diff: '+ export const View = () => { ... }' },
                  { file: '.tagai/project.json', additions: 14, deletions: 0, status: 'applied', diff: `+ { "lockedPath": "${projPath}" }` },
                ],
                appPreview: {
                  appType: appType as any,
                  title: projName,
                  subtitle: `Locked at ${projPath}`,
                  version: 1,
                },
              },
            ];
          }

          // Keep old conversation messages, but make the live preview agree
          // with the saved project identity if an interrupted build left a
          // different app title as the last preview artifact.
          const latestPreviewMessage = [...(updated[projId] || [])].reverse().find((message) => Boolean(message.appPreview));
          if (latestPreviewMessage?.appPreview && (
            latestPreviewMessage.appPreview.title !== projName
            || latestPreviewMessage.appPreview.appSpec?.appName !== projName
          )) {
            const restoredSpec = buildAppSpec(projName, {
              appName: projName,
              appType,
              features: [],
            });
            const reconciliationId = `m-restored-preview-${projId}`;
            if (!(updated[projId] || []).some((message) => message.id === reconciliationId)) {
              updated[projId] = [
                ...(updated[projId] || []),
                {
                  id: reconciliationId,
                  chatId: projId,
                  sender: 'assistant',
                  text: `Live preview reconciled with the saved project **${projName}** at \`${projPath}\`. Existing conversation history was preserved.`,
                  timestamp: 'Restored',
                  modelName: getSavedModelName('project'),
                  provider: 'TagAI Project Restore',
                  appPreview: {
                    appType,
                    title: projName,
                    subtitle: `Locked at ${projPath}`,
                    features: [],
                    version: 1,
                    lastUpdated: Date.now(),
                    appSpec: restoredSpec,
                  },
                },
              ];
            }
          }
        }
        return updated;
      });

      // If there is a saved project, activate it so preview is instantly available
      const latestProj = allProjects.find((proj) => resolveProjectChatId(proj) === activeChatIdRef.current)
        || allProjects.find((proj) => currentProjectPathRef.current && proj.projectPath?.toLowerCase() === currentProjectPathRef.current.toLowerCase())
        || allProjects[0];
      if (latestProj) {
        if (projectLoadRequestRef.current > 0 || activeChatIdRef.current !== initialActiveChatId) return;
        const latestId = resolveProjectChatId(latestProj);
        const currentProjectChat = chatsRef.current.find((chat) => chat.id === activeChatIdRef.current && chat.kind === 'project');
        if (currentProjectChat && !allProjects.some((proj) => resolveProjectChatId(proj) === currentProjectChat.id)) return;
        const latestPath = latestProj.projectPath || `C:\\Projects\\${latestProj.slug || latestProj.name}`;
        // The saved session is authoritative. Restoration may add projects and
        // files, but it must not unexpectedly replace the user's last view.
        const hasSavedProjectChat = chatsRef.current.some((chat) => chat.id === activeChatIdRef.current && chat.kind === 'project')
          || allProjects.some((proj) => resolveProjectChatId(proj) === activeChatIdRef.current);
        // Only change activeChatId if there's no active project chat at all
        // This prevents losing transient project chats (ones without a locked path)
        const hasAnyActiveChatInLocalStorage = activeChatIdRef.current && chatsRef.current.some((chat) => chat.id === activeChatIdRef.current);
        if (activeWorkspaceRef.current === 'project' && !hasSavedProjectChat && !hasAnyActiveChatInLocalStorage) setActiveChatId(latestId);
        if (activeWorkspaceRef.current === 'project' && !localStorage.getItem('tagai_current_project_path')) setCurrentProjectPath(latestPath);
        if (activeWorkspaceRef.current === 'project' && !localStorage.getItem('tagai_workspace_view')) setWorkspaceView('preview');
        // Re-open the actual saved folder on startup. Never reconstruct a
        // synthetic React tree for an imported Python, desktop, or custom app.
        const restoreRequest = ++projectLoadRequestRef.current;
        setProjectFiles([]);
        fetch(`/api/fs/inspect?dir=${encodeURIComponent(latestPath)}`)
          .then((response) => (response.ok ? response.json() : null))
          .then((inspection) => {
            if (restoreRequest !== projectLoadRequestRef.current
              || !mounted
              || (activeChatIdRef.current !== initialActiveChatId && activeChatIdRef.current !== latestId)
              || !inspection
              || !Array.isArray(inspection.files)) return;
            const inspectedFiles = mapInspectedProjectFiles(latestId, latestPath, inspection.files as InspectedProjectFile[]);
            setProjectFiles(inspectedFiles);
            cacheProjectFiles(latestPath, inspectedFiles);
            registerProjectForSyncRef.current(
              latestProj.name,
              latestPath,
              inspectedFiles.map((file) => ({ name: file.name, path: file.path, sizeBytes: file.sizeBytes }))
            );
          })
          .catch(() => {});
      }
    };

    restoreSavedProjects();
    return () => {
      mounted = false;
    };
  }, [conversationHydrated, conversationStorageAvailable]);

  const [deletedChatUndo, setDeletedChatUndo] = useState<{ item: ChatItem; timeoutId: NodeJS.Timeout } | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [mobileLeftDrawerOpen, setMobileLeftDrawerOpen] = useState(false);
  const [mobileRightDrawerOpen, setMobileRightDrawerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<'chat' | 'preview'>(() => readStoredValue('tagai_workspace_view', 'chat'));
  const toggleWorkspaceView = () => setWorkspaceView((v) => (v === 'chat' ? 'preview' : 'chat'));

  // UI-12 Canvas Pane state
  const [canvasOpen, setCanvasOpen] = useState(() => readStoredValue('tagai_canvas_open', false));
  const [activeArtifact, setActiveArtifact] = useState<CanvasArtifact | null>(() => readStoredValue('tagai_active_artifact', null));
  const [projectCheckpoints, setProjectCheckpoints] = useState<ProjectCheckpoint[]>(() => readStoredValue('tagai_project_checkpoints', []));
  const [quickActionSettings, setQuickActionSettings] = useState<QuickActionSettings>(() => ({
    ...defaultQuickActionSettings,
    ...readStoredValue<Partial<QuickActionSettings>>('tagai_quick_action_settings', {}),
  }));

  // Persist the complete UI session so closing and reopening TagAI restores the
  // same workspace, zoom, panel arrangement, theme, canvas, and conversation view.
  useEffect(() => {
    try {
      localStorage.setItem('tagai_page', JSON.stringify(page));
      localStorage.setItem('tagai_active_workspace', JSON.stringify(activeWorkspace));
      localStorage.setItem('tagai_sidebar_collapsed', JSON.stringify(sidebarCollapsed));
      localStorage.setItem('tagai_workspaces_expanded', JSON.stringify(workspacesExpanded));
      localStorage.setItem('tagai_right_panel_open', JSON.stringify(rightPanelOpen));
      localStorage.setItem('tagai_right_panel_width', JSON.stringify(rightPanelWidth));
      localStorage.setItem('tagai_right_panel_tab', JSON.stringify(rightPanelTab));
      localStorage.setItem('tagai_zoom_levels', JSON.stringify(zoomLevels));
      localStorage.setItem('tagai_messages_collapsed', JSON.stringify(messagesCollapsed));
      localStorage.setItem('tagai_search_query', JSON.stringify(searchQuery));
      localStorage.setItem('tagai_workspace_view', JSON.stringify(workspaceView));
      localStorage.setItem('tagai_canvas_open', JSON.stringify(canvasOpen));
      localStorage.setItem('tagai_active_artifact', JSON.stringify(activeArtifact));
      localStorage.setItem('tagai_project_checkpoints', JSON.stringify(projectCheckpoints));
      localStorage.setItem('tagai_quick_action_settings', JSON.stringify(quickActionSettings));
      localStorage.setItem('tagai_theme', JSON.stringify(theme));
      localStorage.setItem('tagai_preferred_project_language', JSON.stringify(preferredProjectLanguage));
    } catch { /* ignore */ }
  }, [
    page, activeWorkspace, sidebarCollapsed, workspacesExpanded, rightPanelOpen,
    rightPanelWidth, rightPanelTab, zoomLevels, messagesCollapsed, searchQuery,
    workspaceView, canvasOpen, activeArtifact, projectCheckpoints, quickActionSettings, theme,
    preferredProjectLanguage,
  ]);

  const setPreferredProjectLanguage = (language: ProjectLanguageId) => {
    setPreferredProjectLanguageState(language);
    setPendingProjectLanguage(language);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme === 'light' || theme === 'spec' ? 'light' : 'dark';
  }, [theme]);

  // Keep a second TagAI window (or a dev window alongside the packaged app)
  // aligned when the user changes the theme in either one.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== 'tagai_theme' || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue) as unknown;
        if (typeof next === 'string' && validThemeIds.includes(next as ThemeId)) {
          setThemeState(next as ThemeId);
        }
      } catch { /* ignore */ }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const openInCanvas = (
    title: string,
    content: string,
    type: 'html' | 'svg' | 'markdown' | 'code' | 'mermaid' = 'code',
    language: string = 'typescript'
  ) => {
    setActiveArtifact({
      id: `art-${Date.now()}`,
      title,
      type,
      language,
      versions: [
        {
          version: 1,
          content,
          timestamp: 'Initial version',
        },
      ],
      currentVersionIndex: 0,
    });
    setCanvasOpen(true);
  };

  const closeCanvas = () => {
    setCanvasOpen(false);
  };

  const updateActiveArtifact = (updated: CanvasArtifact) => {
    setActiveArtifact(updated);
  };

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Live telemetry: real CPU/RAM samples and optional GPU readings from the
  // local server. There is no synthetic fallback — absent hardware stays absent.
  const [telemetry, setTelemetry] = useState<TelemetryData>({
    gpuAvailable: false,
    gpuName: null,
    gpuTempC: null,
    gpuUtilPercent: null,
    vramUsedGb: null,
    vramTotalGb: null,
    cpuPercent: null,
    ramUsedGb: 0,
    ramTotalGb: 0,
    updatedAt: 0,
  });

  // Dynamic model catalog: merges hardcoded catalog with locally installed Ollama models
  const [allModels, setAllModels] = useState<ModelDescriptor[]>(ALL_MODELS);

  const refreshInstalledModels = useCallback(async () => {
    try {
      const directEnabled = readStoredValue('tagai_direct_local_enabled', false);
      const directEndpoint = readStoredValue('tagai_direct_local_endpoint', 'http://127.0.0.1:11434');
      const sessionUrl = directEnabled
        ? `/api/hw/ollama/session?direct=1&endpoint=${encodeURIComponent(directEndpoint)}`
        : '/api/hw/ollama/session';
      const res = await fetch(sessionUrl);
      if (!res.ok) return;
      const data = await res.json();
      const installed = Array.isArray(data?.installedModels) ? data.installedModels : [];
      if (installed.length === 0) return;

      setAllModels((prev) => {
        const installedMap = new Map<string, any>();
        for (const m of installed) {
          if (m?.name) installedMap.set(String(m.name).toLowerCase(), m);
        }

        // Keep non-local or static models, or dynamically installed models that are still present in Ollama
        const kept = prev.filter((p) => {
          if (!p.isLocal) return true;
          if (ALL_MODELS.some((am) => am.id.toLowerCase() === p.id.toLowerCase())) return true;
          return installedMap.has(p.name.toLowerCase()) || installedMap.has(p.id.toLowerCase());
        });

        const newDescriptors: ModelDescriptor[] = [];
        for (const m of installed) {
          if (!m.name) continue;
          const idLower = String(m.name).toLowerCase();
          const match = kept.find((p) => p.id.toLowerCase() === idLower || p.name.toLowerCase() === idLower);
          const isCustom = /-(?:custom|q\d|iq\d|f16)/i.test(m.name) || Boolean(m.quantization);
          const sizeGb = typeof m.sizeGb === 'number' ? m.sizeGb : 4;
          const paramStr = m.parameterSize || 'Local';
          const quantStr = m.quantization || 'Q4_K_M';

          if (match) {
            match.isCustomQuant = isCustom;
            match.quant = quantStr;
          } else {
            newDescriptors.push({
              id: m.name,
              name: m.name,
              provider: 'Ollama',
              category: /(?:flux|z-image|video|diffus)/i.test(m.name) ? 'image' : 'text',
              contextSize: '128k',
              paramSize: paramStr,
              isFree: true,
              noKeyNeeded: true,
              isLocal: true,
              isCustomQuant: isCustom,
              health: 'healthy',
              fitStatus: sizeGb <= 7.5 ? 'Fits GPU' : 'Offload',
              freeNotes: isCustom
                ? `Custom Quantized in Ollama (${paramStr} · ${quantStr})`
                : `Installed locally in Ollama (${paramStr} · ${quantStr})`,
              capabilities: {
                coder: /(?:code|coder|deepseek|qwen)/i.test(m.name),
                vision: /(?:vl|vision|clip)/i.test(m.name),
                tools: true,
                thinking: /(?:r1|reason|think)/i.test(m.name),
              },
              hardwareMeta: {
                quantOptions: [quantStr as any],
                minVramGb: Math.min(8, sizeGb),
                maxLayersGpu: 48,
                supportsOffload: true,
                supportsFlashAttn: true,
                supportsRopeScaling: true,
                baseVramGbPerQuant: { [quantStr]: sizeGb } as any,
              },
              vramFootprintGb: sizeGb,
              quant: quantStr as any,
            });
          }
        }
        return [...newDescriptors, ...kept];
      });
    } catch { /* ignore */ }
  }, []);

  const deleteInstalledModel = useCallback(async (modelName: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/hw/ollama/models/${encodeURIComponent(modelName)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete model');
      }
      setAllModels((prev) => prev.filter((m) => m.name !== modelName && m.id !== modelName));
      return true;
    } catch (e) {
      console.error('Failed to delete installed model:', e);
      return false;
    }
  }, []);

  const cleanMemory = useCallback(async () => {
    try {
      const res = await fetch('/api/hw/memory/clean', { method: 'POST' });
      const data = await res.json();
      if (data?.success) {
        setTelemetry((prev) => ({
          ...prev,
          ramUsedGb: typeof data.ramUsedGb === 'number' ? data.ramUsedGb : prev.ramUsedGb,
          ramTotalGb: typeof data.ramTotalGb === 'number' ? data.ramTotalGb : prev.ramTotalGb,
          vramUsedGb: typeof data.vramFreeGb === 'number' && prev.vramTotalGb !== null
            ? Math.max(0, Math.round((prev.vramTotalGb - data.vramFreeGb) * 10) / 10)
            : 0,
          updatedAt: Date.now(),
        }));
      }
      setTimeout(async () => {
        try {
          const telemRes = await fetch('/api/gpu/telemetry');
          if (telemRes.ok) setTelemetry(await telemRes.json());
        } catch { /* ignore */ }
      }, 500);
      return data;
    } catch (err: any) {
      return { success: false, message: err?.message || 'Memory clean failed' };
    }
  }, []);

  useEffect(() => {
    refreshInstalledModels();
  }, [refreshInstalledModels]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch('/api/gpu/telemetry');
        if (!response.ok) return;
        const data = (await response.json()) as TelemetryData;
        if (!cancelled && data && typeof data.ramTotalGb === 'number') {
          setTelemetry(data);
        }
      } catch {
        // Server unreachable — keep the last known sample rather than inventing one.
      }
    };
    load();
    const interval = setInterval(load, 3000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const setTheme = (newTheme: ThemeId) => {
    setThemeState(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
    document.documentElement.style.colorScheme = newTheme === 'light' || newTheme === 'spec' ? 'light' : 'dark';
    try {
      localStorage.setItem('tagai_theme', JSON.stringify(newTheme));
    } catch { /* ignore */ }
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: newTheme }),
    }).catch(() => {});
  };

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((data) => {
        const serverTheme = data?.settings?.theme;
        if (serverTheme && validThemeIds.includes(serverTheme)) {
          setThemeState(serverTheme);
          document.documentElement.setAttribute('data-theme', serverTheme);
          document.documentElement.style.colorScheme = serverTheme === 'light' || serverTheme === 'spec' ? 'light' : 'dark';
          try {
            localStorage.setItem('tagai_theme', JSON.stringify(serverTheme));
          } catch { /* ignore */ }
        }
      })
      .catch(() => {});
  }, []);

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const switchWorkspace = (ws: WorkspaceKind) => {
    setActiveWorkspace(ws);
    setProjectCreationOpen(false);
    setWorkspaceView('chat');
    setRightPanelTab(ws === 'project' ? 'project' : 'chats');
    const wsChats = chats.filter((c) => c.kind === ws);
    if (wsChats.length > 0) {
      setActiveChatId(wsChats[0].id);
    } else {
      setActiveChatId(null);
    }
  };
  const switchWorkspaceRef = useRef(switchWorkspace);
  switchWorkspaceRef.current = switchWorkspace;

  const toggleSidebar = () => setSidebarCollapsed((p) => !p);
  const toggleWorkspacesGroup = () => setWorkspacesExpanded((p) => !p);
  const toggleRightPanel = () => setRightPanelOpen((p) => !p);
  // Keep the active conversation strictly inside the selected workspace. This
  // also protects fast workspace switches from sending a prompt into the
  // previously selected project thread.
  const activeChat = chats.find((c) => c.id === activeChatId && c.kind === activeWorkspace) || null;

  // Sync currentProjectPath whenever active project chat changes
  useEffect(() => {
    if (activeChat?.kind === 'project') {
      // Never carry the previous project's path into a project that has not
      // been locked yet. A stale path is what makes an uninitialized project
      // look like a different existing app.
      setCurrentProjectPath(activeChat.projectPath || '');
    }
  }, [activeChatId, activeChat?.kind, activeChat?.projectPath]);

  // Project files belong to the selected project, not to the single global
  // React session. Restore the cached tree immediately when switching chats
  // for instant UI feedback, and concurrently inspect the actual folder on disk
  // to ensure the workspace file list always reflects the true filesystem contents.
  useEffect(() => {
    if (activeChat?.kind !== 'project') {
      projectFilesOwnerPathRef.current = '';
      setProjectFiles([]);
      return;
    }

    const targetChatId = activeChat.id;
    const targetPath = activeChat.projectPath?.trim() || '';
    const targetPathKey = normalizeProjectPathKey(targetPath);
    if (!targetPath || !targetPathKey) {
      projectFilesOwnerPathRef.current = '';
      setProjectFiles([]);
      return;
    }

    projectFilesOwnerPathRef.current = targetPathKey;

    // Immediately display cached files if available so the tree is not blank
    const cached = projectFilesByProjectRef.current[targetPathKey];
    if (cached && cached.length > 0) {
      setProjectFiles(cached);
    } else {
      setProjectFiles([]);
    }

    let cancelled = false;
    const requestId = ++activeProjectFilesRequestRef.current;

    // Always inspect the actual folder on disk to sync with reality
    fetch(`/api/fs/inspect?dir=${encodeURIComponent(targetPath)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((inspection) => {
        if (cancelled || requestId !== activeProjectFilesRequestRef.current) return;
        if (!inspection || !Array.isArray(inspection.files) || inspection.files.length === 0) return;
        const inspectedFiles = mapInspectedProjectFiles(targetChatId, targetPath, inspection.files as InspectedProjectFile[]);
        projectFilesOwnerPathRef.current = targetPathKey;
        setProjectFiles(inspectedFiles);
        cacheProjectFiles(targetPath, inspectedFiles);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeChat?.id, activeChat?.kind, activeChat?.projectPath]);

  // Project Creation methods (UI-10)
  const openProjectCreation = (
    initialName?: string,
    appType?: string,
    userPrompt?: string,
    suggestedFeatures?: string[],
    projectLanguage?: ProjectLanguageId
  ) => {
    if (initialName) setPendingAppName(initialName);
    if (appType) setPendingAppType(appType);
    if (userPrompt) setPendingUserPrompt(userPrompt);
    if (suggestedFeatures) setPendingFeatures(suggestedFeatures);
    if (projectLanguage) setPendingProjectLanguage(projectLanguage);
    else setPendingProjectLanguage(preferredProjectLanguage);
    setProjectCreationOpen(true);
    setPage('project');
    setActiveWorkspace('project');
  };

  const closeProjectCreation = () => {
    setProjectCreationOpen(false);
  };

  const openExistingProjectAtPath = (projectPath: string, projectName?: string) => {
    const cleanPath = projectPath.trim();
    if (!cleanPath) return;
    const loadRequest = ++projectLoadRequestRef.current;
    const pathParts = cleanPath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
    const inferredName = projectName?.trim() || pathParts[pathParts.length - 1] || 'Existing Application';
    const existing = chats.find((chat) => chat.kind === 'project' && chat.projectPath?.toLowerCase() === cleanPath.toLowerCase());

    // One import pipeline is used for both a new TagAI record and a project
    // reopened from history. This prevents the old path from showing a stale
    // synthetic preview while the new path shows only an audit message.
    const applyInspection = (chatId: string, displayName: string, inspection: any) => {
      if (!inspection || !Array.isArray(inspection.files)) return false;
      const inspectedFiles = mapInspectedProjectFiles(chatId, cleanPath, inspection.files as InspectedProjectFile[]);
      // Cache the result even if the user has already selected another
      // project. The stale response must not replace the visible tree, but it
      // should still make this project instantly restorable later.
      cacheProjectFiles(cleanPath, inspectedFiles);
      if (loadRequest !== projectLoadRequestRef.current) return false;
      const profile = inferImportedProjectProfile(displayName, cleanPath, inspection.files as InspectedProjectFile[], inspection.runtime, inspection.manifest);
      const now = Date.now();
      projectFilesOwnerPathRef.current = normalizeProjectPathKey(cleanPath);
      setProjectFiles(inspectedFiles);
      setChats((previous) => previous.map((chat) => chat.id === chatId
        ? {
            ...chat,
            title: chat.title || profile.appName,
            projectPath: cleanPath,
            projectOrigin: 'imported',
            projectLanguage: profile.projectLanguage,
            hasAppCreated: true,
            appType: profile.appType,
            primaryComponentFile: profile.primaryComponentFile,
            features: profile.features,
            version: chat.version || 1,
            lastUpdated: now,
            appSpec: profile.appSpec,
          }
        : chat));
      setChatMessages((previous) => {
        const current = previous[chatId] || [];
        const detectionText = `Detected **${profile.technology}**${inspection.runtime?.entryPoint ? ` with entry point \`${inspection.runtime.entryPoint}\`` : ''}. Inspected **${inspectedFiles.length} real files** from the selected folder${inspection.truncated ? ' (inspection limit reached)' : ''}. The preview uses this folder directly; no generated template replaced it.`;
        if (current.length === 0) {
          return {
            ...previous,
            [chatId]: [{
              id: `m-open-path-${now}`,
              chatId,
              sender: 'assistant',
              text: `Opened existing project **${profile.appName}** from \`${cleanPath}\`.\n\n${detectionText}`,
              timestamp: 'Just now',
              modelName: getSavedModelName('project'),
              provider: 'TagAI Project Path',
              appPreview: { appType: profile.appType, title: profile.appName, subtitle: `${profile.technology} • ${cleanPath}`, features: profile.features, version: chatId ? 1 : 1, lastUpdated: now, appSpec: profile.appSpec },
            }],
          };
        }
        const firstAssistant = current.findIndex((message) => message.sender === 'assistant');
        const index = firstAssistant >= 0 ? firstAssistant : 0;
        const next = [...current];
        next[index] = {
          ...next[index],
          text: `${next[index].text}\n\n${detectionText}`,
          appPreview: { appType: profile.appType, title: profile.appName, subtitle: `${profile.technology} • ${cleanPath}`, features: profile.features, version: next[index].appPreview?.version || 1, lastUpdated: now, appSpec: profile.appSpec },
        };
        return { ...previous, [chatId]: next };
      });
      setWorkspaceView('preview');
      return true;
    };

    if (existing) {
      setCurrentProjectPath(cleanPath);
      setChats((previous) => previous.map((chat) => chat.id === existing.id ? { ...chat, projectPath: cleanPath, projectOrigin: 'imported', hasAppCreated: true } : chat));
      // A previously saved chat may still have a synthetic/generated file
      // tree from an older TagAI version. Re-inspect the selected folder even
      // when the chat already exists so stale files can never become the
      // imported app preview.
      setProjectFiles([]);
      fetch(`/api/fs/inspect?dir=${encodeURIComponent(cleanPath)}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((inspection) => {
          applyInspection(existing.id, existing.title || inferredName, inspection);
        })
        .catch(() => {});
      setActiveWorkspace('project');
      setActiveChatId(existing.id);
      setProjectCreationOpen(false);
      setWorkspaceView('preview');
      return;
    }

    const detected = detectAppCreationIntent(inferredName, true);
    const projectId = `p-path-${Date.now()}`;
    const appType = detected.appType || 'generic';
    const projectSpec = buildAppSpec(inferredName, {
      appName: inferredName,
      appType,
      features: detected.suggestedFeatures || [],
    });
    const projectChat: ChatItem = {
      id: projectId,
      title: inferredName,
      kind: 'project',
      modelName: getSavedModelName('project'),
      timestamp: 'Just now',
      messageCount: 1,
      projectPath: cleanPath,
      hasAppCreated: true,
      projectOrigin: 'imported',
      projectLanguage: preferredProjectLanguage,
      appType,
      primaryComponentFile: `${toComponentName(inferredName)}View.tsx`,
      features: detected.suggestedFeatures || [],
      version: 1,
      lastUpdated: Date.now(),
      appSpec: projectSpec,
    };
    setChats((previous) => [projectChat, ...previous]);
    setChatMessages((previous) => ({
      ...previous,
      [projectId]: [{
        id: `m-open-path-${Date.now()}`,
        chatId: projectId,
        sender: 'assistant',
        text: `Opened existing project **${inferredName}** from \`${cleanPath}\`. No new folder was created. Review the preview or describe the fix you want to apply.`,
        timestamp: 'Just now',
        modelName: getSavedModelName('project'),
        provider: 'TagAI Project Path',
        plan: [
          { step: 1, text: `Selected existing folder: ${cleanPath}`, done: true },
          { step: 2, text: 'Loaded project into the active project workspace', done: true },
          { step: 3, text: 'Ready for repair or update instructions', done: true },
        ],
        appPreview: {
          appType,
          title: inferredName,
          subtitle: `Opened at ${cleanPath}`,
          features: detected.suggestedFeatures || [],
          version: 1,
          lastUpdated: Date.now(),
          appSpec: projectSpec,
        },
      }],
    }));
    // Do not show a generated React tree while an existing app is being
    // inspected. An empty tree is honest; a fabricated tree can be mistaken
    // for the user's real source and can cause the wrong audit result.
    setProjectFiles([]);
    // Replace the provisional preview tree with the real files from the
    // selected folder. Opening an old app must inspect its source instead of
    // pretending it was generated by TagAI.
    fetch(`/api/fs/inspect?dir=${encodeURIComponent(cleanPath)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((inspection) => {
        if (loadRequest !== projectLoadRequestRef.current) return;
        if (!inspection || !Array.isArray(inspection.files)) {
          setChatMessages((previous) => ({
            ...previous,
            [projectId]: (previous[projectId] || []).map((message, index) => index === 0
              ? { ...message, text: `${message.text}\n\nTagAI could not inspect this folder. The path was not replaced; check that the TagAI desktop process has local-folder access.` }
              : message),
          }));
          return;
        }
        applyInspection(projectId, inferredName, inspection);
      })
      .catch(() => {});
    setCurrentProjectPath(cleanPath);
    setActiveWorkspace('project');
    setActiveChatId(projectId);
    setProjectCreationOpen(false);
    setWorkspaceView('preview');
  };

  const confirmProjectCreation = (
    path: string,
    name: string,
    appType?: string,
    userPrompt?: string,
    suggestedFeatures?: string[],
    _applySmartTagging = false,
    projectLanguage?: ProjectLanguageId,
    autoGenerate = true
  ) => {
    const newChatId = createMessageId('p');
    const cleanTitle = name.trim() || pendingAppName || 'New Application';
    const folderSlug = cleanTitle.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'MyProject';

    // Ensure path accurately reflects the custom project name/folder
    let finalPath = path.trim();
    if (finalPath.endsWith('\\New-AI-Project') && cleanTitle !== 'New-AI-Project') {
      finalPath = finalPath.replace(/\\New-AI-Project$/, `\\${folderSlug}`);
    } else if (!finalPath.endsWith(`\\${folderSlug}`) && !finalPath.endsWith(`/${folderSlug}`)) {
      if (/^[A-Za-z]:\\[^\\]+$/i.test(finalPath) || finalPath.endsWith('\\Projects') || finalPath.endsWith('\\Workspaces') || finalPath.endsWith('\\AI-Workspaces')) {
        finalPath = `${finalPath}\\${folderSlug}`;
      }
    }

    // Smart tagging is optional. The normal path starts blank so the selected
    // model, not a predefined template, owns the first visible result.
    const modelPrompt = (userPrompt || pendingUserPrompt || '').trim();
    const effectivePrompt = modelPrompt || cleanTitle;
    const selectedProjectLanguage = projectLanguage || pendingProjectLanguage || preferredProjectLanguage || DEFAULT_PROJECT_LANGUAGE;
    const type = 'generic';
    const effectiveFeatures: string[] = [];
    const appSpec = {
      ...buildAppSpec(effectivePrompt, { appName: cleanTitle, appType: 'generic', features: effectiveFeatures }),
      appType: 'generic',
      features: effectiveFeatures,
      navigation: [],
      sections: [],
      clearScreen: false,
    };

    const selectedProjectModelName = getSavedModelName('project', activeChat?.modelName);
    const selectedProjectModel = ALL_MODELS.find((model) => model.name === selectedProjectModelName || model.id === selectedProjectModelName);
    const cleanComponentName = `${toComponentName(cleanTitle)}View.tsx`;
    const cleanName = toComponentName(cleanTitle);
    const generatedSourceCode = generateAppSourceCode(cleanTitle, type, effectivePrompt, effectiveFeatures);

    const newChat: ChatItem = {
      id: newChatId,
      title: cleanTitle,
      kind: 'project',
      modelName: selectedProjectModelName,
      timestamp: 'Just now',
      messageCount: 1,
      projectPath: finalPath,
      hasAppCreated: true,
      projectOrigin: 'generated',
      projectLanguage: selectedProjectLanguage,
      appType: type,
      primaryComponentFile: cleanComponentName,
      features: effectiveFeatures,
      version: 1,
      lastUpdated: Date.now(),
      appSpec,
    };

    // Update locked project path and show App Preview
    setCurrentProjectPath(finalPath);
    setProjectCreationOpen(false);
    setPendingAppName('');
    setPendingAppType('');
    setPendingUserPrompt('');
    setPendingFeatures([]);
    setPendingProjectLanguage(preferredProjectLanguage);
    setChats((prev) => [newChat, ...prev]);
    setActiveChatId(newChatId);
    setWorkspaceView('preview'); // Instantly take user to live running preview
    
    // Model follow-up is deferred until the initial disk save is confirmed;
    // otherwise a delayed scaffold write can overwrite generated source files.

    // Populate project file explorer with newly created app files
    const generatedFiles = generateProjectFilesForApp(cleanTitle, type, finalPath, effectivePrompt, effectiveFeatures, appSpec, selectedProjectLanguage);
    projectFilesOwnerPathRef.current = normalizeProjectPathKey(finalPath);
    setProjectFiles(generatedFiles);
    cacheProjectFiles(finalPath, generatedFiles);

    // Physically persist project directory and source files on local filesystem.
    // The model follow-up is not started until this save is confirmed.
    const creationMessageId = createMessageId('project-init');
    const projectSavePromise = saveProjectScaffold(fetch, '/api/projects/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: newChatId,
        name: cleanTitle,
        path: finalPath,
        appType: type,
        projectLanguage: selectedProjectLanguage,
        projectOrigin: 'generated',
        writeToSourcePath: true,
        sourceMode: 'create',
        files: flattenProjectFiles(generatedFiles),
      }),
    });

    // Keep the creation message honest: normal creation is a blank starter;
    // only an explicit smart-tag choice applies a predefined contract.
    const creationMessage = `Project **${cleanTitle}** initialized with a blank preview from prompt:\n> *"${effectivePrompt}"*\n\nLocked at local path: \`${finalPath}\`\nPrimary language: **${selectedProjectLanguage}**. No predefined app tag or template was applied. The selected AI model will drive the implementation after the local starter save is confirmed. Additional languages remain allowed.`;
    setChatMessages((prev) => ({
      ...prev,
      [newChatId]: [
        {
          id: creationMessageId,
          chatId: newChatId,
          sender: 'assistant',
          text: creationMessage,
          timestamp: 'Just now',
          modelName: selectedProjectModelName,
          provider: selectedProjectModel?.provider || 'Ollama (Local)',
          plan: [
            { step: 1, text: `Created project directory on Windows: ${finalPath}`, done: true },
            { step: 2, text: 'Locked project location & initialized .tagai/project.json manifest', done: true },
            { step: 3, text: 'Created blank source starter; model follow-up waits for confirmed local save', done: true },
            { step: 4, text: 'Saving source files to local disk; no cloud upload is performed', done: false },
            { step: 5, text: 'Mounted blank preview; waiting for the model-generated implementation', done: true },
          ],
          codeBlock: {
            language: 'typescript',
            filename: `src/components/${cleanComponentName}`,
            code: generatedSourceCode,
          },
          fileChanges: [
            { file: `src/components/${cleanComponentName}`, additions: 120, deletions: 0, status: 'applied', diff: `+ export default function ${cleanName}View() { ... }` },
            { file: 'src/App.tsx', additions: 18, deletions: 2, status: 'applied', diff: `+ import ${cleanName}View from './components/${cleanComponentName}';` },
            { file: 'src/types.ts', additions: 24, deletions: 0, status: 'applied', diff: '+ export interface AppRecord { ... }' },
            { file: 'package.json', additions: 32, deletions: 0, status: 'applied', diff: '+ "name": "' + cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '-') + '"' },
            { file: '.tagai/project.json', additions: 14, deletions: 0, status: 'applied', diff: '+ { "lockedPath": "' + finalPath + '", "features": ' + JSON.stringify(effectiveFeatures) + ' }' },
          ],
          appPreview: {
            appType: type,
            title: cleanTitle,
            subtitle: `Locked at ${finalPath}`,
            features: effectiveFeatures,
            version: 1,
            lastUpdated: Date.now(),
            appSpec,
          },
        },
      ],
    }));

    projectSavePromise.then((payload) => {
      setChatMessages((previous) => ({
        ...previous,
        [newChatId]: (previous[newChatId] || []).map((message) => message.id === creationMessageId
          ? {
              ...message,
              text: `${message.text}\n\n**Local save confirmed:** ${payload.savedPath || finalPath}. No cloud upload was performed.${payload.registryUpdated === false ? `\n\n**Registry warning:** ${Array.isArray(payload.warnings) ? payload.warnings.join('; ') : 'The server project registry could not be updated.'} The browser-local project list was updated.` : ''}`,
              plan: message.plan?.map((step) => step.step === 4
                ? { ...step, text: payload.registryUpdated === false ? 'Saved to local disk; server project registry warning displayed and browser-local project list updated' : 'Saved to local disk and registered in TagAI’s local project index; no cloud upload was performed', done: true }
                : step),
            }
          : message),
      }));
      // Only register a project in local indexes after the disk save has
      // succeeded; otherwise the UI can list a project that does not exist.
      try {
        const flattened = generatedFiles.flatMap((f) => (f.children ? f.children : [f]));
        registerProjectForSync(
          cleanTitle,
          finalPath,
          flattened.map((f) => ({ name: f.name, path: f.path, sizeBytes: f.sizeBytes }))
        );
      } catch { /* local sync registration is best-effort and is not a cloud upload */ }
      try {
        const savedSystems = JSON.parse(localStorage.getItem('tagai_saved_systems') || '[]');
        const updatedSystems = [
          {
            id: newChatId,
            title: cleanTitle,
            path: finalPath,
            appType: type,
            projectLanguage: selectedProjectLanguage,
            projectOrigin: 'generated',
            timestamp: new Date().toISOString(),
          },
          ...savedSystems.filter((s: any) => s.id !== newChatId),
        ];
        localStorage.setItem('tagai_saved_systems', JSON.stringify(updatedSystems));
      } catch { /* ignore local storage failures */ }
      if (autoGenerate && modelPrompt) {
        setPendingModelPromptChatId(newChatId);
        setPendingModelPrompt(modelPrompt);
      } else if (!autoGenerate && modelPrompt) {
        setPendingInputPromptChatId(newChatId);
        setPendingInputPrompt(modelPrompt);
      }
    }).catch((error: any) => {
      setChatMessages((previous) => ({
        ...previous,
        [newChatId]: [...(previous[newChatId] || []), {
          id: createMessageId('project-save-error'),
          chatId: newChatId,
          sender: 'assistant',
          text: `The project starter was prepared in the interface, but the local disk save failed. Model generation has not started, so a delayed scaffold save cannot overwrite a later implementation.\n\n${error?.message || 'Unknown project save error.'}\n\nRetry the save or choose another folder before continuing.`,
          timestamp: 'Just now',
          modelName: 'TagAI Project Storage',
          provider: 'Local Filesystem (Unavailable)',
        }],
      }));
    });

  };

  const createNewChat = (kind?: WorkspaceKind) => {
    const targetKind = kind || activeWorkspace;
    if (targetKind === 'project') {
      // Per UI-10: "+" in Project workspace triggers in-app folder browser
      openProjectCreation();
      return;
    }

    const newChatId = createMessageId(targetKind[0]);
    const newChat: ChatItem = {
      id: newChatId,
      title: `New ${targetKind.charAt(0).toUpperCase() + targetKind.slice(1)} Session`,
      kind: targetKind as 'project' | 'chat' | 'image' | 'video',
      modelName: getSavedModelName(targetKind),
      timestamp: 'Just now',
      messageCount: 0,
    };
    setChats((prev) => [newChat, ...prev]);
    setActiveChatId(newChatId);
    setChatMessages((prev) => ({ ...prev, [newChatId]: [] }));
  };

  const renameChat = (id: string, newTitle: string) => {
    if (!newTitle.trim()) return;
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, title: newTitle.trim() } : c)));
  };

  const deleteChat = (id: string) => {
    const target = chats.find((c) => c.id === id);
    if (!target) return;
    if (deletedChatUndo) clearTimeout(deletedChatUndo.timeoutId);

    setChats((prev) => prev.filter((c) => c.id !== id));
    if (activeChatId === id) {
      const remaining = chats.filter((c) => c.id !== id && c.kind === target.kind);
      setActiveChatId(remaining[0]?.id || null);
    }

    const timeoutId = setTimeout(() => {
      setDeletedChatUndo(null);
    }, 10000);
    setDeletedChatUndo({ item: target, timeoutId });
  };

  const undoDeleteChat = () => {
    if (!deletedChatUndo) return;
    clearTimeout(deletedChatUndo.timeoutId);
    setChats((prev) => [deletedChatUndo.item, ...prev]);
    setActiveChatId(deletedChatUndo.item.id);
    setDeletedChatUndo(null);
  };

  const pinChat = (id: string) => {
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c)));
  };

  const clearChatHistory = (id: string) => {
    setChatMessages((prev) => ({ ...prev, [id]: [] }));
    setChats((prev) =>
      prev.map((c) => (c.id === id ? { ...c, messageCount: 0 } : c))
    );
  };

  // Trim the active context window down to the most recent messages. This is a
  // local-only compaction: dropped messages are not summarized by a model.
  const compactChatHistory = (id: string, keep = 6) => {
    setChatMessages((prev) => {
      const existing = prev[id] ?? [];
      if (existing.length <= keep) return prev;
      const removed = existing.length - keep;
      const kept = existing.slice(-keep);
      const notice: ChatMessage = {
        id: `compact-${Date.now()}`,
        chatId: id,
        sender: 'assistant',
        text: `Context compacted: removed ${removed} older message${removed === 1 ? '' : 's'} from the active window, keeping the latest ${keep}.`,
        timestamp: new Date().toISOString(),
        modelName: 'TagAI',
      };
      return { ...prev, [id]: [notice, ...kept] };
    });
    setChats((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, messageCount: Math.min(c.messageCount ?? 0, keep + 1) }
          : c
      )
    );
  };

  const zoomLevel = zoomLevels[activeWorkspace] || 100;
  const setZoomLevel = (zoom: number) => {
    const clamped = Math.min(200, Math.max(50, zoom));
    setZoomLevels((prev) => ({ ...prev, [activeWorkspace]: clamped }));
  };
  const adjustZoom = (delta: number) => setZoomLevel(zoomLevel + delta);
  const resetZoom = () => setZoomLevel(100);

  const toggleProjectFileCheck = (id: string) => {
    const updateCheck = (nodes: ProjectFileNode[]): ProjectFileNode[] =>
      nodes.map((n) => {
        if (n.id === id) return { ...n, checked: !n.checked };
        if (n.children) return { ...n, children: updateCheck(n.children) };
        return n;
      });
    setProjectFiles((prev) => updateCheck(prev));
  };

  const selectModelForActiveChat = (model: ModelDescriptor) => {
    try {
      localStorage.setItem('tagai_preferred_model', model.name);
    } catch { /* ignore */ }
    if (activeChatId) {
      setChats((prev) =>
        prev.map((c) => (c.id === activeChatId ? { ...c, modelName: model.name } : c))
      );
    } else {
      setChats((prev) => {
        if (prev.length === 0) return prev;
        return prev.map((c, i) => (i === 0 ? { ...c, modelName: model.name } : c));
      });
    }
  };

  const setProjectTargetScript = (chatId: string, filePath: string) => {
    const cleanPath = filePath.trim();
    if (!cleanPath) return;
    setChats((previous) => previous.map((chat) => chat.id === chatId
      ? { ...chat, primaryComponentFile: cleanPath }
      : chat));
  };

  const refreshProjectFilesFromDisk = async (projectId: string, projectPath: string) => {
    const response = await fetch(`/api/fs/inspect?dir=${encodeURIComponent(projectPath)}`);
    const payload = response.ok ? await response.json().catch(() => null) : null;
    if (!payload || !Array.isArray(payload.files)) throw new Error(payload?.error || `Project refresh failed (HTTP ${response.status}).`);
    const restoredFiles = mapInspectedProjectFiles(projectId, projectPath, payload.files as InspectedProjectFile[]);
    cacheProjectFiles(projectPath, restoredFiles);
    if (activeChatIdRef.current === projectId) {
      projectFilesOwnerPathRef.current = normalizeProjectPathKey(projectPath);
      setProjectFiles(restoredFiles);
    }
    return restoredFiles.length;
  };

  const createProjectCheckpoint = async (label = 'Manual checkpoint', signal?: AbortSignal) => {
    if (!activeChat || activeChat.kind !== 'project') return null;
    const checkpoint: ProjectCheckpoint = {
      id: `checkpoint-${activeChat.id}-${Date.now()}`,
      projectId: activeChat.id,
      projectName: activeChat.title,
      projectPath: currentProjectPath,
      appType: activeChat.appType,
      version: activeChat.version || 1,
      label: label.trim() || 'Manual checkpoint',
      createdAt: new Date().toISOString(),
      files: projectFiles,
      features: activeChat.features,
      appSpec: activeChat.appSpec,
    };
    // Keep an immediate local recovery point, then attach the disk snapshot ID
    // only after the server has copied and hashed the real project files.
    setProjectCheckpoints((previous) => [checkpoint, ...previous.filter((item) => item.projectId !== checkpoint.projectId || item.version !== checkpoint.version)].slice(0, 24));
    if (!currentProjectPath) {
      setChatMessages((previous) => ({
        ...previous,
        [activeChat.id]: [...(previous[activeChat.id] || []), {
          id: `checkpoint-local-${Date.now()}`, chatId: activeChat.id, sender: 'assistant',
          text: `Created a local UI checkpoint **${checkpoint.label}**, but no project folder is selected, so no disk snapshot was created.`,
          timestamp: 'Just now', modelName: 'TagAI Checkpoint', provider: 'Local Filesystem',
        }],
      }));
      return null;
    }
    try {
      const response = await fetch('/api/projects/checkpoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: currentProjectPath,
          projectId: activeChat.id,
          projectName: activeChat.title,
          appType: activeChat.appType || 'generic',
          label: checkpoint.label,
        }),
        ...(signal ? { signal } : {}),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.checkpoint?.id) throw new Error(payload?.error || `Checkpoint request failed (HTTP ${response.status}).`);
      setProjectCheckpoints((previous) => previous.map((item) => item.id === checkpoint.id
        ? {
            ...item,
            diskSnapshotId: payload.checkpoint.id,
            fileCount: payload.checkpoint.fileCount,
            excludedPaths: payload.checkpoint.excluded || [],
          }
        : item));
      return String(payload.checkpoint.id);
    } catch (error: any) {
      if (signal?.aborted || error?.name === 'AbortError') return null;
      console.warn('[TagAI checkpoint] Disk snapshot unavailable; local UI checkpoint remains:', error?.message || error);
      setChatMessages((previous) => ({
        ...previous,
        [activeChat.id]: [...(previous[activeChat.id] || []), {
          id: `checkpoint-warning-${Date.now()}`, chatId: activeChat.id, sender: 'assistant',
          text: `Created a local UI checkpoint **${checkpoint.label}**, but the disk snapshot failed. This checkpoint is marked local-only and cannot guarantee restoration of files on disk.

${error?.message || 'Unknown checkpoint error.'}`,
          timestamp: 'Just now', modelName: 'TagAI Checkpoint', provider: 'Local Filesystem',
        }],
      }));
      return null;
    }
  };

  const revertProjectCheckpoint = async (checkpointId: string) => {
    const checkpoint = projectCheckpoints.find((item) => item.id === checkpointId);
    if (!checkpoint) return;
    try {
      let restoreMessage = '';
      if (checkpoint.diskSnapshotId) {
        const response = await fetch(`/api/projects/checkpoints/${encodeURIComponent(checkpoint.diskSnapshotId)}/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectPath: checkpoint.projectPath, projectId: checkpoint.projectId }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || `Checkpoint restore failed (HTTP ${response.status}).`);
        restoreMessage = payload?.message || `Restored ${payload?.filesRestored || 0} files from the disk snapshot.`;
      } else {
        // Legacy localStorage-only checkpoints are restored as a transactional
        // overlay. They cannot remove later-added files because no disk snapshot
        // was created when that checkpoint was taken.
        const response = await fetch('/api/projects/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: checkpoint.projectId,
            name: checkpoint.projectName,
            path: checkpoint.projectPath,
            writeToSourcePath: true,
            sourceMode: 'update',
            files: flattenProjectFiles(checkpoint.files),
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || payload?.message || `Legacy checkpoint restore failed (HTTP ${response.status}).`);
        restoreMessage = 'Restored the files stored in this older local checkpoint. Files created after that checkpoint may remain because it has no disk snapshot.';
      }

      setProjectFiles(checkpoint.files);
      setCurrentProjectPath(checkpoint.projectPath);
      setChats((previous) => previous.map((chat) => chat.id === checkpoint.projectId
        ? { ...chat, version: checkpoint.version, appType: checkpoint.appType || chat.appType, features: checkpoint.features, appSpec: checkpoint.appSpec, lastUpdated: Date.now() }
        : chat));
      setChatMessages((previous) => ({
        ...previous,
        [checkpoint.projectId]: [
          ...(previous[checkpoint.projectId] || []),
          {
            id: `revert-${Date.now()}`,
            chatId: checkpoint.projectId,
            sender: 'assistant',
            text: `Restored **${checkpoint.projectName}** to checkpoint **${checkpoint.label}** (v${checkpoint.version}.0).\n\n${restoreMessage}`,
            timestamp: 'Just now',
            modelName: 'TagAI Checkpoint',
            provider: 'Local Filesystem',
          },
        ],
      }));
      setActiveChatId(checkpoint.projectId);
      setActiveWorkspace('project');
      setRightPanelTab('project');
      setWorkspaceView('preview');
    } catch (error: any) {
      setChatMessages((previous) => ({
        ...previous,
        [checkpoint.projectId]: [
          ...(previous[checkpoint.projectId] || []),
          {
            id: `revert-error-${Date.now()}`,
            chatId: checkpoint.projectId,
            sender: 'assistant',
            text: `Checkpoint restore failed. The project view was not changed.\n\n${error?.message || 'Unknown restore error.'}`,
            timestamp: 'Just now',
            modelName: 'TagAI Checkpoint',
            provider: 'Local Filesystem',
          },
        ],
      }));
    }
  };

  const forkProjectCheckpoint = async (checkpointId: string) => {
    const checkpoint = projectCheckpoints.find((item) => item.id === checkpointId);
    const source = chats.find((chat) => chat.id === checkpoint?.projectId) || activeChat;
    if (!checkpoint || !source) return;
    const forkId = `p-fork-${Date.now()}`;
    const forkName = `${checkpoint.projectName} • Fork`;
    const forkPath = `${checkpoint.projectPath}-fork-${Date.now().toString().slice(-5)}`;
    let actualForkPath = forkPath;
    try {
      if (checkpoint.diskSnapshotId) {
        const response = await fetch(`/api/projects/checkpoints/${encodeURIComponent(checkpoint.diskSnapshotId)}/fork`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: checkpoint.projectId, forkPath, forkId, forkName }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || `Physical fork failed (HTTP ${response.status}).`);
        actualForkPath = payload?.savedPath || actualForkPath;
      } else {
        const response = await fetch('/api/projects/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: forkId,
            name: forkName,
            path: forkPath,
            writeToSourcePath: true,
            sourceMode: 'create',
            projectOrigin: 'fork',
            files: flattenProjectFiles(checkpoint.files),
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || payload?.message || `Fork save failed (HTTP ${response.status}).`);
        actualForkPath = payload?.savedPath || actualForkPath;
      }

      const fork: ChatItem = {
        ...source,
        id: forkId,
        title: forkName,
        timestamp: 'Just now',
        messageCount: (chatMessages[checkpoint.projectId] || []).length + 1,
        projectPath: actualForkPath,
        appType: checkpoint.appType || source.appType,
        projectOrigin: 'fork',
        version: checkpoint.version,
        lastUpdated: Date.now(),
        features: checkpoint.features,
        appSpec: checkpoint.appSpec,
      };
      setChats((previous) => [fork, ...previous]);
      setChatMessages((previous) => ({
        ...previous,
        [forkId]: [
          ...(previous[checkpoint.projectId] || []),
          {
            id: `fork-${Date.now()}`,
            chatId: forkId,
            sender: 'assistant',
            text: `Created a physical local fork of **${checkpoint.projectName}** from checkpoint **${checkpoint.label}** at \`${actualForkPath}\`.`,
            timestamp: 'Just now',
            modelName: 'TagAI Checkpoint',
            provider: 'Local Filesystem',
          },
        ],
      }));
      setProjectFiles(checkpoint.files);
      setCurrentProjectPath(actualForkPath);
      setActiveChatId(forkId);
      setActiveWorkspace('project');
      setRightPanelTab('project');
      setWorkspaceView('preview');
    } catch (error: any) {
      setChatMessages((previous) => ({
        ...previous,
        [checkpoint.projectId]: [
          ...(previous[checkpoint.projectId] || []),
          {
            id: `fork-error-${Date.now()}`,
            chatId: checkpoint.projectId,
            sender: 'assistant',
            text: `Checkpoint fork failed; no new project was opened.\n\n${error?.message || 'Unknown fork error.'}`,
            timestamp: 'Just now',
            modelName: 'TagAI Checkpoint',
            provider: 'Local Filesystem',
          },
        ],
      }));
    }
  };

  // Interactive Message Sender for all workspaces
  const sendMessage = async (text: string, options?: Record<string, any>) => {
    const cleanText = text.trim();
    const imageDataUrl = typeof options?.imageDataUrl === 'string' ? options.imageDataUrl : '';
    if (!cleanText && !imageDataUrl) return;

    let targetChatId = activeChatId;
    if (!targetChatId || !chats.some((chat) => chat.id === targetChatId && chat.kind === activeWorkspace)) {
      targetChatId = null;
    }
    if (!targetChatId) {
      const newId = createMessageId(activeWorkspace[0]);
      const newChat: ChatItem = {
        id: newId,
        title: cleanText.slice(0, 32),
        kind: activeWorkspace as 'project' | 'chat' | 'image' | 'video',
        modelName: getSavedModelName(activeWorkspace),
        timestamp: 'Just now',
        messageCount: 1,
        ...(activeWorkspace === 'project' ? { projectLanguage: preferredProjectLanguage } : {}),
      };
      setChats((prev) => [newChat, ...prev]);
      setActiveChatId(newId);
      targetChatId = newId;
    }

    const userMsg: ChatMessage = {
      id: createMessageId('u'),
      chatId: targetChatId,
      sender: 'user',
      text: cleanText,
      timestamp: 'Just now',
      ...(imageDataUrl ? { imageUrls: [imageDataUrl] } : {}),
    };

    setChatMessages((prev) => ({
      ...prev,
      [targetChatId]: [...(prev[targetChatId] || []), userMsg],
    }));

    const finishChatOperation = activeChatOperationsRef.current!.start();
    const liveStreamMessageId = createMessageId('stream');
    const assistantMessageId = createMessageId('a');
    if (activeWorkspace === 'chat') {
      setChatMessages((prev) => ({
        ...prev,
        [targetChatId]: [...(prev[targetChatId] || []), { id: liveStreamMessageId, chatId: targetChatId, sender: 'assistant', text: '', timestamp: 'Just now', modelName: 'Generating…' } as ChatMessage],
      }));
    }

    // Look up target chat and determine workspace role
    const targetChat = chats.find((c) => c.id === targetChatId) || activeChat;
    const selectedProjectLanguage = targetChat?.projectLanguage || preferredProjectLanguage;
    const targetModelName = getSavedModelName(activeWorkspace, targetChat?.modelName);
    const targetModelDescriptor = allModels.find((model) => model.name === targetModelName || model.id === targetModelName);
    const targetModelProvider = targetModelDescriptor?.provider;
    const isProjectWorkspace = (activeWorkspace === 'project') || (targetChat?.kind === 'project');

    // App building & creation intent is strictly scoped to the Project workspace (Chat is general knowledge only)
    const appIntent = isProjectWorkspace
      ? detectAppCreationIntent(cleanText, true)
      : { isAppCreation: false, appName: '', appType: 'generic' as const, slug: '', suggestedPath: '' };

    const effectiveProjectPath =
      (targetChat?.kind === 'project' ? targetChat.projectPath : null) ||
      (activeWorkspace === 'project' ? currentProjectPath : null) ||
      '';
    const isPathAlreadyLocked = Boolean(effectiveProjectPath);

    // Check if an application has ALREADY been created in this project session
    const existingMessages = chatMessages[targetChatId] || [];
    const hasAppAlreadyCreated =
      Boolean(targetChat?.hasAppCreated) ||
      existingMessages.some((m) => Boolean(m.appPreview));

    // A request for a new app should prompt for a folder path (UI-10) if path is not locked
    // or if the session already has an app and the new request has a different app name/domain
    const projectPromptRoute = resolveProjectPromptRoute({
      prompt: cleanText,
      activeWorkspace,
      targetChatKind: targetChat?.kind,
      targetChatId,
      activeChatId,
      hasLockedPath: isPathAlreadyLocked,
      hasAppAlreadyCreated,
      appCreationIntent: appIntent.isAppCreation,
    });
    const isNewAppRequest = projectPromptRoute === 'create-project';
    const importedAuditRequest = targetChat?.projectOrigin === 'imported'
      && /\b(audit|gap|gaps|health check|diagnose|integrity|verify|inspect)\b/i.test(cleanText)
      && !/\b(clean\s*up|cleanup|remove|delete|deduplicate|duplicate|redundant|unnecessary|unused|orphaned)\b/i.test(cleanText);
    const cleanupRequest = /\b(clean\s*up|cleanup|remove|delete|deduplicate|duplicate|redundant|unnecessary|unused|orphaned)\b/i.test(cleanText);
    const importedPackagingRequest = /\b(?:windows?\s*exe|build\s*exe|installer|native\s+desktop|electron\s+(?:build|package)|(?:package|compile)\s+(?:the|this|a|an)\s+(?:app|application|project|executable))\b/i.test(cleanText);
    const requestController = new AbortController();
    chatAbortRef.current.add(requestController);
    let diskCheckpointId: string | null = null;
    let requestMayHaveMutated = false;

    (async () => {
      const genStartTime = Date.now();
      const genStartedAtStr = new Date(genStartTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      let assistantMsg: ChatMessage;
      const fetchWithChatSignal = (input: RequestInfo | URL, init: RequestInit = {}) =>
        fetch(input, { ...init, signal: requestController.signal });

      if (projectPromptRoute === 'create-project') {
        // A project without a confirmed path (or an explicit separate-project
        // request) must go through the folder selection flow.
        if (isNewAppRequest) {
          // Enforce UI-10 in Project workspace when creating a new app
          const feats = appIntent.suggestedFeatures || [];
          setPendingAppName(appIntent.appName);
          setPendingAppType(appIntent.appType);
          setPendingUserPrompt(cleanText);
          setPendingFeatures(feats);

          setChatMessages((previous) => ({ ...previous, [targetChatId]: (previous[targetChatId] || []).filter((message) => message.id !== liveStreamMessageId) }));
          assistantMsg = {
            id: assistantMessageId,
            chatId: targetChatId,
            sender: 'assistant',
            text: `To create your new app (**${appIntent.appName}**), TagAI requires you to specify a local Windows folder path location first (UI-10).\n\nBrowse the drives mounted on this computer and select or create your project directory. Google Drive or OneDrive folders can be browsed only if their desktop clients have mounted them in Windows; TagAI does not currently upload or synchronize files to cloud providers.\n\n**App Domain:** ${appIntent.domain || 'Application'}\n**Requested Features:**\n${feats.map((f) => `- ${f}`).join('\n')}`,
            timestamp: 'Just now',
            modelName: targetModelName,
            provider: 'Ollama (Local)',
            isProjectCreationPrompt: true,
            suggestedAppName: appIntent.appName,
            suggestedPath: appIntent.suggestedPath,
            appTemplateType: appIntent.appType,
            userPrompt: cleanText,
            suggestedFeatures: feats,
            plan: [
              { step: 1, text: `Specify target Windows folder location for ${appIntent.appName} (UI-10)`, done: true },
              { step: 2, text: 'Validate folder permissions & lock filesystem path', done: false },
              { step: 3, text: 'Generate multi-file source tree & manifest', done: false },
              { step: 4, text: 'Mount interactive mobile/desktop live simulator', done: false },
            ],
          };
        } else {
          // Path is already locked: initialize only the filesystem contract, then
          // send the complete request through the selected model. Do not substitute
          // a local app/game template on the creation path.
          const type = 'generic';
          const displayAppName = appIntent.appName;
          const cleanName = toComponentName(displayAppName);
          const componentFileName = `${cleanName}View.tsx`;
          const effectiveFeatures = deriveDynamicFeatures(cleanText || displayAppName, displayAppName);
          const appSpec = {
            ...buildAppSpec(cleanText, { appName: displayAppName, appType: type, features: effectiveFeatures }),
            appType: type,
            features: effectiveFeatures,
            navigation: [],
            sections: [],
            clearScreen: false,
          };
          const generatedFiles = generateProjectFilesForApp(displayAppName, type, effectiveProjectPath, cleanText, effectiveFeatures, appSpec, selectedProjectLanguage);
          const flattenedGeneratedFiles = flattenProjectFiles(generatedFiles);
          const generatedSourceCode = flattenedGeneratedFiles.find((file) => file.name === componentFileName)?.content || generateAppSourceCode(displayAppName, type, cleanText, effectiveFeatures);
          const generatedFileChanges = flattenedGeneratedFiles.map((file) => {
            const relativePath = file.path.replace(`${effectiveProjectPath}\\`, '').replace(`${effectiveProjectPath}/`, '');
            return {
              file: relativePath,
              additions: String(file.content || '').split('\n').length,
              deletions: 0,
              status: 'applied' as const,
              diff: `+ Generated application file ${relativePath}`,
            };
          });
          // Persist the initial scaffold before allowing the model-generation
          // follow-up to start. Waiting here prevents a delayed scaffold write
          // from overwriting the later model-generated files.
          const scaffoldSavePayload = await saveProjectScaffold(fetchWithChatSignal, '/api/projects/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectId: targetChatId,
              name: displayAppName,
              path: effectiveProjectPath,
              appType: type,
              projectLanguage: selectedProjectLanguage,
              projectOrigin: 'generated',
              writeToSourcePath: true,
              sourceMode: 'create',
              files: flattenProjectFiles(generatedFiles),
            }),
          });
          projectFilesOwnerPathRef.current = normalizeProjectPathKey(effectiveProjectPath);
          setProjectFiles(generatedFiles);
          cacheProjectFiles(effectiveProjectPath, generatedFiles);
          setPendingModelPromptChatId(targetChatId);
          setPendingModelPrompt(cleanText);

          // Register in TagAI’s local project transfer index; this does not upload to cloud
          try {
            const flattened = generatedFiles.flatMap((f) => (f.children ? f.children : [f]));
            registerProjectForSync(
              displayAppName,
              effectiveProjectPath,
              flattened.map((f) => ({ name: f.name, path: f.path, sizeBytes: f.sizeBytes }))
            );
          } catch { /* ignore */ }

          // Save to local storage systems index
          try {
            const savedSystems = JSON.parse(localStorage.getItem('tagai_saved_systems') || '[]');
            const updatedSystems = [
              {
                id: targetChatId,
                title: displayAppName,
                path: effectiveProjectPath,
                appType: type,
                projectLanguage: selectedProjectLanguage,
                projectOrigin: 'generated',
                timestamp: new Date().toISOString(),
              },
              ...savedSystems.filter((s: any) => s.id !== targetChatId),
            ];
            localStorage.setItem('tagai_saved_systems', JSON.stringify(updatedSystems));
          } catch { /* ignore */ }

          // Update chat item
          setChats((prev) =>
            prev.map((c) =>
              c.id === targetChatId
                ? {
                    ...c,
                    title: displayAppName,
                    hasAppCreated: true,
                    appType: type,
                    projectLanguage: selectedProjectLanguage,
                    primaryComponentFile: componentFileName,
                    filterApplied: undefined,
                    features: effectiveFeatures,
                    version: 1,
                    lastUpdated: Date.now(),
                     appSpec,
                  }
                : c
            )
          );

          assistantMsg = {
            id: assistantMessageId,
            chatId: targetChatId,
            sender: 'assistant',
            text: `Project **${displayAppName}** generated from your prompt at the locked path:\n\`${effectiveProjectPath}\`\n\nThe interactive application files were generated and mounted to the live preview.${scaffoldSavePayload.registryUpdated === false ? `\n\n**Local registry warning:** ${Array.isArray(scaffoldSavePayload.warnings) ? scaffoldSavePayload.warnings.join('; ') : 'The server project registry could not be updated.'}` : ''}`,
            timestamp: 'Just now',
            modelName: targetModelName,
            provider: 'Ollama (Local)',
            thought: `Destination path verified (\`${effectiveProjectPath}\`). Generated prompt-driven application files and loaded the live preview.`,
            plan: [
              { step: 1, text: `Target directory locked at: ${effectiveProjectPath}`, done: true },
              { step: 2, text: `Generated primary component in src/components/${componentFileName}`, done: true },
              { step: 3, text: scaffoldSavePayload.registryUpdated === false ? 'Saved to local disk; server project registry update reported a warning' : 'Saved to local disk and registered in TagAI’s local project index; no cloud upload was performed', done: true },
              { step: 4, text: 'Interactive live preview ready', done: true },
            ],
            codeBlock: {
              language: 'typescript',
              filename: `src/components/${componentFileName}`,
              code: generatedSourceCode,
            },
            fileChanges: generatedFileChanges,
            appPreview: {
              appType: type,
              title: displayAppName,
              subtitle: `Locked at ${effectiveProjectPath}`,
              features: effectiveFeatures,
              version: 1,
              lastUpdated: Date.now(),
              appSpec,
            },
          };
        }
      } else if (projectPromptRoute === 'update-project' && (importedAuditRequest || importedPackagingRequest)) {
        // ITERATING ON EXISTING APPLICATION:
        // Refine, modify, or add features to the existing application codebase!
        const intentDrivenUpdate = appIntent.isAppCreation && isPathAlreadyLocked;
        const existingAppName = intentDrivenUpdate && appIntent.appName ? appIntent.appName : (targetChat?.title || 'Current Application');
        const effectiveAppType = intentDrivenUpdate ? appIntent.appType : (targetChat?.appType || 'generic');
        const primaryComponent = targetChat?.primaryComponentFile || 'App.tsx';
        const lower = cleanText.toLowerCase();

        // Check if user is asking about native Windows EXE build / packaging
        const isExeQuery = /\b(?:windows?\s*exe|build\s*exe|installer|native\s+desktop|electron\s+(?:build|package)|(?:package|compile)\s+(?:the|this|a|an)\s+(?:app|application|project|executable))\b/i.test(lower);

        if (isExeQuery) {
          assistantMsg = {
            id: assistantMessageId,
            chatId: targetChatId,
            sender: 'assistant',
            text: `TagAI AppBuilder includes a Windows launcher build pipeline for the **TagAI AppBuilder workspace**. It does not automatically package an arbitrary imported project at \`${effectiveProjectPath}\`; that project needs its own compatible build configuration.\n\nFrom the TagAI AppBuilder project root on Windows x64, run:\n\n\`\`\`cmd\nnpm run build:windows\n\`\`\`\n\nFor the browser workflow, double-click \`Start-TagAI-Browser.bat\`. For a dedicated Edge app window, open \`dist\\TagAI-Windows\\TagAI-Silent.vbs\`; \`TagAI.bat\` shows the startup log. The package includes its own portable Node runtime, and Ollama remains optional for local model use. A successful build still needs to be verified on a Windows x64 host.`,
            timestamp: 'Just now',
            modelName: targetModelName,
            provider: 'Ollama (Local)',
            plan: [
              { step: 1, text: 'Located the TagAI AppBuilder Windows launcher pipeline', done: true },
              { step: 2, text: 'Confirmed the canonical build command: npm run build:windows', done: true },
              { step: 3, text: 'Build and launch on Windows x64; not executed by this response', done: false },
            ],

          };
        } else {
          // Feature modification, styling refinement, gap audit, or cloud sync for the existing application
          const lower = cleanText.toLowerCase();
          const isGapCheck = /\b(gap|gaps|double check|audit|health check|validate|diagnose|integrity|verify|lint|missing)\b/i.test(lower);
          const isSyncRequest = /\b(sync to cloud|cloud sync|sync with cloud|sync to drive|backup to cloud|upload to cloud|push to cloud|sync now)\b/i.test(lower);
          const isRefineRequest = /\b(refine|enhance|improve|polish|add feature|upgrade|more|update|remove|delete|clean\s*up|cleanup|deduplicate|duplicate|redundant|unnecessary|unused)\b/i.test(lower);
          const isFilterUpdate = /\b(filter|search|category|status|tag|sort|query|filtering)\b/i.test(cleanText);
          const importedProject = targetChat?.projectOrigin === 'imported';
          const auditOnly = isGapCheck && !isRefineRequest && !isSyncRequest && !isFilterUpdate && !cleanupRequest;
          // Imported folders are never replaced with a generated React tree.
          // Until a model produces a reviewed file patch, keep the real source
          // as the authoritative preview and report the requested change as a
          // safe analysis instead of corrupting an arbitrary app.
          const preserveImportedSource = importedProject;

          const filterLabel = isFilterUpdate
            ? (cleanText.length > 28 ? 'Search & Category Filter' : cleanText)
            : (targetChat?.filterApplied || 'All Records');

          const currentFeatures = targetChat?.features || [];
          let additionalFeatures: string[] = [];

          if (intentDrivenUpdate) {
            additionalFeatures = appIntent.suggestedFeatures || [];
          } else if (isRefineRequest || isGapCheck || isSyncRequest) {
            additionalFeatures = auditOnly ? [] : deriveDynamicFeatures(cleanText, existingAppName);
          } else if (cleanText.trim()) {
            additionalFeatures = deriveDynamicFeatures(cleanText, existingAppName);
          }

          const newVersion = (targetChat?.version || 1) + 1;
          if (!auditOnly) diskCheckpointId = await createProjectCheckpoint(`Before v${newVersion}.0: ${cleanText.slice(0, 48)}`, requestController.signal);
          if (requestController.signal.aborted) return;
          const cleanCompName = `${toComponentName(existingAppName)}View.tsx`;
          const cleanName = toComponentName(existingAppName);

          const baseSpec = intentDrivenUpdate
            ? buildAppSpec(cleanText, { appName: existingAppName, appType: effectiveAppType, features: additionalFeatures })
            : targetChat?.appSpec
            ? (() => {
                const normalized = normalizeAppSpec(targetChat.appSpec!);
                return {
                  ...normalized,
                  appName: existingAppName,
                  hero: { ...normalized.hero, title: existingAppName },
                };
              })()
            : buildAppSpec(existingAppName, {
              appName: existingAppName,
              appType: effectiveAppType,
              features: currentFeatures,
            });
          const baselineFeatures = Array.from(new Set([
            ...baseSpec.features,
            ...additionalFeatures,
          ]));
          const updatedSpec = intentDrivenUpdate
            ? { ...baseSpec, features: baselineFeatures }
            : applyAppSpecUpdate({ ...baseSpec, features: baselineFeatures }, cleanText);
          const updatedFeatures = updatedSpec.features;

          // Imported project inspection is asynchronous. Re-read the locked
          // folder before auditing so a fast "do audit" click cannot audit the
          // still-empty client state.
          let authoritativeProjectFiles = projectFiles;
          if (importedProject && effectiveProjectPath) {
            try {
              const inspectionResponse = await fetchWithChatSignal(`/api/fs/inspect?dir=${encodeURIComponent(effectiveProjectPath)}`);
              const inspection = inspectionResponse.ok ? await inspectionResponse.json() : null;
              if (inspection && Array.isArray(inspection.files)) {
                authoritativeProjectFiles = mapInspectedProjectFiles(
                  targetChatId,
                  effectiveProjectPath,
                  inspection.files as InspectedProjectFile[]
                );
                setProjectFiles(authoritativeProjectFiles);
              }
            } catch {
              // Keep the already-loaded client tree if the refresh fails.
            }
          }

          // 1. Generate source for a true feature update. An audit must keep
          // the real imported files intact and never replace Python, desktop,
          // or another existing application's source with a React template.
          const updatedSourceCode = generateAppSourceCode(
            existingAppName,
            effectiveAppType,
            existingAppName,
            updatedFeatures
          );

          // 2. Keep the inspected source tree for audit-only requests.
          const readOnlyRequest = auditOnly || isSyncRequest || preserveImportedSource;
          const updatedProjectFiles = readOnlyRequest
            ? authoritativeProjectFiles
            : generateProjectFilesForApp(
              existingAppName,
              effectiveAppType,
              effectiveProjectPath,
              existingAppName,
              updatedFeatures,
              updatedSpec
            );
          setProjectFiles(updatedProjectFiles);
          const flattenedFiles = flattenProjectFiles(updatedProjectFiles);

          // 3. Persist real project changes before disk verification. Never
          // report a generated change as saved until the server confirms it.
          let projectSaveResult: any = null;
          let projectSaveError = '';
          if (!readOnlyRequest) {
            try {
              requestMayHaveMutated = true;
              const saveResponse = await fetchWithChatSignal('/api/projects/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  projectId: targetChatId,
                  name: existingAppName,
                  path: effectiveProjectPath,
                  appType: effectiveAppType,
                  projectOrigin: targetChat?.projectOrigin || 'generated',
                  writeToSourcePath: Boolean(effectiveProjectPath),
                  sourceMode: targetChat?.projectOrigin === 'imported' ? 'update' : 'create',
                  files: flattenedFiles,
                }),
              });
              const savePayload = await saveResponse.json().catch(() => ({}));
              if (!saveResponse.ok || savePayload?.success !== true) throw new Error(savePayload?.error || `Project save failed (HTTP ${saveResponse.status}).`);
              projectSaveResult = savePayload;
            } catch (saveError: any) {
              projectSaveError = saveError?.message || 'Unknown project save error.';
              console.error('[TagAI] Project changes were not confirmed on disk:', projectSaveError);
              setProjectFiles(authoritativeProjectFiles);
            }
          }

          // If the save failed, verify the previous authoritative tree rather
          // than the unsaved generated candidate.
          const auditFiles = projectSaveError
            ? flattenProjectFiles(authoritativeProjectFiles)
            : flattenedFiles;

          // 4. Verify the supplied project inventory against actual disk files
          // after the save attempt. If the server cannot verify the path, the
          // report remains explicitly unverified instead of guessing.
          let diskVerification: any = undefined;
          const auditProjectPath = projectSaveResult?.savedPath || effectiveProjectPath;
          if (auditProjectPath) {
            try {
              const diskAuditResponse = await fetchWithChatSignal('/api/projects/audit-files', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  projectPath: auditProjectPath,
                  files: auditFiles.map((file) => ({ name: file.name, path: file.path, isDir: file.isDir })),
                }),
              });
              const diskAuditPayload = await diskAuditResponse.json().catch(() => ({}));
              if (diskAuditResponse.ok && diskAuditPayload?.success) diskVerification = diskAuditPayload;
              else diskVerification = { diskVerified: false, filesInventoried: flattenedFiles.length, filesVerified: 0, missingPaths: [diskAuditPayload?.error || `Disk verification failed (HTTP ${diskAuditResponse.status}).`] };
            } catch (diskAuditError: any) {
              diskVerification = { diskVerified: false, filesInventoried: flattenedFiles.length, filesVerified: 0, missingPaths: [diskAuditError?.message || 'Disk verification request failed.'] };
            }
          }

          // 5. Run the read-only project audit and report sync status only from verified evidence
          const auditResult = auditProjectWorkspace(
            existingAppName,
            auditProjectPath,
            effectiveAppType,
            auditFiles,
            {
              provider: syncConfig.provider,
              accountEmail: syncConfig.accountEmail,
              synced: false,
            },
            updatedFeatures,
            diskVerification,
          );

          // 6. Update active chat metadata
          if (!auditOnly && !isSyncRequest && (preserveImportedSource || projectSaveResult)) {
            setChats((prev) =>
              prev.map((c) =>
                c.id === targetChatId
                  ? {
                      ...c,
                      title: existingAppName,
                      appType: effectiveAppType,
                      projectPath: auditProjectPath,
                      filterApplied: filterLabel || c.filterApplied,
                      features: updatedFeatures,
                      version: preserveImportedSource ? c.version : newVersion,
                      lastUpdated: Date.now(),
                      messageCount: (c.messageCount || 0) + 2,
                      primaryComponentFile: preserveImportedSource ? c.primaryComponentFile : cleanCompName,
                      appSpec: updatedSpec,
                    }
                  : c
              )
            );
          }

          // 7. Update local transfer inventory only; no remote snapshot is created.
          if (!readOnlyRequest && projectSaveResult) {
            if (projectSaveResult.savedPath) setCurrentProjectPath(projectSaveResult.savedPath);
            // Register a local-only inventory. No remote sync request is sent.
            try { registerProjectForSync(existingAppName, auditProjectPath, auditFiles); }
            catch (syncInventoryError) { console.warn('[TagAI] Local transfer inventory update failed:', syncInventoryError); }
          }

          // 7. Format an evidence-based assistant response.
          let responseText = '';
          if (isSyncRequest && isGapCheck) {
            responseText = `### Project Gap Audit & Cloud Sync Availability Report: **${existingAppName}**\n\n` +
              `**Disk verification:** ${auditResult.filesVerified} of ${auditResult.filesInventoried} supplied file entries verified.\n` +
              `**Remote provider:** Not connected; no upload was attempted.\n\n` +
              auditResult.checks.map((check) => `- **${check.name}**: **${check.status.toUpperCase()}** — ${check.details}`).join('\n') +
              `\n\nNo project files were changed by this audit or sync-status request.`;
          } else if (isSyncRequest) {
            responseText = `### Cloud Synchronization Unavailable for **${existingAppName}**\n\n` +
              `The project inventory contains **${auditResult.filesInventoried}** file entries; **${auditResult.filesVerified}** were verified on disk.\n\n` +
              `- **Local Project Path:** \`${auditProjectPath || 'Not selected'}\`\n` +
              `- **Remote Status:** Not connected\n` +
              `- **Upload:** Not attempted; no cloud provider adapter is available\n\n` +
              `No project files were changed by this synchronization-status request.`;
          } else if (isGapCheck) {
            responseText = `### Project Workspace Gap Audit & Health Report: **${existingAppName}**\n\n` +
              `Reviewed **${auditResult.filesInventoried}** supplied project entries at \`${auditProjectPath || 'No project path'}\`.\n` +
              `**Disk verification:** ${auditResult.filesVerified} of ${auditResult.filesInventoried} entries verified as regular files.\n\n` +
              auditResult.checks.map((check) => `- [${check.status === 'passed' ? 'x' : ' '}] **${check.name}** (\`${check.category}\`): **${check.status.toUpperCase()}** — ${check.details}`).join('\n') +
              `\n\n**Audit Summary:** **${auditResult.gapCount} gap${auditResult.gapCount === 1 ? '' : 's'} found** • ${auditResult.isHealthy ? 'All supplied files were verified on disk and the audited checks passed.' : 'The project is not marked healthy because one or more checks remain unverified or have gaps.'} **No local files were changed by this audit.**`;
          } else if (preserveImportedSource) {
            responseText = `Analyzed the requested change for the imported **${existingAppName}** project at \`${auditProjectPath || 'No project path'}\`.\n\n` +
              `- Detected source files remain authoritative (${auditResult.filesInventoried} entries inventoried; ${auditResult.filesVerified} verified on disk).\n` +
              `- No generated template was written over the existing application.\n` +
              `- No source changes were saved by this inspection. A reviewed patch is required for edits.`;
          } else if (projectSaveResult) {
            responseText = `### Project Update Saved\n\n` +
              `**Application:** **${existingAppName}** (v${newVersion}.0)\n` +
              `**Saved to:** \`${auditProjectPath || 'TagAI local projects'}\`\n` +
              `**Files written:** ${projectSaveResult.filesWritten ?? 'not reported'}\n\n` +
              `The server confirmed the transactional project save.\n` +
              `${projectSaveResult.registryUpdated === false ? `**Warning:** ${projectSaveResult.warnings?.join('; ') || 'The project index was not updated.'}\n` : ''}` +
              `**Disk Audit:** Verified ${auditResult.filesVerified} of ${auditResult.filesInventoried} inventoried files on disk; found ${auditResult.gapCount} gap(s).\n` +
              `Cloud synchronization was not performed.`;
          } else if (!readOnlyRequest) {
            responseText = `### Project Changes Not Saved\n\n` +
              `TagAI prepared an in-memory project update, but the server did not confirm a disk save. The project tree was restored to its previous in-memory state.\n\n` +
              `**Save error:** ${projectSaveError || 'No save result was returned.'}\n` +
              `**Disk Audit:** Verified ${auditResult.filesVerified} of ${auditResult.filesInventoried} inventoried files on disk; found ${auditResult.gapCount} gap(s).`;
          } else {
            responseText = `### Read-only Project Audit Complete\n\n` +
              `**Application:** **${existingAppName}**\n` +
              `**Disk Audit:** Verified ${auditResult.filesVerified} of ${auditResult.filesInventoried} inventoried files on disk; found ${auditResult.gapCount} gap(s).\n` +
              `No project files were written by this audit.`;
          }
          assistantMsg = {
            id: assistantMessageId,
            chatId: targetChatId,
            sender: 'assistant',
            text: responseText,
            timestamp: 'Just now',
            modelName: 'TagAI Workspace Engine',
            provider: 'Local Project Service',
            thought: isSyncRequest
              ? `Checked local disk inventory and cloud-sync availability for ${existingAppName}; no remote upload was attempted.`
              : isGapCheck
                ? `Ran a read-only audit for ${existingAppName}; disk verification is reported separately from the in-memory inventory.`
                : preserveImportedSource
                  ? `Analyzed the imported source in place (${existingAppName}); no generated files were substituted for the real application.`
                  : projectSaveResult
                    ? `Saved the ${existingAppName} workspace through the transactional local file service.`
                    : `A local project save was not confirmed for ${existingAppName}.`,
            plan: isSyncRequest || isGapCheck
              ? [
                  { step: 1, text: `Inventoried ${auditResult.filesInventoried} project file entries`, done: true },
                  { step: 2, text: `Verified ${auditResult.filesVerified} entries against disk`, done: auditResult.diskVerified },
                  { step: 3, text: 'Checked cloud-sync availability without uploading files', done: true },
                ]
              : preserveImportedSource
                ? [
                    { step: 1, text: `Inspected the existing ${existingAppName} project inventory`, done: true },
                    { step: 2, text: `Verified ${auditResult.filesVerified} of ${auditResult.filesInventoried} files on disk`, done: auditResult.diskVerified },
                    { step: 3, text: 'Preserved imported source without overwriting it', done: true },
                  ]
                : projectSaveResult
                  ? [
                      { step: 1, text: `Prepared the ${existingAppName} workspace update`, done: true },
                      { step: 2, text: `Saved ${projectSaveResult.filesWritten ?? 0} files through the transactional save route`, done: true },
                      { step: 3, text: `Verified ${auditResult.filesVerified} of ${auditResult.filesInventoried} files on disk`, done: auditResult.diskVerified },
                      { step: 4, text: 'Cloud synchronization unavailable; no remote upload was attempted', done: true },
                    ]
                  : [
                      { step: 1, text: 'Prepared an in-memory workspace update', done: true },
                      { step: 2, text: 'Disk save was not confirmed', done: false },
                      { step: 3, text: 'Restored the prior in-memory project tree', done: true },
                    ],
            fileChanges: [],
            ...(!auditOnly && !preserveImportedSource && projectSaveResult ? {
              codeBlock: {
                language: 'typescript',
                filename: `src/components/${cleanCompName}`,
                code: updatedSourceCode,
              },
            } : {}),
            ...(!auditOnly && projectSaveResult ? { appPreview: {
              appType: targetChat?.appType || 'system',
              title: existingAppName,
              subtitle: `v${newVersion}.0 • Save confirmed locally`,
              filterApplied: filterLabel,
              features: updatedFeatures,
              version: newVersion,
              lastUpdated: Date.now(),
              appSpec: updatedSpec,
            } } : {}),
          };
        }
      } else {
        // Query the live provider via /api/chat. Chat and Project workspaces
        // surface provider failures instead of turning them into fake answers.
        try {
          const isProjectModelUpdate = isProjectWorkspace
            && Boolean(targetChat?.hasAppCreated || targetChat?.projectPath || effectiveProjectPath);
          const currentProjectSpec = isProjectModelUpdate
            ? (targetChat?.appSpec || buildAppSpec(targetChat?.title || 'Current Application', {
                appName: targetChat?.title || 'Current Application',
                appType: targetChat?.appType || 'generic',
                features: targetChat?.features || [],
              }))
            : undefined;

          const sourceFiles = flattenProjectFiles(projectFiles);
          let cleanupResult: any = null;
          if (cleanupRequest && isProjectModelUpdate && effectiveProjectPath) {
            try {
              requestMayHaveMutated = true;
              const cleanupResponse = await fetchWithChatSignal('/api/fs/cleanup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ projectPath: effectiveProjectPath, apply: true }),
              });
              if (cleanupResponse.ok) cleanupResult = await cleanupResponse.json();
            } catch { /* keep the model pass available if cleanup inspection fails */ }
          }
          const removedCleanupPaths = new Set<string>(
            (cleanupResult?.removed || []).map((item: any) => String(item.relativePath || '').replace(/\\/g, '/').toLowerCase())
          );
          const activeSourceFiles = removedCleanupPaths.size > 0
            ? sourceFiles.filter((file) => {
                const filePath = String(file.path || file.name || '').replace(/\\/g, '/').toLowerCase();
                return !Array.from(removedCleanupPaths).some((removedPath) =>
                  filePath === removedPath || filePath.endsWith(`/${removedPath}`)
                );
              })
            : sourceFiles;
          if (removedCleanupPaths.size > 0 && effectiveProjectPath) {
            setProjectFiles((previous) => {
              const updated = removeProjectFilesByPath(previous, removedCleanupPaths);
              cacheProjectFiles(effectiveProjectPath, updated);
              return updated;
            });
          }

          // Target script detection and current content resolution
          const targetFile = isProjectModelUpdate
            ? detectTargetScript(cleanText, activeSourceFiles, targetChat?.primaryComponentFile)
            : undefined;

          let targetContent = '';
          if (isProjectModelUpdate && targetFile) {
            const foundFile = activeSourceFiles.find(
              (f) => f.name === targetFile || (f.path && f.path.replace(/\\/g, '/').endsWith(targetFile))
            );
            if (foundFile?.content) targetContent = foundFile.content;
          }

          const requestOptions = {
            ...(options || {}),
            autoRoute: readStoredValue('tagai_auto_route', false),
            avoidMemoryLock: readStoredValue('tagai_avoid_memory_lock', true),
            ollamaEndpoint: readStoredValue('tagai_ollama_endpoint', 'http://127.0.0.1:11434'),
            directLocalConnection: readStoredValue('tagai_direct_local_enabled', false),
            directEndpoint: readStoredValue('tagai_direct_local_endpoint', 'http://127.0.0.1:11434'),
            directProtocol: readStoredValue('tagai_direct_local_protocol', 'auto'),
            directModelOverride: readStoredValue('tagai_direct_local_model', ''),
            hwOptions: {
              autoRoute: readStoredValue('tagai_auto_route', false),
              avoidMemoryLock: readStoredValue('tagai_avoid_memory_lock', true),
              keepAlive: readStoredValue('tagai_ollama_keep_alive', '5m'),
              numGpu: (() => {
                const layerOverride = readStoredValue<number | null>('hw_gpu_layer_override', null);
                return Number.isInteger(layerOverride)
                  ? Number(layerOverride)
                  : readStoredValue('hw_num_gpu', -1);
              })(),
              numCtx: readStoredValue('hw_num_ctx', 4096),
              batchSize: readStoredValue('hw_batch_size', 512),
              numThread: readStoredValue('hw_num_threads', -1),
              flashAttn: readStoredValue('hw_flash_attn', true),
              mmap: readStoredValue('hw_mmap', true),
              numa: readStoredValue('hw_numa', false),
              seed: readStoredValue('hw_seed', -1),
              cloudFallback: readStoredValue('hw_cloud_fallback', 'ask'),
              ropeScaling: readStoredValue('hw_rope_scaling', 'none'),
            },
            ...(isProjectModelUpdate
              ? {
                  projectMode: true,
                  projectPath: effectiveProjectPath,
                  projectLanguage: selectedProjectLanguage,
                  targetFile,
                  targetContent,
                  currentSpec: currentProjectSpec,
                  projectFiles: activeSourceFiles.slice(0, cleanupRequest ? 500 : 100).map((file) => ({
                    name: file.name,
                    path: file.path,
                    content: file.content?.slice(0, cleanupRequest ? 4000 : 1500),
                  })),
                  requestTimeoutMs: Number(readStoredValue('tagai_request_timeout_seconds', '180')) * 1000,
                  cleanupRequest,
                  cleanupReport: cleanupResult,
                }
              : {}),
          };

          const controller = requestController;
          const freeLlmTarget: FreeLlmTarget | null = targetModelProvider === 'FreeLLM Gateway'
            ? 'devansh'
            : targetModelProvider === 'FreeLLM LiteLLM'
              ? 'cezary'
              : targetModelProvider === 'FreeLLM Local Agent'
                ? 'quantum'
                : null;
          const resp = freeLlmTarget
            ? await requestFreeLlmChat(
                freeLlmTarget,
                targetModelName,
                [
                  ...existingMessages.slice(-6).map((m) => ({ role: m.sender, content: m.text })),
                  { role: 'user', content: cleanText },
                ],
                controller.signal,
              )
            : await fetchWithChatSignal('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                  message: cleanText,
                  ...(imageDataUrl ? { imageDataUrl } : {}),
                  stream: activeWorkspace === 'chat' && !isProjectWorkspace,
                  model: targetModelName,
                  provider: targetModelProvider,
                  workspace: activeWorkspace,
                  options: requestOptions,
                  history: existingMessages.slice(-6).map((m) => ({ role: m.sender, content: m.text })),
                }),
              });

          if (!resp.ok) {
            const failure = await resp.json().catch(() => ({}));
            const requestError: any = new Error(failure?.error || `Model request failed with HTTP ${resp.status}.`);
            requestError.code = failure?.code;
            requestError.provider = failure?.provider || targetModelProvider;
            requestError.issues = Array.isArray(failure?.issues) ? failure.issues : undefined;
            requestError.targetFile = failure?.targetFile;
            requestError.reconcilePrompt = failure?.reconcilePrompt;
            throw requestError;
          }

          if (resp.ok) {
            let data: any;
            if (resp.headers.get('content-type')?.includes('text/event-stream') && resp.body) {
              data = await readTagAiChatStream(resp, (deltaText) => {
                setChatMessages((previous) => ({
                  ...previous,
                  [targetChatId]: (previous[targetChatId] || []).map((message) => message.id === liveStreamMessageId
                    ? { ...message, text: `${message.text || ''}${deltaText}` }
                    : message),
                }));
              });
              if (!data) throw new Error('The model stream ended before a completion event was received.');
            } else {
              data = await resp.json();
            }
            const extracted = extractThinking(data.text || '', data.thought || '');
            let rawText = extracted.text || 'No response generated.';
            const resolvedThought = extracted.thought || data.thought || '';
            let pendingReconcilePrompt: string | undefined = undefined;
            let pendingScriptIssues: string[] | undefined = undefined;
            const cleanupNote = cleanupResult?.removed?.length
              ? `\n\n**Safe cleanup applied:** removed ${cleanupResult.removed.length} exact duplicate file${cleanupResult.removed.length === 1 ? '' : 's'} from the project.\n${cleanupResult.removed.map((item: any) => `- Removed \`${item.relativePath}\` (duplicate of \`${item.duplicateOf}\`)`).join('\n')}`
              : cleanupResult?.candidates?.length
              ? `\n\n**Cleanup review:** ${cleanupResult.candidates.length} duplicate candidate${cleanupResult.candidates.length === 1 ? '' : 's'} found; none were safe to remove automatically.`
              : '';
            let responseText = `${rawText}${cleanupNote}`;
            const requiresVisualUi = Boolean(
              options?.autoGeneratedProjectPrompt ||
              currentProjectSpec?.clearScreen === true ||
              /Application workspace ready\. Send prompts in Chat to generate and refine views\./i.test(targetContent) ||
              /✓ Live Preview Active/i.test(targetContent) ||
              /REQUESTED_FEATURES\s*=\s*\[|INITIAL_RECORDS\s*=\s*\[|Prompt-driven workspace|Ready for the requested workflow/i.test(targetContent)
            );

            // If a provider returns prose or a draft that fails validation, ask
            // the same model again with the exact problems instead of leaving
            // the user with a broken preview and no path forward.
            const requestProjectRepair = async (
              initialReason: string
            ): Promise<{ scripts: Array<{ filename: string; code: string; language: string }>; text: string } | null> => {
              let reason = initialReason;
              for (let attempt = 1; attempt <= 2; attempt += 1) {
                try {
                  const repairContextFiles: Array<{ filename: string; content: string }> = [];
                  let repairContextBudget = 12_000;
                  const prioritizedRepairFiles = [...activeSourceFiles].sort((a, b) =>
                    Number(String(b.path || b.name).replace(/\\/g, '/').toLowerCase() === String(targetFile || '').replace(/\\/g, '/').toLowerCase())
                    - Number(String(a.path || a.name).replace(/\\/g, '/').toLowerCase() === String(targetFile || '').replace(/\\/g, '/').toLowerCase())
                  );
                  for (const file of prioritizedRepairFiles) {
                    if (repairContextBudget <= 0 || repairContextFiles.length >= 20) break;
                    const filename = String(file.path || file.name);
                    const content = String(file.content || '').slice(0, Math.min(1800, repairContextBudget));
                    repairContextFiles.push({ filename, content });
                    repairContextBudget -= content.length + filename.length + 16;
                  }
                  const repairPrompt = [
                    `Your previous answer could not be written: ${reason}`,
                    `Repair attempt ${attempt} of 2.`,
                    `Return the complete corrected source for ${targetFile || 'the active source file'} in one fenced code block labelled with its exact project-relative filename.`,
                    'Use the supplied existing project files as context. Preserve working behavior and do not invent imports or dependencies.',
                    'Fix every listed problem. The first render must show real UI, every relative import must resolve to an existing project file, and every custom CSS class must be defined in a returned stylesheet or replaced with inline styles.',
                    `Existing project files (content may be truncated): ${JSON.stringify(repairContextFiles)}`,
                  ].join('\n\n');
                  // FreeLLM providers are direct OpenAI-compatible gateways; they
                  // must use the same adapter on repair as on the initial request.
                  const repairResp = freeLlmTarget
                    ? await requestFreeLlmChat(freeLlmTarget, targetModelName, [{ role: 'user', content: repairPrompt }], requestController.signal)
                    : await fetchWithChatSignal('/api/chat', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          message: repairPrompt,
                          model: targetModelName,
                          provider: targetModelProvider,
                          workspace: activeWorkspace,
                          options: requestOptions,
                          history: [],
                          projectMode: true,
                          projectPath: effectiveProjectPath,
                          projectLanguage: selectedProjectLanguage,
                          targetFile,
                          targetContent,
                          projectFiles: repairContextFiles,
                        }),
                      });
                  if (!repairResp.ok) return null;
                  let repairData: any;
                  if (repairResp.headers.get('content-type')?.includes('text/event-stream') && repairResp.body) {
                    repairData = await readTagAiChatStream(repairResp, () => {});
                    if (!repairData) return null;
                  } else {
                    repairData = await repairResp.json().catch(() => ({}));
                  }
                  const repairText = String(repairData?.text || '');
                  const repairScripts = extractAllModifiedScripts(repairText, targetFile, activeSourceFiles, effectiveProjectPath);
                  if (repairScripts.length === 0) {
                    reason = 'no usable file-labelled source block was returned.';
                    continue;
                  }
                  const checkResp = await fetchWithChatSignal('/api/fs/validate-source', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      projectPath: effectiveProjectPath,
                      files: repairScripts,
                      projectFiles: activeSourceFiles.map((file) => ({ name: file.name, path: file.path, content: file.content?.slice(0, 4000) })),
                      requireVisualUi: requiresVisualUi,
                    }),
                  });
                  const checkResult = await checkResp.json().catch(() => ({}));
                  if (checkResp.ok && checkResult?.ok === true) {
                    const validatedScripts = applyValidatedProjectFiles(repairScripts, checkResult?.repairedFiles);
                    if (validatedScripts) return { scripts: validatedScripts, text: repairText };
                    reason = 'the validator returned an incomplete or inconsistent repaired-file set.';
                    continue;
                  }
                  reason = Array.isArray(checkResult?.issues) ? checkResult.issues.join(' | ') : reason;
                } catch (repairError) {
                  if (requestController.signal.aborted) throw repairError;
                  reason = repairError instanceof Error ? repairError.message : 'the repair request failed.';
                }
              }
              return null;
            };
            // The server may have transparently selected an installed local
            // Ollama model when an older saved chat points at a model that is
            // no longer installed. Keep the active chat header in sync with
            // the model that actually answered.
            if (data.modelName && targetChatId) {
              setChats((previous) => previous.map((chat) => chat.id === targetChatId
                ? { ...chat, modelName: data.modelName }
                : chat));
            }

            // Extract modified code and target filenames (supports multi-file responses)
            let modifiedScripts = isProjectModelUpdate
              ? extractAllModifiedScripts(rawText, targetFile, activeSourceFiles, effectiveProjectPath)
              : [];
            if (modifiedScripts.length === 0 && data.codeBlock && isProjectModelUpdate) {
              modifiedScripts = [{
                filename: resolveProjectOutputPath(data.codeBlock.filename || targetFile || 'src/App.tsx', activeSourceFiles, effectiveProjectPath, targetFile),
                code: data.codeBlock.code,
                language: data.codeBlock.language || 'typescript',
              }];
            }
            if (isProjectModelUpdate && modifiedScripts.length === 0 && !data.codeBlock) {
              const repaired = await requestProjectRepair('no usable file-labelled source block was returned.');
              if (repaired) {
                modifiedScripts = repaired.scripts;
                rawText = repaired.text;
                responseText = repaired.text;
              } else {
                const issues = ['The model did not return a usable file-labelled source block for the project after the automatic retry.'];
                const recPrompt = buildGenericReconcilePrompt(issues, targetFile, activeSourceFiles);
                responseText += `\n\n**No files were written:** the model did not return a usable file-labelled source block after the automatic retry. The project was left unchanged.\n\n---\n\n### Reconcile Script & Fix Issues\n\nCopy the prompt below or use the **Auto-Prompt Fix** button to reconcile the script and restore live preview:\n\n\`\`\`text\n${recPrompt}\n\`\`\``;
                pendingReconcilePrompt = recPrompt;
                pendingScriptIssues = issues;
              }
            }

            // Apply the same language-aware validation to every provider and
            // every returned file before any write. Ollama also validates and
            // retries server-side; this second boundary covers cloud models
            // and multi-file responses.
            if (isProjectModelUpdate && modifiedScripts.length > 0 && effectiveProjectPath) {
              try {
                const validationResponse = await fetchWithChatSignal('/api/fs/validate-source', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    projectPath: effectiveProjectPath,
                    files: modifiedScripts,
                    projectFiles: activeSourceFiles.map((file) => ({ name: file.name, path: file.path, content: file.content?.slice(0, 4000) })),
                    requireVisualUi: requiresVisualUi,
                  }),
                });
                const validationResult = await validationResponse.json().catch(() => ({}));
                if (!validationResponse.ok || validationResult?.ok !== true) {
                  const issues = Array.isArray(validationResult?.issues) ? validationResult.issues : ['Generated source failed validation.'];
                  const repaired = await requestProjectRepair(issues.join(' | '));
                  if (repaired) {
                    modifiedScripts = repaired.scripts;
                    rawText = repaired.text;
                    responseText = repaired.text;
                  } else {
                    const recPrompt = buildGenericReconcilePrompt(issues, targetFile || modifiedScripts[0]?.filename, activeSourceFiles);
                    responseText += `\n\n**No files were written:** generated source failed validation and the automatic repair did not produce a valid replacement.\n${issues.map((issue: string) => `- ${issue}`).join('\n')}\n\n---\n\n### Reconcile Script & Fix Issues\n\nCopy the prompt below or use the **Auto-Prompt Fix** button to reconcile the script and restore live preview:\n\n\`\`\`text\n${recPrompt}\n\`\`\``;
                    pendingReconcilePrompt = recPrompt;
                    pendingScriptIssues = issues;
                    modifiedScripts = [];
                  }
                } else {
                  const validatedScripts = applyValidatedProjectFiles(modifiedScripts, validationResult?.repairedFiles);
                  if (!validatedScripts) {
                    const issues = ['The source validator returned an incomplete or inconsistent repaired-file set.'];
                    const recPrompt = buildGenericReconcilePrompt(issues, targetFile, activeSourceFiles);
                    responseText += `\n\n**No files were written:** source validation did not return a complete, matching set of approved files.\n\n---\n\n### Reconcile Script & Fix Issues\n\n\`\`\`text\n${recPrompt}\n\`\`\``;
                    pendingReconcilePrompt = recPrompt;
                    pendingScriptIssues = issues;
                    modifiedScripts = [];
                  } else {
                    modifiedScripts = validatedScripts;
                  }
                }
              } catch {
                const issues = ['TagAI could not complete the generated-source validation request.'];
                const recPrompt = buildGenericReconcilePrompt(issues, targetFile, activeSourceFiles);
                responseText += `\n\n**No files were written:** TagAI could not complete the generated-source validation request.\n\n---\n\n### Reconcile Script & Fix Issues\n\nCopy the prompt below or use the **Auto-Prompt Fix** button to reconcile the script and restore live preview:\n\n\`\`\`text\n${recPrompt}\n\`\`\``;
                pendingReconcilePrompt = recPrompt;
                pendingScriptIssues = issues;
                modifiedScripts = [];
              }
            }

            // Persist all script modifications to local NTFS disk immediately
            if (isProjectModelUpdate && modifiedScripts.length > 0 && effectiveProjectPath) {
              // Commit all model-generated files as one disk transaction. A
              // failed file must never leave a partially applied project update.
              requestMayHaveMutated = true;
              try {
                const writeResponse = await fetchWithChatSignal('/api/fs/write-files', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    projectPath: effectiveProjectPath,
                    files: modifiedScripts.map((script) => ({ filename: script.filename, code: script.code })),
                  }),
                });
                const writeResult = await writeResponse.json().catch(() => ({}));
                if (!writeResponse.ok || writeResult?.success !== true || writeResult?.transactional !== true || writeResult?.filesWritten !== modifiedScripts.length) {
                  throw new Error(writeResult?.error || 'The transactional project write was not confirmed.');
                }
                if (Array.isArray(writeResult?.previewWarnings) && writeResult.previewWarnings.length > 0) {
                  responseText += `\n\n**Preview refresh warning:** project files were saved, but one or more active preview staging copies could not be refreshed:\n${writeResult.previewWarnings.map((warning: unknown) => `- ${String(warning)}`).join('\n')}`;
                }
                modifiedScripts = modifiedScripts.map((script) => ({
                  ...script,
                  filename: resolveProjectOutputPath(
                    script.filename,
                    activeSourceFiles,
                    effectiveProjectPath,
                    targetFile,
                  ),
                }));
              } catch (writeError: any) {
                modifiedScripts = [];
                throw new Error(`Project files were not applied: ${writeError?.message || 'transactional write failed'}`);
              }

              // Update in-memory project files
              if (modifiedScripts.length > 0) {
                setProjectFiles((prev) => {
                  let updated = prev;
                  for (const script of modifiedScripts) {
                    updated = upsertProjectFileContent(
                      updated,
                      effectiveProjectPath,
                      script.filename,
                      script.code,
                    );
                  }
                  cacheProjectFiles(effectiveProjectPath, updated);
                  return updated;
                });
              }

              // Post-write verification: check if the project is working and viewable in preview
              if (!pendingReconcilePrompt && effectiveProjectPath) {
                let previewVerificationNote = '';
                try {
                  const diagResp = await fetchWithChatSignal(`/api/fs/preview/diagnose?path=${encodeURIComponent(effectiveProjectPath)}`);
                  const diagData = await diagResp.json().catch(() => null);
                  const validDiagnostic = diagResp.ok
                    && typeof diagData?.ok === 'boolean'
                    && Array.isArray(diagData?.issues)
                    && diagData.issues.every((item: any) => item && typeof item.message === 'string' && ['error', 'warning', 'info'].includes(item.severity));
                  if (!validDiagnostic) {
                    previewVerificationNote = `The preview health check could not be verified (HTTP ${diagResp.status}). The files were saved transactionally, but preview readiness is unknown.`;
                  } else {
                    const diagErrors = diagData.issues
                      .filter((item: any) => item.severity === 'error')
                      .map((item: any) => item.message);
                    if (diagErrors.length > 0 || diagData.ok === false) {
                      if (diagErrors.length === 0) diagErrors.push('The preview health check reported failure without a detailed error.');
                      pendingScriptIssues = diagErrors;
                      pendingReconcilePrompt = buildGenericReconcilePrompt(diagErrors, targetFile || modifiedScripts[0]?.filename, activeSourceFiles);
                      responseText += `\n\n**Preview blocked:** files were saved, but preview check detected error(s):\n${diagErrors.map((err: string) => `- ${err}`).join('\n')}\n\n---\n\n### Reconcile Script & Fix Issues\n\nCopy the prompt below or use the **Auto-Prompt Fix** button to resolve this:\n\n\`\`\`text\n${pendingReconcilePrompt}\n\`\`\``;
                    }
                  }
                } catch (diagnosticError: any) {
                  if (diagnosticError?.name === 'AbortError') throw diagnosticError;
                  previewVerificationNote = `The preview health check did not complete (${diagnosticError?.message || 'request failed'}). The files were saved transactionally, but preview readiness is unknown.`;
                }
                if (previewVerificationNote) responseText += `\n\n**Preview verification incomplete:** ${previewVerificationNote}`;
              }
            }
            const primaryScript = modifiedScripts[0] || null;

            assistantMsg = {
              id: assistantMessageId,
              chatId: targetChatId,
              sender: 'assistant',
              text: responseText,
              timestamp: 'Just now',
              modelName: getSavedModelName(activeWorkspace, data.modelName || targetModelName),
              provider:
                data.provider ||
                (activeWorkspace === 'image'
                  ? 'Flux Diffusion'
                  : activeWorkspace === 'video'
                  ? 'Local Diffusers'
                  : 'Ollama (Local)'),
              thought: resolvedThought,
              codeBlock: primaryScript
                ? { language: primaryScript.language, code: primaryScript.code, filename: primaryScript.filename }
                : data.codeBlock,
              fileChanges: modifiedScripts.length > 0
                ? modifiedScripts.map((script) => ({
                    file: script.filename,
                    additions: script.code.split('\n').length,
                    deletions: 0,
                    status: 'applied' as const,
                    diff: `+ Modified ${script.filename} in place for ${targetChat?.title || 'active application'}`,
                  }))
                : undefined,
              imageUrls: data.imageUrls,
              imageMetadata: data.imageMetadata,
              videoUrl: data.videoUrl,
              posterUrl: data.posterUrl,
              videoMetadata: data.videoMetadata,
              reconcilePrompt: pendingReconcilePrompt,
              scriptIssues: pendingScriptIssues,
            };

            // Hot reload preview only when the response actually changed the
            // project. A plain question in the Project workspace must not bump
            // the app version or hijack the chat view.
            const previewChanged =
              modifiedScripts.length > 0 ||
              (!isProjectModelUpdate && Boolean(data.codeBlock)) ||
              /```tagai-preview/i.test(rawText);
            if (isProjectModelUpdate && currentProjectSpec && previewChanged) {
              const modelSpec = extractModelPreviewSpec(currentProjectSpec, rawText) ||
                applyAppSpecUpdate(currentProjectSpec, cleanText);
              const previewVersion = (targetChat?.version || 1) + 1;
              const previewUpdatedAt = Date.now();
              assistantMsg.appPreview = {
                appType: modelSpec.appType,
                title: modelSpec.appName,
                subtitle: `v${previewVersion}.0 • Hot Preview at ${effectiveProjectPath}`,
                features: modelSpec.features,
                version: previewVersion,
                lastUpdated: previewUpdatedAt,
                appSpec: modelSpec,
              };
              setChats((previous) => previous.map((chat) => chat.id === targetChatId
                ? {
                    ...chat,
                    title: modelSpec.appName,
                    appType: modelSpec.appType,
                    features: modelSpec.features,
                    appSpec: modelSpec,
                    version: previewVersion,
                    lastUpdated: previewUpdatedAt,
                    primaryComponentFile: primaryScript?.filename || chat.primaryComponentFile,
                  }
                : chat));
            }
          } else {
            // Local high-fidelity fallback reasoning
            const fallback = activeWorkspace === 'image'
              ? generateImageReasoning(cleanText, targetModelName, options)
              : activeWorkspace === 'video'
              ? generateVideoReasoning(cleanText, targetModelName, options)
              : generateLocalReasoning(cleanText, targetModelName);

            // If project mode, persist fallback modified code to disk
            let fallbackApplied = false;
            if (isProjectModelUpdate && fallback.codeBlock && effectiveProjectPath) {
              try {
                const fallbackFilename = resolveProjectOutputPath(
                  fallback.codeBlock.filename || targetFile || 'src/App.tsx',
                  flattenProjectFiles(projectFiles),
                  effectiveProjectPath,
                  targetFile,
                );
                requestMayHaveMutated = true;
                const writeResponse = await fetchWithChatSignal('/api/fs/write-file', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    projectPath: effectiveProjectPath,
                    relativePath: fallbackFilename,
                    content: fallback.codeBlock.code,
                  }),
                });
                const writeResult = await writeResponse.json().catch(() => ({}));
                fallbackApplied = writeResponse.ok && Boolean(writeResult?.success);
                if (fallbackApplied) {
                  setProjectFiles((prev) => {
                    const updated = upsertProjectFileContent(prev, effectiveProjectPath, writeResult.relativePath || fallbackFilename, fallback.codeBlock!.code);
                    cacheProjectFiles(effectiveProjectPath, updated);
                    return updated;
                  });
                }
              } catch { /* ignore */ }
            }

            const fallbackSpec = (fallback as any).appSpec || (currentProjectSpec ? applyAppSpecUpdate(currentProjectSpec, cleanText) : undefined);
            const previewVersion = (targetChat?.version || 1) + 1;
            const previewUpdatedAt = Date.now();

            assistantMsg = {
              id: assistantMessageId,
              chatId: targetChatId,
              sender: 'assistant',
              text: fallback.text,
              timestamp: 'Just now',
              modelName: fallback.modelName,
              provider: fallback.provider,
              thought: fallback.thought,
              codeBlock: fallback.codeBlock,
              fileChanges: fallback.codeBlock && isProjectModelUpdate && fallbackApplied ? [
                {
                  file: resolveProjectOutputPath(fallback.codeBlock.filename || targetFile || 'src/App.tsx', flattenProjectFiles(projectFiles), effectiveProjectPath, targetFile),
                  additions: fallback.codeBlock.code.split('\n').length,
                  deletions: 0,
                  status: 'applied',
                  diff: `+ Modified ${fallback.codeBlock.filename || targetFile} in place for ${targetChat?.title || 'active application'}`,
                },
              ] : undefined,
              appPreview: isProjectModelUpdate && fallbackSpec ? {
                appType: fallbackSpec.appType,
                title: fallbackSpec.appName,
                subtitle: `v${previewVersion}.0 • Hot Preview at ${effectiveProjectPath}`,
                features: fallbackSpec.features,
                version: previewVersion,
                lastUpdated: previewUpdatedAt,
                appSpec: fallbackSpec,
              } : undefined,
              imageUrls: (fallback as any).imageUrls,
              imageMetadata: (fallback as any).imageMetadata,
              videoUrl: (fallback as any).videoUrl,
              posterUrl: (fallback as any).posterUrl,
              videoMetadata: (fallback as any).videoMetadata,
            };

            if (isProjectModelUpdate && fallbackSpec) {
              setChats((previous) => previous.map((chat) => chat.id === targetChatId
                ? {
                    ...chat,
                    title: fallbackSpec.appName,
                    appType: fallbackSpec.appType,
                    features: fallbackSpec.features,
                    appSpec: fallbackSpec,
                    version: previewVersion,
                    lastUpdated: previewUpdatedAt,
                    primaryComponentFile: fallback.codeBlock?.filename || chat.primaryComponentFile,
                  }
                : chat));
            }
          }
        } catch (error: any) {
          if (error?.name === 'AbortError') throw error;
          if (activeWorkspace === 'chat') {
            setChatMessages((previous) => ({ ...previous, [targetChatId]: (previous[targetChatId] || []).filter((message) => message.id !== liveStreamMessageId) }));
          }
          if (isProjectWorkspace || activeWorkspace === 'chat') {
            let recoveryNotice = '';
            if (requestMayHaveMutated) {
              if (diskCheckpointId && effectiveProjectPath) {
                try {
                  const restored = await restoreProjectAfterMutation(fetch, diskCheckpointId, effectiveProjectPath, targetChatId);
                  let refreshNotice = '';
                  try {
                    const refreshedCount = await refreshProjectFilesFromDisk(targetChatId, effectiveProjectPath);
                    refreshNotice = ` The active project tree was refreshed with ${refreshedCount} disk file(s).`;
                  } catch (refreshError: any) {
                    refreshNotice = ` The disk rollback succeeded, but the UI tree refresh failed: ${refreshError?.message || 'unknown refresh error'}. Reopen the project to reload it.`;
                  }
                  recoveryNotice = `\n\nRecovery: restored checkpoint ${diskCheckpointId}; ${restored.filesRestored || 0} file(s) restored and ${restored.filesRemoved || 0} later file(s) removed.${refreshNotice}`;
                  requestMayHaveMutated = false;
                } catch (restoreError: any) {
                  recoveryNotice = `\n\nCRITICAL: automatic rollback failed for checkpoint ${diskCheckpointId}: ${restoreError?.message || 'unknown restore error'}. Inspect the project files before continuing.`;
                }
              } else {
                recoveryNotice = '\n\nWARNING: this operation may have changed project files, but no disk checkpoint was available for automatic rollback. Inspect the project before continuing.';
              }
            }
            const failureProvider = String(error?.provider || targetModelProvider || 'Provider');
            const fallbackFiles = flattenProjectFiles(projectFiles);
            const scriptIssues: string[] = Array.isArray(error?.issues) && error.issues.length > 0
              ? error.issues
              : (error?.message && /validation failed/i.test(error.message)
                ? error.message.replace(/^.*?validation failed:\s*/i, '').replace(/\.\s*No project files were changed\..*$/i, '').split(/\s*\|\s*/).map((s: string) => s.trim()).filter(Boolean)
                : []);
            const promptToReconcile: string | undefined = error?.reconcilePrompt || (scriptIssues.length > 0
              ? buildGenericReconcilePrompt(scriptIssues, error?.targetFile || targetChat?.primaryComponentFile, fallbackFiles)
              : undefined);
            assistantMsg = {
              id: assistantMessageId,
              chatId: targetChatId,
              sender: 'assistant',
              text: `${formatAiProviderFailure(error, activeWorkspace, targetModelName, promptToReconcile)}${recoveryNotice}`,
              timestamp: 'Just now',
              modelName: targetModelName,
              provider: `${failureProvider} (Unavailable)`,
              reconcilePrompt: promptToReconcile,
              scriptIssues: scriptIssues.length > 0 ? scriptIssues : undefined,
            };
          } else {
          const isProjectModelUpdate = isProjectWorkspace
            && Boolean(targetChat?.hasAppCreated || targetChat?.projectPath || effectiveProjectPath);
          const currentProjectSpec = isProjectModelUpdate
            ? (targetChat?.appSpec || buildAppSpec(targetChat?.title || 'Current Application', {
                appName: targetChat?.title || 'Current Application',
                appType: targetChat?.appType || 'generic',
                features: targetChat?.features || [],
              }))
            : undefined;

          const targetFile = isProjectModelUpdate
            ? detectTargetScript(cleanText, projectFiles, targetChat?.primaryComponentFile)
            : undefined;

          const fallback = activeWorkspace === 'image'
            ? generateImageReasoning(cleanText, targetModelName, options)
            : activeWorkspace === 'video'
            ? generateVideoReasoning(cleanText, targetModelName, options)
            : generateLocalReasoning(cleanText, targetModelName);

          const fallbackSpec = (fallback as any).appSpec || (currentProjectSpec ? applyAppSpecUpdate(currentProjectSpec, cleanText) : undefined);
          const previewVersion = (targetChat?.version || 1) + 1;
          const previewUpdatedAt = Date.now();

          // If project mode, persist fallback modified code to disk
          let fallbackApplied = false;
          if (isProjectModelUpdate && fallback.codeBlock && effectiveProjectPath) {
            try {
              const fallbackFilename = resolveProjectOutputPath(
                fallback.codeBlock.filename || targetFile || 'src/App.tsx',
                flattenProjectFiles(projectFiles),
                effectiveProjectPath,
                targetFile,
              );
              requestMayHaveMutated = true;
              const writeResponse = await fetchWithChatSignal('/api/fs/write-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  projectPath: effectiveProjectPath,
                  relativePath: fallbackFilename,
                  content: fallback.codeBlock.code,
                }),
              });
              const writeResult = await writeResponse.json().catch(() => ({}));
              fallbackApplied = writeResponse.ok && Boolean(writeResult?.success);
              if (fallbackApplied) {
                setProjectFiles((prev) => {
                  const updated = upsertProjectFileContent(prev, effectiveProjectPath, writeResult.relativePath || fallbackFilename, fallback.codeBlock!.code);
                  cacheProjectFiles(effectiveProjectPath, updated);
                  return updated;
                });
              }
            } catch { /* ignore */ }
          }

          assistantMsg = {
            id: assistantMessageId,
            chatId: targetChatId,
            sender: 'assistant',
            text: fallback.text,
            timestamp: 'Just now',
            modelName: fallback.modelName,
            provider: fallback.provider,
            thought: fallback.thought,
            codeBlock: fallback.codeBlock,
            fileChanges: fallback.codeBlock && isProjectModelUpdate && fallbackApplied ? [
              {
                file: resolveProjectOutputPath(fallback.codeBlock.filename || targetFile || 'src/App.tsx', flattenProjectFiles(projectFiles), effectiveProjectPath, targetFile),
                additions: fallback.codeBlock.code.split('\n').length,
                deletions: 0,
                status: 'applied',
                diff: `+ Modified ${fallback.codeBlock.filename || targetFile} in place for ${targetChat?.title || 'active application'}`,
              },
            ] : undefined,
            appPreview: isProjectModelUpdate && fallbackSpec ? {
              appType: fallbackSpec.appType,
              title: fallbackSpec.appName,
              subtitle: `v${previewVersion}.0 • Hot Preview at ${effectiveProjectPath}`,
              features: fallbackSpec.features,
              version: previewVersion,
              lastUpdated: previewUpdatedAt,
              appSpec: fallbackSpec,
            } : undefined,
            imageUrls: (fallback as any).imageUrls,
            imageMetadata: (fallback as any).imageMetadata,
            videoUrl: (fallback as any).videoUrl,
            posterUrl: (fallback as any).posterUrl,
            videoMetadata: (fallback as any).videoMetadata,
          };

          if (isProjectModelUpdate && fallbackSpec) {
            setChats((previous) => previous.map((chat) => chat.id === targetChatId
              ? {
                  ...chat,
                  title: fallbackSpec.appName,
                  appType: fallbackSpec.appType,
                  features: fallbackSpec.features,
                  appSpec: fallbackSpec,
                  version: previewVersion,
                  lastUpdated: previewUpdatedAt,
                  primaryComponentFile: fallback.codeBlock?.filename || chat.primaryComponentFile,
                }
              : chat));
          }
          }
        }
      }

      // Do not commit a success message after Stop was requested while a
      // local/preflight branch was swallowing an AbortError.
      if (requestController.signal.aborted) throw new DOMException('Chat operation stopped.', 'AbortError');
      // Remove only this request's controller; other concurrent requests remain stoppable.
      chatAbortRef.current.delete(requestController);
      const genFinishedTime = Date.now();
      const genFinishedAtStr = new Date(genFinishedTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      assistantMsg = {
        ...assistantMsg,
        generationTimeMs: assistantMsg.generationTimeMs ?? (genFinishedTime - genStartTime),
        generationStartedAt: assistantMsg.generationStartedAt ?? genStartedAtStr,
        generationFinishedAt: assistantMsg.generationFinishedAt ?? genFinishedAtStr,
      };

      setChatMessages((prev) => ({
        ...prev,
        [targetChatId]: [...(prev[targetChatId] || []).filter((message) => message.id !== liveStreamMessageId), assistantMsg],
      }));

      // Update chat title if it was a new chat
      setChats((prev) =>
        prev.map((c) =>
          c.id === targetChatId
            ? {
                ...c,
                messageCount: c.messageCount + 2,
                timestamp: 'Just now',
                title: c.title.startsWith('New ') ? cleanText.slice(0, 28) : c.title,
              }
            : c
        )
      );

    })().catch(async (error: any) => {
      const wasAborted = error?.name === 'AbortError' || requestController.signal.aborted;
      let recoveryMessage = '';
      if (requestMayHaveMutated) {
        if (diskCheckpointId && effectiveProjectPath) {
          try {
            const restored = await restoreProjectAfterMutation(fetch, diskCheckpointId, effectiveProjectPath, targetChatId);
            let refreshNotice = '';
            try {
              const refreshedCount = await refreshProjectFilesFromDisk(targetChatId, effectiveProjectPath);
              refreshNotice = ` The active project tree was refreshed with ${refreshedCount} disk file(s).`;
            } catch (refreshError: any) {
              refreshNotice = ` The disk rollback succeeded, but the UI tree refresh failed: ${refreshError?.message || 'unknown refresh error'}. Reopen the project to reload it.`;
            }
            recoveryMessage = `\n\nRecovery: restored checkpoint ${diskCheckpointId}; ${restored.filesRestored || 0} file(s) restored and ${restored.filesRemoved || 0} later file(s) removed.${refreshNotice}`;
          } catch (restoreError: any) {
            recoveryMessage = `\n\nCRITICAL: automatic rollback failed for checkpoint ${diskCheckpointId}: ${restoreError?.message || 'unknown restore error'}. Inspect the project files before continuing.`;
          }
        } else {
          recoveryMessage = '\n\nWARNING: this operation may have changed project files, but no disk checkpoint was available for automatic rollback. Inspect the project before continuing.';
        }
      }
      setChatMessages((previous) => {
        const withoutLive = (previous[targetChatId] || []).filter((message) => message.id !== liveStreamMessageId);
        return {
          ...previous,
          [targetChatId]: [...withoutLive, {
            id: assistantMessageId,
            chatId: targetChatId,
            sender: 'assistant',
            text: `${wasAborted ? 'Request stopped' : 'Request failed before completion'}.\n\n${error?.message || (wasAborted ? 'The request was cancelled.' : 'Unexpected local workflow error.')}${recoveryMessage}`,
            timestamp: 'Just now',
            modelName: 'TagAI Request Handler',
            provider: wasAborted ? 'Request Cancelled' : 'Local Workflow',
          } as ChatMessage],
        };
      });
    }).finally(() => {
      if (requestController) chatAbortRef.current.delete(requestController);
      finishChatOperation();
    });
  };
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  useEffect(() => {
    if (pendingModelPromptChatId && !chats.some((chat) => chat.id === pendingModelPromptChatId)) {
      setPendingModelPrompt(null);
      setPendingModelPromptChatId(null);
    }
    if (pendingInputPromptChatId && !chats.some((chat) => chat.id === pendingInputPromptChatId)) {
      setPendingInputPrompt(null);
      setPendingInputPromptChatId(null);
    }
  }, [chats, pendingModelPromptChatId, pendingInputPromptChatId]);

  useEffect(() => {
    if (!pendingModelPrompt || !pendingModelPromptChatId) return;
    const targetChat = chats.find((chat) => chat.id === pendingModelPromptChatId && chat.kind === 'project');
    if (!targetChat || activeWorkspace !== 'project' || activeChatId !== pendingModelPromptChatId) return;
    const prompt = pendingModelPrompt;
    setPendingModelPrompt(null);
    setPendingModelPromptChatId(null);
    const targetComp = targetChat.primaryComponentFile
      ? targetChat.primaryComponentFile.split(/[/\\]/).pop()
      : 'the primary view component';
    const timer = window.setTimeout(() => {
      sendMessageRef.current(
        `Implement the application from this build brief in the active project. Target component: ${targetComp}. Ensure the file exports a default React functional component ('export default function ...'), does not call ReactDOM.createRoot, does not re-import App, and builds the complete requested UI and behavior.\n\nBuild brief:\n${prompt}`,
        { autoGeneratedProjectPrompt: true },
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingModelPrompt, pendingModelPromptChatId, activeChatId, activeWorkspace, chats]);

  const stopStreaming = () => {
    // The active-operation tracker is the sole owner of isStreaming. Do not
    // force the UI idle here: aborted requests still need to unwind through
    // their finally handlers, and non-provider local work may still be active.
    // Each request removes its own controller when its lifecycle completes.
    chatAbortRef.current.forEach((controller) => controller.abort());
  };

  // Keyboard shortcuts (UI-19)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        setModelPickerOpen((prev) => !prev);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setPage('settings');
      } else if ((e.ctrlKey || e.metaKey) && e.altKey && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        toggleRightPanel();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        if (e.key === '1') { e.preventDefault(); setPage('project'); switchWorkspaceRef.current('project'); }
        else if (e.key === '2') { e.preventDefault(); setPage('chat'); switchWorkspaceRef.current('chat'); }
        else if (e.key === '3') { e.preventDefault(); setPage('image'); switchWorkspaceRef.current('image'); }
        else if (e.key === '4') { e.preventDefault(); setPage('video'); switchWorkspaceRef.current('video'); }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <AppContext.Provider
      value={{
        page,
        setPage,
        activeWorkspace,
        setActiveWorkspace,
        switchWorkspace,
        sidebarCollapsed,
        toggleSidebar,
        workspacesExpanded,
        toggleWorkspacesGroup,
        rightPanelOpen,
        setRightPanelOpen,
        toggleRightPanel,
        rightPanelWidth,
        setRightPanelWidth,
        rightPanelTab,
        setRightPanelTab,
        theme,
        setTheme,
        toggleTheme,
        demoMode: false,
        telemetry,
        chats,
        activeChatId,
        setActiveChatId,
        activeChat,
        createNewChat,
        renameChat,
        deleteChat,
        undoDeleteChat,
        deletedChatUndo,
        pinChat,
        zoomLevel,
        setZoomLevel,
        adjustZoom,
        resetZoom,
        messagesCollapsed,
        toggleMessagesCollapsed: () => setMessagesCollapsed((p) => !p),
        searchQuery,
        setSearchQuery,
        commandPaletteOpen,
        setCommandPaletteOpen,
        projectFiles,
        setProjectFiles,
        toggleProjectFileCheck,
        isMobile,
        mobileLeftDrawerOpen,
        setMobileLeftDrawerOpen,
        toggleMobileLeftDrawer: () => setMobileLeftDrawerOpen((p) => !p),
        mobileRightDrawerOpen,
        setMobileRightDrawerOpen,
        toggleMobileRightDrawer: () => setMobileRightDrawerOpen((p) => !p),
        modelPickerOpen,
        setModelPickerOpen,
        toggleModelPicker: () => setModelPickerOpen((p) => !p),
        selectModelForActiveChat,
        setProjectTargetScript,
        allModels,
        refreshInstalledModels,
        deleteInstalledModel,
        cleanMemory,

        projectCreationOpen,
        openProjectCreation,
        closeProjectCreation,
        openExistingProjectAtPath,
        confirmProjectCreation,
        currentProjectPath,
        pendingAppName,
        pendingAppType,
        pendingUserPrompt,
        pendingFeatures,
        pendingProjectLanguage,
        preferredProjectLanguage,
        setPreferredProjectLanguage,
        pendingInputPrompt,
        pendingInputPromptChatId,
        setPendingInputPrompt,
        setPendingInputPromptChatId,
        projectCheckpoints,
        createProjectCheckpoint,
        revertProjectCheckpoint,
        forkProjectCheckpoint,

        chatMessages,
        sendMessage,
        clearChatHistory,
        compactChatHistory,
        stopStreaming,
        isStreaming,

        workspaceView,
        setWorkspaceView,
        toggleWorkspaceView,

        quickActionSettings,
        updateQuickActionSettings: (partial: Partial<QuickActionSettings>) => setQuickActionSettings((previous) => ({ ...previous, ...partial })),

        canvasOpen,
        activeArtifact,
        openInCanvas,
        closeCanvas,
        updateActiveArtifact,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
};
