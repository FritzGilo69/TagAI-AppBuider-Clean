export type WorkspaceKind = 'project' | 'chat' | 'image' | 'video' | 'music';

export type ProjectLanguageId =
  | 'javascript'
  | 'python'
  | 'powershell'
  | 'shell'
  | 'ruby'
  | 'php'
  | 'lua'
  | 'perl'
  | 'go'
  | 'java'
  | 'rust'
  | 'csharp';

export type AppPlatform = 'android' | 'ios' | 'web' | 'windows' | 'desktop' | 'cross-platform';
export type AppLayout = 'dashboard' | 'storefront' | 'feed' | 'form' | 'tool' | 'timeline' | 'chat' | 'pos' | 'custom';

export interface AppSpecSection {
  id: string;
  title: string;
  description: string;
  kind: 'metric' | 'list' | 'form' | 'feed' | 'feature' | 'timeline';
  items: string[];
}

/**
 * The normalized contract shared by the prompt parser, generated source tree,
 * and live preview. Keeping this data together prevents the preview from
 * falling back to a generic dashboard when the user asked for a specific app.
 */
export interface AppSpec {
  prompt: string;
  appName: string;
  appType: string;
  platform: AppPlatform;
  layout: AppLayout;
  visualStyle: 'minimal' | 'dark' | 'light' | 'playful' | 'premium' | 'enterprise' | 'neon';
  palette: {
    accent: string;
    accentSoft: string;
    background: string;
    surface: string;
    text: string;
  };
  navigation: string[];
  hero: {
    eyebrow: string;
    title: string;
    description: string;
    primaryAction: string;
    secondaryAction?: string;
  };
  sections: AppSpecSection[];
  features: string[];
  responsiveNotes: string[];
  themeOptions?: string[];
  showThemeSwitcher?: boolean;
  /** True when the latest project instruction intentionally clears the preview canvas. */
  clearScreen?: boolean;
}

export type PageId =
  | 'project'
  | 'chat'
  | 'image'
  | 'video'
  | 'model-hub'
  | 'quantize'
  | 'compare'
  | 'benchmark'
  | 'agent'
  | 'settings'
  | 'lan-deploy'
  | 'storage-diagnostics';

export type ThemeId =
  | 'dark'
  | 'light'
  | 'high-contrast'
  | 'orbit'
  | 'terminal'
  | 'spec';

export type GpuFitStatus = 'Fits GPU' | 'Offload' | 'Too large' | 'Cloud';

export interface TelemetryData {
  gpuAvailable: boolean;
  gpuName: string | null;
  gpuTempC: number | null;
  gpuUtilPercent: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
  cpuPercent: number | null;
  ramUsedGb: number;
  ramTotalGb: number;
  updatedAt: number;
}

export interface MemoryMathBreakdown {
  weightsGb: number;
  kvCacheGb: number;
  runtimeOverheadGb: number;
  totalGb: number;
  availableVramGb: number;
  status: GpuFitStatus;
}

export interface ChatItem {
  id: string;
  title: string;
  kind: 'project' | 'chat' | 'image' | 'video';
  modelName: string;
  timestamp: string;
  pinned?: boolean;
  thumbnail?: string;
  messageCount: number;
  isPrivate?: boolean;
  projectPath?: string;
  hasAppCreated?: boolean;
  projectOrigin?: 'generated' | 'imported' | 'fork';
  projectLanguage?: ProjectLanguageId;
  appType?: string;
  smartTagging?: boolean;
  primaryComponentFile?: string;
  filterApplied?: string;
  features?: string[];
  version?: number;
  lastUpdated?: number;
  appSpec?: AppSpec;
}

export interface ProjectFileNode {
  id: string;
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes?: number;
  tokensEstimate?: number;
  checked: boolean;
  content?: string;
  children?: ProjectFileNode[];
}

export interface ProjectCheckpoint {
  id: string;
  projectId: string;
  projectName: string;
  projectPath: string;
  appType?: string;
  version: number;
  label: string;
  createdAt: string;
  files: ProjectFileNode[];
  diskSnapshotId?: string;
  fileCount?: number;
  excludedPaths?: string[];
  features?: string[];
  appSpec?: AppSpec;
}

export type QuickActionMode = 'related' | 'random-related' | 'custom';

export interface QuickActionSettings {
  enabled: boolean;
  mode: QuickActionMode;
  count: number;
  showOnEmptyWorkspace: boolean;
}

export interface ModelDescriptor {
  id: string;
  name: string;
  provider: string;
  isLocal: boolean;
  isFree: boolean;
  contextSize: string;
  paramSize?: string;
  quant?: string;
  isCustomQuant?: boolean;
  vramFootprintGb?: number;
  category: 'text' | 'image' | 'video';
  capabilities: {
    vision?: boolean;
    tools?: boolean;
    thinking?: boolean;
    coder?: boolean;
  };
  health: 'healthy' | 'degraded' | 'offline';
  isFavorite?: boolean;
  hasKey?: boolean;
  noKeyNeeded?: boolean;
  speed?: string;
  freeNotes?: string;
  fitStatus: GpuFitStatus;
  hardwareMeta?: ModelHardwareMeta;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  modelName?: string;
  provider?: string;
  thought?: string;
  generationTimeMs?: number;
  generationStartedAt?: string;
  generationFinishedAt?: string;
  plan?: { step: number; text: string; done: boolean }[];
  fileChanges?: { file: string; additions: number; deletions: number; status: 'applied' | 'pending'; diff?: string }[];
  codeBlock?: { language: string; code: string; filename?: string };
  imageUrls?: string[];
  videoUrl?: string;
  posterUrl?: string;
  isProjectCreationPrompt?: boolean;
  suggestedAppName?: string;
  suggestedPath?: string;
  appTemplateType?: string;
  userPrompt?: string;
  suggestedFeatures?: string[];
  reconcilePrompt?: string;
  scriptIssues?: string[];
  appPreview?: {
    appType: string;
    title: string;
    componentName?: string;
    subtitle?: string;
    filterApplied?: string;
    features?: string[];
    version?: number;
    lastUpdated?: number;
    appSpec?: AppSpec;
  };
  imageMetadata?: {
    prompt: string;
    enhancedPrompt?: string;
    negativePrompt?: string;
    aspectRatio: string;
    seed: number;
    steps: number;
    sampler: string;
    cfgScale: number;
    dimensions: string;
  };
  videoMetadata?: {
    prompt: string;
    durationSeconds: number;
    fps: number;
    motionIntensity: number;
    cameraMotion: string;
    resolution: string;
    scenes?: { scene: number; shotType: string; description: string; duration: string }[];
  };
}

export interface DriveInfo {
  letter: string;
  label: string;
  totalGb: number;
  freeGb: number;
  isCloud?: boolean;
  provider?: 'google-drive' | 'onedrive' | 'tagai-cloud';
  accountEmail?: string;
}

export interface ProjectFolderInfo {
  name: string;
  path: string;
  isDir: boolean;
  hasSubfolders?: boolean;
}
export interface CanvasVersion {
  version: number;
  content: string;
  timestamp: string;
  summary?: string;
}

export interface CanvasArtifact {
  id: string;
  title: string;
  type: 'html' | 'svg' | 'markdown' | 'code' | 'mermaid';
  language?: string;
  versions: CanvasVersion[];
  currentVersionIndex: number;
}

export interface BenchmarkResult {
  id: string;
  modelName: string;
  provider: string;
  loadTimeMs: number;
  ttftMs: number;
  throughputTokPerSec: number;
  codingScorePercent: number;
  toolCallScorePercent: number;
  vramUsedGb: number;
  status: 'passed' | 'warning' | 'failed';
}

export interface LeaderboardEntry {
  rank: number;
  modelName: string;
  provider: string;
  isLocal: boolean;
  throughputTokPerSec: number;
  codingScorePercent: number;
  efficiencyScore: number;
  testedAt: string;
}

export interface AgentStep {
  id: string;
  stepNumber: number;
  title: string;
  description: string;
  toolCall?: {
    tool: string;
    args: string;
    output?: string;
    durationMs?: number;
  };
  status: 'pending' | 'running' | 'completed' | 'failed' | 'needs_approval';
}

// ═══════════════════════════════════════════════════════
// Hardware Optimizer types
// ═══════════════════════════════════════════════════════

export type QuantLevel =
  | 'F32' | 'F16' | 'BF16'
  | 'Q8_0' | 'Q6_K' | 'Q5_K_M' | 'Q4_K_M' | 'Q4_K_S'
  | 'Q3_K_M' | 'Q2_K' | 'IQ1_M';

export interface HardwareProfile {
  cpuName: string;
  cpuCores: number;
  cpuThreads: number;
  ramTotalGb: number;
  ramFreeGb: number;
  gpuName: string | null;
  vramTotalGb: number;
  vramFreeGb: number;
  cudaVersion: string | null;
  rocmVersion: string | null;
  osName: string;
  detectedAt: number;
}

export interface OffloadConfig {
  totalLayers: number;
  gpuLayers: number;
  cpuLayers: number;
  cpuRamUsedGb: number;
  vramUsedGb: number;
}

export interface InferenceSession {
  modelId: string;
  quantLevel: QuantLevel;
  offload: OffloadConfig;
  contextTokens: number;
  maxContextTokens: number;
  chunking: boolean;
  startedAt: number;
  tokPerSec: number | null;
  status: 'loading' | 'running' | 'idle' | 'error';
}

export interface ModelHardwareMeta {
  quantOptions: QuantLevel[];
  baseVramGbPerQuant: Partial<Record<QuantLevel, number>>;
  minVramGb: number;
  maxLayersGpu: number;
  supportsOffload: boolean;
  supportsFlashAttn: boolean;
  supportsRopeScaling: boolean;
}

export type ThermalTarget = 'performance' | 'balanced' | 'quiet';
export type CloudFallbackMode = 'auto' | 'ask' | 'never';

export interface MemoryProfile {
  id: string;
  label: string;
  quantLevel: QuantLevel;
  gpuLayersOverride: number;
  contextTokens: number;
  chunking: boolean;
  flashAttention: boolean;
  thermalTarget: ThermalTarget;
  cloudFallback: CloudFallbackMode;
}

export interface HwTelemetrySnapshot {
  gpuName: string | null;
  gpuUtilPercent: number | null;
  gpuTempC: number | null;
  vramUsedGb: number;
  vramTotalGb: number;
  vramFreeGb: number;
  cpuPercent: number | null;
  ramUsedGb: number;
  ramTotalGb: number;
  ramFreeGb: number;
  updatedAt: number;
}

export interface HwOffloadEstimate {
  gpuLayers: number;
  cpuLayers: number;
  vramEstGb: number;
  ramEstGb: number;
  speedEstTokPerSec: number;
  fits: boolean;
}
