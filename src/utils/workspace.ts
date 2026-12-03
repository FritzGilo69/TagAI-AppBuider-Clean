import type { AppLayout, AppPlatform, AppSpec, AppSpecSection, ChatItem, PageId, ProjectFileNode, ProjectLanguageId, WorkspaceKind } from '../types/index.ts';
import { isProjectLanguageId } from './projectLanguages.ts';

/**
 * Pure logic function that strictly filters chats by workspace kind.
 * Every server/client function that lists, searches, or exports takes kind as a REQUIRED parameter.
 * A chat can NEVER appear in another workspace (UI-9, Functional Spec).
 */
export function filterChatsByWorkspace(
  chats: ChatItem[],
  workspaceKind: WorkspaceKind,
  searchQuery = ''
): ChatItem[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return chats.filter((chat) => {
    // Strict workspace isolation: exact kind match required
    if (chat.kind !== workspaceKind) {
      return false;
    }

    if (!normalizedQuery) {
      return true;
    }

    return (
      chat.title.toLowerCase().includes(normalizedQuery) ||
      chat.modelName.toLowerCase().includes(normalizedQuery)
    );
  });
}

/**
 * Converts a PageId to a human-readable title for UI-3 top bar.
 */
export function getPageDisplayTitle(page: PageId): string {
  switch (page) {
    case 'project':
      return 'Project';
    case 'chat':
      return 'Chat';
    case 'image':
      return 'Image';
    case 'video':
      return 'Video';
    case 'model-hub':
      return 'Model Hub';
    case 'quantize':
      return 'Quantization Manager';
    case 'compare':
      return 'Compare';
    case 'benchmark':
      return 'Benchmark';
    case 'agent':
      return 'Agent';
    case 'settings':
      return 'Settings';
    case 'storage-diagnostics':
      return 'Storage Diagnostics';
    case 'lan-deploy':
      return 'LAN Deploy';
  }
}

export interface AppIntentResult {
  isAppCreation: boolean;
  appName: string;
  appType: string;
  slug: string;
  suggestedPath: string;
  domain?: string;
  promptDescription?: string;
  suggestedFeatures?: string[];
  cleanComponentName?: string;
}

export type ProjectPromptRoute = 'create-project' | 'update-project' | 'general';
export const MAX_PROMPT_CHARS = 10_000;
const PROJECT_TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro',
  '.py', '.ps1', '.psm1', '.bat', '.cmd', '.sh', '.bash', '.zsh',
  '.rb', '.php', '.lua', '.pl', '.pm', '.go', '.java', '.kt', '.kts', '.rs', '.cs',
  '.c', '.h', '.cpp', '.hpp', '.swift', '.dart', '.ex', '.exs', '.erl', '.hrl',
  '.html', '.htm', '.css', '.scss', '.sass', '.less', '.json', '.jsonc', '.md', '.txt',
  '.xml', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.sql', '.graphql', '.gql',
]);

function isProjectTextFile(fileName: string): boolean {
  return PROJECT_TEXT_EXTENSIONS.has(fileName.toLowerCase().slice(fileName.lastIndexOf('.')));
}

export type AppExperienceId = 'generic';

export interface AppExperienceProfile {
  id: AppExperienceId;
  label: string;
  entityLabel: string;
  primaryAction: string;
  secondaryAction: string;
  navigation: string[];
  statuses: string[];
  metrics: string[];
}

function deriveCustomEntityLabel(input: { title?: string; prompt?: string }): string {
  const clean = (value: string) => value
    .replace(/\b(new|custom|my|application|app|system|platform|portal|dashboard|workspace|studio|manager|tracker|tool|project)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
    .trim();
  const titleCandidate = clean(input.title || '');
  if (titleCandidate.length >= 3 && titleCandidate.length <= 42) return `${titleCandidate.toLowerCase()} items`;
  const promptCandidate = clean((input.prompt || '').match(/\b(?:for|to manage|to track|to monitor|to handle|workflow for)\s+(?:a|an|the|my)?\s*([a-z][a-z\s-]{2,38})/i)?.[1] || '');
  if (promptCandidate.length >= 3 && promptCandidate.length <= 42) return `${promptCandidate.toLowerCase()} items`;
  return 'records';
}

/** Extracts requested capability labels directly from the user's build brief. */
export function deriveDynamicFeatures(input: string, appName = 'Application'): string[] {
  const source = input.replace(/\r/g, ' ').replace(/\s+/g, ' ').trim();
  const capabilityText = source.match(/\b(?:with|including|featuring|supports?|that can|which can)\b\s+(.+)$/i)?.[1] || source;
  const clauses = capabilityText
    .split(/[,;]|\s+and\s+|\s+plus\s+/i)
    .map((value) => value
      .replace(/^(?:please\s+)?(?:create|build|make|generate|design|develop|implement|add|include|support)\s+/i, '')
      .replace(/^(?:a|an|the|my|this)\s+/i, '')
      .replace(/[.!?]+$/, '')
      .trim())
    .filter((value) => value.length >= 3 && value.length <= 72)
    .map(toTitleCase);
  const features = uniqueStrings(clauses).slice(0, 8);
  return features.length > 0
    ? features
    : [`${toTitleCase(appName)} workflow`, 'User-requested capabilities', 'Responsive interface'];
}

/**
 * Resolves prompt text into the shared product contract used by AppSpec,
 * preview rendering, and generated source. Product-specific behavior comes
 * from extracted prompt capabilities, not from a template catalog.
 */
export function resolveAppExperience(input: {
  appType?: string;
  title?: string;
  prompt?: string;
  features?: string[];
}): AppExperienceProfile {
  const entityLabel = deriveCustomEntityLabel({ title: input.title, prompt: input.prompt });
  const entityTitle = toTitleCase(entityLabel.replace(/\s+(items|records)$/i, '').trim() || 'record');
  return {
    id: 'generic',
    label: `${entityTitle} workspace`,
    entityLabel,
    primaryAction: `Add ${entityTitle}`,
    secondaryAction: 'View details',
    navigation: ['Overview', 'Items', 'Activity', 'Settings'],
    statuses: ['Active', 'Pending', 'Completed'],
    metrics: [`Total ${entityLabel}`, 'Active status', 'Recent activity'],
  };

}

/**
 * Decides whether a project prompt belongs to the active project or needs a
 * new folder. Project titles are deliberately not compared with the prompt:
 * users routinely describe an existing project using a different name.
 */
export function resolveProjectPromptRoute(input: {
  prompt: string;
  activeWorkspace: string;
  targetChatKind?: string;
  targetChatId?: string | null;
  activeChatId?: string | null;
  hasLockedPath: boolean;
  hasAppAlreadyCreated: boolean;
  appCreationIntent: boolean;
}): ProjectPromptRoute {
  const isActiveProject =
    input.activeWorkspace === 'project' &&
    input.targetChatKind === 'project' &&
    input.targetChatId === input.activeChatId;
  const explicitNewProject = /\b(?:new|another|separate|different|fresh|standalone)\s+(?:app|application|project|game|workspace)\b/i.test(input.prompt)
    || /\b(?:create|start|open|begin)\s+(?:a|an)\s+(?:new|separate|fresh)\b/i.test(input.prompt);

  // A locked active project is the strongest context signal. The prompt's
  // subject/name must never turn an in-place edit into a new project.
  if (isActiveProject && input.hasLockedPath && !explicitNewProject) {
    return 'update-project';
  }

  if (input.appCreationIntent && (explicitNewProject || !input.hasLockedPath)) {
    return 'create-project';
  }

  if (isActiveProject && input.hasAppAlreadyCreated) {
    return 'update-project';
  }

  return 'general';
}

/**
 * Normalizes title candidates into clean Title Case app names.
 */
function toTitleCase(str: string): string {
  return str
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/** Extracts an explicit Windows destination from a project prompt. */
export function extractExplicitProjectPath(input: string): string | null {
  const match = input.match(/(?:^|\s)([A-Za-z]:[\\/][^<>:"|?*\r\n]+?)(?=\s+(?:with|and|that|where|using|for|build|create|make|add)\b|[.,;!?)](?:\s|$)|$)/i);
  const candidate = match?.[1]?.trim().replace(/[.,;!?]+$/, '');
  return candidate && /^[A-Za-z]:[\\/]/.test(candidate) ? candidate : null;
}

function extractExplicitProjectName(input: string, explicitPath: string | null): string | null {
  if (!explicitPath) return null;
  const pathIndex = input.toLowerCase().indexOf(explicitPath.toLowerCase());
  if (pathIndex < 0) return null;
  const beforePath = input.slice(0, pathIndex);
  const match = beforePath.match(/\b(?:project|app|application|game|workspace)\s+(?:named|called)\s+(.+?)\s+(?:at|to|in|under|path(?:\s+is)?)\s*$/i);
  return match?.[1]?.trim() || null;
}

/**
 * Detects whether the user is asking to create, build, or initialize an app or project.
 * Faithfully extracts the user's title and feature intent from the actual prompt text.
 */
export function detectAppCreationIntent(input: string, isProjectWorkspaceContext = false): AppIntentResult {
  let text = input.trim();
  // Strip conversational wrappers like "continue:", "continue", "please continue:"
  text = text.replace(/^(?:continue\s*[:,-]?\s*|please\s+continue\s*[:,-]?\s*)/i, '').trim();
  const lower = text.toLowerCase();

  const createVerb = /(?:create|build|make|generate|start|init|setup|new|code|develop|scaffold|design|launch|implement)\b/i;
  const appNoun = /\b(app|application|project|game|tool|dashboard|system|portal|workspace|platform|site|website|service|program)\b/i;
  const requestPrefix = /^(?:i\s+(?:want|need|would\s+like|am\s+looking\s+for)|can\s+you|could\s+you|please|help\s+me)/i;
  const iterationPrefix = /^(?:(?:continue\s*[:,-]?\s*)?in\s+(?:the\s+|this\s+)?(?:project|workspace|app)\s+)?(?:add|update|change|modify|remove|delete|fix|style|sort|filter|how\s+to|how\s+do|why|export|refine|audit|check|double\s*check|verify|diagnose|sync|backup|upload|push|validate|inspect|review|lint|more|gap|gaps|create\s+(?:a\s+)?(?:new\s+)?file|add\s+(?:a\s+)?(?:new\s+)?(?:helper|function|component|module|file|util))\b/i;

  let hasIntent = false;

  // Explicit check for refinement, audit, or cloud sync
  if (
    iterationPrefix.test(lower) ||
    /\b(refine\s+more|double\s*check\s+for\s+gaps|check\s+for\s+gaps|gap\s+audit|sync\s+to\s+cloud|cloud\s+sync|backup\s+to\s+cloud)\b/i.test(lower)
  ) {
    if (!/^(?:create|build|make|generate|start|init|new)\s+(?:a\s+|an\s+)?(?:new\s+)?(app|system|project|store|portal|dashboard)/i.test(lower)) {
      hasIntent = false;
    }
  } else if ((createVerb.test(lower) || requestPrefix.test(lower)) && appNoun.test(lower)) {
    hasIntent = true;
  } else if (/^(?:new|create|build|make|develop|scaffold)\s+/i.test(lower) && !/\b(file|function|component|module|helper|util|source|code)\b/i.test(lower)) {
    hasIntent = true;
  } else if (createVerb.test(lower) && /\b(?:for|to|that)\b/i.test(lower)) {
    hasIntent = true;
  } else if (isProjectWorkspaceContext) {
    if (appNoun.test(lower) && !iterationPrefix.test(lower)) {
      hasIntent = true;
    }
  }

  if (!hasIntent) {
    return {
      isAppCreation: false,
      appName: '',
      appType: 'generic',
      slug: '',
      suggestedPath: '',
    };
  }

  const explicitProjectPath = extractExplicitProjectPath(text);
  const explicitProjectName = extractExplicitProjectName(text, explicitProjectPath);

  // 1. Clean and extract the core subject / description
  const cleaned = lower
    .replace(/[?!.]+$/, '')
    .replace(/^(?:hey\s+(?:tagai|ai)[,\s]+)?/i, '')
    .replace(/^(?:i\s+(?:want|need|would\s+like|am\s+looking\s+for)(?:\s+to\s+build|\s+to\s+create|\s+to\s+make)?)\s+/i, '')
    .replace(/^(?:can\s+you\s+(?:please\s+)?|could\s+you\s+(?:please\s+)?|please\s+|help\s+me\s+)/i, '')
    .replace(/^(?:create|build|make|generate|start|init|setup|new|code|develop|scaffold|design)\s+(?:me\s+)?/i, '')
    .replace(/^(?:a\s+|an\s+|the\s+)?(?:new\s+)?/i, '')
    .replace(/^(?:app|application|system|project|game|portal|tool|dashboard|platform|tracker|planner|studio)\s+(?:for|to\s+track|to\s+manage|to\s+handle|to|that\s+tracks|that\s+manages|that\s+handles|that\s+helps|that)?\s+/i, '')
    .replace(/^(?:that\s+helps\s+me\s+|that\s+helps\s+|that\s+tracks\s+|that\s+manages\s+|to\s+track\s+|to\s+manage\s+|for\s+tracking\s+|for\s+managing\s+|for\s+)/i, '')
    .replace(/^(?:me\s+track\s+|me\s+manage\s+|me\s+handle\s+|me\s+)/i, '')
    .replace(/^(?:my\s+)/i, '')
    .replace(/^(?:managing|tracking|handling|organizing|monitoring|simple|fast|modern|minimal|good|the|a|an)\s+/i, '');

  let withFeatures: string[] = [];
  const withMatch = cleaned.match(/\s+(?:with|featuring|including|and\s+has)\s+(.+)$/i);
  let mainSubject = explicitProjectName || cleaned;
  if (withMatch) {
    mainSubject = cleaned.slice(0, withMatch.index).trim();
    withFeatures = withMatch[1]
      .split(/,\s*|\s+and\s+/i)
      .map((s) => s.replace(/^[,\s]*and\s+/i, '').replace(/[.;]+$/, '').trim())
      .filter(Boolean);
  }

  // 2. Identify Domain & Category
  let appType = 'generic';
  let domain = 'custom';
  let suggestedFeatures: string[] = [];
  // Every app uses the same prompt-driven contract. The prompt itself supplies
  // the product name, capabilities, and workflow; no domain catalog is used.
  appType = 'generic';
  domain = 'custom';
  const fallbackName = 'Application';
  suggestedFeatures = deriveDynamicFeatures(text, explicitProjectName || fallbackName);

  // 3. Assemble Final Application Name
  let appName = fallbackName;
  if (explicitProjectName) {
    appName = toTitleCase(explicitProjectName);
  } else if (mainSubject && !['new', 'simple', 'fast', 'good', 'my', 'the', 'sample', 'an', 'a', 'app', 'game', 'system'].includes(mainSubject.toLowerCase())) {
    const formatted = toTitleCase(mainSubject);
    appName = formatted;
  }

  // Add any user-specified "with ..." features
  if (withFeatures.length > 0) {
    const customFeats = withFeatures.map((f) => toTitleCase(f));
    suggestedFeatures = Array.from(new Set([...customFeats, ...suggestedFeatures]));
  }

  // If generic features list is empty, synthesize features from prompt words
  if (suggestedFeatures.length === 0) suggestedFeatures = deriveDynamicFeatures(text, appName);

  // Derive slug from appName
  const slug = appName.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Custom-App';
  const suggestedPath = explicitProjectPath || `C:\\Projects\\${slug}`;
  const cleanComponentName = `${toComponentName(appName)}View`;

  return {
    isAppCreation: true,
    appName,
    appType,
    slug,
    suggestedPath,
    domain,
    promptDescription: `Interactive ${appName} generated from user prompt: "${text}"`,
    suggestedFeatures,
    cleanComponentName,
  };
}

const uniqueStrings = (values: string[]) => Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));

/** Stable PascalCase names keep generated React files executable. */
export function toComponentName(value: string): string {
  const name = value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join('');
  return name || 'App';
}

/**
 * Converts a natural-language build request into the visual and interaction
 * contract consumed by both generated source and the live simulator.
 */
export function buildAppSpec(
  input: string,
  overrides: Partial<Pick<AppSpec, 'appName' | 'appType' | 'features' | 'platform' | 'layout' | 'visualStyle'>> = {}
): AppSpec {
  const prompt = input.trim() || 'Build a focused, responsive application';
  const intent = detectAppCreationIntent(prompt, true);
  const lower = prompt.toLowerCase();
  const appName = overrides.appName || intent.appName || 'New Application';
  const appType = overrides.appType || intent.appType || 'generic';
  const features = uniqueStrings(overrides.features && overrides.features.length > 0 ? overrides.features : intent.suggestedFeatures || []);
  const experience = resolveAppExperience({ appType, title: appName, prompt, features });

  let platform: AppPlatform = overrides.platform || 'cross-platform';
  if (/\bandroid\b/i.test(lower)) platform = 'android';
  else if (/\bios\b|iphone|ipad/i.test(lower)) platform = 'ios';
  else if (/\bwindows\b|win32|desktop app|desktop software|electron/i.test(lower)) platform = 'windows';
  else if (/\b(web|website|browser|saas)\b/i.test(lower)) platform = 'web';
  else if (/\bdesktop\b/i.test(lower)) platform = 'desktop';

  let visualStyle: AppSpec['visualStyle'] = overrides.visualStyle || 'dark';
  if (/\b(light|bright|white|clean|airy)\b/i.test(lower)) visualStyle = 'light';
  else if (/\b(playful|fun|colorful|friendly|kids)\b/i.test(lower)) visualStyle = 'playful';
  else if (/\b(luxury|premium|elegant|editorial)\b/i.test(lower)) visualStyle = 'premium';
  else if (/\b(enterprise|professional|admin|internal)\b/i.test(lower)) visualStyle = 'enterprise';
  else if (/\b(neon|cyberpunk|glow|futuristic)\b/i.test(lower)) visualStyle = 'neon';

  const paletteByStyle: Record<AppSpec['visualStyle'], AppSpec['palette']> = {
    minimal: { accent: '#64748b', accentSoft: '#e2e8f0', background: '#f8fafc', surface: '#ffffff', text: '#1e293b' },
    dark: { accent: '#7c8cff', accentSoft: '#252c56', background: '#0d111c', surface: '#171d2b', text: '#f4f7ff' },
    light: { accent: '#4f46e5', accentSoft: '#e4e7ff', background: '#f7f8fc', surface: '#ffffff', text: '#182033' },
    playful: { accent: '#f97316', accentSoft: '#fff0dc', background: '#171422', surface: '#241d35', text: '#fff7ed' },
    premium: { accent: '#d4a85c', accentSoft: '#3a2e1b', background: '#11100e', surface: '#211e18', text: '#fff9eb' },
    enterprise: { accent: '#38bdf8', accentSoft: '#123047', background: '#0b121a', surface: '#14202d', text: '#ecf8ff' },
    neon: { accent: '#22d3ee', accentSoft: '#103640', background: '#080d14', surface: '#101d27', text: '#ecfeff' },
  };

  const layout: AppLayout = overrides.layout || 'dashboard';

  const domainLabel = experience.label;
  const sectionSeed = features.length > 0
    ? features.slice(0, 5)
    : ['Overview', 'Recent activity', 'Primary workflow', 'Saved items'];
  const previewLead = prompt
    .replace(/^(?:please\s+)?(?:create|build|make|generate|design|develop|implement)\s+(?:me\s+)?/i, '')
    .split(/\s+(?:with|featuring|including|that\s+(?:can|handles?|supports?)|and\s+has)\s+/i)[0]
    .replace(/[.!?]+$/, '')
    .replace(/^an?\s+/i, '')
    .trim();
  const previewDescription = previewLead && previewLead.length <= 110
    ? `${previewLead} • ${features.slice(0, 2).join(' and ') || `${domainLabel} workspace`}`
    : `${appName} • ${domainLabel} workspace with ${features.slice(0, 2).join(' and ') || 'a focused primary workflow'}`;

  const sectionKinds: AppSpecSection['kind'][] = ['metric', 'list', 'feature', 'list', 'form'];

  const sections: AppSpecSection[] = sectionSeed.map((feature, index) => ({
    id: `section-${index + 1}`,
    title: feature,
    description: index === 0
      ? `The primary ${domainLabel} flow requested in your prompt.`
      : `A responsive ${domainLabel} module generated from the same build brief.`,
    kind: sectionKinds[index] || 'feature',
    items: [
      `${feature} overview`,
      `${feature} details`,
      index === 0 ? 'Ready for interaction' : 'Synced with local project state',
    ],
  }));

  const navigation = experience.navigation;

  return {
    prompt,
    appName,
    appType,
    platform,
    layout,
    visualStyle,
    palette: paletteByStyle[visualStyle],
    navigation,
    hero: {
      eyebrow: `${platform === 'cross-platform' ? 'Cross-platform' : platform} • ${domainLabel}`,
      title: appName,
      description: previewDescription,
      primaryAction: experience.primaryAction,
      secondaryAction: experience.secondaryAction,
    },
    sections,
    features: features.length > 0 ? features : sectionSeed,
    responsiveNotes: [
      'Desktop uses a two-column workspace with persistent navigation.',
      'Mobile collapses navigation into a compact bottom action bar.',
      'Touch targets stay at least 44px and content remains scrollable.',
    ],
  };
}

export interface ImportedProjectProfile {
  appName: string;
  appType: string;
  platform: AppPlatform;
  technology: string;
  projectLanguage: ProjectLanguageId;
  features: string[];
  primaryComponentFile: string;
  appSpec: AppSpec;
}

/**
 * Profiles an imported folder from its actual manifest, entry point, and
 * source names. The result is metadata for TagAI; the imported source remains
 * untouched and the preview is still launched from the selected folder.
 */
export function inferImportedProjectProfile(
  projectName: string,
  projectPath: string,
  files: Array<{ relativePath?: string; path?: string; name: string; content?: string }>,
  runtime?: { mode?: string; kind?: string; label?: string; entryPoint?: string; details?: string },
  manifest?: Record<string, any> | null,
): ImportedProjectProfile {
  const fileNames = files.map((file) => file.relativePath || file.path || file.name).join('\n');
  const readableSource = files
    .filter((file) => /(?:readme|package\.json|\.tagai)$/i.test(file.relativePath || file.path || file.name)
      || isProjectTextFile(file.relativePath || file.path || file.name))
    .map((file) => (file.content || '').slice(0, 1800))
    .join('\n');
  const signalText = `${projectName}\n${manifest?.name || ''}\n${manifest?.description || ''}\n${fileNames}\n${readableSource}`.slice(0, MAX_PROMPT_CHARS);
  const detected = detectAppCreationIntent(signalText, true);
  const kind = `${runtime?.kind || ''} ${runtime?.mode || ''}`.toLowerCase();
  const platform: AppPlatform = /electron|desktop|native|python-desktop|dotnet-desktop|java|go|rust/.test(kind)
    ? 'windows'
    : /web|static|node-web|python-web|browser|html/.test(kind)
    ? 'web'
    : 'cross-platform';
  const technology = runtime?.label
    || (files.some((file) => /\.tsx?$/i.test(file.name)) ? 'React / TypeScript source' : '')
    || (files.some((file) => /\.py$/i.test(file.name)) ? 'Python source' : '')
    || (files.some((file) => /\.html?$/i.test(file.name)) ? 'HTML web source' : '')
    || 'Custom application source';
  const manifestLanguage = manifest?.preferredLanguage;
  const projectLanguage: ProjectLanguageId = isProjectLanguageId(manifestLanguage)
    ? manifestLanguage
    : files.some((file) => /\.(?:py)$/i.test(file.name)) ? 'python'
    : files.some((file) => /\.(?:ps1)$/i.test(file.name)) ? 'powershell'
    : files.some((file) => /\.(?:sh|bash|zsh)$/i.test(file.name)) ? 'shell'
    : files.some((file) => /\.(?:rb)$/i.test(file.name)) ? 'ruby'
    : files.some((file) => /\.(?:php)$/i.test(file.name)) ? 'php'
    : files.some((file) => /\.(?:lua)$/i.test(file.name)) ? 'lua'
    : files.some((file) => /\.(?:pl|pm)$/i.test(file.name)) ? 'perl'
    : files.some((file) => /\.(?:go)$/i.test(file.name)) ? 'go'
    : files.some((file) => /\.(?:java)$/i.test(file.name)) ? 'java'
    : files.some((file) => /\.(?:rs)$/i.test(file.name)) ? 'rust'
    : files.some((file) => /\.(?:cs)$/i.test(file.name)) ? 'csharp'
    : 'javascript';
  const inferredType = detected.appType !== 'generic'
    ? detected.appType
    : /browser|electron|chromium|webview|toronbrowser/i.test(signalText)
    ? 'browser'
    : /python/i.test(technology) ? 'python'
    : /\.net|csharp|dotnet/i.test(technology) ? 'dotnet'
    : /java/i.test(technology) ? 'java'
    : /go application/i.test(technology) ? 'go'
    : /rust/i.test(technology) ? 'rust'
    : 'custom';
  const appName = String(manifest?.name || projectName || 'Imported Application').trim() || 'Imported Application';
  const features = uniqueStrings([
    ...(detected.suggestedFeatures || []),
    ...deriveDynamicFeatures(signalText, appName),
    ...(runtime?.entryPoint ? [`Detected entry point: ${runtime.entryPoint}`] : []),
  ]).slice(0, 8);
  const primaryComponentFile = files.find((file) => /(?:App|main|index|root)\.(?:tsx?|jsx?|py|html)$/i.test(file.name))?.relativePath
    || files.find((file) => /\.(?:tsx?|jsx?|py|html)$/i.test(file.name))?.relativePath
    || runtime?.entryPoint
    || files[0]?.relativePath
    || 'source';
  const profilePrompt = `${appName} existing application. Technology: ${technology}. ${runtime?.details || 'Loaded from the selected local folder.'} Capabilities: ${features.join('; ')}`;
  const appSpec = buildAppSpec(profilePrompt, {
    appName,
    appType: inferredType,
    platform,
    features,
  });
  return { appName, appType: inferredType, platform, technology, projectLanguage, features, primaryComponentFile, appSpec };
}

export interface AppSpecUpdate {
  themeOptions?: string[];
  showThemeSwitcher?: boolean;
  featureLabels: string[];
}

const knownThemeNames = ['light', 'dark', 'silver', 'blue', 'green', 'purple', 'sepia', 'high contrast'];

/**
 * Turns an iteration request into product changes instead of copying the
 * request into the preview as if it were app content.
 */
export function parseAppSpecUpdate(request: string): AppSpecUpdate {
  const text = request.trim();
  const lower = text.toLowerCase();
  const mentionsThemes = /\bthemes?\b|\btheme\s+(?:switcher|selector|button|toggle)\b/i.test(text);
  const themeMatch = text.match(/\bthemes?\s*(?:option|options|choice|choices)?\s*(?::|=|are|include|including)\s*([^.;]+)/i);
  const namedThemes = Array.from(new Set(
    knownThemeNames
      .filter((name) => new RegExp(`\\b${name.replace(' ', '\\s+')}\\b`, 'i').test(text))
      .map(toTitleCase)
  ));
  const countMatch = lower.match(/\b(\d+)\s+themes?\b/);
  const requestedCount = countMatch ? Number(countMatch[1]) : 0;
  const listedThemes = themeMatch?.[1]
    .split(/,|\s+and\s+/i)
    .map((value) => value.replace(/[.;]+$/, '').trim())
    .filter(Boolean)
    .map(toTitleCase)
    .filter((value) => value.length <= 24) || [];
  const themeOptions = mentionsThemes && (listedThemes.length > 0 || namedThemes.length > 0 || requestedCount > 0)
    ? Array.from(new Set(listedThemes.length > 0 ? listedThemes : namedThemes))
    : undefined;

  if (themeOptions && requestedCount > 0 && themeOptions.length > requestedCount) {
    themeOptions.splice(requestedCount);
  }
  if (mentionsThemes && themeOptions && themeOptions.length === 0) {
    themeOptions.push(...(requestedCount >= 3 ? ['Light', 'Dark', 'Silver'] : ['Light', 'Dark']));
  }

  const showThemeSwitcher = mentionsThemes && /\b(show|add|include|enable|display|provide|create|make)\b[\s\S]*\bthemes?\s*(?:button|switcher|selector|toggle|control)\b/i.test(text)
    ? true
    : mentionsThemes && /\b(remove|hide|disable)\b[\s\S]*\bthemes?\s*(?:button|switcher|selector|toggle|control)\b/i.test(text)
    ? false
    : undefined;

  const featureLabels: string[] = [];
  if (themeOptions && themeOptions.length > 0) featureLabels.push(`Theme options: ${themeOptions.join(', ')}`);
  if (showThemeSwitcher === true) featureLabels.push('Theme switcher button');
  if (featureLabels.length === 0 && text) {
    const cleaned = text
      .replace(/^(please\s+)?(add|show|include|enable|display|create|update|make|implement|support)\s+/i, '')
      .replace(/[.!?]+$/, '')
      .trim();
    if (cleaned) featureLabels.push(toTitleCase(cleaned));
  }

  return { themeOptions, showThemeSwitcher, featureLabels };
}

/** Applies a single natural-language update to the structured preview contract. */
export function applyAppSpecUpdate(spec: AppSpec, request: string): AppSpec {
  const update = parseAppSpecUpdate(request);
  // A project starts as an intentionally blank starter, but the first real
  // chat instruction must make that starter renderable. Preserve a blank
  // canvas only when the user explicitly asks to clear the preview; otherwise
  // carrying the starter flag forward makes every later version look empty.
  const explicitlyClearsPreview = /\b(?:clear|blank|empty|erase|wipe)\b[\s\S]*\b(?:preview|screen|canvas|app|workspace)\b/i.test(request)
    || /\b(?:preview|screen|canvas|app|workspace)\b[\s\S]*\b(?:clear|blank|empty|erase|wipe)\b/i.test(request);
  const nextThemeOptions = update.themeOptions || spec.themeOptions;
  const themeRequested = Boolean(update.themeOptions || update.showThemeSwitcher !== undefined || /\bthemes?\b/i.test(request));
  const nextFeatures = Array.from(new Set([
    ...spec.features.filter((feature) => !/^Theme options:|^Theme switcher button$/i.test(feature)),
    ...update.featureLabels,
  ]));
  let nextSections = spec.sections.filter((section) => section.id !== 'theme-controls');

  if (themeRequested) {
    const options = nextThemeOptions && nextThemeOptions.length > 0 ? nextThemeOptions : ['Light', 'Dark'];
    nextSections = [
      ...nextSections,
      {
        id: 'theme-controls',
        title: 'Theme selection',
        description: 'Choose a visual theme from the options requested for this app.',
        kind: 'feature',
        items: [...options.map((option) => `${option} theme`), ...(update.showThemeSwitcher || spec.showThemeSwitcher ? ['Themes button'] : [])],
      },
    ];
  }

  return {
    ...spec,
    prompt: spec.prompt,
    hero: { ...spec.hero, description: spec.hero.description },
    features: nextFeatures,
    sections: nextSections,
    navigation: spec.navigation,
    themeOptions: nextThemeOptions || (themeRequested && update.showThemeSwitcher ? ['Light', 'Dark'] : undefined),
    showThemeSwitcher: update.showThemeSwitcher === undefined ? spec.showThemeSwitcher : update.showThemeSwitcher,
    clearScreen: explicitlyClearsPreview ? true : false,
  };
}

/** Repairs specs written by the old renderer that stored iteration text verbatim. */
export function normalizeAppSpec(spec: AppSpec): AppSpec {
  const promptParts = spec.prompt.split(/\s*Update request:\s*/i);
  const basePrompt = promptParts[0].replace(/[.\s]+$/, '').trim() || spec.prompt;
  const cleanFeatures = spec.features.filter((feature) => !/^(add|show|include|enable|display|update|create|make)\b.*\b(theme|button|option|switcher)\b/i.test(feature));
  let normalized: AppSpec = {
    ...spec,
    prompt: basePrompt,
    hero: {
      ...spec.hero,
      description: spec.hero.description || (basePrompt.length > 180 ? `${basePrompt.slice(0, 177).trim()}…` : basePrompt),
    },
    features: cleanFeatures,
    sections: spec.sections.filter((section) => !/update request|^add\b|^show\b/i.test(section.title)),
  };
  for (const update of promptParts.slice(1)) normalized = applyAppSpecUpdate(normalized, update);
  return normalized;
}

/**
 * Reads the optional structured preview contract returned by the selected AI
 * model. The model may return a full spec or only the fields it changed. All
 * visual updates therefore come from the chat response rather than from a
 * catalog of command-specific keyword handlers.
 */
export function extractModelPreviewSpec(current: AppSpec, responseText: string): AppSpec | null {
  const fenced = responseText.match(/```(?:tagai-preview|json)\s*([\s\S]*?)```/i);
  const tagged = responseText.match(/<tagai-preview>\s*([\s\S]*?)\s*<\/tagai-preview>/i);
  const raw = (fenced?.[1] || tagged?.[1] || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const patch = parsed?.appSpec || parsed?.preview || parsed;
    if (!patch || typeof patch !== 'object') return null;
    const merged: AppSpec = {
      ...current,
      ...patch,
      hero: { ...current.hero, ...(patch.hero || {}) },
      palette: { ...current.palette, ...(patch.palette || {}) },
      sections: Array.isArray(patch.sections) ? patch.sections : current.sections,
      navigation: Array.isArray(patch.navigation) ? patch.navigation : current.navigation,
      features: Array.isArray(patch.features) ? patch.features : current.features,
      responsiveNotes: Array.isArray(patch.responsiveNotes) ? patch.responsiveNotes : current.responsiveNotes,
      // A real model update replaces the blank starter canvas unless it
      // explicitly returns clearScreen:true as part of its preview contract.
      clearScreen: typeof patch.clearScreen === 'boolean' ? patch.clearScreen : false,
    };
    if (typeof merged.appName !== 'string' || typeof merged.appType !== 'string') return null;
    return normalizeAppSpec(merged);
  } catch {
    return null;
  }
}

/**
 * Builds realistic, prompt-tailored initial records for generated application source code.
 */
export function buildTailoredRecords(appName: string, appType: string, userPrompt: string): Array<{
  id: string;
  name: string;
  category: string;
  status: 'Active' | 'Pending' | 'Completed';
  metricValue: string;
  updatedAt: string;
  notes?: string;
}> {
  const requested = deriveDynamicFeatures(userPrompt, appName);
  return requested.slice(0, 6).map((feature, index) => ({
    id: `prompt-${index + 1}`,
    name: feature,
    category: 'Requested capability',
    status: (index % 3 === 0 ? 'Active' : index % 3 === 1 ? 'Pending' : 'Completed') as 'Active' | 'Pending' | 'Completed',
    metricValue: `Item ${index + 1}`,
    updatedAt: 'From current prompt',
    notes: userPrompt.trim().slice(0, 180),
  }));

}

/**
 * Generates a minimal loading placeholder that serves as the initial scaffold
 * before the AI model generates the real application UI.
 * This placeholder contains the sentinel text that server.ts detects to trigger
 * the initialBuild code-generation pass.
 */
function generatePromptDrivenSourceCode(appName: string, userPrompt: string, features: string[]): string {
  const cleanName = toComponentName(appName);
  const appNameLiteral = JSON.stringify(appName);
  const sourcePromptLiteral = JSON.stringify(userPrompt || appName);
  const requestedFeaturesLiteral = JSON.stringify((features || []).map((feature) => String(feature)));
  const escapeJsxText = (value: string) => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\{/g, '&#123;')
    .replace(/\}/g, '&#125;');
  const featureChips = (features || [])
    .map((feature) => escapeJsxText(String(feature).trim()))
    .filter(Boolean)
    .slice(0, 8);
  const initialRecordsLiteral = JSON.stringify(buildTailoredRecords(appName, 'generic', userPrompt || appName).slice(0, 6));
  return `import React from 'react';

export default function ${cleanName}View() {
  const SOURCE_PROMPT = ${sourcePromptLiteral};
  const REQUESTED_FEATURES = ${requestedFeaturesLiteral};
  const INITIAL_RECORDS = ${initialRecordsLiteral};
  const AdaptiveControls = ${featureChips.length > 0};
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#0d111c', color: '#f4f7ff', fontFamily: 'Inter, Segoe UI, sans-serif', padding: '24px' }}>
      {/* Prompt-driven workspace · Prompt-defined records */}
      <div style={{ maxWidth: '420px', width: '100%', background: '#171d2b', border: '1px solid #2a3449', borderRadius: '18px', padding: '32px', textAlign: 'center' }}>
        <div style={{ width: '48px', height: '48px', margin: '0 auto 16px', borderRadius: '12px', background: 'rgba(99,102,241,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px' }}>⚡</div>
        <h2 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 600 }}>{${appNameLiteral}}</h2>
        <p style={{ margin: '0 0 20px', color: '#98a0b3', fontSize: '14px', lineHeight: 1.6 }}>Application workspace ready. Send prompts in Chat to generate and refine views.</p>
        ${featureChips.length > 0 ? `        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center', margin: '0 0 20px' }}>
${featureChips.map((feature) => `          <span style={{ display: 'inline-block', background: 'rgba(99,102,241,0.12)', color: '#a5b4fc', border: '1px solid rgba(99,102,241,0.25)', borderRadius: '999px', padding: '4px 10px', fontSize: '11px', fontWeight: 500 }}>${feature}</span>`).join('\n')}
        </div>
` : ''}        <span style={{ display: 'inline-block', background: 'rgba(16,185,129,0.1)', color: '#34d399', border: '1px solid rgba(16,185,129,0.2)', borderRadius: '999px', padding: '4px 14px', fontSize: '12px', fontWeight: 500 }}>✓ Live Preview Active</span>
      </div>
    </div>
  );
}
`;
}

export function generateAppSourceCode(
  appName: string,
  appType: string,
  userPrompt: string,
  features?: string[]
): string {
  return generatePromptDrivenSourceCode(appName, userPrompt, features || []);

}

/**
 * Generates the full file tree structure for a newly created application.
 */
export function generateProjectFilesForApp(
  appName: string,
  appType: string,
  rootPath: string,
  userPrompt?: string,
  features?: string[],
  appSpec?: AppSpec,
  preferredLanguage: ProjectLanguageId = 'javascript'
) {
  const cleanName = toComponentName(appName);
  const cleanPath = rootPath.replace(/\/+$/, '');
  const slug = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';
  const blankStarter = Boolean(appSpec?.clearScreen);
  const effectiveFeatures = blankStarter
    ? []
    : features && features.length > 0
    ? features
    : deriveDynamicFeatures(userPrompt || appName, appName);
  const normalizedSpec = appSpec || buildAppSpec(userPrompt || appName, {
    appName,
    appType,
    features: effectiveFeatures,
  });

  const sourceCode = blankStarter
    ? `import React from 'react';\n\nexport default function ${cleanName}View() {\n  return (\n    <div className="min-h-screen bg-[#0d111c] text-[#f4f7ff] flex flex-col items-center justify-center p-6 font-sans">\n      <div className="max-w-md w-full bg-[#171d2b] border border-[#2a3449] rounded-2xl p-6 text-center space-y-4 shadow-xl">\n        <div className="w-12 h-12 mx-auto rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center text-xl font-bold">\n          ⚡\n        </div>\n        <h2 className="text-xl font-semibold text-white capitalize">${appName}</h2>\n        <p className="text-sm text-slate-400 leading-relaxed">\n          Application workspace ready. Send prompts in Chat to generate and refine views.\n        </p>\n        <div className="pt-2 flex justify-center gap-2">\n          <span className="px-3 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">\n            ✓ Live Preview Active\n          </span>\n        </div>\n      </div>\n    </div>\n  );\n}\n`
    : generateAppSourceCode(appName, appType, userPrompt || appName, effectiveFeatures);

  const appTsxContent = `import React from 'react';
import ${cleanName}View from './components/${cleanName}View';

export default function App() {
  return (
    <div className="w-full h-full min-h-screen bg-[var(--bg,#0f1115)] text-[var(--text,#e6e8ee)] flex flex-col">
      <${cleanName}View />
    </div>
  );
}
`;

  const typesContent = `export interface AppRecord {
  id: string;
  name: string;
  category: string;
  status: 'Active' | 'Pending' | 'Completed';
  metricValue: string;
  updatedAt: string;
  notes?: string;
}

export interface ProjectMetadata {
  id: string;
  name: string;
  version: string;
  lockedPath: string;
  cloudSync: {
    provider: string;
    accountEmail: string;
    syncedAt: string;
  };
}
`;

  const mainTsxContent = `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '100vh', backgroundColor: '#0d111c', color: '#f87171', padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
          <div style={{ maxWidth: '42rem', margin: '0 auto', backgroundColor: '#171d2b', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '1rem', padding: '1.5rem', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <span style={{ fontSize: '1.5rem' }}>⚠️</span>
              <h2 style={{ fontSize: '1.125rem', fontWeight: 600, color: '#fca5a5', margin: 0 }}>Application Render Error</h2>
            </div>
            <p style={{ fontSize: '0.875rem', color: '#94a3b8', marginBottom: '0.75rem' }}>
              React caught a runtime exception while rendering this application:
            </p>
            <pre style={{ backgroundColor: '#0b0f19', color: '#fca5a5', padding: '0.75rem', borderRadius: '0.5rem', fontSize: '0.8125rem', overflowX: 'auto', border: '1px solid #334155' }}>
              {this.state.error?.message || String(this.state.error)}
            </pre>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>
);
`;

  const projectJsonContent = JSON.stringify(
    {
      name: appName,
      slug,
      lockedPath: cleanPath,
      appType,
      preferredLanguage,
      version: '1.0.0',
      features: effectiveFeatures,
      appSpec: normalizedSpec,
      cloudSync: {
        status: 'not-configured',
        note: 'No remote provider has been connected or synchronized.',
      },
    },
    null,
    2
  );

  const packageJsonContent = JSON.stringify(
    {
      name: slug,
      version: '1.0.0',
      private: true,
      type: 'module',
      main: 'electron-main.cjs',
      scripts: {
        dev: 'vite',
        build: 'tsc && vite build',
        preview: 'vite preview',
        'start:win': 'electron .',
        'package:win': 'npm run build && electron-builder --win nsis --x64',
      },
      dependencies: {
        react: '^19.0.0',
        'react-dom': '^19.0.0',
        'lucide-react': '^0.460.0',
        ...(normalizedSpec.platform === 'android' || normalizedSpec.platform === 'ios'
          ? {
              '@capacitor/core': '^6.0.0',
              '@capacitor/android': '^6.0.0',
              '@capacitor/ios': '^6.0.0',
            }
          : {}),
      },
      devDependencies: {
        '@types/react': '^19.0.0',
        '@types/react-dom': '^19.0.0',
        '@vitejs/plugin-react': '^4.3.0',
        electron: '^36.0.0',
        'electron-builder': '^26.0.0',
        typescript: '^5.6.0',
        vite: '^5.4.0',
        ...(normalizedSpec.platform === 'android' || normalizedSpec.platform === 'ios'
          ? {
              '@capacitor/cli': '^6.0.0',
            }
          : {}),
      },
      build: {
        appId: `com.tagai.${slug}`,
        productName: appName,
        directories: { output: 'release' },
        files: ['dist/**/*', 'electron-main.cjs', 'package.json'],
        win: {
          target: [{ target: 'nsis', arch: ['x64'] }],
        },
      },
    },
    null,
    2
  );

  // The generated tree is a real Vite project. The preview server executes
  // these files; it does not render an in-memory replacement UI.
  const safeHtmlTitle = appName.replace(/[<>&"']/g, '');
  const indexHtmlContent = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeHtmlTitle}</title>
    <script src="https://cdn.tailwindcss.com"></script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

  const tsconfigContent = JSON.stringify({
    compilerOptions: {
      target: 'ES2020',
      useDefineForClassFields: true,
      lib: ['ES2020', 'DOM', 'DOM.Iterable'],
      skipLibCheck: true,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      strict: true,
      forceConsistentCasingInFileNames: true,
      module: 'ESNext',
      moduleResolution: 'Bundler',
      resolveJsonModule: true,
      isolatedModules: true,
      noEmit: true,
      jsx: 'react-jsx',
    },
    include: ['src'],
  }, null, 2);

  const electronContent = `const { app, BrowserWindow } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    title: '${appName} - TagAI Windows Native Host',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  const devUrl = 'http://localhost:5173';
  const prodIndex = path.join(__dirname, 'dist', 'index.html');

  if (process.env.NODE_ENV === 'development') {
    win.loadURL(devUrl);
  } else {
    win.loadFile(prodIndex).catch(() => win.loadURL(devUrl));
  }
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
`;

  const batchContent = `@echo off
echo ========================================================
echo TagAI Automated Windows EXE Compiler: ${appName}
echo Target Path: ${cleanPath}
echo ========================================================

call npm run build
if %ERRORLEVEL% NEQ 0 (
  echo Build failed! Check TypeScript or Vite compiler output.
  pause
  exit /b %ERRORLEVEL%
)

echo Packaging standalone Windows 64-bit EXE...
call npm run package:win

echo Success! Windows installer generated in release/
pause
`;

  const readmeContent = `# ${appName}

Generated by **TagAI AppBuilder**
Locked Path: \`${cleanPath}\`
Primary language preference: **${preferredLanguage}** (guidance only; mixed-language projects are supported)
Cloud Sync: Not configured (local project storage only)

## Features
${effectiveFeatures.map((f: string) => `- ${f}`).join('\n')}

## Run Locally
\`\`\`bash
npm install
npm run dev
\`\`\`

## Compile to Native Windows EXE
\`\`\`cmd
build-win-exe.bat
\`\`\`

For a local desktop run without creating an installer:

\`\`\`cmd
npm install
npm run start:win
\`\`\`

The installer and unpacked Windows build are written to the release folder.
`;

  return [
    {
      id: `file-index-${Date.now()}`,
      name: 'index.html',
      path: `${cleanPath}\\index.html`,
      isDir: false,
      sizeBytes: indexHtmlContent.length,
      tokensEstimate: 100,
      checked: true,
      content: indexHtmlContent,
    },
    {
      id: `file-tsconfig-${Date.now()}`,
      name: 'tsconfig.json',
      path: `${cleanPath}\\tsconfig.json`,
      isDir: false,
      sizeBytes: tsconfigContent.length,
      tokensEstimate: 220,
      checked: true,
      content: tsconfigContent,
    },
    {
      id: `dir-src-${Date.now()}`,
      name: 'src',
      path: `${cleanPath}\\src`,
      isDir: true,
      checked: true,
      children: [
        {
          id: `file-app-${Date.now()}`,
          name: 'App.tsx',
          path: `${cleanPath}\\src\\App.tsx`,
          isDir: false,
          sizeBytes: appTsxContent.length,
          tokensEstimate: 920,
          checked: true,
          content: appTsxContent,
        },
        {
          id: `file-comp-${Date.now()}`,
          name: `${cleanName}View.tsx`,
          path: `${cleanPath}\\src\\components\\${cleanName}View.tsx`,
          isDir: false,
          sizeBytes: sourceCode.length,
          tokensEstimate: 1100,
          checked: true,
          content: sourceCode,
        },
        {
          id: `file-types-${Date.now()}`,
          name: 'types.ts',
          path: `${cleanPath}\\src\\types.ts`,
          isDir: false,
          sizeBytes: typesContent.length,
          tokensEstimate: 320,
          checked: true,
          content: typesContent,
        },
        {
          id: `file-main-${Date.now()}`,
          name: 'main.tsx',
          path: `${cleanPath}\\src\\main.tsx`,
          isDir: false,
          sizeBytes: mainTsxContent.length,
          tokensEstimate: 130,
          checked: true,
          content: mainTsxContent,
        },
      ],
    },
    {
      id: `file-tagai-${Date.now()}`,
      name: '.tagai',
      path: `${cleanPath}\\.tagai`,
      isDir: true,
      checked: true,
      children: [
        {
          id: `file-manifest-${Date.now()}`,
          name: 'project.json',
          path: `${cleanPath}\\.tagai\\project.json`,
          isDir: false,
          sizeBytes: projectJsonContent.length,
          tokensEstimate: 120,
          checked: true,
          content: projectJsonContent,
        },
      ],
    },
    {
      id: `file-pkg-${Date.now()}`,
      name: 'package.json',
      path: `${cleanPath}\\package.json`,
      isDir: false,
      sizeBytes: packageJsonContent.length,
      tokensEstimate: 290,
      checked: true,
      content: packageJsonContent,
    },
    {
      id: `file-electron-${Date.now()}`,
      name: 'electron-main.cjs',
      path: `${cleanPath}\\electron-main.cjs`,
      isDir: false,
      sizeBytes: electronContent.length,
      tokensEstimate: 360,
      checked: true,
      content: electronContent,
    },
    {
      id: `file-bat-${Date.now()}`,
      name: 'build-win-exe.bat',
      path: `${cleanPath}\\build-win-exe.bat`,
      isDir: false,
      sizeBytes: batchContent.length,
      tokensEstimate: 155,
      checked: true,
      content: batchContent,
    },
    {
      id: `file-readme-${Date.now()}`,
      name: 'README.md',
      path: `${cleanPath}\\README.md`,
      isDir: false,
      sizeBytes: readmeContent.length,
      tokensEstimate: 450,
      checked: true,
      content: readmeContent,
    },
    ...(normalizedSpec.platform === 'android' || normalizedSpec.platform === 'ios'
      ? [
          {
            id: `file-cap-${Date.now()}`,
            name: 'capacitor.config.ts',
            path: `${cleanPath}\\capacitor.config.ts`,
            isDir: false,
            sizeBytes: 320,
            tokensEstimate: 80,
            checked: true,
            content: `import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tagai.${slug}',
  appName: '${appName}',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      backgroundColor: '#0a0a0f',
    },
  },
};

export default config;
`,
          },
          {
            id: `file-cap-build-${Date.now()}`,
            name: 'build-android.bat',
            path: `${cleanPath}\\build-android.bat`,
            isDir: false,
            sizeBytes: 480,
            tokensEstimate: 120,
            checked: true,
            content: `@echo off
echo Building ${appName} for Android...
call npm run build
if %ERRORLEVEL% NEQ 0 ( echo Build failed! & pause & exit /b %ERRORLEVEL% )
call npx cap sync android
if %ERRORLEVEL% NEQ 0 ( echo Capacitor sync failed! & pause & exit /b %ERRORLEVEL% )
cd android
call gradlew.bat assembleDebug
if %ERRORLEVEL% NEQ 0 ( echo Android build failed! & pause & exit /b %ERRORLEVEL% )
echo Success! APK generated in android/app/build/outputs/apk/debug/
pause
`,
          },
        ]
      : []),
  ];
}

export interface ProjectAuditCheck {
  category: string;
  name: string;
  status: 'passed' | 'warning' | 'fixed';
  details: string;
}

export interface ProjectAuditResult {
  projectName: string;
  projectPath: string;
  isHealthy: boolean;
  gapCount: number;
  fixedGapsCount: number;
  checks: ProjectAuditCheck[];
  cloudSyncStatus: {
    provider: string;
    accountEmail: string;
    synced: boolean;
    checksumSha256: string;
    lastSynced: string;
  };
  filesVerified: number;
  filesInventoried: number;
  diskVerified: boolean;
  version: number;
}

/**
 * Performs a project inventory audit. Disk health is only confirmed when a
 * server-side file verification result is supplied; remote sync is reported
 * as unavailable unless an explicit verified sync result exists.
 */
export function auditProjectWorkspace(
  appName: string,
  projectPath: string,
  appType: string,
  files?: Array<{ name: string; path?: string; content?: string }>,
  syncSnapshot?: any,
  features?: string[],
  diskVerification?: { diskVerified?: boolean; filesInventoried?: number; filesVerified?: number; missingPaths?: string[]; totalBytes?: number },
): ProjectAuditResult {
  const checks: ProjectAuditCheck[] = [];
  let gapCount = 0;
  const fixedGapsCount = 0;
  const projectFiles = files || [];
  const fileNames = projectFiles.map((file) => String(file.path || file.name || '').replace(/\\/g, '/').toLowerCase());
  const relativeFileNames = fileNames;
  const hasFile = (pattern: RegExp) => fileNames.some((name) => pattern.test(name));
  const isReactProject = hasFile(/(^|\/)app\.tsx$/) || hasFile(/\.tsx$/) || hasFile(/(^|\/)package\.json$/) && projectFiles.some((file) => /react/i.test(file.content || ''));
  const isPythonProject = hasFile(/\.py$/) || hasFile(/(^|\/)(requirements\.txt|pyproject\.toml|setup\.py)$/);

  // 1. Filesystem & Path Integrity
  const pathValidation = validateExistingProjectPath(projectPath);
  checks.push({
    category: 'Filesystem',
    name: 'Project Path Format',
    status: pathValidation.valid ? 'passed' : 'warning',
    details: pathValidation.valid
      ? `The path string has an acceptable format. Filesystem existence and access were not verified by this client-side audit.`
      : pathValidation.message,
  });
  if (!pathValidation.valid) gapCount++;
  const diskVerified = diskVerification?.diskVerified === true &&
    Number(diskVerification.filesInventoried) > 0 &&
    Number(diskVerification.filesVerified) === Number(diskVerification.filesInventoried);
  checks.push({
    category: 'Filesystem',
    name: 'Disk File Verification',
    status: diskVerified ? 'passed' : 'warning',
    details: diskVerified
      ? `Verified ${diskVerification?.filesVerified || 0} supplied file entries against actual files on disk.`
      : diskVerification
        ? `Only ${diskVerification.filesVerified || 0} of ${diskVerification.filesInventoried || projectFiles.length} supplied file entries exist as regular files. Missing or unsafe paths: ${(diskVerification.missingPaths || []).slice(0, 3).join(', ') || 'verification incomplete'}.`
        : 'No server-side disk verification result was supplied. This client-side audit cannot confirm that the in-memory project inventory exists on disk.',
  });
  if (!diskVerified) gapCount++;

  // 2. Manifest is optional for imported applications. Only TagAI-created
  // React projects treat its absence as an auto-healable artifact.
  const hasManifest = hasFile(/(^|\/)(project\.json|tagai-project\.json)$/);
  if (hasManifest) {
    checks.push({ category: 'Filesystem', name: 'Project Metadata', status: 'passed', details: 'The supplied in-memory project inventory lists a project manifest; disk existence is checked separately.' });
  } else if (isReactProject) {
    checks.push({ category: 'Filesystem', name: 'TagAI Manifest (.tagai/project.json)', status: 'warning', details: 'TagAI metadata is not present. This read-only audit did not create a manifest.' });
    gapCount++;
  } else {
    checks.push({ category: 'Filesystem', name: 'Project Metadata', status: 'passed', details: 'No TagAI manifest found; this is an imported application and its original files were preserved.' });
  }

  // 3. Identify the real source technology instead of assuming React.
  const cleanCompName = `${appName.replace(/[^a-zA-Z0-9]/g, '') || 'App'}View.tsx`;
  const hasSource = hasFile(/\.(py|js|jsx|ts|tsx|cs|java|kt|cpp|c|go|rs|rb|php|html|css)$/);
  checks.push({
    category: isPythonProject ? 'Python Source' : 'Application Source',
    name: isReactProject ? `Primary Component (${cleanCompName})` : 'Existing Application Source',
    status: hasSource ? 'passed' : 'warning',
    details: hasSource
      ? `The supplied project inventory lists ${projectFiles.length} source/file entries; actual disk existence is checked separately.`
      : 'No recognized source file was found in the selected folder.',
  });
  if (!hasSource) gapCount++;

  // 4. Runtime entry is technology-aware.
  const entryName = isPythonProject
    ? relativeFileNames.find((name) => /(^|\/)(main|app|run)\.py$/.test(name))
    : isReactProject
      ? relativeFileNames.find((name) => /(^|\/)(app|main)\.(tsx|jsx|ts|js)$/.test(name))
      : relativeFileNames.find((name) => /(^|\/)(index|main|app)\.(js|ts|html|cs|java|go|rs)$/.test(name));
  checks.push({ category: 'Runtime', name: 'Application Entry', status: entryName ? 'passed' : 'warning', details: entryName ? `The supplied project inventory lists ${entryName}; disk existence is checked separately.` : 'No recognized runtime entry file was found in the supplied project inventory.' });
  if (!entryName) gapCount++;

  // 5. Dependency/schema metadata is optional and varies by technology.
  const dependencyFile = relativeFileNames.find((name) => /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|pom\.xml|cargo\.toml|go\.mod|composer\.json)$/.test(name));
  checks.push({ category: 'Dependencies', name: 'Dependency Configuration', status: dependencyFile ? 'passed' : 'warning', details: dependencyFile ? `The supplied project inventory lists ${dependencyFile.split('/').pop()}; disk existence is checked separately.` : 'No standard dependency manifest was found; dependency installation and build readiness cannot be verified.' });
  if (!dependencyFile) gapCount++;

  // 6. Windows packaging is optional; never claim to inject files during a
  // read-only audit of an imported project.
  const hasElectron = hasFile(/(^|\/)electron-main\.cjs$/);
  const hasBatch = hasFile(/(^|\/)(build-win-exe\.bat|run_app\.bat)$/);
  checks.push({ category: 'Native Desktop & EXE', name: 'Windows Desktop Executable Pipeline', status: hasElectron || hasBatch || !isReactProject ? 'passed' : 'warning', details: hasElectron || hasBatch ? 'The supplied project inventory lists Windows launcher/build files; disk existence is checked separately.' : !isReactProject ? 'Not required for this imported application type.' : 'Optional Windows launcher/build files are not present; this read-only audit did not add them.' });


  // 7. Dependency manifest check retained as a separate compatibility check.
  checks.push({ category: 'Project Configuration', name: 'Package / Runtime Configuration', status: dependencyFile ? 'passed' : 'warning', details: dependencyFile ? `The supplied project inventory lists ${dependencyFile.split('/').pop()}; disk existence is checked separately.` : 'No package or runtime configuration file detected.' });

  // 8. Cloud Sync & Snapshot Verification. A sync is only verified when the
  // caller supplies an explicit successful result and a real checksum. Never
  // synthesize an account, provider, checksum, or timestamp during an audit.
  const syncVerified = syncSnapshot?.synced === true &&
    typeof syncSnapshot?.checksumSha256 === 'string' &&
    /^sha256:[a-f0-9]{64}$/i.test(syncSnapshot.checksumSha256);
  const provider = typeof syncSnapshot?.provider === 'string' ? syncSnapshot.provider : 'Not configured';
  const accountEmail = typeof syncSnapshot?.accountEmail === 'string' ? syncSnapshot.accountEmail : 'Not connected';
  const checksumSha256 = syncVerified ? syncSnapshot.checksumSha256 : '';
  checks.push({
    category: 'Cloud Sync',
    name: 'Remote Synchronization',
    status: syncVerified ? 'passed' : 'warning',
    details: syncVerified
      ? `A successful remote sync result was supplied for ${provider} (${accountEmail}); checksum verified.`
      : 'No confirmed remote synchronization is available. This audit did not upload, download, or verify a cloud snapshot.',
  });

  const filesVerified = Number(diskVerification?.filesVerified || 0);
  const filesInventoried = Number(diskVerification?.filesInventoried ?? projectFiles.length);
  const isHealthy = gapCount === 0 && diskVerified;

  return {
    projectName: appName,
    projectPath,
    isHealthy,
    gapCount,
    fixedGapsCount,
    checks,
    cloudSyncStatus: {
      provider,
      accountEmail,
      synced: syncVerified,
      checksumSha256,
      lastSynced: syncVerified && typeof syncSnapshot?.lastSynced === 'string' ? syncSnapshot.lastSynced : 'Never verified',
    },
    filesVerified,
    filesInventoried,
    diskVerified,
    version: 1,
  };
}

/**
 * Validation rules for Windows filesystem paths and Cloud drives (UI-10).
 * Validates path shape only. Drive letters are not proof of a cloud provider or sync connection.
 */
export interface PathValidationResult {
  valid: boolean;
  type: 'success' | 'warning' | 'danger';
  message: string;
  isCloud?: boolean;
}

export function validateWindowsPath(path: string): PathValidationResult {
  const clean = path.trim();
  if (!clean) {
    return { valid: false, type: 'danger', message: 'Please specify a folder path location.' };
  }

  // Reject raw drive root like C: or C:\ or G:\
  if (/^[A-Za-z]:\\?$/.test(clean)) {
    return {
      valid: false,
      type: 'danger',
      message: 'Cannot create a project directly in a drive root. Please select or create a subfolder.',
    };
  }

  // Reject Windows protected system folders
  if (/^[A-Za-z]:\\(Windows|Program Files|Program Files \(x86\)|System Volume Information)/i.test(clean)) {
    return {
      valid: false,
      type: 'danger',
      message: 'Cannot create project inside a Windows protected system folder.',
    };
  }

  // Reject root of user profile (Users\Admin)
  if (/^[A-Za-z]:\\Users\\[^\\]+$/i.test(clean)) {
    return {
      valid: false,
      type: 'warning',
      message: 'Cannot create project directly in the user profile root. Use Documents, Source, or Projects.',
    };
  }

  // A drive-letter/path hint is not evidence that a cloud provider is connected.
  const isCloud = /^[GOT]:\\/i.test(clean) || /google drive|onedrive|tagai-vault/i.test(clean);
  if (isCloud) {
    return {
      valid: true,
      type: 'success',
      isCloud: true,
      message: 'Cloud-drive-style path detected by its name or drive letter only. TagAI has not verified provider identity, connectivity, synchronization, backup, or conflict protection.',
    };
  }

  return {
    valid: true,
    type: 'success',
    isCloud: false,
    message: 'Folder path format is acceptable. Actual existence, write permissions, filesystem type, and manifest creation have not been verified.',
  };
}

/**
 * Validation for opening an existing project. Unlike new-project validation,
 * this does not reject protected-looking locations because TagAI is not
 * creating a folder here; it only needs a concrete non-root path to inspect.
 */
export function validateExistingProjectPath(path: string): PathValidationResult {
  const clean = path.trim();
  if (!clean) return { valid: false, type: 'danger', message: 'Enter an existing project folder path.' };
  if (/^[A-Za-z]:\\?$/.test(clean)) {
    return { valid: false, type: 'danger', message: 'Choose a project folder below the drive root.' };
  }
  return {
    valid: true,
    type: 'success',
    isCloud: /^[GOT]:\\/i.test(clean) || /google drive|onedrive|tagai-vault/i.test(clean),
    message: 'Existing project path is ready to open. TagAI will not create a new folder.',
  };
}

/**
 * Detects the script or file targeted by the user prompt or project context.
 */
export function detectTargetScript(
  prompt: string,
  projectFiles?: Array<{ name: string; path?: string }>,
  defaultPrimary?: string
): string {
  const clean = prompt.trim();
  const fileList = (projectFiles || []).map((f) => {
    const rel = (f.path ? f.path.replace(/\\/g, '/') : f.name).replace(/^[a-zA-Z]:\//, '').replace(/^\/+/, '');
    return {
      name: f.name,
      relPath: rel,
    };
  });
  const basename = (value: string) => value.replace(/\\/g, '/').split('/').pop()?.toLowerCase() || value.toLowerCase();
  const chooseTarget = (matches: typeof fileList) => {
    if (matches.length === 0) return undefined;
    // Imported projects commonly retain an old root copy plus the active
    // source under src/components. Prefer the active component path when the
    // prompt only names the duplicated basename; an explicit relative path
    // still wins through the exact-match filter below.
    return matches.find((file) => /(?:^|\/)src\/components\//i.test(file.relPath)) || matches[0];
  };

  // An explicit source path in the current prompt always outranks saved
  // project metadata. This prevents a stale target from a previous malformed
  // response (for example react-dates/ionControlCenterView.tsx) from hijacking
  // a later repair that names the real component path.
  const explicitProjectPath = clean.match(/(?:^|[\s`"'(])((?:src|app|pages|components|lib|server|scripts|tests?)[/\\][A-Za-z0-9_.-]+(?:[/\\][A-Za-z0-9_.-]+)*\.[A-Za-z0-9]+)\b/i);
  if (explicitProjectPath?.[1]) {
    const rawCandidate = explicitProjectPath[1].replace(/\\/g, '/');
    // Keep the path the user explicitly named. Returning a matched basename
    // here lets stale imported metadata win later during output-path
    // resolution when the tree contains malformed package-named files.
    return rawCandidate;
  }

  // 1. Explicit mention in prompt (e.g. "in main.py", "update src/App.tsx", "fix script.js", "in index.html")
  const explicitMatch =
    clean.match(/\b(?:in|update|modify|edit|fix|change|target|file|script)\s+([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)\b/i) ||
    clean.match(/\b([a-zA-Z0-9_\-./\\]+\.(?:py|js|jsx|ts|tsx|html|css|json|bat|cmd|sh|sql))\b/i);

  if (explicitMatch && explicitMatch[1]) {
    const rawCandidate = explicitMatch[1].replace(/\\/g, '/').replace(/^\/+/, '');
    const matchStart = explicitMatch.index ?? 0;
    const contextBefore = clean.slice(Math.max(0, matchStart - 80), matchStart);
    const contextAfter = clean.slice(matchStart + explicitMatch[0].length, matchStart + explicitMatch[0].length + 24);
    // Error reports and import explanations contain paths that look like
    // project files but are actually package subpaths (for example
    // `react-dates/Calendar.css`). They must not replace the real target.
    const isDependencyMention =
      /(?:import|imports|from|package|dependency|resolve|unresolved|cannot\s+(?:find|resolve))\s*["'`:=\s]*$/i.test(contextBefore) ||
      /^["'`]?(?:from|import|package|dependency)\b/i.test(contextAfter);
    if (isDependencyMention) {
      // Continue with the project context/default target below.
    } else {
    const candidateBase = rawCandidate.split('/').pop()?.toLowerCase();
    const matches = fileList.filter(
      (f) =>
        f.relPath.toLowerCase() === rawCandidate.toLowerCase() ||
        f.name.toLowerCase() === candidateBase ||
        basename(f.name) === candidateBase ||
        f.relPath.toLowerCase().endsWith(`/${candidateBase}`)
    );
    const exactMatch = fileList.find((f) => f.relPath.toLowerCase() === rawCandidate.toLowerCase());
    const matched = exactMatch || chooseTarget(matches);
    if (matched) {
      return rawCandidate.includes('/') ? matched.name : matched.name;
    }
    // A new file path is allowed when it looks like a project-relative path.
    // A package-looking subpath with no matching project file is not a safe
    // target unless the prompt explicitly describes a local source location.
    const firstSegment = rawCandidate.split('/')[0].toLowerCase();
    const looksLikePackageSubpath = rawCandidate.includes('/') &&
      (firstSegment.startsWith('@') || firstSegment.includes('-') || firstSegment.includes('.'));
    if (!looksLikePackageSubpath || /(?:src|app|pages|components|lib|server|scripts|tests?)\//i.test(rawCandidate)) {
      return rawCandidate;
    }
    }
  }

  // 2. Primary component from chat/project
  if (defaultPrimary) {
    const normDefault = defaultPrimary.replace(/\\/g, '/').replace(/^[a-zA-Z]:\//, '').replace(/^\/+/, '');
    const nearCanonical = findCanonicalNearDuplicate(normDefault, projectFiles || [], normDefault);
    if (nearCanonical) return nearCanonical;
    const matches = fileList.filter(
      (f) =>
        f.relPath.toLowerCase() === normDefault.toLowerCase() ||
        f.name.toLowerCase() === normDefault.toLowerCase() ||
        basename(f.name) === basename(normDefault)
    );
    const matched = fileList.find((f) => f.relPath.toLowerCase() === normDefault.toLowerCase()) || chooseTarget(matches);
    if (matched) return matched.name;
  }

  // 3. Known entry points among project files
  const priorityPatterns = [
    /(?:^|\/)main\.py$/i,
    /(?:^|\/)app\.py$/i,
    /(?:^|\/)run\.py$/i,
    /(?:^|\/)src\/App\.(tsx|jsx|js|ts)$/i,
    /(?:^|\/)App\.(tsx|jsx|js|ts)$/i,
    /(?:^|\/)index\.html$/i,
    /(?:^|\/)src\/index\.(tsx|jsx|js|ts)$/i,
    /(?:^|\/)index\.(js|ts)$/i,
    /(?:^|\/)script\.js$/i,
    /(?:^|\/)main\.(js|ts)$/i,
  ];

  for (const pattern of priorityPatterns) {
    const found = fileList.find((f) => pattern.test(f.relPath) || pattern.test(f.name));
    if (found) return found.name;
  }

  // 4. First recognizable code file in projectFiles
  const firstCode = fileList.find(
    (f) =>
      /\.(py|tsx|jsx|ts|js|html)$/i.test(f.name) &&
      !/(?:vite\.config|tsconfig|package\.json|\.test\.|\.spec\.)/i.test(f.name)
  );
  if (firstCode) return firstCode.name;

  return defaultPrimary ? defaultPrimary.replace(/\\/g, '/').replace(/^[a-zA-Z]:\//, '').replace(/^\/+/, '') : 'src/App.tsx';
}

const KNOWN_CODE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'json', 'css', 'html', 'py', 'bat', 'cmd', 'sh', 'bash', 'md', 'sql', 'yaml', 'yml'
]);

function isDirectoryStructureBlock(tag: string, code: string): boolean {
  const cleanTag = (tag || '').trim().toLowerCase();
  if (cleanTag.endsWith('/') || cleanTag.endsWith('\\')) return true;
  if (/^(?:tree|dir|structure|directory|files|folder|ascii|outline)$/i.test(cleanTag)) return true;
  if (/[├└│─]/.test(code)) return true;
  const lines = code.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > 0 && lines.every((l) => l.endsWith('/') || /^[a-zA-Z0-9_\-\.\/]+$/.test(l))) {
    return true;
  }
  return false;
}

function extractFilenameFromTag(rawTag: string): string | null {
  if (!rawTag) return null;
  const clean = rawTag.trim();

  // Check for a full absolute path first. Splitting on ':' would separate the
  // drive letter from the rest of the path and leave a leading-slash value,
  // which used to be written as a bogus nested folder inside the project.
  const absolute = clean.match(/[A-Za-z]:[\\/][^\s'"`*]+\.([A-Za-z0-9]+)/);
  if (absolute) {
    const absoluteExt = absolute[1].toLowerCase();
    if (KNOWN_CODE_EXTS.has(absoluteExt)) return absolute[0].replace(/\\/g, '/');
  }

  const parts = clean.split(/[:\s=]+/);
  for (const part of parts) {
    const stripped = part.replace(/^['"`]+|['"`]+$/g, '');
    if (stripped.includes('.')) {
      const ext = stripped.split('.').pop()?.toLowerCase();
      if (ext && KNOWN_CODE_EXTS.has(ext)) {
        return stripped.replace(/\\/g, '/');
      }
    }
  }
  return null;
}

function extractFilenameFromCodeComment(code: string): string | null {
  const lines = code.split('\n').slice(0, 4);
  for (const line of lines) {
    const commentMatch = line.trim().match(/^(?:#|\/\/|\/\*|<!--|--)\s*(?:filename:?\s*|file:?\s*)?([a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9]+)/i);
    if (commentMatch && commentMatch[1]) {
      const ext = commentMatch[1].split('.').pop()?.toLowerCase();
      if (ext && KNOWN_CODE_EXTS.has(ext)) {
        return commentMatch[1].replace(/\\/g, '/');
      }
    }
  }
  return null;
}

function stripLeadingFileMarker(code: string): string {
  const lines = code.split('\n');
  const firstContentIndex = lines.findIndex((line) => line.trim().length > 0);
  if (firstContentIndex < 0 || firstContentIndex > 2) return code;

  const markerLine = lines[firstContentIndex].trim();
  // 1. Comment-prefixed filename marker (e.g. // src/foo.tsx, # filename: foo.py)
  const commentMatch = markerLine.match(/^(?:#|\/\/|\/\*+|<!--|--)\s*(?:filename:?\s*|file:?\s*)?(.+?\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|bash|md|sql|yaml|yml))\s*(?:\*\/|-->)?$/i);
  if (commentMatch) {
    lines.splice(firstContentIndex, 1);
    return lines.join('\n');
  }

  // 2. Bare filename or path without comments (e.g. "src/components/Foo.tsx", "filename: Foo.tsx")
  const bareMatch = markerLine.match(/^(?:filename:?\s*|file:?\s*)?([a-zA-Z0-9_\-./\\]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|bash|md|sql|yaml|yml))$/i);
  if (bareMatch) {
    const nextLine = lines.slice(firstContentIndex + 1).find((l) => l.trim().length > 0)?.trim() || '';
    if (/^(?:import\b|export\b|function\b|const\b|let\b|var\b|class\b|<|\/\*|\/\/|#|'use\s|"use\s)/.test(nextLine)) {
      lines.splice(firstContentIndex, 1);
      return lines.join('\n');
    }
  }

  return code;
}

function extractFilenameFromPrecedingProse(preceding: string): string | null {
  if (!preceding) return null;
  const windowText = preceding.slice(-400);

  // Match explicit keyword-prefixed filenames (file: foo.css, update foo.tsx, etc.)
  const explicit = windowText.match(/\b(?:file|filename|create|update|modify|edit|path|in|to)\b\s*[:=]?\s*[`"'\*]*([a-zA-Z0-9_\-./\\]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|md|sql))\b/i);
  if (explicit && explicit[1]) return explicit[1].replace(/\\/g, '/');

  // Match backtick-quoted filenames (e.g. `SomeView.css`:)
  const backticked = windowText.match(/`([a-zA-Z0-9_\-./\\]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|md|sql))`\s*(?::|\.|\n|$)/i);
  if (backticked && backticked[1]) return backticked[1].replace(/\\/g, '/');

  // Match bold or heading-prefixed filenames (e.g. **SomeView.css** or ## SomeView.css)
  const boldOrHeading = windowText.match(/(?:\*\*|#{1,3}\s*)([a-zA-Z0-9_\-./\\]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|md|sql))(?:\*\*)?[\s\n]*$/i);
  if (boldOrHeading && boldOrHeading[1]) return boldOrHeading[1].replace(/\\/g, '/');

  // Match any path-like filename with a directory separator (e.g. src/components/SomeView.css)
  const anyPath = windowText.match(/([a-zA-Z0-9_\-.]+[/\\][a-zA-Z0-9_\-./\\]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|md|sql))\b/i);
  if (anyPath && anyPath[1]) return anyPath[1].replace(/\\/g, '/');

  // Match a bare filename on its own line just before a code fence
  const bareFilename = windowText.match(/(?:^|\n)\s*([a-zA-Z0-9_\-.]+\.(?:tsx?|jsx?|json|css|scss|html|py|bat|cmd|sh|md|sql))\s*\n\s*$/i);
  if (bareFilename && bareFilename[1]) return bareFilename[1].replace(/\\/g, '/');

  return null;
}

/**
 * Some models echo an unresolved npm import as if it were a file heading
 * (for example `react-dates/Component.tsx`). Never let that package
 * specifier become a directory in the real project when an active target is
 * already known.
 */
function isLikelyPackageImportPath(filename: string, fallbackTargetFile?: string): boolean {
  if (!fallbackTargetFile) return false;
  const normalized = filename.replace(/\\/g, '/').replace(/^\.\//, '');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length < 2 || normalized.toLowerCase().startsWith('src/')) return false;
  const first = segments[0].toLowerCase();
  const projectRoots = new Set(['app', 'apps', 'assets', 'components', 'config', 'features', 'hooks', 'lib', 'libs', 'native', 'pages', 'public', 'scripts', 'server', 'shared', 'styles', 'test', 'tests', 'types', 'utils', 'views']);
  if (projectRoots.has(first)) return false;
  return first.startsWith('@') || first.includes('-') || first.includes('.');
}

function isMalformedGeneratedFilename(filename: string): boolean {
  const normalized = filename.replace(/\\/g, '/').trim();
  const basename = normalized.split('/').pop() || normalized;
  return basename.startsWith('-') || basename.startsWith('--') || normalized.includes('```');
}

function filenameStem(value: string): string {
  const basename = value.replace(/\\/g, '/').split('/').pop() || value;
  return basename.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

function isNearDuplicateFilename(left: string, right: string): boolean {
  const a = filenameStem(left);
  const b = filenameStem(right);
  if (!a || !b || a === b || Math.min(a.length, b.length) < 10) return false;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  const missingCharacters = longer.length - shorter.length;
  return missingCharacters >= 1 && missingCharacters <= 4 && longer.includes(shorter);
}

function findCanonicalNearDuplicate(
  filename: string,
  existingFiles: Array<{ name: string; path?: string }>,
  fallbackTargetFile?: string,
): string | null {
  if (!fallbackTargetFile) return null;
  if (filenameStem(filename) !== filenameStem(fallbackTargetFile) && !isNearDuplicateFilename(filename, fallbackTargetFile)) return null;
  const extension = filename.split('.').pop()?.toLowerCase();
  const matches = existingFiles
    .filter((file) => file.name.split('.').pop()?.toLowerCase() === extension && isNearDuplicateFilename(filename, file.name))
    .sort((left, right) => filenameStem(right.name).length - filenameStem(left.name).length);
  const canonical = matches[0];
  return canonical ? (canonical.path || canonical.name).replace(/\\/g, '/') : null;
}

function isLikelySourceImplementation(code: string, fallbackTargetFile?: string): boolean {
  if (!fallbackTargetFile) return false;
  const targetExtension = fallbackTargetFile.split('.').pop()?.toLowerCase();
  if (targetExtension === 'css' || targetExtension === 'scss' || targetExtension === 'json' || targetExtension === 'html' || targetExtension === 'bat' || targetExtension === 'cmd' || targetExtension === 'sh') return false;
  if (targetExtension === 'py') return /(?:^|\n)\s*(?:def|class)\s+[A-Za-z_]/.test(code) || /if\s+__name__\s*==/.test(code);
  return /\bexport\s+(?:default\s+)?(?:function|const|class)|\bimport\s+.+\s+from\s+['"]|\buseState\s*\(/.test(code);
}

export function resolveFullRelativePath(
  filename: string,
  existingFiles?: Array<{ name: string; path?: string }>,
  projectPath?: string,
): string {
  const stripProjectPrefix = (candidate: string) => {
    const cleanCandidate = candidate.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^[A-Za-z]:\//, '');
    if (!projectPath) return cleanCandidate;
    const root = projectPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    const rootVariants = [root, root.replace(/^[A-Za-z]:\//, '')].filter(Boolean);
    for (const rootVariant of rootVariants) {
      const prefix = `${rootVariant}/`.toLowerCase();
      if (cleanCandidate.toLowerCase().startsWith(prefix)) return cleanCandidate.slice(prefix.length);
    }
    return cleanCandidate;
  };
  const normalized = stripProjectPrefix(String(filename || ''));
  if (!normalized) return '';

  // Models sometimes emit paths rooted at the selected project folder
  // (for example Projects/Plane-Tracker/src/App.tsx). Strip that prefix
  // before the path reaches either the disk writer or the in-memory tree.
  if (!existingFiles || existingFiles.length === 0) return normalized;
  if (!normalized.includes('/')) {
    for (const f of existingFiles) {
      const rawPath = (f.path ? f.path.replace(/\\/g, '/') : f.name).replace(/^[A-Za-z]:\//, '').replace(/^\/+/, '');
      const base = rawPath.split('/').pop() || rawPath;
      if (base.toLowerCase() === normalized.toLowerCase()) return stripProjectPrefix(rawPath);
    }
    return normalized;
  }

  // Infer the project folder name from existing absolute file paths so a
  // model-emitted absolute path can be reduced to a project-relative one
  // instead of being written as a nested copy of the whole project tree.
  let projectFolder = '';
  for (const file of existingFiles) {
    const segments = (file.path || '').replace(/\\/g, '/').split('/').filter(Boolean);
    const srcIndex = segments.findIndex((segment) => segment.toLowerCase() === 'src');
    if (srcIndex > 0) {
      projectFolder = segments[srcIndex - 1];
      break;
    }
  }

  let segments = normalized.split('/').filter(Boolean);
  if (projectFolder) {
    const folderIndex = segments.findIndex((segment) => segment.toLowerCase() === projectFolder.toLowerCase());
    if (folderIndex !== -1 && folderIndex < segments.length - 1) {
      segments = segments.slice(folderIndex + 1);
    }
  }

  // If the path still contains a "src/" segment, keep from there.
  const srcIndex = segments.findIndex((segment) => segment.toLowerCase() === 'src');
  if (srcIndex > 0) {
    segments = segments.slice(srcIndex);
  }

  return segments.join('/');
}

export function resolveProjectOutputPath(
  filename: string,
  existingFiles: Array<{ name: string; path?: string }> = [],
  projectPath = '',
  fallbackTargetFile = '',
): string {
  const normalized = resolveFullRelativePath(filename, existingFiles, projectPath);
  const nearCanonical = findCanonicalNearDuplicate(normalized, existingFiles, fallbackTargetFile);
  if (nearCanonical) return resolveFullRelativePath(nearCanonical, existingFiles, projectPath);
  if (normalized.includes('/') || !fallbackTargetFile || !/\.(?:tsx?|jsx?)$/i.test(normalized)) return normalized;

  const basename = normalized.toLowerCase();
  const alreadyExists = existingFiles.some((file) => {
    const pathValue = String(file.path || file.name).replace(/\\/g, '/').toLowerCase();
    return pathValue.split('/').pop() === basename;
  });
  if (alreadyExists) {
    // A model often returns only the basename of an existing file. Preserve
    // the real tree location instead of writing a duplicate at the project
    // root (for example, NewAIProjectView.tsx beside src/).
    const existingFile = existingFiles.find((file) => {
      const pathValue = String(file.path || file.name).replace(/\\/g, '/');
      return pathValue.split('/').pop()?.toLowerCase() === basename;
    });
    if (existingFile) {
      const canonicalPath = resolveFullRelativePath(existingFile.path || existingFile.name, existingFiles, projectPath);
      if (canonicalPath) return canonicalPath;
    }
    return normalized;
  }

  const target = resolveFullRelativePath(fallbackTargetFile, existingFiles, projectPath);
  const targetDirectory = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '';
  const hasComponentDirectory = existingFiles.some((file) => /(?:^|[\\/])src[\\/]components[\\/]/i.test(file.path || file.name));
  const destination = targetDirectory || (hasComponentDirectory ? 'src/components' : '');
  return destination ? `${destination}/${normalized}` : normalized;
}

/**
 * Upserts a file into a ProjectFileNode tree, creating or updating nodes and
 * correctly placing new files into subdirectories if they match the path.
 */
export function upsertProjectFileContent(
  nodes: ProjectFileNode[],
  projectPath: string,
  filename: string,
  content: string
): ProjectFileNode[] {
  const normalizedName = resolveFullRelativePath(filename, flattenProjectNodes(nodes), projectPath);
  const baseName = normalizedName.split('/').pop() || normalizedName;
  let found = false;

  const update = (items: ProjectFileNode[]): ProjectFileNode[] =>
    items.map((node) => {
      if (node.children) return { ...node, children: update(node.children) };
      const nodePath = (node.path || '').replace(/\\/g, '/');
      const normalizedNodePath = nodePath.toLowerCase();
      const normalizedTarget = normalizedName.toLowerCase();
      const normalizedProject = projectPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      if (normalizedNodePath === `${normalizedProject}/${normalizedTarget}` || normalizedNodePath.endsWith(`/${normalizedTarget}`)) {
        found = true;
        return {
          ...node,
          name: baseName,
          content,
          sizeBytes: content.length,
          tokensEstimate: Math.ceil(content.length / 4),
        };
      }
      return node;
    });

  const updated = update(nodes);
  if (found) return updated;

  const finalAbsPath = `${projectPath.replace(/[\\/]+$/, '')}\\${normalizedName.replace(/\//g, '\\')}`;
  const newNode: ProjectFileNode = {
    id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: baseName,
    path: finalAbsPath,
    isDir: false,
    sizeBytes: content.length,
    tokensEstimate: Math.ceil(content.length / 4),
    checked: true,
    content,
  };

  const pathParts = normalizedName.split('/').filter(Boolean);
  const insertAtPath = (items: ProjectFileNode[], depth: number, parentPath: string): ProjectFileNode[] => {
    if (depth === pathParts.length - 1) return [...items, newNode];
    const directoryName = pathParts[depth];
    const directoryIndex = items.findIndex((item) => item.isDir && item.name.toLowerCase() === directoryName.toLowerCase());
    if (directoryIndex !== -1) {
      return items.map((item, index) => index === directoryIndex
        ? { ...item, children: insertAtPath(item.children || [], depth + 1, `${parentPath}/${directoryName}`) }
        : item);
    }
    const directoryPath = `${parentPath}/${directoryName}`.replace(/^\//, '');
    const directoryNode: ProjectFileNode = {
      id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: directoryName,
      path: `${projectPath.replace(/[\\/]+$/, '')}\\${directoryPath.replace(/\//g, '\\')}`,
      isDir: true,
      checked: true,
      children: insertAtPath([], depth + 1, directoryPath),
    };
    return [...items, directoryNode];
  };

  return insertAtPath(updated, 0, '');
}

function flattenProjectNodes(nodes: ProjectFileNode[]): ProjectFileNode[] {
  return nodes.flatMap((node) => node.children ? flattenProjectNodes(node.children) : [node]);
}

/**
 * Extracts all valid modified scripts/files from the model's response.
 */
export function extractAllModifiedScripts(
  responseText: string,
  fallbackTargetFile?: string,
  existingFiles?: Array<{ name: string; path?: string }>,
  projectPath?: string,
): Array<{ filename: string; code: string; language: string }> {
  let cursor = 0;
  let lastBlockEnd = 0;
  const results: Array<{ filename: string; code: string; language: string }> = [];
  const seenFiles = new Set<string>();

  while (cursor < responseText.length) {
    const fenceStart = responseText.indexOf('```', cursor);
    if (fenceStart === -1) break;
    const lineEnd = responseText.indexOf('\n', fenceStart + 3);
    const tagEnd = lineEnd === -1 ? responseText.length : lineEnd;
    const rawTag = responseText.slice(fenceStart + 3, tagEnd).trim();
    const bodyStart = lineEnd === -1 ? responseText.length : lineEnd + 1;
    const closingFence = lineEnd === -1 ? -1 : responseText.indexOf('```', bodyStart);
    const bodyEnd = closingFence === -1 ? responseText.length : closingFence;
    const inlineMetadata = rawTag.match(/^(?:[a-zA-Z0-9_+-]+)\s+(?:(?:\/\/|#|<!--)\s*)?(?:file|filename)\s*[:=]\s*([^\s]+)\s+([\s\S]*)$/i);
    const inlineLanguageAndCode = !inlineMetadata
      ? rawTag.match(/^([a-zA-Z0-9_+-]+)\s+([\s\S]+)$/)
      : null;
    const inlineCode = inlineMetadata?.[2]
      || (inlineLanguageAndCode && KNOWN_CODE_EXTS.has(inlineLanguageAndCode[1].toLowerCase()) && !/\.(?:tsx?|jsx?|json|css|html|py|bat|cmd|sh|md|sql)$/i.test(inlineLanguageAndCode[2].trim())
        ? inlineLanguageAndCode[2]
        : '');
    const rawCode = [inlineCode, responseText.slice(bodyStart, bodyEnd)].filter(Boolean).join('\n').trim();
    const code = stripLeadingFileMarker(rawCode).trim();
    const preceding = responseText.slice(lastBlockEnd, fenceStart);
    lastBlockEnd = closingFence === -1 ? responseText.length : closingFence + 3;
    cursor = lastBlockEnd;

    if (!code) continue;
    if (rawTag.toLowerCase().startsWith('tagai-preview')) continue;
    if (rawTag.toLowerCase() === 'json' && /"appName"\s*:|"appType"\s*:/i.test(code)) continue;
    if (isDirectoryStructureBlock(rawTag, code)) continue;

    let filename = extractFilenameFromTag(rawTag) ||
                   extractFilenameFromCodeComment(rawCode) ||
                   extractFilenameFromPrecedingProse(preceding);

    let language = 'typescript';
    if (!filename && results.length === 0 && fallbackTargetFile) {
      filename = fallbackTargetFile;
    } else if (!filename) {
      // A language-only fence is not an instruction to create a file. It is
      // commonly an example, verification snippet, or scratch output. Never
      // invent generated-* paths from it; the model must provide an exact
      // project-relative filename for every additional file.
      continue;
    }

    if (filename && isMalformedGeneratedFilename(filename)) {
      continue;
    }

    if (filename && isLikelyPackageImportPath(filename, fallbackTargetFile)) {
      if (isLikelySourceImplementation(code, fallbackTargetFile)) {
        filename = fallbackTargetFile || null;
      } else {
        continue;
      }
    }

    if (!filename) continue;
    filename = resolveProjectOutputPath(filename, existingFiles, projectPath, fallbackTargetFile);
    const ext = filename.split('.').pop()?.toLowerCase();
    if (ext === 'py') language = 'python';
    else if (ext === 'ts' || ext === 'tsx') language = 'typescript';
    else if (ext === 'js' || ext === 'jsx') language = 'javascript';
    else if (ext === 'html') language = 'html';
    else if (ext === 'css') language = 'css';
    else if (ext === 'bat' || ext === 'cmd') language = 'bat';
    else if (ext === 'sh' || ext === 'bash') language = 'bash';
    else if (ext === 'json') language = 'json';

    const normKey = filename.toLowerCase();
    if (!seenFiles.has(normKey)) {
      seenFiles.add(normKey);
      results.push({ filename, code, language });
    }
  }

  return results;
}

/**
 * Extracts the modified script code and target filename from the model's response.
 */
export function extractModifiedScript(
  responseText: string,
  fallbackTargetFile?: string,
  existingFiles?: Array<{ name: string; path?: string }>,
  projectPath?: string,
): { filename: string; code: string; language: string } | null {
  const all = extractAllModifiedScripts(responseText, fallbackTargetFile, existingFiles, projectPath);
  return all.length > 0 ? all[0] : null;
}

/**
 * Constructs a dynamic, issue-specific reconciliation prompt based ONLY on the
 * exact problems currently detected, so the AI model knows precisely what to do
 * and what NOT to touch.
 * No hardcoded project-specific variables or names.
 */
export function buildGenericReconcilePrompt(
  issues: string[] = [],
  targetFile?: string,
  existingFiles?: Array<{ name?: string; path?: string }>,
): string {
  const cleanIssues = (issues || [])
    .map((issue) => String(issue || '').trim())
    .filter(Boolean);

  if (cleanIssues.length === 0) {
    cleanIssues.push('The preview failed to mount or render visible content.');
  }

  // Detect which specific issue categories are actually present
  const hasSyntaxIssue = cleanIssues.some((i) =>
    /syntax|invalid assignment|unterminated|unexpected token|unbalanced|parse error/i.test(i)
  );
  const hasCssIssue = cleanIssues.some((i) =>
    /custom css class|stylesheet defines|tailwind cannot generate|unwired web styling/i.test(i)
  );
  const hasImportIssue = cleanIssues.some((i) =>
    /imports\s+["'].*?["'],\s+but no matching file exists|cannot find module|failed to resolve import/i.test(i)
  );
  const hasSelfImport = cleanIssues.some((i) => /imports itself/i.test(i));
  const hasCircularApp = cleanIssues.some((i) => /imports App, creating a circular dependency/i.test(i));
  const hasDirectRender = cleanIssues.some((i) => /calls createRoot\/render directly/i.test(i));
  const hasMissingExport = cleanIssues.some((i) => /does not export a component|export default/i.test(i));
  const hasStubIssue = cleanIssues.some((i) => /starter placeholder card|COMPONENT_IS_STUB|placeholder stub/i.test(i));
  const hasMutationIssue = cleanIssues.some((i) => /mutates the existing state value/i.test(i));
  const hasEmptyCollection = cleanIssues.some((i) => /declared empty and never populated/i.test(i));
  const hasDuplicateIssue = cleanIssues.some((i) => /duplicate|already exists|conflict/i.test(i));
  const hasUndeclaredPackage = cleanIssues.some((i) =>
    /imports undeclared package|uninstalled package|not installed in this project|context\.render is not a function|Cannot add property updater|objects are not valid as a react child/i.test(i)
  );
  const hasPreviewCrash = cleanIssues.some((i) =>
    /preview could not start|failed to fetch|rendered no visible UI|#root is empty|runtime exception/i.test(i)
  );

  const lines: string[] = [];
  lines.push('Fix the following SPECIFIC issue(s) in this project so the preview loads cleanly:');

  if (targetFile) {
    const cleanTarget = targetFile.replace(/\\/g, '/').replace(/^\.\//, '');
    lines.push(`File to update: ${cleanTarget}`);
  }

  lines.push('\nCurrent issue(s) detected:');
  cleanIssues.forEach((issue) => {
    lines.push(`- ${issue}`);
  });

  lines.push('\nRequired action(s) for this issue ONLY:');
  let stepNumber = 1;

  if (hasSyntaxIssue) {
    lines.push(`${stepNumber++}. Syntax Correction: Fix the exact syntax error(s) flagged above. For invalid assignment targets with optional chaining (e.g. \`obj?.prop = val\`), replace with \`if (obj) obj.prop = val;\` or \`obj && (obj.prop = val);\`. Verify all parentheses, braces, and JSX tags are properly closed.`);
  }

  if (hasCssIssue) {
    lines.push(`${stepNumber++}. Styling Correction: Replace the undefined custom CSS class(es) flagged above with standard Tailwind utility classes or inline styles (e.g. style={{ ... }}), or define them in an included stylesheet. Do not leave unknown class names that have no CSS rules.`);
  }

  if (hasImportIssue) {
    lines.push(`${stepNumber++}. Import Correction: Resolve the unresolvable import(s) flagged above. Either supply the missing file/export or inline the necessary component or helper function directly in this file.`);
  }

  if (hasSelfImport) {
    lines.push(`${stepNumber++}. Import Correction: Remove the self-import statement where this file imports itself.`);
  }

  if (hasCircularApp) {
    lines.push(`${stepNumber++}. Import Correction: Remove the import of App to eliminate the circular dependency.`);
  }

  if (hasDirectRender) {
    lines.push(`${stepNumber++}. Component Correction: Remove direct calls to createRoot() or ReactDOM.render(). Export a default functional React component instead.`);
  }

  if (hasMissingExport) {
    lines.push(`${stepNumber++}. Export Correction: Add \`export default function ...\` so the application entry point can import and render this component.`);
  }

  if (hasStubIssue) {
    lines.push(`${stepNumber++}. Implementation: Replace the starter placeholder stub with the real, functional application UI.`);
  }

  if (hasMutationIssue) {
    lines.push(`${stepNumber++}. State Correction: Fix the state mutation flagged above. Return a newly spread/mapped array or object instead of mutating state in place.`);
  }

  if (hasEmptyCollection) {
    lines.push(`${stepNumber++}. Data Correction: Initialize the collection with real items or guard reads from it.`);
  }

  if (hasDuplicateIssue) {
    lines.push(`${stepNumber++}. Deduplication: Remove or consolidate the duplicate script files flagged above to eliminate conflicting definitions.`);
  }

  if (hasUndeclaredPackage) {
    lines.push(`${stepNumber++}. Dependency Correction: Remove imports of uninstalled external UI packages (e.g. @chakra-ui/react, @mui/material, antd, etc.). Only React, react-dom, and lucide-react are installed. Build all UI using standard HTML elements (<div/>, <button/>, <input/>, <span/>, <h2/>, etc.) styled with Tailwind CSS classes or inline styles, and Lucide icons.`);
  }

  if (hasPreviewCrash && stepNumber === 1) {
    lines.push(`${stepNumber++}. Runtime Fix: Resolve the runtime error so the component mounts and renders visible markup in the preview container.`);
  }

  if (stepNumber === 1) {
    lines.push(`1. Specific Fix: Directly resolve the error described above: "${cleanIssues[0]}".`);
  }

  lines.push('\nScope constraints (what NOT to do):');
  lines.push('- Address ONLY the specific issue(s) listed above.');
  lines.push('- Do NOT rewrite or alter existing working logic, state, features, or UI outside of what is required to fix these exact errors.');
  lines.push('- Do NOT add unnecessary external packages or boilerplate.');
  lines.push('- Return the complete, corrected source code in one fenced code block with its exact project-relative filepath.');

  return lines.join('\n');
}


