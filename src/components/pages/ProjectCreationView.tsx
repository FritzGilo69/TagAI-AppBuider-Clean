import React, { useState, useEffect } from 'react';
import {
  Folder,
  FolderPlus,
  HardDrive,
  Cloud,
  ChevronRight,
  ArrowUpLeft,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Search,
  Plus,
  Copy,
  Check,
  Smartphone,
  ChevronLeft,
  Wrench,
  ArrowRight,
  Loader2,
  Sparkles,
  Edit2,
  FileText,
} from 'lucide-react';
import { DriveInfo, ProjectFolderInfo, ProjectLanguageId } from '../../types';
import { validateWindowsPath, validateExistingProjectPath, detectAppCreationIntent, extractExplicitProjectPath } from '../../utils/workspace';
import { DEFAULT_PROJECT_LANGUAGE } from '../../utils/projectLanguages';
import { ProjectLanguagePicker } from '../common/ProjectLanguagePicker';

interface ProjectCreationViewProps {
  onCancel: () => void;
  onProjectCreated: (
    projectPath: string,
    projectName: string,
    appType?: string,
    userPrompt?: string,
    features?: string[],
    applySmartTagging?: boolean,
    projectLanguage?: ProjectLanguageId,
    autoGenerate?: boolean
  ) => void;
  initialProjectName?: string;
  initialAppType?: string;
  initialPrompt?: string;
  initialProjectPath?: string;
  initialFeatures?: string[];
  initialProjectLanguage?: ProjectLanguageId;
  existingProjects?: Array<{
    id: string;
    title: string;
    path?: string;
    appType?: string;
    version?: number;
    lastUpdated?: number;
  }>;
  onExistingProjectSelected?: (projectId: string, projectPath?: string, projectName?: string) => void;
}

type ProjectCreationMode = 'create' | 'update';
type PromptBuilderStage = 'input' | 'questions' | 'ready';

interface BuilderQuestion {
  id: string;
  question: string;
  options: string[];
  answer: string;
}

/**
 * Dynamically derives domain-specific customization questions based on semantic
 * analysis of the user's input prompt, adapting to games, dashboards, media tools,
 * editors, productivity tools, e-commerce, or general applications.
 */
function deriveContextualQuestions(inputPrompt: string): BuilderQuestion[] {
  const p = (inputPrompt || '').toLowerCase();
  const questions: BuilderQuestion[] = [];

  const isGame = /\b(game|play|arcade|board|chess|puzzle|shooter|card|rpg|fps|platformer|simulator|quest|turn|player|score|level|enemy|boss|battle|fight|race|racer|jump|runner)\b/i.test(p);
  const isDashboard = /\b(dashboard|analytics|metrics|admin|chart|report|finance|finances|sales|revenue|stats|kpi|accounting|crypto|stock|portfolio)\b/i.test(p);
  const isMedia = /\b(music|audio|mp3|video|player|sound|song|recording|media|visualizer|synth|stream|radio|podcast|dj)\b/i.test(p);
  const isEditor = /\b(editor|cutter|converter|generator|creator|builder|designer|drawing|canvas|enhancer|filter|crop|markdown|code|writer)\b/i.test(p);
  const isProductivity = /\b(todo|task|note|notes|planner|calendar|tracker|reminder|crm|inventory|kanban|habit|bulletin)\b/i.test(p);
  const isEcommerce = /\b(store|shop|commerce|cart|checkout|product|catalog|market|item|order|pos)\b/i.test(p);

  let qId = 1;
  const addQ = (question: string, specificOptions: string[]) => {
    const opts = [...specificOptions.filter((o) => o !== 'Random' && o !== 'N/A'), 'Random', 'N/A'];
    questions.push({
      id: `q${qId++}`,
      question,
      options: opts,
      answer: 'N/A', // All answers initial value is 'N/A'
    });
  };

  if (isGame) {
    addQ('Gameplay mechanic & win condition', ['Turn-based strategy', 'Real-time arcade action', 'Grid & tile puzzle logic', 'Physics & gravity simulation', 'Defense & wave survival']);
    addQ('Difficulty curve & AI behavior', ['Casual / Easy mode', 'Balanced standard', 'Hardcore challenge', 'Adaptive AI (scales with player skill)', 'Boss & elite encounter phases']);
    addQ('Number of levels & stages', ['1 Focused arena stage', '3 Progressive stages', '5 Level campaign with boss', '10 Distinct challenge stages', 'Endless procedural generation']);
    addQ('Timer per stage & rush mode', ['No timer (relaxed play)', '30 seconds blitz per round', '60 seconds per stage', '120 seconds countdown', 'Accelerating speed per stage']);
    addQ('Visual art style & theme', ['Cyberpunk dark neon', 'Modern sleek flat UI', 'Retro 8-bit / 16-bit arcade', 'Fantasy & hand-drawn', 'Minimalist monochrome']);
    addQ('Enhanced UI & particle FX', ['Dynamic particle explosions & screen shake', 'Smooth physics animations', 'Subtle minimal transitions', 'High-contrast static UI']);
    addQ('Background music & audio', ['Full synthesized Web Audio BGM & dynamic SFX', 'Retro 8-bit chiptune SFX only', 'Ambient procedural soundscape', 'Muted / silent']);
    addQ('Player health & lives system', ['1-Hit sudden death', '3 Lives with respawn', 'Health bar with auto-regeneration', 'Checkpoints per stage', 'Infinite casual respawns']);
    addQ('Power-ups & collectibles', ['Temporary speed / shields / boosts', 'Upgrade shop between stages', 'Collectible coins / gems / stars', 'No power-ups (pure skill)']);
    addQ('Player controls & input', ['Keyboard (WASD/Arrows) & Mouse', 'Touch & Click-friendly', 'Full gamepad support', 'Customizable keybindings']);
    addQ('UI HUD & screen overlays', ['Full HUD (Score, Health, Level, Timer, Mini-map)', 'Minimalist corner overlay', 'Immersive borderless HUD']);
    addQ('Game screens & navigation loop', ['Complete loop (Title screen, How-to-play, Pause menu, Game Over, Victory screen)', 'Direct instant action']);
    addQ('Scoring & combo multipliers', ['Multiplier combos & high score table', 'Flat point scoring', 'Time-survival bonus score', 'No score tracking']);
    addQ('Save state & persistence', ['LocalStorage high score & unlocked stages', 'Session-only score', 'Export/import save code']);
    addQ('Sound settings & controls', ['In-game Mute & Volume sliders', 'Sound on/off toggle only']);
    addQ('Custom rules & sandbox mode', ['Customizable speed, gravity & difficulty sliders', 'Standard fixed rules only']);
  } else if (isDashboard) {
    addQ('Primary visualization format', ['Interactive charts (Bar, Line & Donut)', 'Summary KPI stat cards', 'Sortable & searchable data table', 'Multi-panel executive dashboard overview']);
    addQ('Data persistence & storage', ['LocalStorage with editable records', 'In-memory demo data with reset', 'Export & import JSON/CSV files']);
    addQ('Time range filtering', ['Weekly / Monthly / Yearly toggles', 'Custom calendar date range picker', 'All-time cumulative snapshot']);
    addQ('Visual theme & aesthetic', ['Modern dark executive dashboard', 'Clean minimalist light theme', 'High-contrast accessible theme']);
    addQ('Enhanced UI & animations', ['Animated chart transitions & hover tooltips', 'Compact dense data view', 'Clean flat presentation']);
    addQ('Export capabilities', ['Download as CSV & JSON', 'Copy report summary to clipboard', 'Printable PDF report view']);
    addQ('Metrics calculation & aggregates', ['Sum, Average, Min, Max & Trends', 'Percentages & growth comparisons', 'Raw totals only']);
    addQ('Search & table sorting', ['Instant fuzzy search & multi-column sort', 'Simple search box only', 'No table sorting']);
    addQ('Alerts & threshold warnings', ['Color-coded threshold alerts (Red/Yellow/Green)', 'Banner warning notifications', 'No threshold alerts']);
    addQ('Widget customization', ['Draggable & reorderable cards', 'Collapsible summary sections', 'Fixed standard layout']);
    addQ('Filter categories', ['Multi-select category dropdowns', 'Single category toggle pills', 'No category filtering']);
    addQ('Currency / unit formats', ['US Dollar ($)', 'Euro (€)', 'Generic count / points', 'Percentage (%)']);
    addQ('Data generator / mock feed', ['Simulate live incoming updates every few seconds', 'Static realistic sample dataset', 'Empty starter canvas']);
    addQ('Navigation style', ['Sidebar menu with section links', 'Top tabbed navbar', 'Single-page scroll']);
    addQ('User roles / profile view', ['Admin vs Viewer simulated views', 'Single user profile', 'No auth controls']);
    addQ('Summary insights panel', ['AI-powered narrative key takeaways', 'Bullet point highlights', 'No text summary']);
  } else if (isMedia) {
    addQ('Audio/Media source', ['Upload local audio/media files', 'Preset synthesizer / generator', 'Built-in library of samples']);
    addQ('Waveform & visualizer', ['Live audio frequency spectrum visualizer', 'Waveform timeline scrubber', 'Minimalist compact playback bar']);
    addQ('Playback & volume controls', ['Volume slider, loop toggle & seek', 'Play, pause, skip & restart', 'Pitch & speed / equalizer adjustments']);
    addQ('Visual UI style', ['Studio dark theme with glowing accents', 'Clean modern media player', 'Retro tape / cassette interface']);
    addQ('Audio effects & filters', ['Synthesized effects (reverb, echo, bass)', 'Basic volume normalization', 'Clean unprocessed output']);
    addQ('File export / saving', ['Export processed file / clip', 'Save playlist to local storage', 'Session playback only']);
    addQ('Playlist & track queue', ['Multi-track queue with drag reorder', 'Single track player only', 'Category album folders']);
    addQ('Metadata & ID3 tags', ['Track title, artist, duration & cover art', 'Filename only', 'No metadata display']);
    addQ('Trim & split precision', ['Millisecond precision markers', 'Drag selection handles on waveform', 'Fixed chunk cutter']);
    addQ('Keyboard media shortcuts', ['Space to play/pause, Arrow keys to seek', 'Full custom shortcut map', 'Mouse click only']);
    addQ('Visualizer color scheme', ['Neon cyan & purple gradient', 'Monochrome green phosphor', 'Warm sunset glow', 'Single solid accent']);
    addQ('Equalizer bands', ['5-Band graphic equalizer', 'Bass / Mid / Treble knobs', 'Flat balance only']);
    addQ('Looping options', ['Loop single track', 'Loop selection region', 'Play once and stop']);
    addQ('Mute & solo channels', ['Left / Right channel balance & mute', 'Master volume only']);
    addQ('Export audio quality', ['Original lossless WAV format', 'Compressed MP3 / OGG', 'Raw audio buffer data']);
    addQ('Responsive player mode', ['Full studio view + Mini floating player', 'Desktop studio only', 'Compact mobile card']);
  } else if (isEditor) {
    addQ('Editing workflow', ['Visual interactive drag-and-drop / canvas', 'Form inputs with live instant preview', 'Multi-step wizard editor']);
    addQ('Undo & history stack', ['Full undo / redo history stack (Ctrl+Z / Ctrl+Y)', 'Reset to initial state button only', 'Live autosave without undo']);
    addQ('File import & export', ['Import files (JSON, images, text) & Export', 'Copy generated output to clipboard', 'Download rendered asset file']);
    addQ('Enhanced UI layout', ['Split screen (Controls + Live Preview)', 'Floating toolbar over canvas', 'Tabbed configuration panels']);
    addQ('Theme & styling', ['Modern dark creative suite', 'Clean light productivity layout', 'High contrast focused view']);
    addQ('Feature scope', ['Full comprehensive toolset', 'Quick focused utility', 'Customizable presets included']);
    addQ('Canvas zooming & panning', ['Smooth zoom (mouse wheel) & space-drag pan', 'Fit to screen toggle', 'Fixed canvas size']);
    addQ('Layer management', ['Multi-layer stack with visibility & lock toggles', 'Single layer canvas', 'Grouped element layers']);
    addQ('Grid & snapping', ['Snap to grid & alignment guides', 'Freeform positioning', 'Pixel-perfect coordinate inputs']);
    addQ('Color picker & palette', ['Hex, RGB, HSL picker with saved swatches', 'Preset palette buttons only', 'Simple color dropdown']);
    addQ('Keyboard shortcuts', ['Comprehensive shortcuts (Delete, Duplicate, Move)', 'Basic shortcuts only', 'No keyboard shortcuts']);
    addQ('Templates & starter presets', ['Library of pre-designed templates', 'Blank project only', 'Random template on start']);
    addQ('Text tool & typography', ['Rich text with font, weight & size options', 'Simple single font label', 'No text tool']);
    addQ('Filter / adjustment sliders', ['Brightness, Contrast, Saturation, Blur sliders', 'Preset one-click filters', 'No image filters']);
    addQ('Auto-save & recovery', ['Auto-save to LocalStorage every edit', 'Manual Save button only']);
    addQ('Status bar & coordinates', ['Real-time mouse coordinates & canvas dimensions', 'Clean borderless canvas']);
  } else if (isProductivity) {
    addQ('Layout & view style', ['Interactive Kanban board & columns', 'Categorized checklist with tags', 'Calendar / timeline agenda view', 'Simple minimal list']);
    addQ('Data persistence', ['LocalStorage auto-save (retains entries)', 'Export to JSON / markdown', 'In-memory session only']);
    addQ('Priority & categories', ['Color-coded priority tags (High/Med/Low)', 'Custom user categories / folders', 'Simple unranked items']);
    addQ('Search & filtering', ['Instant search filter & sorting', 'Status filter tabs (Active/Completed)', 'No search / simple scroll']);
    addQ('With timer / notifications', ['Pomodoro / countdown timer per task', 'Due date badges', 'No timer / simple list']);
    addQ('Enhanced UI & animations', ['Smooth drag reorder & checkmark animations', 'Clean flat minimalist design', 'Compact dense spreadsheet style']);
    addQ('Due dates & deadlines', ['Date picker with overdue highlight', 'Today / Tomorrow / Later buckets', 'No due dates']);
    addQ('Subtasks & checklists', ['Nested subtasks with progress bar', 'Single task description only', 'Multi-level outline']);
    addQ('Task notes & details', ['Expandable modal / drawer with rich notes', 'Inline short description', 'Title only']);
    addQ('Sorting options', ['Sort by priority, due date, creation date & title', 'Manual drag-and-drop order only', 'Default chronological']);
    addQ('Theme & color accents', ['Dark mode with vibrant accent pills', 'Clean paper-white light theme', 'System theme adaptive']);
    addQ('Batch operations', ['Select all, batch complete, batch delete', 'Single item actions only']);
    addQ('Stats & productivity score', ['Daily completed counter & streak tracker', 'Total task count badge', 'No statistics']);
    addQ('Keyboard shortcuts', ['Enter to add, Esc to cancel, Space to toggle', 'Click only']);
    addQ('Archive / history view', ['Completed items archived to separate history tab', 'Strikethrough in main list', 'Auto-delete completed']);
    addQ('Export & backup', ['Export all tasks as JSON / CSV / Markdown', 'Copy task list to clipboard', 'No export']);
  } else if (isEcommerce) {
    addQ('Product catalog layout', ['Grid of product cards with images & prices', 'Searchable inventory list with stock counts', 'Featured carousel + category tabs']);
    addQ('Shopping cart & checkout', ['Slide-out cart drawer with subtotal & checkout modal', 'Direct buy modal with order summary', 'Simple item reservation list']);
    addQ('Filters & search', ['Price range slider & category filters', 'Instant keyword search & sort by price/rating', 'Simple category tabs only']);
    addQ('Data persistence', ['Persist cart & order history in LocalStorage', 'Reset on refresh / demo state', 'Export receipt as JSON / text']);
    addQ('Visual theme', ['Modern luxury dark storefront', 'Clean crisp retail light theme', 'Vibrant playful boutique style']);
    addQ('Feature scope', ['Complete store with reviews & promo code input', 'Core catalog & cart workflow', 'Admin inventory editor included']);
    addQ('Product variant options', ['Size, Color & Quantity selectors', 'Single variant per product']);
    addQ('Stock indicator badges', ['"In Stock", "Only 2 Left", "Out of Stock" badges', 'Hide stock count']);
    addQ('Discount & coupon code', ['Interactive promo code field with instant discount', 'Fixed seasonal discount banner', 'No discount codes']);
    addQ('Customer reviews & ratings', ['5-Star rating system with customer reviews modal', 'Average star badge only', 'No ratings']);
    addQ('Wishlist & favorites', ['Heart icon to save items to wishlist', 'Cart only']);
    addQ('Shipping calculation', ['Free shipping progress bar ($50 minimum)', 'Flat shipping fee added at checkout', 'No shipping fees']);
    addQ('Order confirmation screen', ['Interactive receipt with tracking number & print', 'Simple alert popup', 'Reset back to store']);
    addQ('Product image gallery', ['Multi-image gallery with thumbnail switcher', 'Single main image preview', 'Placeholder icon']);
    addQ('Currency symbol', ['USD ($)', 'EUR (€)', 'GBP (£)', 'CAD ($)']);
    addQ('Order history log', ['View past completed orders list in modal', 'Current order only']);
  } else {
    addQ('Layout & navigation', ['Sidebar navigation with main workspace', 'Single-page responsive cards', 'Tabbed multi-view dashboard', 'Centered focused tool view']);
    addQ('Data storage & persistence', ['Auto-save state in LocalStorage', 'In-memory state with reset button', 'Export & import configuration files']);
    addQ('Visual theme & styling', ['Modern dark theme with accent highlights', 'Clean minimalist light theme', 'Retro style with custom fonts', 'System adaptive theme']);
    addQ('Interactivity & animations', ['Fluid animations & micro-interactions', 'Instant inline editing & keyboard shortcuts', 'Standard clean form controls']);
    addQ('Scope & completeness', ['Complete application with dialogs & settings', 'Core focused utility', 'Interactive demo with pre-populated samples']);
    addQ('Export & sharing', ['Copy formatted output to clipboard', 'Download data file (JSON/text)', 'No export needed']);
    addQ('Search & filtering', ['Instant search filter & sorting', 'Category tab filters', 'No search needed']);
    addQ('Status & feedback notifications', ['Toast notifications for actions (Save, Delete)', 'Inline success/error badges', 'Subtle status bar text']);
    addQ('Modal dialogs & confirmations', ['Confirmation modals before destructive actions', 'Direct execution with undo', 'Standard browser alerts']);
    addQ('Responsive design', ['Desktop + Mobile responsive drawer layout', 'Desktop-first full screen workspace', 'Compact mobile-first layout']);
    addQ('Form validation & inputs', ['Live validation with instant error messages', 'Submit-time validation', 'Flexible permissive inputs']);
    addQ('Keyboard navigation', ['Full keyboard shortcuts for primary actions', 'Standard Tab/Enter navigation']);
    addQ('Help & onboarding', ['Quick start guide / How-to tooltip modal', 'Inline explanatory helper text', 'Clean interface without tooltips']);
    addQ('Header & status bar', ['Top bar with app title, status indicator & actions', 'Minimalist header only']);
    addQ('Reset & clear data', ['"Reset to defaults" button with confirmation', 'Manual editing only']);
    addQ('Performance & feel', ['Snappy instant state updates with optimistic UI', 'Standard React state transitions']);
  }

  return questions;
}

function cleanSlug(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'MyProject';
}

/**
 * Generate timestamp in ddmmyy_hhmm format (24-hour)
 * Example: 15_0125_1430 for Jan 15, 2025 at 2:30 PM
 */
function generateTimestamp(): string {
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = String(now.getFullYear()).slice(-2);
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${day}${month}${year}_${hours}${minutes}`;
}

export const ProjectCreationView: React.FC<ProjectCreationViewProps> = ({
  onCancel,
  onProjectCreated,
  initialProjectName,
  initialAppType,
  initialPrompt,
  initialProjectPath,
  initialFeatures,
  initialProjectLanguage,
  existingProjects = [],
  onExistingProjectSelected,
}) => {
  const defaultName = initialProjectName?.trim() || 'New-AI-Project';
  const requestedPath = initialProjectPath?.trim() || extractExplicitProjectPath(initialPrompt || '') || '';
  
  // Get default project folder from settings (defaults to C:\Projects)
  const getDefaultProjectFolder = () => {
    try {
      const saved = localStorage.getItem('tagai_default_project_folder');
      return saved ? JSON.parse(saved) : 'C:\\Projects';
    } catch {
      return 'C:\\Projects';
    }
  };
  
  const requestedParent = requestedPath
    ? (() => {
        const normalized = requestedPath.replace(/[\\/]+$/, '');
        const separatorIndex = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
        const parent = separatorIndex >= 0 ? normalized.slice(0, separatorIndex) : normalized;
        return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : (parent || getDefaultProjectFolder());
      })()
    : getDefaultProjectFolder();
  const initialDrive = requestedParent.match(/^[A-Za-z]:/)?.[0]?.toUpperCase() || '';
  const [selectedDrive, setSelectedDrive] = useState<string>(initialDrive);
  const [availableDrives, setAvailableDrives] = useState<DriveInfo[]>([]);
  const [driveLoadError, setDriveLoadError] = useState<string>('');
  const [currentPath, setCurrentPath] = useState<string>(requestedParent);
  const [serverFolders, setServerFolders] = useState<ProjectFolderInfo[]>([]);
  const [folderLoadError, setFolderLoadError] = useState<string>('');
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [projectName, setProjectName] = useState<string>(defaultName);
  const [folderSlug, setFolderSlug] = useState<string>(cleanSlug(defaultName));
  const [selectedFolder, setSelectedFolder] = useState<string>(requestedPath || `${requestedParent}\\${cleanSlug(defaultName)}`);
  const [showFolderBrowser, setShowFolderBrowser] = useState(false); // Folder browser toggle (default hidden)

  // Application prompt & specification state
  const [appPrompt, setAppPrompt] = useState<string>(initialPrompt || '');
  const [appType, setAppType] = useState<string>(initialAppType || 'generic');
  const [features, setFeatures] = useState<string[]>(initialFeatures || []);
  const [projectLanguage, setProjectLanguage] = useState<ProjectLanguageId>(initialProjectLanguage || DEFAULT_PROJECT_LANGUAGE);

  // Prompt Builder state
  const [promptStage, setPromptStage] = useState<PromptBuilderStage>('input');
  const [builderQuestions, setBuilderQuestions] = useState<BuilderQuestion[]>([]);
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);
  const [compiledPrompt, setCompiledPrompt] = useState('');
  const [promptRules, setPromptRules] = useState(''); // Rules section
  const [rawInputPrompt, setRawInputPrompt] = useState(initialPrompt || '');

  // Main Workflow Tab: 'prompt' (Prompt Builder) vs 'location' (Path & Folder Location)
  const [activeMainTab, setActiveMainTab] = useState<'prompt' | 'location'>('prompt');

  // Mobile UI tab: 'drives' | 'folders'
  const [mobileTab, setMobileTab] = useState<'drives' | 'folders'>('drives');

  const [showNewFolderModal, setShowNewFolderModal] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [filterSearch, setFilterSearch] = useState<string>('');
  const [copiedPath, setCopiedPath] = useState(false);
  const [flowMode, setFlowMode] = useState<ProjectCreationMode>('create');
  const [updatePath, setUpdatePath] = useState<string>('');
  const [updatePathError, setUpdatePathError] = useState<string>('');
  const [showUpdateBrowser, setShowUpdateBrowser] = useState(false);

  // Drive and folder listings are always sourced from the host filesystem.
  // If the host bridge is unavailable, the UI shows an explicit error instead of mock data.
  useEffect(() => {
    let mounted = true;
    setDriveLoadError('');
    fetch('/api/fs/drives')
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || `Unable to discover drives (HTTP ${response.status}).`);
        if (!Array.isArray(data?.drives)) throw new Error('The filesystem returned an invalid drive listing.');
        return data;
      })
      .then((data) => {
        if (!mounted) return;
        const drives = data.drives as DriveInfo[];
        setAvailableDrives(drives);
        const matching = drives.find((drive: DriveInfo) => drive.letter.toUpperCase() === initialDrive);
        if (matching) setSelectedDrive(matching.letter);
        else if (!initialDrive && drives.length) setSelectedDrive(drives[0].letter);
      })
      .catch((error: unknown) => {
        if (mounted) {
          setAvailableDrives([]);
          setDriveLoadError(error instanceof Error ? error.message : 'Drive discovery failed.');
        }
      });
    return () => { mounted = false; };
  }, [initialDrive]);

  useEffect(() => {
    let mounted = true;
    setIsLoadingFolders(true);
    setServerFolders([]);
    setFolderLoadError('');
    fetch(`/api/fs/list?dir=${encodeURIComponent(currentPath)}`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || `Unable to read this folder (HTTP ${response.status}).`);
        if (!Array.isArray(data?.folders)) throw new Error('The filesystem returned an invalid folder listing.');
        return data;
      })
      .then((data) => {
        if (mounted) setServerFolders(data.folders);
      })
      .catch((error) => {
        if (mounted) {
          setServerFolders([]);
          setFolderLoadError(error instanceof Error ? error.message : 'Unable to read this folder.');
        }
      })
      .finally(() => {
        if (mounted) setIsLoadingFolders(false);
      });
    return () => { mounted = false; };
  }, [currentPath]);

  // Sync selectedFolder when projectName or folderSlug changes
  const handleProjectNameChange = (val: string) => {
    setProjectName(val);
    const slug = cleanSlug(val);
    setFolderSlug(slug);
    setSelectedFolder(`${currentPath}\\${slug}`);
  };

  // Sync app creation details when user changes prompt (input stage only)
  const handlePromptChange = (val: string) => {
    setRawInputPrompt(val);
    if (val.trim()) {
      const detected = detectAppCreationIntent(val, true);
      if (detected.isAppCreation) {
        setProjectName(detected.appName);
        const slug = cleanSlug(detected.appName);
        setFolderSlug(slug);
        setSelectedFolder(`${currentPath}\\${slug}`);
        setAppType(detected.appType);
        setFeatures(detected.suggestedFeatures || []);
      }
    }
  };

  // ── Prompt Builder logic ───────────────────────────────────────────────────

  const handleBuildPrompt = async () => {
    const trimmed = rawInputPrompt.trim();
    if (!trimmed) return;
    setPromptStage('questions');
    setIsGeneratingQuestions(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `You are an expert full-stack systems and game architect. Generate 14 to 16 in-depth, diverse customization and specification questions tailored specifically for this project: "${trimmed}".
Cover mechanics, state persistence, rules, progression, timers, visual styling, animations, particle FX, audio & music, player lives/health, controls, UI HUD, game screens/workflow loop, scoring, and custom settings.
Every question MUST provide 3 to 5 realistic multiple-choice options, and MUST ALWAYS include "Random" and "N/A" as the last two options.
Output MUST be ONLY a raw JSON array of objects with keys: "id" (string), "question" (string), "options" (array of strings). Do not include any markdown or text outside the JSON.`,
          workspace: 'general',
        }),
      });
      let questions: BuilderQuestion[] = [];
      if (res.ok) {
        const data = await res.json();
        const text: string = data?.response || data?.content || data?.message || '';
        const jsonMatch = text.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[0]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              questions = parsed.map((q: any, idx: number) => {
                const opts: string[] = Array.isArray(q.options)
                  ? q.options.filter((o: any) => typeof o === 'string' && o.trim())
                  : [];
                if (!opts.some((o) => o.trim().toLowerCase() === 'random')) opts.push('Random');
                if (!opts.some((o) => o.trim().toLowerCase() === 'n/a')) opts.push('N/A');
                return {
                  id: q.id || `q${idx + 1}`,
                  question: String(q.question || `Specification ${idx + 1}`),
                  options: opts,
                  answer: 'N/A', // All answers initial value is 'N/A'
                };
              });
            }
          } catch { /* Malformed optional question metadata falls back to contextual defaults. */ }
        }
      }
      setBuilderQuestions(questions.length > 0 ? questions : deriveContextualQuestions(trimmed));
    } catch {
      setBuilderQuestions(deriveContextualQuestions(trimmed));
    } finally {
      setIsGeneratingQuestions(false);
    }
  };

  const handleSkipBuilder = () => {
    const trimmed = rawInputPrompt.trim();
    setAppPrompt(trimmed);
    // Auto-fill project name from intent detection
    if (trimmed) {
      const detected = detectAppCreationIntent(trimmed, true);
      if (detected.isAppCreation) {
        setProjectName(detected.appName);
        const slug = cleanSlug(detected.appName);
        setFolderSlug(slug);
        setSelectedFolder(`${currentPath}\\${slug}`);
        setAppType(detected.appType);
        setFeatures(detected.suggestedFeatures || []);
      }
    }
    setCompiledPrompt(trimmed);
    setPromptStage('ready');
  };

  const handleAnswerSelect = (questionId: string, answer: string) => {
    setBuilderQuestions(prev => prev.map(q => q.id === questionId ? { ...q, answer } : q));
  };

  const handleGenerateApp = () => {
    const basePrompt = rawInputPrompt.trim();
    const answered = builderQuestions.filter(q => q.answer && q.answer !== 'N/A');
    const specs: string[] = [];
    answered.forEach(q => {
      if (q.answer === 'Random') {
        const nonRandom = q.options.filter(o => o !== 'Random' && o !== 'N/A');
        const picked = nonRandom.length > 0 ? nonRandom[Math.floor(Math.random() * nonRandom.length)] : 'Randomized';
        specs.push(`${q.question}: ${picked} (randomly selected)`);
      } else {
        specs.push(`${q.question}: ${q.answer}`);
      }
    });
    const configStr = specs.join(', ');
    const compiled = configStr
      ? `${basePrompt}. Specifications: ${configStr}. Complete, fully functional UI and interactive implementation.`
      : basePrompt;
    setCompiledPrompt(compiled);
    setAppPrompt(compiled);
    // Auto-fill project name from intent
    const detected = detectAppCreationIntent(compiled, true);
    if (detected.isAppCreation && detected.appName) {
      // Only auto-fill if name is concise
      const isShort = detected.appName.length <= 30 && !detected.appName.includes('\\n');
      if (isShort) {
        setProjectName(detected.appName);
        const slug = cleanSlug(detected.appName);
        setFolderSlug(slug);
        setSelectedFolder(`${currentPath}\\\\${slug}`);
      }
      // Always set type and features
      setAppType(detected.appType);
      setFeatures(detected.suggestedFeatures || []);
    }
    setPromptStage('ready');
  };

  // ── Folder browser helpers ────────────────────────────────────────────────

  const currentFolderList: ProjectFolderInfo[] = serverFolders;

  const filteredFolders = currentFolderList.filter((f) =>
    f.name.toLowerCase().includes(filterSearch.toLowerCase().trim())
  );

  const handleDriveSelect = (driveLetter: string) => {
    const drive = availableDrives.find((item) => item.letter === driveLetter);
    if (!drive) return;
    setSelectedDrive(driveLetter);
    const root = driveLetter.endsWith(':') ? `${driveLetter}\\` : driveLetter;
    setCurrentPath(root);
    setSelectedFolder(`${root}${folderSlug}`);
    setMobileTab('folders');
  };

  const handleFolderClick = (folder: ProjectFolderInfo) => {
    setSelectedFolder(folder.path);
    setProjectName(folder.name);
    setFolderSlug(cleanSlug(folder.name));
  };

  const handleFolderDoubleClick = (folder: ProjectFolderInfo) => {
    setCurrentPath(folder.path);
    setSelectedFolder(`${folder.path}\\${folderSlug}`);
  };

  const navigateUp = () => {
    const normalized = currentPath.replace(/[\\/]+$/, '');
    const driveRoot = normalized.match(/^[A-Za-z]:$/);
    if (driveRoot) return;
    const separator = currentPath.includes('\\') ? '\\' : '/';
    let parent = normalized.replace(/[\\/][^\\/]+$/, '') || separator;
    if (/^[A-Za-z]:$/.test(parent)) parent = `${parent}\\`;
    setCurrentPath(parent);
    setSelectedFolder(`${parent.replace(/[\\/]+$/, '')}${separator}${folderSlug}`);
  };

  const handleCreateNewFolder = async () => {
    const requestedName = newFolderName.trim();
    if (!requestedName || folderLoadError || isLoadingFolders) return;
    try {
      const response = await fetch('/api/fs/create-directory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessionStorage.getItem('tagai_session_token') || '' },
        body: JSON.stringify({ parentPath: currentPath, name: requestedName }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Unable to create the folder.');
      if (!data?.folder?.path) throw new Error('The server did not confirm the created folder.');
      setServerFolders((folders) => [...folders.filter((folder) => folder.path !== data.folder.path), data.folder]);
      // The newly created folder is the parent workspace; the generated app
      // itself is created inside it using the current project name.
      setCurrentPath(data.folder.path);
      setSelectedFolder(`${data.folder.path}\\${folderSlug}`);
      setNewFolderName('');
      setShowNewFolderModal(false);
    } catch (error) {
      setFolderLoadError(error instanceof Error ? error.message : 'Unable to create the folder.');
    }
  };

  // Validation rules (UI-10 and Cloud Sync)
  const validation = validateWindowsPath(selectedFolder);

  const handleConfirm = () => {
    if (validation.valid) {
      // Generate timestamp for project name: "initial prompt_ddmmyy_hhmm"
      const timestamp = generateTimestamp();
      const baseProjectName = projectName.trim() || 'MyProject';
      const projectNameWithTimestamp = `${baseProjectName}_${timestamp}`;
      
      // Ensure the created folder exactly matches the timestamped project name
      const effectiveSlug = cleanSlug(projectNameWithTimestamp) || folderSlug || 'MyProject';
      const isExplicitRequestedPath = Boolean(
        requestedPath
        && selectedFolder.replace(/[/\\]+$/, '').toLowerCase() === requestedPath.replace(/[/\\]+$/, '').toLowerCase(),
      );
      const finalPath = isExplicitRequestedPath || selectedFolder.endsWith(effectiveSlug)
        ? selectedFolder
        : `${currentPath}\\${effectiveSlug}`;
      const effectivePrompt = appPrompt.trim() || baseProjectName;
      // Append rules if provided
      const finalPrompt = promptRules.trim() 
        ? `${effectivePrompt}\n\nRules:\n${promptRules.trim()}`
        : effectivePrompt;
      const detected = detectAppCreationIntent(finalPrompt, true);
      const finalFeatures = features.length > 0 ? features : detected.suggestedFeatures || [];
      
      // Pass autoGenerate=false to prevent automatic prompt execution
      onProjectCreated(finalPath, projectNameWithTimestamp, 'generic', finalPrompt, finalFeatures, false, projectLanguage, false);
    }
  };


  const handleCopyPath = () => {
    navigator.clipboard.writeText(selectedFolder);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1500);
  };

  const updateFolderList: ProjectFolderInfo[] = serverFolders;
  const updatePathName = (pathValue: string) => {
    const normalized = pathValue.trim().replace(/[/\\]+$/, '');
    const parts = normalized.split(/[/\\]/).filter(Boolean);
    return parts[parts.length - 1] || 'Existing Application';
  };
  const handleUpdatePathChange = (value: string) => {
    setUpdatePath(value);
    setUpdatePathError('');
  };
  const handleOpenPath = async () => {
    const pathValue = updatePath.trim();
    const validationResult = validateExistingProjectPath(pathValue);
    if (!pathValue || !validationResult.valid) {
      setUpdatePathError(validationResult.message || 'Enter a valid project folder path.');
      return;
    }

    try {
      // Open in Windows Explorer / Finder / File Manager
      const response = await fetch('/api/open-explorer', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-Session-Token': sessionStorage.getItem('tagai_session_token') || ''
        },
        body: JSON.stringify({ path: pathValue })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to open folder');
      }

      // Also select the project in the app
      onExistingProjectSelected?.(`path:${pathValue}`, pathValue, updatePathName(pathValue));
    } catch (error) {
      console.error('Failed to open folder:', error);
      setUpdatePathError('Could not open folder in Explorer. Path may be invalid.');
    }
  };

  const modeChooser = (
    <section className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4 space-y-3 shadow-xs">
      <div>
        <p className="text-[13px] font-semibold text-[var(--text)]">What do you want to do?</p>
        <p className="text-[11px] text-[var(--muted)] mt-0.5">Choose the workflow first. TagAI will only show the controls needed for that job.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setFlowMode('create')}
          className={`text-left rounded-[12px] border p-3 min-h-[92px] transition-colors cursor-pointer ${flowMode === 'create' ? 'border-[var(--accent)] bg-[var(--accent)]/10 ring-1 ring-[var(--accent)]/30' : 'border-[var(--border)] hover:bg-[var(--surface-2)]'}`}
        >
          <span className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]"><FolderPlus className="w-4 h-4 text-[var(--accent)]" /> Create new app</span>
            {flowMode === 'create' && <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />}
          </span>
          <span className="block text-[11px] text-[var(--muted)] mt-2">Describe the app, choose a destination folder, and generate a new project.</span>
        </button>
        <button
          type="button"
          onClick={() => setFlowMode('update')}
          className={`text-left rounded-[12px] border p-3 min-h-[92px] transition-colors cursor-pointer ${flowMode === 'update' ? 'border-[var(--accent)] bg-[var(--accent)]/10 ring-1 ring-[var(--accent)]/30' : 'border-[var(--border)] hover:bg-[var(--surface-2)]'}`}
        >
          <span className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]"><Wrench className="w-4 h-4 text-[var(--info)]" /> Fix / update existing app</span>
            {flowMode === 'update' && <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />}
          </span>
          <span className="block text-[11px] text-[var(--muted)] mt-2">Open a saved project and continue its work in the active project chat.</span>
        </button>
      </div>
    </section>
  );

  if (flowMode === 'update') {
    return (
      <div className="flex-1 flex flex-col h-full bg-[var(--bg)] text-[var(--text)] select-text overflow-hidden">
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-[var(--border)] bg-[var(--surface)] flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[var(--surface-2)] flex items-center justify-center text-[var(--info)] border border-[var(--border)] flex-shrink-0"><Wrench className="w-5 h-5" /></div>
            <div className="min-w-0"><h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight truncate">Fix / update an existing app</h2><p className="text-[11px] sm:text-[12px] text-[var(--muted)] truncate">Choose a saved project to open its files, preview, history, and chat.</p></div>
          </div>
          <button type="button" onClick={onCancel} className="px-3 py-1.5 min-h-[38px] rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer flex-shrink-0">Cancel</button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="w-full max-w-3xl mx-auto space-y-3 sm:space-y-4">
            {modeChooser}
            <section className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4 space-y-3">
              <div className="flex items-center justify-between gap-2"><div><h3 className="text-[13px] font-semibold text-[var(--text)]">Saved projects</h3><p className="text-[11px] text-[var(--muted)] mt-0.5">Your existing project path stays unchanged.</p></div><span className="text-[10px] text-[var(--muted)]">{existingProjects.length} available</span></div>
              {existingProjects.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-[var(--border)] p-6 text-center"><Folder className="w-7 h-7 mx-auto text-[var(--muted)] mb-2" /><p className="text-[12px] font-medium text-[var(--text)]">No saved projects yet</p><p className="text-[11px] text-[var(--muted)] mt-1">Switch to "Create new app" to initialize your first project.</p><button type="button" onClick={() => setFlowMode('create')} className="mt-3 px-3 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-semibold cursor-pointer">Create new app</button></div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                   {existingProjects.map((project) => (
                     <button key={project.id} type="button" onClick={() => onExistingProjectSelected?.(project.id, project.path, project.title)} className="text-left rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-3 hover:border-[var(--accent)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer group">
                      <div className="flex items-start justify-between gap-2"><div className="flex items-center gap-2 min-w-0"><div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/10 text-[var(--accent)] flex items-center justify-center flex-shrink-0"><Folder className="w-4 h-4" /></div><div className="min-w-0"><p className="text-[12px] font-semibold text-[var(--text)] truncate">{project.title}</p><p className="text-[10px] text-[var(--muted)] uppercase tracking-wide">{project.appType || 'app'}{project.version ? ` • v${project.version}.0` : ''}</p></div></div><ArrowRight className="w-4 h-4 text-[var(--muted)] group-hover:text-[var(--accent)] flex-shrink-0" /></div>
                      <p className="mt-2 text-[10px] font-mono text-[var(--muted)] truncate" title={project.path}>{project.path || 'Path not recorded'}</p>
                      <span className="mt-2 inline-flex text-[10px] text-[var(--accent)]">Open project workspace</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
            <section className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4 space-y-3">
              <div><h3 className="text-[13px] font-semibold text-[var(--text)]">Open any existing folder</h3><p className="text-[11px] text-[var(--muted)] mt-0.5">Use this for a system that is not registered in TagAI yet.</p></div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input value={updatePath} onChange={(event) => handleUpdatePathChange(event.target.value)} placeholder="C:\\Projects\\my-existing-system" className="flex-1 h-10 rounded-[8px] bg-[var(--bg)] border border-[var(--border)] px-3 text-[12px] font-mono text-[var(--text)] placeholder:text-[var(--muted)] outline-hidden focus:border-[var(--accent)]" />
                <button type="button" onClick={handleOpenPath} className="h-10 px-4 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold cursor-pointer flex items-center justify-center gap-1.5"><Wrench className="w-3.5 h-3.5" /> Open folder</button>
              </div>
              {updatePathError && <p className="text-[11px] text-[var(--danger)] flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />{updatePathError}</p>}
              <button type="button" onClick={() => setShowUpdateBrowser((open) => !open)} className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer flex items-center gap-1"><Folder className="w-3.5 h-3.5" />{showUpdateBrowser ? 'Hide folder browser' : 'Browse drives and folders instead'}</button>
              {showUpdateBrowser && (
                <div className="rounded-[10px] border border-[var(--border)] overflow-hidden grid grid-cols-1 sm:grid-cols-[180px_1fr] min-h-[190px]">
                  <div className="p-2 bg-[var(--surface-2)] border-b sm:border-b-0 sm:border-r border-[var(--border)] space-y-1 max-h-48 overflow-y-auto">
                    {driveLoadError && <p className="px-2 py-3 text-[10px] text-rose-400" role="alert">{driveLoadError}</p>}
                    {!driveLoadError && availableDrives.length === 0 && <p className="px-2 py-3 text-[10px] text-[var(--muted)]">No accessible drives were detected.</p>}
                    {availableDrives.map((drive) => <button key={drive.letter} type="button" onClick={() => handleDriveSelect(drive.letter)} className={`w-full text-left px-2 py-2 rounded-[7px] text-[11px] cursor-pointer ${selectedDrive === drive.letter ? 'bg-[var(--accent)]/10 text-[var(--text)] border border-[var(--accent)]/40' : 'text-[var(--muted)] hover:bg-[var(--surface)]'}`}><span className="font-semibold">{drive.letter}</span><span className="block truncate text-[10px]">{drive.label}</span></button>)}
                  </div>
                  <div className="p-2 space-y-2 min-w-0">
                    <div className="flex items-center gap-2"><button type="button" onClick={navigateUp} className="p-1.5 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] cursor-pointer" aria-label="Go to parent folder"><ArrowUpLeft className="w-3.5 h-3.5" /></button><span className="text-[10px] font-mono text-[var(--muted)] truncate">{currentPath}</span></div>
                    {folderLoadError && <p className="text-[10px] text-rose-400" role="alert">{folderLoadError}</p>}
                    {isLoadingFolders && <p className="text-[10px] text-[var(--muted)]">Loading folders…</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto">{!folderLoadError && updateFolderList.map((folder) => <button key={folder.path} type="button" onClick={() => { setUpdatePath(folder.path); setUpdatePathError(''); }} onDoubleClick={() => { setCurrentPath(folder.path); setUpdatePath(folder.path); }} className="text-left px-2 py-2 rounded-[7px] border border-[var(--border)] hover:border-[var(--accent)] text-[11px] text-[var(--text)] truncate cursor-pointer"><Folder className="inline w-3.5 h-3.5 mr-1.5 text-[var(--accent)]" />{folder.name}</button>)}</div>
                    <p className="text-[10px] text-[var(--muted)]">Click a folder to select it. Double-click to browse inside it.</p>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full bg-[var(--bg)] text-[var(--text)] select-text overflow-hidden">
      {/* UI-10 Header */}
      <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-[var(--border)] bg-[var(--surface)] flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-[10px] bg-[var(--surface-2)] flex items-center justify-center text-[var(--accent)] border border-[var(--border)] flex-shrink-0">
            <FolderPlus className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight text-[var(--text)] truncate">
              Choose a project folder
            </h2>
            <p className="text-[11px] sm:text-[12px] text-[var(--muted)] truncate">
              {appPrompt ? `Generating: ${projectName}` : 'Windows local folder or Cloud Workspace path'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 min-h-[38px] rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer flex-shrink-0"
        >
          Cancel
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-h-0 p-3 sm:p-6 space-y-3 sm:space-y-4 overflow-y-auto">
        {modeChooser}

        {/* ── Main Tab Switcher: Build Prompt vs Path Location ── */}
        <div className="flex items-center gap-1.5 p-1 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] w-full max-w-md mx-auto sm:mx-0 flex-shrink-0">
          <button
            type="button"
            onClick={() => setActiveMainTab('prompt')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-[8px] text-[12px] sm:text-[13px] font-semibold transition-all cursor-pointer ${
              activeMainTab === 'prompt'
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <Sparkles className="w-4 h-4 text-[var(--accent)]" />
            <span>1. Build Prompt</span>
            {compiledPrompt && (
              <span className="w-2 h-2 rounded-full bg-emerald-400" title="Prompt compiled"></span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveMainTab('location')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-[8px] text-[12px] sm:text-[13px] font-semibold transition-all cursor-pointer ${
              activeMainTab === 'location'
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <Folder className="w-4 h-4 text-[var(--accent)]" />
            <span>2. Path Location</span>
            {validation.valid && (
              <span className="w-2 h-2 rounded-full bg-emerald-400" title="Path valid"></span>
            )}
          </button>
        </div>

        {/* ── TAB 1: AI Prompt Builder ── */}
        {activeMainTab === 'prompt' && (
          <div className="p-3.5 sm:p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                <label htmlFor="appPrompt" className="text-[13px] font-semibold text-[var(--text)]">
                  Application Prompt to Build
                </label>
                {appType && appType !== 'generic' && (
                  <span className="px-2 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[var(--accent)] font-mono text-[10px] font-semibold uppercase">
                    {appType}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-[var(--muted)]">The AI model generates the full application from this prompt specification</span>
            </div>

            {/* Stage: input */}
            {promptStage === 'input' && (
              <div className="space-y-2.5">
                <div className="flex gap-2">
                  <input
                    id="appPrompt"
                    type="text"
                    value={rawInputPrompt}
                    onChange={(e) => handlePromptChange(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && rawInputPrompt.trim()) handleBuildPrompt(); }}
                    placeholder="Describe the application, game, workflow, UI, or behavior you want"
                    className="flex-1 h-10 px-3 rounded-[8px] bg-[var(--bg)] border border-[var(--border)] text-[13px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={handleBuildPrompt}
                    disabled={!rawInputPrompt.trim()}
                    className="h-10 px-4 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-opacity flex-shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Build Prompt →
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSkipBuilder}
                    disabled={!rawInputPrompt.trim()}
                    className="text-[11px] text-[var(--muted)] hover:text-[var(--accent)] hover:underline cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Skip → use as-is
                  </button>
                </div>
                {/* Suggested Features Tags */}
                {features.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border)] flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] uppercase font-mono text-[var(--muted)] tracking-wider">Features:</span>
                    {features.map((feat, idx) => (
                      <span key={idx} className="px-2 py-0.5 rounded-[4px] bg-[var(--accent)]/10 text-[var(--accent)] border border-[var(--accent)]/20 text-[11px]">
                        {feat}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Stage: questions */}
            {promptStage === 'questions' && (
              <div className="space-y-3">
                {/* Original prompt reminder */}
                <div className="text-[11px] text-[var(--muted)] font-mono truncate" title={rawInputPrompt}>
                  Prompt: <span className="text-[var(--text)]">{rawInputPrompt}</span>
                </div>

                {isGeneratingQuestions ? (
                  <div className="flex flex-col items-center justify-center py-12 gap-3">
                    <Loader2 className="w-7 h-7 text-[var(--accent)] animate-spin" />
                    <p className="text-[12px] text-[var(--muted)]">Generating deep customization questions…</p>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[58vh] overflow-y-auto pr-1">
                      {builderQuestions.map((q) => (
                        <div key={q.id} className="p-3 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] space-y-2">
                          <p className="text-[12px] font-semibold text-[var(--text)]">{q.question}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {q.options.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => handleAnswerSelect(q.id, opt)}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                                  q.answer === opt
                                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] font-semibold shadow-xs'
                                    : 'bg-[var(--surface-2)] text-[var(--muted)] border-[var(--border)] hover:border-[var(--accent)] hover:text-[var(--text)]'
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border)]">
                      <button
                        type="button"
                        onClick={() => setPromptStage('input')}
                        className="text-[11px] text-[var(--muted)] hover:text-[var(--text)] hover:underline cursor-pointer"
                      >
                        ← Back to Edit
                      </button>
                      <button
                        type="button"
                        onClick={handleGenerateApp}
                        className="px-5 py-2.5 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs hover:opacity-90"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Compile Descriptive Prompt →
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Stage: ready */}
            {promptStage === 'ready' && (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 text-[11px] font-semibold border border-emerald-500/20">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Descriptive Prompt Ready
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPromptStage('questions')}
                      className="text-[11px] text-[var(--muted)] hover:text-[var(--text)] hover:underline cursor-pointer"
                    >
                      Adjust Answers
                    </button>
                    <span className="text-[var(--border)]">|</span>
                    <button
                      type="button"
                      onClick={() => setPromptStage('input')}
                      className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer flex items-center gap-1"
                    >
                      <Edit2 className="w-3 h-3" /> Edit Original Prompt
                    </button>
                  </div>
                </div>
                <div className="p-3.5 rounded-[8px] bg-[var(--bg)] border border-[var(--border)] text-[12px] text-[var(--text)] font-mono leading-relaxed select-all max-h-48 overflow-y-auto">
                  {compiledPrompt}
                </div>
                
                {/* Rules Section */}
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-[12px] font-medium text-[var(--text)]">
                    <FileText className="w-3.5 h-3.5 text-[var(--accent)]" />
                    Rules (Optional)
                  </label>
                  <textarea
                    value={promptRules}
                    onChange={(e) => setPromptRules(e.target.value)}
                    placeholder="Add any specific rules, constraints, or guidelines here (e.g., 'Use TypeScript', 'No external dependencies', 'Follow Material Design')..."
                    className="w-full min-h-[80px] p-3 rounded-[8px] bg-[var(--bg)] border border-[var(--border)] text-[12px] text-[var(--text)] font-mono resize-y outline-hidden focus:border-[var(--accent)]"
                  />
                  <p className="text-[10px] text-[var(--muted)]">These rules will be appended to your prompt when creating the project</p>
                </div>
                
                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveMainTab('location')}
                    className="px-5 py-2.5 rounded-[8px] bg-[#536FB5] hover:bg-[#4a63a3] text-white text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <span>Next: Choose Folder Location →</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── TAB 2: Path Location & Folder Browser ── */}
        {activeMainTab === 'location' && (
          <div className="space-y-3">
            {/* Folder Browser Toggle */}
            <div className="flex items-center justify-between p-3 rounded-[10px] bg-[var(--surface)] border border-[var(--border)]">
              <div className="flex items-center gap-2">
                <Folder className="w-4 h-4 text-[var(--accent)]" />
                <span className="text-[13px] font-medium text-[var(--text)]">Folder Browser</span>
              </div>
              <button
                type="button"
                onClick={() => setShowFolderBrowser(!showFolderBrowser)}
                className="px-3 py-1.5 rounded-[7px] bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--accent)] text-[12px] font-medium text-[var(--text)] cursor-pointer transition-colors flex items-center gap-1.5"
              >
                {showFolderBrowser ? (
                  <>
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Hide Browser
                  </>
                ) : (
                  <>
                    <ChevronRight className="w-3.5 h-3.5" />
                    Show Browser
                  </>
                )}
              </button>
            </div>

            {showFolderBrowser && (
              <>
                {/* ── Compact Drive Pills Row ── */}
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-1.5 px-2 rounded-[10px] bg-[var(--surface-2)]/60 border border-[var(--border)]">
                  <span className="text-[10px] uppercase font-mono text-[var(--muted)] tracking-wider px-1 flex-shrink-0">Drives:</span>
                  {driveLoadError && <span className="px-2 text-[10px] text-rose-400" role="alert">{driveLoadError}</span>}
                  {!driveLoadError && availableDrives.length === 0 && <span className="px-2 text-[10px] text-[var(--muted)]">No accessible drives were detected.</span>}
                  {availableDrives.map((d) => {
                const isSelected = selectedDrive === d.letter;
                return (
                  <button
                    key={d.letter}
                    type="button"
                    onClick={() => handleDriveSelect(d.letter)}
                    title={`${d.letter} ${d.label} (${d.freeGb || 0}GB free / ${d.totalGb || 0}GB)`}
                    className={`flex-shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-medium border transition-all cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] shadow-xs font-semibold'
                        : 'bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:border-[var(--accent)] hover:text-[var(--text)]'
                    }`}
                  >
                    {d.isCloud ? (
                      <Cloud className="w-3.5 h-3.5 flex-shrink-0 text-sky-400" />
                    ) : (
                      <HardDrive className="w-3.5 h-3.5 flex-shrink-0" />
                    )}
                    <span className="font-semibold">{d.letter}</span>
                    <span className="text-[10px] opacity-75">
                      {d.isCloud
                        ? (d.provider === 'google-drive' ? 'GDrive' : 'OneDrive')
                        : (d.freeGb ? `${Math.round(d.freeGb)}G free` : d.label.split(' ')[0])}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Breadcrumb Path Bar */}
            <div className="flex items-center gap-2 p-2 sm:p-2.5 rounded-[8px] bg-[var(--surface)] border border-[var(--border)]">
              <button
                type="button"
                onClick={navigateUp}
                disabled={/^[A-Za-z]:\\?$/.test(currentPath) || currentPath === '/'}
                aria-label="Navigate to parent folder"
                className="p-1.5 rounded-[4px] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed flex-shrink-0"
                title="Up one level"
              >
                <ArrowUpLeft className="w-4 h-4" />
              </button>

              <span className="text-[11px] font-mono text-[var(--muted)] hidden xs:inline">Location:</span>

              <div className="flex-1 flex items-center gap-1 font-mono text-[12px] text-[var(--text)] overflow-x-auto whitespace-nowrap scrollbar-none py-0.5">
                {currentPath.split('\\').map((segment, index, arr) => (
                  <React.Fragment key={index}>
                    <span className="font-semibold text-[var(--text)]">{segment}</span>
                    {index < arr.length - 1 && (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] flex-shrink-0" />
                    )}
                  </React.Fragment>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowNewFolderModal(true)} disabled={Boolean(folderLoadError) || isLoadingFolders}
                className="px-2.5 py-1 min-h-[34px] rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] hover:border-[var(--accent)] text-[11px] font-medium flex items-center gap-1 text-[var(--text)] cursor-pointer transition-colors flex-shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span className="hidden xs:inline">New Folder</span>
              </button>
            </div>

            {/* Folder Explorer: Full Width */}
            <div className="flex flex-col min-h-[220px] sm:min-h-[260px] border border-[var(--border)] rounded-[12px] bg-[var(--surface)] overflow-hidden">
              {/* Search filter row */}
              <div className="p-2.5 sm:p-3 border-b border-[var(--border)] flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-[var(--muted)] pointer-events-none" />
                <input
                  type="text"
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                  placeholder="Filter folders in this directory..."
                  className="flex-1 bg-transparent text-[12px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden"
                />
              </div>

              {/* Folder list */}
              <div className="flex-1 p-2.5 sm:p-3 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 auto-rows-max max-h-56">
                {folderLoadError ? (
                  <div className="col-span-full py-8 text-center text-rose-400" role="alert"><AlertTriangle className="w-7 h-7 mx-auto mb-2" /><p className="text-[13px] font-medium">Unable to read this location</p><p className="text-[11px] mt-1">{folderLoadError}</p></div>
                ) : isLoadingFolders ? (
                  <div className="col-span-full py-8 text-center text-[var(--muted)]"><Loader2 className="w-6 h-6 mx-auto mb-2 animate-spin" /><p className="text-[12px]">Reading folders…</p></div>
                ) : filteredFolders.length === 0 ? (
                  <div className="col-span-full py-8 text-center text-[var(--muted)]">
                    <Folder className="w-8 h-8 mx-auto mb-2 opacity-40 text-[var(--muted)]" />
                    <p className="text-[13px] font-medium text-[var(--text)]">No subfolders found</p>
                    <p className="text-[11px] mt-0.5">This location was read from the filesystem and contains no visible subfolders.</p>
                  </div>
                ) : (
                  filteredFolders.map((f) => {
                    const isSelected = selectedFolder === f.path;
                    return (
                      <div
                        key={f.path}
                        onClick={() => handleFolderClick(f)}
                        onDoubleClick={() => handleFolderDoubleClick(f)}
                        className={`p-3 rounded-[8px] border text-left cursor-pointer transition-all flex items-center justify-between gap-2 min-h-[46px] group ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--surface-2)] shadow-xs'
                            : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]/60'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <Folder className="w-4 h-4 text-[var(--accent)] flex-shrink-0" />
                          <span className="font-medium text-[12px] text-[var(--text)] truncate" title={f.name}>
                            {f.name}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            // Open in Windows Explorer
                            try {
                              const response = await fetch('/api/open-explorer', {
                                method: 'POST',
                                headers: { 
                                  'Content-Type': 'application/json',
                                  'X-Session-Token': sessionStorage.getItem('tagai_session_token') || ''
                                },
                                body: JSON.stringify({ path: f.path })
                              });
                              if (!response.ok) {
                                console.error('Failed to open folder in Explorer');
                              }
                            } catch (error) {
                              console.error('Error opening folder:', error);
                            }
                          }}
                          className="opacity-70 sm:opacity-0 group-hover:opacity-100 px-2 py-1 rounded-[4px] text-[10px] bg-[var(--surface-2)] sm:bg-[var(--surface)] text-[var(--accent)] hover:underline flex-shrink-0 cursor-pointer"
                          title="Open folder in Explorer"
                        >
                          Open &rarr;
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
            </>
            )}

            {/* New Folder Inline Form */}
            {showNewFolderModal && (
              <div className="p-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--accent)] flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 animate-in fade-in">
                <span className="text-[12px] font-medium text-[var(--text)]">Folder Name:</span>
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateNewFolder();
                    if (e.key === 'Escape') setShowNewFolderModal(false);
                  }}
                  placeholder="e.g. desktop-weather"
                  autoFocus
                  className="flex-1 h-9 px-3 rounded-[6px] bg-[var(--bg)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-hidden focus:border-[var(--accent)]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCreateNewFolder}
                    className="flex-1 sm:flex-none px-4 py-2 min-h-[38px] rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-medium cursor-pointer"
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewFolderModal(false)}
                    className="flex-1 sm:flex-none px-3 py-2 min-h-[38px] rounded-[6px] border border-[var(--border)] text-[var(--muted)] text-[12px] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Project Name Field with Instant Path Sync */}
            <div className="p-3.5 sm:p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <label htmlFor="projectName" className="block text-[13px] font-semibold text-[var(--text)]">
                    Project Name
                  </label>
                  <p className="text-[11px] text-[var(--muted)]">
                    A timestamp will be automatically appended (e.g., "my-app_150125_1430")
                  </p>
                </div>
                <div className="w-full sm:w-[420px] flex flex-col sm:flex-row gap-2">
                  <input
                    id="projectName"
                    type="text"
                    value={projectName}
                    onChange={(e) => handleProjectNameChange(e.target.value)}
                    placeholder="e.g. desktop weather"
                    className="min-w-0 flex-1 h-10 px-3 rounded-[8px] bg-[var(--bg)] border border-[var(--border)] text-[14px] font-medium text-[var(--text)] outline-hidden focus:border-[var(--accent)]"
                  />
                  <ProjectLanguagePicker value={projectLanguage} onChange={setProjectLanguage} />
                </div>
              </div>

              <p className="text-[11px] text-[var(--muted)]">
                Primary language for AI guidance. This does not restrict the project from using other languages when the app needs them.
              </p>

              {/* Dynamic Path Synchronization Display with Timestamp Preview */}
              <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--muted)]">Base project name:</span>
                  <span className="font-mono text-[var(--text)] font-semibold">{projectName || 'MyProject'}</span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--muted)]">Timestamp (auto-generated):</span>
                  <span className="font-mono text-[var(--accent)] font-semibold">{generateTimestamp()}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[var(--border)]">
                  <span className="text-[var(--muted)] font-semibold">Final folder name:</span>
                  <span className="font-mono text-[var(--text)] font-bold">{projectName ? `${cleanSlug(projectName)}_${generateTimestamp()}` : `MyProject_${generateTimestamp()}`}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                  <span>Full path:</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-mono text-[11px] text-[var(--text)] truncate select-all" title={`${currentPath}\\${projectName ? cleanSlug(projectName) : 'MyProject'}_${generateTimestamp()}`}>
                    {currentPath}\{projectName ? cleanSlug(projectName) : 'MyProject'}_{generateTimestamp()}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyPath}
                    className="px-2 py-1 rounded bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--border)] text-[11px] font-medium text-[var(--text)] flex items-center gap-1 cursor-pointer flex-shrink-0"
                  >
                    {copiedPath ? <Check className="w-3 h-3 text-[var(--success)]" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedPath ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="text-[10px] text-[var(--muted)] italic">
                  Format: {projectName || 'project-name'}_ddmmyy_hhmm (24-hour time)
                </p>
              </div>

              {/* Validation Feedback (UI-10) */}
              <div className="pt-2 border-t border-[var(--border)] flex items-center gap-2 text-[12px]">
                {validation.valid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-[var(--success)] flex-shrink-0" />
                    <span className="text-[var(--success)] font-medium leading-tight">{validation.message}</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-[var(--danger)] flex-shrink-0" />
                    <span className="text-[var(--danger)] font-medium leading-tight">{validation.message}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* UI-10 Footer: Selected path + Action Buttons (Responsive Mobile & Desktop) */}
      <div className="p-3 sm:px-6 sm:py-3.5 border-t border-[var(--border)] bg-[var(--surface)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 flex-shrink-0">
        <div className="flex items-center gap-2 text-[12px] min-w-0">
          <Lock className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
          <span className="text-[var(--muted)] whitespace-nowrap">Locked Path:</span>
          <span className="font-mono font-medium text-[var(--text)] truncate max-w-xs sm:max-w-md select-text" title={selectedFolder}>
            {selectedFolder}
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 flex-shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 min-h-[40px] rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[13px] sm:text-[12px] text-[var(--text)] font-medium transition-colors cursor-pointer text-center"
          >
            Cancel
          </button>

          {activeMainTab === 'prompt' ? (
            <button
              type="button"
              onClick={() => setActiveMainTab('location')}
              className="flex-1 sm:flex-none px-5 py-2.5 sm:py-2 min-h-[40px] rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 font-semibold text-[13px] sm:text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-opacity"
            >
              <span>Next: Choose Folder Location →</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setActiveMainTab('prompt')}
                className="flex-1 sm:flex-none px-3.5 py-2.5 sm:py-2 min-h-[40px] rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
              >
                ← Back to Prompt
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={!validation.valid}
                className="flex-1 sm:flex-none px-5 py-2.5 sm:py-2 min-h-[40px] rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40 font-semibold text-[13px] sm:text-[12px] flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed shadow-xs transition-opacity"
              >
                <ArrowRight className="w-4 h-4" />
                <span>Proceed</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
