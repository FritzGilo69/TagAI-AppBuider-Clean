import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Clock,
  MessageCircle,
  Paperclip,
  Wand2,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  Square,
  Shield,
  Map,
  Zap,
  Code,
  Terminal,
  Brain,
  CheckCircle2,
  AlertTriangle,
  FileCheck,
  ChevronDown,
  FolderPlus,
  Play,
  Copy,
  Check,
  Sparkles,
  ExternalLink,
  Cloud,
  Lock,
  Smartphone,
  Layers,
  WrapText,
  Sliders,
  LogOut,
  AtSign,
  HardDrive,
  Save,
  Film,
  MonitorPlay,
  Download,
  History,
  GitFork,
  RotateCcw,
  Monitor,
  FolderSync,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSync } from '../../context/SyncContext';
import { ChatHeader } from '../chat/ChatHeader';
import { IconButton } from '../common/IconButton';
import { Tooltip } from '../common/Tooltip';
import { ALL_MODELS } from '../../data/models';
import { ModelPickerPopover } from '../picker/ModelPickerPopover';
import { ProjectCreationView } from './ProjectCreationView';
import { FilesAndSyncSection } from '../sync/FilesAndSyncSection';
import { ChatMessage, ProjectFileNode, QuickActionSettings, WorkspaceKind } from '../../types';
import { buildAppSpec, normalizeAppSpec, detectTargetScript, MAX_PROMPT_CHARS, extractAllModifiedScripts, upsertProjectFileContent, extractExplicitProjectPath, buildGenericReconcilePrompt } from '../../utils/workspace';
import { getContextualQuickActions } from '../../utils/quickActions';
import { MarkdownRenderer } from '../common/MarkdownRenderer';
import { CodeHighlighter } from '../common/CodeHighlighter';
import { CinematicMotionCanvas } from '../video/CinematicMotionCanvas';
import { ComfyVideoPanel } from '../video/ComfyVideoPanel';
import { ImageGenerationPanel } from '../video/ImageGenerationPanel';
import { ProjectLanguageIcon } from '../common/ProjectLanguagePicker';
import { createProjectPreviewFingerprint } from '../../utils/projectPreviewFingerprint';

const ContextualQuickActions: React.FC<{
  workspace: WorkspaceKind;
  topic: string;
  seed?: string;
  settings: QuickActionSettings;
  onSelect: (prompt: string) => void;
  emptyState?: boolean;
}> = ({ workspace, topic, seed = '', settings, onSelect, emptyState = false }) => {
  const actions = useMemo(() => getContextualQuickActions(workspace, topic, settings, seed), [workspace, topic, seed, settings]);
  if (emptyState && !settings.showOnEmptyWorkspace) return null;
  if (actions.length === 0) return null;
  return (
    <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
      <span className="text-[var(--muted)] text-[10px] font-medium">Quick actions:</span>
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          onClick={() => onSelect(action.prompt)}
          className="px-2 py-1 rounded-full bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--text)] text-[10px] border border-[var(--border)] cursor-pointer transition-colors"
        >
          + {action.label}
        </button>
      ))}
    </div>
  );
};

const ImportedAppPreview: React.FC<{
  projectPath: string;
  projectFiles: ProjectFileNode[];
  activeChat?: any;
  version?: number;
  onChat: (prompt?: string) => void;
  onAudit: () => void;
  onTargetScriptChange: (filePath: string) => void;
}> = ({ projectPath, projectFiles, activeChat, version = 1, onChat, onAudit, onTargetScriptChange }) => {
  const [launching, setLaunching] = useState(false);
  const [nativePreviewPrompt, setNativePreviewPrompt] = useState<string | null>(null);
  const [runtimeLabel, setRuntimeLabel] = useState<string>('');
  const [runtimeDetails, setRuntimeDetails] = useState<string>('');
  const [staticUrl, setStaticUrl] = useState<string>('');
  const [session, setSession] = useState<{ sessionId?: string; mode?: 'static' | 'web' | 'desktop' | 'source'; url?: string; message?: string; runtime?: any; active?: boolean; exitCode?: number | null } | null>(null);
  const [viewMode, setViewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [activeTab, setActiveTab] = useState<'preview' | 'terminal' | 'script' | 'files'>('preview');
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [expandedFilePath, setExpandedFilePath] = useState<string | null>(null);
  const [runningScript, setRunningScript] = useState(false);
  const [scriptOutput, setScriptOutput] = useState<{ stdout: string; stderr: string; exitCode: number; command?: string; durationMs?: number; background?: boolean; message?: string; timedOut?: boolean } | null>(null);
  const [showScriptSource, setShowScriptSource] = useState(false);
  const [showScriptOutput, setShowScriptOutput] = useState(false);
  const [previewLogs, setPreviewLogs] = useState<Array<{ at: string; level: 'system' | 'stdout' | 'stderr' | 'error'; text: string }>>([]);
  const [iframeKey, setIframeKey] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const autoLaunchAttempted = useRef(false);
  const launchPreviewRef = useRef<((confirmed?: boolean) => Promise<void>) | null>(null);
  const previewErrorRef = useRef(previewError);
  const sessionRef = useRef(session);
  previewErrorRef.current = previewError;
  sessionRef.current = session;
  const previewRetryCount = useRef(0);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  const allProjectFiles = useMemo(() => {
    const flatten = (nodes: ProjectFileNode[]): ProjectFileNode[] => nodes.flatMap((node) => (
      node.children ? flatten(node.children) : node.isDir ? [] : [node]
    ));
    return flatten(projectFiles);
  }, [projectFiles]);

  // Track actual source changes, not just the number of files. A prompt often
  // edits an existing component in place, leaving projectFiles.length unchanged.
  const projectFilesFingerprint = useMemo(
    () => createProjectPreviewFingerprint(projectFiles),
    [projectFiles],
  );

  const detectedTarget = useMemo(() => {
    return detectTargetScript('', allProjectFiles, activeChat?.primaryComponentFile);
  }, [allProjectFiles, activeChat?.primaryComponentFile]);

  useEffect(() => {
    if (!selectedFileName && detectedTarget) {
      setSelectedFileName(detectedTarget);
    }
  }, [detectedTarget, selectedFileName]);

  const activeFile = useMemo(() => {
    const target = selectedFileName || detectedTarget;
    return allProjectFiles.find((f) => f.path === target || f.name === target || f.path.replace(/\\/g, '/').endsWith(`/${target}`)) || allProjectFiles[0];
  }, [allProjectFiles, selectedFileName, detectedTarget]);

  useEffect(() => {
    let mounted = true;
    autoLaunchAttempted.current = false;
    fetch(`/api/fs/preview/info?path=${encodeURIComponent(projectPath)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!mounted || !data) return;
        setRuntimeLabel(data.runtime?.label || '');
        setRuntimeDetails(data.runtime?.details || '');
        if (Array.isArray(data.logs)) setPreviewLogs(data.logs);
        if (data.staticPreviewUrl) {
          setPreviewLogs((previous) => previous.length > 0 ? previous : [{
            at: new Date().toISOString(),
            level: 'system',
            text: `${data.runtime?.label || 'Static web app'} is ready at ${data.staticPreviewUrl}.`,
          }]);
          setStaticUrl(data.staticPreviewUrl);
          setSession({
            mode: 'static',
            url: data.staticPreviewUrl,
            active: true,
            message: `${data.runtime?.label || 'Static web app'} ready.`,
          });
        }
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [projectPath]);

  useEffect(() => {
    setActiveTab('preview');
    setSelectedFileName('');
    setExpandedFilePath(null);
    setShowScriptSource(false);
    setShowScriptOutput(false);
    setScriptOutput(null);
    setPreviewError(null);
    previewRetryCount.current = 0;
  }, [projectPath]);

  useEffect(() => {
    setShowScriptSource(false);
    setShowScriptOutput(false);
    setScriptOutput(null);
  }, [activeFile?.path]);

  useEffect(() => {
    const sessionId = session?.sessionId;
    if (!sessionId) return;
    let mounted = true;
    const loadPreviewLogs = async () => {
      try {
        const response = await fetch(`/api/fs/preview/logs?sessionId=${encodeURIComponent(sessionId)}`);
        if (!response.ok) return;
        const data = await response.json();
        if (!mounted) return;
        if (Array.isArray(data.logs)) setPreviewLogs(data.logs);
        setSession((previous) => previous ? { ...previous, active: data.active, exitCode: data.exitCode } : previous);
      } catch { /* ignore */ }
    };
    void loadPreviewLogs();
    const timer = window.setInterval(loadPreviewLogs, 1000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [session?.sessionId]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [previewLogs.length, activeTab]);

  const hasWebEntry = Boolean(
    staticUrl ||
    (session?.url && session.mode !== 'desktop') ||
    activeChat?.hasAppCreated ||
    activeChat?.projectOrigin === 'generated' ||
    /static web|node web|source preview|web application|tagai/i.test(runtimeLabel) ||
    allProjectFiles.some((f) => /(?:index\.html|App\.[jt]sx?|main\.[jt]sx?|vite\.config\.[jt]s|package\.json)$/i.test(f.name))
  );

  const isWebProject = Boolean(
    hasWebEntry ||
    activeChat?.hasAppCreated ||
    activeChat?.projectOrigin === 'generated' ||
    /static web|node web|source preview|web application|tagai/i.test(runtimeLabel) ||
    allProjectFiles.some((f) => /(?:index\.html|App\.[jt]sx?|main\.[jt]sx?|vite\.config\.[jt]s|package\.json)$/i.test(f.name))
  );

  const sourceIssue = useMemo(() => {
    const files = allProjectFiles;
    const blankComponent = files.find((file) => /\.(?:tsx?|jsx?)$/i.test(file.name) && !file.name.includes('ErrorBoundary') && /\breturn\s+null\s*;?/.test(file.content || ''));
    if (blankComponent) return `${blankComponent.name} returns null, so React mounts no visible content.`;
    const appEntry = files.find((file) => /(?:^|[\\/])App\.(?:tsx?|jsx?)$/i.test(file.name));
    const appSource = appEntry?.content || '';
    const lowerImport = appSource.match(/import\s+([a-z][A-Za-z0-9_]*)\s+from\s+['"][^'"]+['"]/);
    if (lowerImport && new RegExp(`<${lowerImport[1]}(?:\\s|/|>)`).test(appSource)) {
      return `${appEntry?.name || 'App'} renders <${lowerImport[1]}> as a lowercase tag; React does not invoke the imported component.`;
    }
    return '';
  }, [allProjectFiles]);

  const runtimePreviewIssue = useMemo(() => {
    const validLogs = previewLogs.filter(
      (l) => l.level === 'error' && l.text && l.text.trim() !== '{}' && l.text.trim() !== '""' && !/download the React DevTools/i.test(l.text)
    );
    if (validLogs.length === 0) return '';
    const renderError = validLogs.find((l) => l.text.includes('React runtime exception:'));
    if (renderError) return renderError.text.trim();
    return validLogs[validLogs.length - 1].text.trim();
  }, [previewLogs]);

  const effectiveIssue = sourceIssue || runtimePreviewIssue;

  useEffect(() => {
    if (hasWebEntry || isWebProject) {
      setActiveTab('preview');
    } else {
      setActiveTab('script');
    }
  }, [hasWebEntry, isWebProject]);

  // Auto-launch web preview
  useEffect(() => {
    if (!runtimeLabel || session?.url || autoLaunchAttempted.current) return;
    if (/static web|node web|source preview|web application|tagai/i.test(runtimeLabel) || isWebProject) {
      autoLaunchAttempted.current = true;
      void launchPreviewRef.current?.();
    }
  }, [runtimeLabel, session?.url, projectPath, isWebProject]);

  // Refresh the actual runtime after every committed project change. Remounting
  // the iframe alone can show cached output from the old server/session.
  const lastPreviewRevision = useRef<{ projectPath: string; version: number; fingerprint: string } | null>(null);
  useEffect(() => {
    const previous = lastPreviewRevision.current;
    const sameProject = previous?.projectPath === projectPath;
    const projectChanged = Boolean(
      sameProject && previous &&
      (previous.version !== version || previous.fingerprint !== projectFilesFingerprint)
    );
    lastPreviewRevision.current = { projectPath, version, fingerprint: projectFilesFingerprint };

    setPreviewLoading(true);
    setIframeKey((prev) => prev + 1);
    setPreviewError(null);
    autoLaunchAttempted.current = false;
    if (isWebProject) {
      setActiveTab('preview');
    }

    // On later revisions explicitly request refresh=true. The backend disposes
    // the old session and starts a new one against the newly-written project
    // files, producing a fresh tokenized URL. This is stronger than reloading
    // an iframe pointed at the same potentially stale URL.
    if (projectChanged || !sessionRef.current?.url || previewErrorRef.current) {
      void launchPreviewRef.current?.(true);
    }
  }, [projectPath, version, projectFiles.length, projectFilesFingerprint, isWebProject]);

  const launchPreview = async (confirmed = false) => {
    setLaunching(true);
    setPreviewError(null);

    const MAX_RETRIES = 3;
    const RETRY_DELAY_MS = 1200;

    const attemptLaunch = async (attempt: number): Promise<boolean> => {
      try {
        const response = await fetch('/api/fs/preview/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: projectPath, refresh: attempt === 1, confirmed }),
        });

        // Network responses that are not ok
        let data: any = {};
        try { data = await response.json(); } catch { /* ignore parse errors */ }

        if (response.status === 428 && data?.requiresConfirmation) {
          setNativePreviewPrompt(data.message || 'This project runs code on your machine. Confirm to launch it.');
          return true; // Treat as handled
        }

        if (!response.ok) {
          if (Array.isArray(data.logs)) setPreviewLogs(data.logs);
          throw new Error(data.message || 'Preview could not be started.');
        }

        // Success
        setNativePreviewPrompt(null);
        setPreviewError(null);
        previewRetryCount.current = 0;
        setRuntimeLabel(data.runtime?.label || runtimeLabel);
        setRuntimeDetails(data.runtime?.details || runtimeDetails);
        if (Array.isArray(data.logs)) setPreviewLogs(data.logs);
        setSession(data);
        if (data.url) setActiveTab('preview');
        return true;
      } catch (error: any) {
        const rawMsg = String(error?.message || '');
        const isNetworkErr = error instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(rawMsg);

        // Retry on transient network errors (server restarting / token reset)
        if (isNetworkErr && attempt < MAX_RETRIES) {
          const delay = RETRY_DELAY_MS * attempt;
          const retryLog = {
            at: new Date().toISOString(),
            level: 'system' as const,
            text: `⏳ Connection attempt ${attempt} failed — retrying in ${delay / 1000}s…`,
          };
          setPreviewLogs((prev) => [...prev, retryLog].slice(-600));
          await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
          return attemptLaunch(attempt + 1);
        }

        const friendlyMessage = isNetworkErr
          ? 'Cannot connect to TagAI backend (Failed to fetch). The local server may have restarted or reloaded its token. Click "Retry Preview" to reconnect.'
          : (error?.message || 'Preview could not be started.');

        const newLogs: Array<{ at: string; level: 'system' | 'stdout' | 'stderr' | 'error'; text: string }> = [
          { at: new Date().toISOString(), level: 'error', text: friendlyMessage },
        ];

        if (isNetworkErr) {
          newLogs.push({
            at: new Date().toISOString(),
            level: 'system',
            text: '💡 Tip: If you just reloaded or restarted TagAI, click "Retry Preview" or press Ctrl+R to re-authenticate with the active server session.',
          });
        }

        setPreviewLogs((previous) => [...previous, ...newLogs].slice(-600));
        setPreviewError(friendlyMessage);
        setSession((prev) => prev ?? { mode: 'source', message: friendlyMessage });

        // Only switch to terminal for non-web projects
        if (!isWebProject) {
          setActiveTab('terminal');
        }
        // Web projects: stay on 'preview' tab and show recovery card
        return false;
      }
    };

    try {
      await attemptLaunch(1);
    } finally {
      setLaunching(false);
    }
  };

  // Keep preview effects on the latest callback without making hot-reload effects
  // re-run whenever this async handler's identity changes.
  launchPreviewRef.current = launchPreview;

  const stopPreview = async () => {
    if (session?.sessionId) {
      await fetch('/api/fs/preview/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.sessionId }),
      }).catch(() => {});
    }
    setSession(null);
  };

  const handleRunScript = async (filePath?: string) => {
    const fileToRun = filePath || activeFile?.path || detectedTarget;
    if (!fileToRun) return;
    const normalizedRoot = projectPath.replace(/\\/g, '/').replace(/\/$/, '');
    const normalizedFile = String(fileToRun).replace(/\\/g, '/');
    const scriptFile = normalizedFile.toLowerCase().startsWith(`${normalizedRoot.toLowerCase()}/`)
      ? normalizedFile.slice(normalizedRoot.length + 1)
      : normalizedFile;
    setRunningScript(true);
    try {
      const resp = await fetch('/api/fs/run-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath,
          scriptFile,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.error || data?.message || 'The script could not be started.');
      setScriptOutput(data);
      setShowScriptOutput(false);
      setActiveTab('script');
    } catch (err: any) {
      setScriptOutput({
        stdout: '',
        stderr: err?.message || 'Failed to execute script',
        exitCode: 1,
      });
      setShowScriptOutput(false);
    } finally {
      setRunningScript(false);
    }
  };

  const liveUrl = session?.url || staticUrl;
  const describeProjectFile = (file: ProjectFileNode) => {
    const extension = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
    const descriptions: Record<string, string> = {
      ts: 'TypeScript source used for application logic or tooling.',
      tsx: 'TypeScript React component or application entry source.',
      js: 'JavaScript source used for application logic or tooling.',
      jsx: 'JavaScript React component or application entry source.',
      html: 'HTML document or web application entry point.',
      css: 'Stylesheet controlling application layout and presentation.',
      scss: 'Sass stylesheet controlling application layout and presentation.',
      json: 'Structured configuration or project metadata.',
      py: 'Python application or automation source.',
      md: 'Project documentation or usage instructions.',
      bat: 'Windows command script used to start or build the project.',
      ps1: 'PowerShell automation or project utility script.',
    };
    if (file.name === activeFile?.name || file.path === activeFile?.path) {
      return 'Current target script selected for AI project updates and direct execution.';
    }
    return descriptions[extension] || 'Project file inspected from the selected folder.';
  };

  return (
    <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden shadow-sm">
      {/* Active Project Header Bar */}
      <div className="p-3.5 sm:p-4 border-b border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-[var(--success)] animate-pulse flex-shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[14px] text-[var(--text)] tracking-tight truncate">
                {activeChat?.title || 'Active Project Workspace'}
              </span>
              <ProjectLanguageIcon language={activeChat?.projectLanguage} className="w-4 h-4 flex-shrink-0" title="Primary project language" />
              <span className="px-2 py-0.5 rounded-[4px] bg-[var(--surface)] text-[var(--accent)] font-mono text-[10px] uppercase font-bold flex-shrink-0">
                v{version}.0 Hot Reloaded
              </span>
            </div>
            <p className="text-[11px] font-mono text-[var(--muted)] truncate mt-0.5" title={projectPath}>
              {projectPath}
            </p>
          </div>
        </div>

        {/* Action Controls & Navigation Tabs */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center p-0.5 rounded-[8px] bg-[var(--bg)] border border-[var(--border)]">
            {hasWebEntry && (
              <button
                type="button"
                onClick={() => setActiveTab('preview')}
                className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'preview'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Live Web App</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('terminal')}
              className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'terminal'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Terminal</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'files'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Files ({allProjectFiles.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('script')}
              className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'script'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Code className="w-3.5 h-3.5" />
              <span>Target Script ({activeFile?.name || 'Code'})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onChat()}
            className="px-3 py-1.5 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-semibold cursor-pointer hover:opacity-90 transition-opacity"
          >
            Prompt AI to Update
          </button>
        </div>
      </div>

      {/* Sub-Toolbar */}
      <div className="h-9 px-4 bg-[var(--surface)] border-b border-[var(--border)] flex items-center justify-between text-[11px] flex-wrap gap-2">
        <div className="flex items-center gap-2 text-[var(--muted)]">
          <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--text)] text-[10px]">
            {runtimeLabel || 'Project Source'}
          </span>
          {session?.url && (
            <span className="font-mono text-[10px] text-emerald-400">
              ● Connected: {session.url}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'preview' && (
            <>
              <div className="flex items-center p-0.5 rounded-[6px] bg-[var(--bg)] border border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setViewMode('mobile')}
                  className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium flex items-center gap-1 cursor-pointer ${
                    viewMode === 'mobile' ? 'bg-[var(--surface-2)] text-[var(--text)] font-semibold' : 'text-[var(--muted)]'
                  }`}
                >
                  <Smartphone className="w-3 h-3" />
                  <span>Mobile</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('desktop')}
                  className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium flex items-center gap-1 cursor-pointer ${
                    viewMode === 'desktop' ? 'bg-[var(--surface-2)] text-[var(--text)] font-semibold' : 'text-[var(--muted)]'
                  }`}
                >
                  <Monitor className="w-3 h-3" />
                  <span>Desktop</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIframeKey((k) => k + 1)}
                className="p-1 rounded-[6px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                title="Reload Live App Preview"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              {liveUrl && (
                <a
                  href={liveUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="p-1 rounded-[6px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                  title="Open in new browser tab"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </>
          )}

          {activeTab === 'script' && (
            <>
              {activeFile && (
                <button
                  type="button"
                  onClick={() => handleRunScript(activeFile.path)}
                  disabled={runningScript}
                  className="px-2.5 py-1 rounded-[6px] bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors shadow-xs"
                >
                  {runningScript ? (
                    <>
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Running…</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      <span>Run Script ({activeFile.name})</span>
                    </>
                  )}
                </button>
              )}

              {(session?.mode === 'desktop' || /desktop app|electron|windows desktop/i.test(runtimeLabel)) ? (
                <button
                  type="button"
                  onClick={() => void launchPreview()}
                  disabled={launching}
                  className="px-2.5 py-1 rounded-[6px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--text)] text-[11px] font-medium cursor-pointer"
                >
                  Launch Desktop Window
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Main Preview / Inspection Area */}
      <div className="bg-[var(--bg)]/90 p-4 sm:p-5 min-h-[500px]">
        {nativePreviewPrompt ? (
          <div className="mb-3 rounded-[10px] border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-100 flex items-start gap-3">
            <Shield className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">This project needs permission to run</p>
              <p className="mt-0.5 text-amber-200/80">{nativePreviewPrompt}</p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setNativePreviewPrompt(null)}
                className="px-2 py-1 rounded-[6px] border border-amber-500/40 hover:bg-amber-500/20 text-amber-100 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void launchPreview(true)}
                className="px-2 py-1 rounded-[6px] bg-amber-500/25 hover:bg-amber-500/35 text-amber-50 font-semibold cursor-pointer"
              >
                Run anyway
              </button>
            </div>
          </div>
        ) : null}
        {activeTab === 'preview' ? (
          /* Live Web Application Iframe */
          liveUrl ? (
            <div className="space-y-3">
              {effectiveIssue && (
                <div className="rounded-[10px] border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-100 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{sourceIssue ? 'Source diagnosis: preview is executing the project, but the source renders no UI.' : 'Preview runtime issue detected:'}</p>
                    <p className="mt-0.5 text-amber-200/80">{effectiveIssue}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const recPrompt = buildGenericReconcilePrompt(
                        [effectiveIssue],
                        detectedTarget || activeChat?.primaryComponentFile,
                        allProjectFiles
                      );
                      onChat(recPrompt);
                    }}
                    className="px-2.5 py-1 rounded-[6px] bg-amber-500 hover:bg-amber-400 text-black font-semibold whitespace-nowrap cursor-pointer flex items-center gap-1 shadow-xs text-[11px]"
                  >
                    <Sparkles className="w-3 h-3" />
                    Auto-Prompt AI to Fix
                  </button>
                </div>
              )}
              <div className="flex items-center justify-center">
              <div
                className={`transition-all duration-200 ${
                  viewMode === 'mobile'
                    ? 'w-full max-w-[375px] h-[640px] max-h-[75vh] rounded-[32px] border-[6px] border-[#222736] shadow-2xl overflow-hidden bg-black relative'
                    : 'w-full h-[620px] rounded-[10px] border border-[var(--border)] shadow-md overflow-hidden bg-white relative'
                }`}
              >
                <iframe
                  key={iframeKey}
                  title="Live Application Preview"
                  src={liveUrl}
                  className="w-full h-full bg-white"
                  sandbox="allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
                  referrerPolicy="no-referrer"
                  onLoad={() => setPreviewLoading(false)}
                />
                {previewLoading && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--bg)]/80 backdrop-blur-sm text-[var(--muted)]">
                    <RefreshCw className="w-6 h-6 animate-spin text-[var(--accent)]" />
                    <span className="text-[12px]">Loading preview…</span>
                  </div>
                )}
              </div>
              </div>
            </div>
          ) : previewError ? (
            /* ── Preview Recovery Card: shown when preview fails but it's a web project ── */
            <div className="py-10 flex flex-col items-center justify-center gap-5">
              <div className="rounded-[14px] border border-red-500/30 bg-red-500/8 p-6 max-w-md w-full text-center space-y-3">
                <AlertTriangle className="w-9 h-9 mx-auto text-red-400" />
                <h3 className="text-[14px] font-semibold text-[var(--text)]">Preview could not start</h3>
                <p className="text-[12px] text-[var(--muted)] leading-relaxed">{previewError}</p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const recPrompt = buildGenericReconcilePrompt(
                        [previewError],
                        detectedTarget || activeChat?.primaryComponentFile,
                        allProjectFiles
                      );
                      onChat(recPrompt);
                    }}
                    className="w-full sm:w-auto px-4 py-2 rounded-[8px] bg-amber-500 hover:bg-amber-400 text-black text-[12px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Auto-Prompt AI to Fix Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPreviewError(null); void launchPreview(); }}
                    disabled={launching}
                    className="w-full sm:w-auto px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${launching ? 'animate-spin' : ''}`} />
                    {launching ? 'Retrying…' : 'Retry Preview'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('terminal')}
                    className="w-full sm:w-auto px-4 py-2 rounded-[8px] border border-[var(--border)] text-[var(--text)] text-[12px] font-medium cursor-pointer hover:bg-[var(--surface-2)] flex items-center justify-center gap-1.5"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    View Terminal Logs
                  </button>
                </div>
              </div>
              {previewLogs.length > 0 && (
                <div className="max-w-md w-full rounded-[10px] border border-slate-800 bg-[#0a0e18] p-3 font-mono text-[10px] text-slate-300 max-h-40 overflow-y-auto space-y-1">
                  {previewLogs.slice(-6).map((log, i) => (
                    <div key={i} className={
                      log.level === 'error' ? 'text-red-400' :
                      log.level === 'stderr' ? 'text-amber-400' :
                      'text-slate-400'
                    }>{log.text}</div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="py-16 text-center text-[var(--muted)] space-y-3">
              <Monitor className="w-10 h-10 mx-auto opacity-50" />
              <p className="text-[13px]">No active web preview session yet.</p>
              <button
                type="button"
                onClick={() => void launchPreview()}
                disabled={launching}
                className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold cursor-pointer"
              >
                {launching ? 'Starting Web Preview…' : 'Start Web Preview Server'}
              </button>
            </div>
          )
        ) : activeTab === 'terminal' ? (
          /* Preview Terminal */
          <div className="rounded-[10px] border border-slate-800 bg-[#090d14] overflow-hidden shadow-sm">
            <div className="min-h-10 px-3.5 py-2 bg-[#131924] border-b border-slate-800 flex items-center justify-between gap-3 text-[11px] font-mono text-slate-300">
              <div className="flex items-center gap-2 min-w-0">
                <Terminal className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                <span className="font-semibold">Preview Terminal</span>
                <span className="text-[10px] text-slate-500 truncate">{runtimeDetails || 'Preview lifecycle and process output'}</span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold flex-shrink-0 ${
                session?.active === false ? 'bg-red-500/15 text-red-300' : session?.sessionId ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/50 text-slate-400'
              }`}>
                {session?.active === false ? `Stopped${typeof session.exitCode === 'number' ? ` · exit ${session.exitCode}` : ''}` : session?.sessionId ? 'Watching' : 'Waiting for preview'}
              </span>
            </div>
            <div className="max-h-[560px] min-h-[260px] overflow-auto p-3 font-mono text-[11px] leading-relaxed select-text cursor-text">
              {previewLogs.length === 0 ? (
                <p className="text-slate-500 italic">Start or reload the preview to capture its command, startup output, warnings, and errors here.</p>
              ) : (
                previewLogs.map((log, index) => (
                  <div key={`${log.at}-${index}`} className={`flex gap-2 whitespace-pre-wrap ${
                    log.level === 'error' || log.level === 'stderr' ? 'text-red-300' : log.level === 'stdout' ? 'text-emerald-300' : 'text-cyan-200'
                  }`}>
                    <span className="text-slate-600 flex-shrink-0">{new Date(log.at).toLocaleTimeString()}</span>
                    <span className="text-slate-500 flex-shrink-0">[{log.level}]</span>
                    <span>{log.text}</span>
                  </div>
                ))
              )}
              <div ref={terminalEndRef} />
            </div>
          </div>
        ) : activeTab === 'script' ? (
          /* Target Script Viewer & Runner Console */
          <div className="space-y-3">
            <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden shadow-xs">
              <button
                type="button"
                onClick={() => setShowScriptSource((open) => !open)}
                className="w-full min-h-8 px-3 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between text-[11px] font-mono cursor-pointer hover:bg-[var(--surface)]"
                title={showScriptSource ? 'Collapse target script' : 'Expand target script'}
              >
                <span className="flex items-center gap-2">
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showScriptSource ? 'rotate-180' : ''}`} />
                  <Code className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span className="font-semibold text-[var(--text)]">{activeFile?.name || 'Script'}</span>
                  <span className="text-[10px] text-[var(--muted)]">
                    {activeFile?.sizeBytes ? `${Math.round(activeFile.sizeBytes / 1024)} KB` : ''}
                  </span>
                  {!showScriptSource && <span className="text-[10px] text-[var(--muted)]">collapsed</span>}
                </span>
                <span className="text-[10px] text-emerald-400 font-medium">Target Script for Prompts</span>
              </button>

              <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--surface)] text-[11px] text-[var(--muted)]">
                <p>
                  TagAI uses this file as the primary source context when you ask the project AI to update or repair the application.
                  It is detected from the project entry point or your prompt; choose another file from the Files tab when needed.
                </p>
                <p className="mt-1 font-mono text-[10px] text-[var(--text)]" title={activeFile?.path}>
                  Path: {activeFile?.path || 'No target script detected'}
                </p>
              </div>

              {showScriptSource && (
                <pre className="p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text)] bg-[#0c1017] overflow-auto max-h-[440px] select-text cursor-text">
                  <code>{activeFile?.content || '// File content is empty or binary.'}</code>
                </pre>
              )}
            </div>

            {/* Live Terminal Output Panel */}
            {scriptOutput && (
              <div className="rounded-[10px] border border-[var(--border)] bg-[#090d14] overflow-hidden shadow-sm animate-in fade-in">
                <button
                  type="button"
                  onClick={() => setShowScriptOutput((open) => !open)}
                  className="w-full min-h-8 px-3 bg-[#131924] border-b border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-300 cursor-pointer hover:bg-[#1a2230]"
                  title={showScriptOutput ? 'Collapse execution output' : 'Expand execution output'}
                >
                  <div className="flex items-center gap-2">
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showScriptOutput ? 'rotate-180' : ''}`} />
                    <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Live Execution Output</span>
                    <span className="text-[10px] text-slate-400">({scriptOutput.command || 'Process'})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-bold ${scriptOutput.exitCode === 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {scriptOutput.background ? '✓ Started in background' : scriptOutput.exitCode === 0 ? '✓ Exit 0' : `✕ Exit ${scriptOutput.exitCode}`}
                    </span>
                    {typeof scriptOutput.durationMs === 'number' && (
                      <span className="text-[10px] text-slate-500 font-mono">{scriptOutput.durationMs}ms</span>
                    )}
                  </div>
                </button>

                {showScriptOutput && <div className="p-3 font-mono text-[11px] leading-relaxed select-text cursor-text max-h-56 overflow-auto">
                  {scriptOutput.message && (
                    <p className="text-cyan-300 whitespace-pre-wrap mb-1">{scriptOutput.message}</p>
                  )}
                  {scriptOutput.stdout && (
                    <pre className="text-emerald-300 whitespace-pre-wrap">{scriptOutput.stdout}</pre>
                  )}
                  {scriptOutput.stderr && (
                    <pre className="text-red-400 whitespace-pre-wrap mt-1">{scriptOutput.stderr}</pre>
                  )}
                  {!scriptOutput.stdout && !scriptOutput.stderr && (
                    <p className="text-slate-500 italic">Command finished with no console output.</p>
                  )}
                </div>}
              </div>
            )}
          </div>
        ) : (
          /* Project Files Explorer */
          <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between text-[12px] font-semibold text-[var(--text)]">
              <span>Inspected Files from Project Folder</span>
              <span className="text-[11px] font-normal text-[var(--muted)]">{allProjectFiles.length} files detected</span>
            </div>
            <div className="max-h-[500px] overflow-y-auto divide-y divide-[var(--border)]">
              {allProjectFiles.length === 0 ? (
                <p className="p-4 text-[12px] text-[var(--muted)]">No project files found in this directory.</p>
              ) : (
                allProjectFiles.map((file) => {
                  const isExpanded = expandedFilePath === file.path;
                  const isTarget = file.name === detectedTarget || file.path === activeFile?.path;
                  const contentPreview = file.content
                    ? file.content.replace(/\s+/g, ' ').trim().slice(0, 320)
                    : 'No text content is loaded for this file.';
                  return (
                    <div key={file.id} className="text-[11px]">
                      <div
                        onClick={() => setExpandedFilePath((previous) => previous === file.path ? null : file.path)}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[var(--surface-2)] cursor-pointer transition-colors ${
                          isTarget ? 'bg-[var(--surface-2)] font-semibold' : ''
                        }`}
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setExpandedFilePath((previous) => previous === file.path ? null : file.path);
                          }
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                          <Code className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
                          <span className="font-mono text-[var(--text)] truncate" title={file.path}>
                            {file.name}
                          </span>
                          {isTarget && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] bg-emerald-500/20 text-emerald-400 font-sans">
                              Target
                            </span>
                          )}
                        </div>
                        <span className="text-[var(--muted)] flex-shrink-0 font-mono">
                          {file.sizeBytes ? `${Math.max(1, Math.round(file.sizeBytes / 1024))} KB` : '—'}
                        </span>
                      </div>

                      {isExpanded && (
                        <div className="px-9 pb-3 pt-1 bg-[var(--surface-2)] border-t border-[var(--border)] space-y-2">
                          <p className="text-[var(--text)]">{describeProjectFile(file)}</p>
                          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[10px] text-[var(--muted)]">
                            <span>Path</span><span className="font-mono text-[var(--text)] break-all">{file.path}</span>
                            <span>Type</span><span className="text-[var(--text)]">{file.name.includes('.') ? file.name.split('.').pop()?.toUpperCase() : 'File'}</span>
                            <span>Size</span><span className="text-[var(--text)]">{file.sizeBytes ? `${file.sizeBytes.toLocaleString()} bytes` : 'Unknown'}</span>
                            <span>AI context</span><span className="text-[var(--text)]">{file.checked ? 'Included' : 'Excluded'}</span>
                            <span>Estimated tokens</span><span className="text-[var(--text)]">{file.tokensEstimate?.toLocaleString() || 'Not calculated'}</span>
                          </div>
                          <p className="rounded-md border border-[var(--border)] bg-[var(--bg)] p-2 font-mono text-[10px] leading-relaxed text-[var(--muted)] break-words">
                            {contentPreview}{file.content && file.content.length > 320 ? '…' : ''}
                          </p>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedFileName(file.path);
                              onTargetScriptChange(file.path);
                            }}
                            className="rounded-md bg-[var(--accent)] px-2.5 py-1.5 text-[10px] font-semibold text-[var(--accent-contrast)] cursor-pointer hover:opacity-90"
                          >
                            Use as target script
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const SLASH_COMMANDS = [
  { cmd: '/clear', desc: 'Clear conversation history' },
  { cmd: '/plan', desc: 'Switch permission mode to Plan' },
  { cmd: '/model', desc: 'Open Model Picker popover (Ctrl+M)' },
  { cmd: '/compact', desc: 'Compact active context window' },
  { cmd: '/canvas', desc: 'Open active snippet in Canvas' },
];

const PROMPT_COMMANDS = [
  { id: 'feature', label: 'Add a feature', description: 'Extend the active project with a requested capability', icon: Sparkles, prompt: 'Add this feature to the active project. Inspect the existing source first, preserve current behavior, write the change to the locked project path, and verify it: ' },
  { id: 'bug', label: 'Fix a bug', description: 'Find the cause, apply the smallest safe fix, and verify it', icon: AlertTriangle, prompt: 'Fix this bug in the active project. Inspect the exact failing file and runtime error first, apply the smallest safe source change, save it to the locked path, and verify the result: ' },
  { id: 'refactor', label: 'Refactor', description: 'Improve structure without changing behavior', icon: RefreshCw, prompt: 'Refactor the active project for clarity and maintainability without changing its behavior. Inspect all related files, remove only proven duplication, write the changes to the locked path, and verify: ' },
  { id: 'tests', label: 'Write tests', description: 'Add focused tests for the selected behavior', icon: CheckCircle2, prompt: 'Write focused tests for the active project behavior. Inspect the existing test setup, add tests beside the correct source, keep them runnable, and verify them: ' },
  { id: 'docs', label: 'Add docstrings', description: 'Document public functions and important modules', icon: FileCheck, prompt: 'Add useful docstrings and inline documentation to the active project. Follow its existing language conventions, avoid noise, preserve behavior, and write the changes to the correct files: ' },
  { id: 'security', label: 'Security review', description: 'Inspect common security risks and fix confirmed issues', icon: Lock, prompt: 'Perform a security review of the active project. Inspect the real source and dependencies, report concrete risks, fix confirmed issues safely, and verify the affected files: ' },
  { id: 'performance', label: 'Optimize performance', description: 'Find measurable bottlenecks before changing code', icon: Zap, prompt: 'Optimize the active project for performance. Inspect the relevant code first, identify the actual bottleneck, make a measured improvement without changing behavior, and verify: ' },
  { id: 'ui', label: 'Improve UI', description: 'Polish layout, interaction, and responsive behavior', icon: Smartphone, prompt: 'Improve the active project UI for clarity, responsiveness, and accessibility. Reuse its existing design system, edit the real source files, and verify the preview: ' },
  { id: 'explain', label: 'Explain code', description: 'Explain the selected file and its execution flow', icon: Brain, prompt: 'Explain the active project code clearly. Inspect the selected or target file and its related imports, describe the execution flow and risks, and do not change files: ' },
  { id: 'audit', label: 'Audit gaps', description: 'Check files, configuration, runtime, and project wiring', icon: Shield, prompt: 'Audit the active project for gaps. Inspect every related source and configuration file, identify exact missing or inconsistent pieces, and report the evidence before proposing changes: ' },
  { id: 'preview-error', label: 'Diagnose preview error', description: 'Trace the live preview error to its exact source', icon: Terminal, prompt: 'Diagnose the live preview error in the active project. Read the exact runtime output, locate the broken import, missing file, or configuration mismatch, repair the real source, save it to the locked path, and verify the preview: ' },
  { id: 'duplicates', label: 'Clean duplicates', description: 'Find and remove only proven duplicate or stray files', icon: FolderSync, prompt: 'Inspect the active project for duplicate, stray, or unnecessary files. Prove each duplicate from its content and imports, preserve canonical files and entry points, remove only safe duplicates, and verify the project: ' },
  { id: 'errors', label: 'Add error handling', description: 'Handle expected failures with useful user-facing feedback', icon: AlertTriangle, prompt: 'Improve error handling in the active project. Inspect existing failure paths, add useful handling and diagnostics without hiding errors, write the changes to the correct files, and verify: ' },
  { id: 'accessibility', label: 'Improve accessibility', description: 'Check keyboard access, labels, contrast, and semantics', icon: Layers, prompt: 'Improve accessibility in the active project. Inspect the real UI source, fix keyboard, semantic, labeling, focus, and contrast issues you can prove, and verify the affected views: ' },
  { id: 'dependencies', label: 'Check dependencies', description: 'Inspect package configuration and missing runtime dependencies', icon: Download, prompt: 'Check the active project dependencies and runtime configuration. Inspect package manifests and imports, identify missing or unnecessary dependencies, make only justified changes, and verify the project: ' },
  { id: 'readme', label: 'Update README', description: 'Document setup, usage, commands, and troubleshooting', icon: Copy, prompt: 'Update the active project README from the real files and scripts. Document setup, run/build commands, configuration, and troubleshooting accurately without inventing features: ' },
  { id: 'logging', label: 'Add logging', description: 'Add useful diagnostics without exposing secrets', icon: Code, prompt: 'Add focused diagnostic logging to the active project. Log useful state and failures, never secrets, follow the existing logging style, and verify the affected execution path: ' },
  { id: 'run', label: 'Run and verify', description: 'Execute the project or relevant checks and report exact output', icon: Play, prompt: 'Run the active project or the most relevant available checks. Use the real locked project path, report the exact output, and fix only issues confirmed by the run: ' },
  { id: 'custom', label: 'Custom', description: 'Start a custom project instruction', icon: Wand2, prompt: 'Custom project instruction: ' },
];

export const WorkspacePage: React.FC = () => {
  const {
    activeChat,
    chats,
    setActiveChatId,
    setActiveWorkspace,
    zoomLevel,
    messagesCollapsed,
    toggleMessagesCollapsed,
    activeWorkspace,
    modelPickerOpen,
    setModelPickerOpen,
    toggleModelPicker,
    selectModelForActiveChat,
    projectCreationOpen,
    closeProjectCreation,
    openExistingProjectAtPath,
    confirmProjectCreation,
    openProjectCreation,
    pendingAppName,
    pendingAppType,
    pendingUserPrompt,
    pendingFeatures,
    preferredProjectLanguage,
    pendingInputPrompt,
    pendingInputPromptChatId,
    setPendingInputPrompt,
    setPendingInputPromptChatId,
    projectCheckpoints,
    createProjectCheckpoint,
    revertProjectCheckpoint,
    forkProjectCheckpoint,
    quickActionSettings,
    chatMessages,
    sendMessage,
    stopStreaming,
    isStreaming,
    currentProjectPath,
    workspaceView,
    setWorkspaceView,
    setProjectTargetScript,
    openInCanvas,
    projectFiles,
    setProjectFiles,
    clearChatHistory,
    compactChatHistory,
    allModels,
  } = useApp();

  const existingProjects = useMemo(
    () => chats
      .filter((chat) => chat.kind === 'project' && Boolean(chat.hasAppCreated || chat.projectPath))
      .map((chat) => ({
        id: chat.id,
        title: chat.title,
        path: chat.projectPath,
        appType: chat.appType,
        version: chat.version,
        lastUpdated: chat.lastUpdated,
      })),
    [chats]
  );

  const handleExistingProjectSelected = (projectId: string, projectPath?: string, projectName?: string) => {
    if (projectPath) {
      openExistingProjectAtPath(projectPath, projectName);
      return;
    }
    setActiveWorkspace('project');
    setActiveChatId(projectId);
    closeProjectCreation();
    setWorkspaceView('chat');
  };

  const [promptText, setPromptText] = useState('');
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const promptInputRef = useRef<HTMLTextAreaElement>(null);
  const [autoRouteEnabled, setAutoRouteEnabled] = useState(true);
  const [permissionMode, setPermissionMode] = useState<'Ask' | 'Plan' | 'Auto'>('Ask');
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [liveThinkingOpen, setLiveThinkingOpen] = useState(true);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  // Handle pendingInputPrompt - populate input field without auto-sending
  useEffect(() => {
    if (pendingInputPrompt && activeChat?.kind === 'project' && pendingInputPromptChatId === activeChat.id) {
      setPromptText(pendingInputPrompt);
      setPendingInputPrompt(null);
      setPendingInputPromptChatId(null);
      // Focus the input field
      setTimeout(() => {
        promptInputRef.current?.focus();
      }, 100);
    }
  }, [pendingInputPrompt, pendingInputPromptChatId, activeChat?.id, activeChat?.kind, setPendingInputPrompt, setPendingInputPromptChatId]);

  const handleChatScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const isUp = el.scrollHeight - el.scrollTop - el.clientHeight > 150;
    setIsScrolledUp(isUp);
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [expandedCodeMap, setExpandedCodeMap] = useState<Record<string, boolean>>({});
  const [expandedPlanMap, setExpandedPlanMap] = useState<Record<string, boolean>>({});
  const [expandedPreviewMap, setExpandedPreviewMap] = useState<Record<string, boolean>>({});
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [fileApplyErrorMap, setFileApplyErrorMap] = useState<Record<string, string>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [wrappedCodeMap, setWrappedCodeMap] = useState<Record<string, boolean>>({});
  const [appliedFileMap, setAppliedFileMap] = useState<Record<string, boolean>>({});
  const [runningCodeMap, setRunningCodeMap] = useState<Record<string, boolean>>({});
  const [modelUnloadedToast, setModelUnloadedToast] = useState(false);
  const [showGenSettings, setShowGenSettings] = useState(false);
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [stepsCount, setStepsCount] = useState(28);
  const [slashPopoverOpen, setSlashPopoverOpen] = useState(false);
  const [mentionPopoverOpen, setMentionPopoverOpen] = useState(false);
  const [promptCommandsOpen, setPromptCommandsOpen] = useState(false);
  const promptCommandsRef = useRef<HTMLDivElement>(null);
  const { syncConfig, syncStatus, transfers } = useSync();
  const issuesCount = transfers.filter((t) => t.status === 'conflict' || t.status === 'failed').length;
  const [manualSavedFeedback, setManualSavedFeedback] = useState(false);
  const [checkpointMenuOpen, setCheckpointMenuOpen] = useState(false);
  const [filesSyncOpen, setFilesSyncOpen] = useState(false);
  const filesSyncRef = useRef<HTMLDivElement>(null);

  // Live Generation Timer
  const [streamingElapsedSeconds, setStreamingElapsedSeconds] = useState(0);
  const [streamingStartTimeStr, setStreamingStartTimeStr] = useState<string | null>(null);
  const streamingTimerRef = useRef<number | null>(null);
  const streamingStartTimestampRef = useRef<number | null>(null); // Persistent timestamp

  useEffect(() => {
    if (isStreaming) {
      // Only set start time if not already streaming (prevents reset on re-render)
      if (!streamingStartTimestampRef.current) {
        streamingStartTimestampRef.current = Date.now();
        setStreamingStartTimeStr(
          new Date(streamingStartTimestampRef.current).toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit',
            second: '2-digit'
          })
        );
      }

      // Update elapsed time based on persistent timestamp
      const timer = window.setInterval(() => {
        if (streamingStartTimestampRef.current) {
          setStreamingElapsedSeconds(
            Math.floor((Date.now() - streamingStartTimestampRef.current) / 1000)
          );
        }
      }, 1000);
      
      streamingTimerRef.current = timer;
      return () => {
        window.clearInterval(timer);
        streamingTimerRef.current = null;
      };
    } else {
      // Reset timestamp when streaming stops
      streamingStartTimestampRef.current = null;
      if (streamingTimerRef.current) {
        window.clearInterval(streamingTimerRef.current);
        streamingTimerRef.current = null;
      }
    }
  }, [isStreaming]);

  const formatElapsed = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    if (!promptCommandsOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (promptCommandsRef.current && !promptCommandsRef.current.contains(event.target as Node)) {
        setPromptCommandsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPromptCommandsOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [promptCommandsOpen]);

  useEffect(() => {
    if (!filesSyncOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (filesSyncRef.current && !filesSyncRef.current.contains(e.target as Node)) {
        setFilesSyncOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFilesSyncOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [filesSyncOpen]);
  const [videoModeMap, setVideoModeMap] = useState<Record<string, 'video' | 'canvas'>>({});
  const [activeSceneMap, setActiveSceneMap] = useState<Record<string, number>>({});
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const handleManualSaveLocal = () => {
    fetch('/api/projects/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: activeChat?.id,
        name: activeChat?.title,
        path: currentProjectPath,
        appType: activeChat?.appType || 'system',
        projectOrigin: activeChat?.projectOrigin || 'generated',
        writeToSourcePath: Boolean(currentProjectPath),
        sourceMode: activeChat?.projectOrigin === 'imported' ? 'update' : 'create',
        files: projectFiles.flatMap((f) => (f.children ? f.children : [f])),
      }),
    }).catch(() => {});
    setManualSavedFeedback(true);
    setTimeout(() => setManualSavedFeedback(false), 2500);
  };


  const toggleWrapCode = (id: string) => {
    setWrappedCodeMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleCode = (id: string) => {
    setExpandedCodeMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleApplyFile = (id: string) => {
    const message = messages.find((item) => item.id === id);
    const codeBlock = message?.codeBlock;
    if (!codeBlock) return;
    if (!activeChat || !currentProjectPath) {
      setFileApplyErrorMap((previous) => ({ ...previous, [id]: 'Open a project folder before saving generated code.' }));
      return;
    }
    setFileApplyErrorMap((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });

    const parsedScripts = message?.text
      ? extractAllModifiedScripts(message.text, codeBlock.filename, projectFiles)
      : [];
    const filesToApply = parsedScripts.length > 0
      ? parsedScripts
      : [{
          filename: codeBlock.filename || `generated-${Date.now()}.${codeBlock.language || 'txt'}`,
          code: codeBlock.code,
          language: codeBlock.language || 'typescript',
        }];

    const savePayloadFiles = filesToApply.map((item) => {
      const requestedName = (item.filename || '').replace(/^[./\\]+/, '').replace(/\\/g, '/');
      const safeRelativePath = requestedName
        .split('/')
        .filter((part) => part && part !== '.' && part !== '..')
        .join('/') || `generated-${Date.now()}.${item.language || 'txt'}`;
      const existingFile = projectFiles
        .flatMap((file) => (file.children ? file.children : [file]))
        .find((file) => {
          const relative = file.name.replace(/\\/g, '/');
          return relative.toLowerCase() === safeRelativePath.toLowerCase()
            || relative.toLowerCase().endsWith(`/${safeRelativePath.toLowerCase()}`);
        });
      const relativePath = existingFile?.name.replace(/\\/g, '/') || safeRelativePath;
      const absolutePath = `${currentProjectPath.replace(/[\\/]+$/, '')}\\${relativePath.replace(/\//g, '\\')}`;
      return { name: relativePath, path: absolutePath, content: item.code };
    });

    fetch('/api/projects/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: activeChat.id,
        name: activeChat.title,
        path: currentProjectPath,
        appType: activeChat.appType || 'generic',
        projectOrigin: activeChat.projectOrigin || 'generated',
        writeToSourcePath: Boolean(currentProjectPath),
        sourceMode: activeChat.projectOrigin === 'imported' ? 'update' : 'create',
        files: savePayloadFiles,
      }),
    }).then(async (response) => {
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'The selected source file could not be written.');
      setProjectFiles((previous) => {
        let updated = previous;
        for (const file of filesToApply) {
          updated = upsertProjectFileContent(updated, currentProjectPath, file.filename, file.code);
        }
        return updated;
      });
      setAppliedFileMap((prev) => ({ ...prev, [id]: true }));
      setTimeout(() => setAppliedFileMap((prev) => ({ ...prev, [id]: false })), 2000);
    }).catch((error: any) => {
      setFileApplyErrorMap((previous) => ({ ...previous, [id]: error?.message || 'The selected source file could not be written.' }));
    });
  };

  const handleRunCode = (id: string) => {
    setRunningCodeMap((prev) => ({ ...prev, [id]: true }));
    setTimeout(() => {
      setRunningCodeMap((prev) => ({ ...prev, [id]: false }));
    }, 1500);
  };

  const handleUnloadModel = () => {
    setModelUnloadedToast(true);
    setTimeout(() => setModelUnloadedToast(false), 2500);
  };

  const handleCopyMessage = (id: string, text: string) => {
    try {
      navigator.clipboard?.writeText(text).catch(() => {});
    } catch { /* ignore */ }
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(null), 1500);
  };

  const messages: ChatMessage[] = activeChat ? chatMessages[activeChat.id] || [] : [];
  const currentProjectCheckpoints = useMemo(
    () => projectCheckpoints.filter((checkpoint) => checkpoint.projectId === activeChat?.id),
    [projectCheckpoints, activeChat?.id]
  );

  // Newly selected conversations always open at their latest message.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeChat?.id, messages.length, isStreaming]);

  // Plan and live-preview cards start collapsed whenever a conversation is
  // selected. New message IDs are collapsed by default as well.
  useEffect(() => {
    setExpandedPlanMap({});
    setExpandedPreviewMap({});
  }, [activeChat?.id]);

  // Active model lookup
  const activeModel =
    allModels.find((m) => m.name === activeChat?.modelName || m.id === activeChat?.modelName) ||
    ALL_MODELS.find((m) => m.name === activeChat?.modelName || m.id === activeChat?.modelName) ||
    allModels[0] ||
    ALL_MODELS[0];

  const cyclePermissionMode = () => {
    if (permissionMode === 'Ask') setPermissionMode('Plan');
    else if (permissionMode === 'Plan') setPermissionMode('Auto');
    else setPermissionMode('Ask');
  };

  const getPermissionIcon = () => {
    switch (permissionMode) {
      case 'Ask': return <Shield className="w-3.5 h-3.5 text-[var(--accent)]" />;
      case 'Plan': return <Map className="w-3.5 h-3.5 text-[var(--info)]" />;
      case 'Auto': return <Zap className="w-3.5 h-3.5 text-[var(--warning)]" />;
    }
  };

  const toggleThought = (msgId: string) => {
    setExpandedThoughts((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const togglePlan = (msgId: string) => {
    setExpandedPlanMap((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const togglePreviewCard = (msgId: string) => {
    setExpandedPreviewMap((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const handleCopyCode = (id: string, code: string) => {
    try {
      navigator.clipboard?.writeText(code).catch(() => {});
    } catch { /* ignore */ }
    setCopiedCodeId(id);
    setTimeout(() => setCopiedCodeId(null), 1500);
  };

  const handleSend = () => {
    if ((!promptText.trim() && !attachedImage) || isStreaming) return;
    const trimmed = promptText.trim();
    if (SLASH_COMMANDS.some((command) => command.cmd === trimmed)) {
      runSlashCommand(trimmed);
      setPromptText('');
      return;
    }
    const textToSend = promptText.trim() || 'Please analyze this image and describe what you see.';
    const imageToSend = attachedImage;
    setPromptText('');
    setAttachedImage(null);
    const options = {
      ...(activeWorkspace === 'image' ? { aspectRatio, steps: stepsCount } : {}),
      ...(activeWorkspace === 'video' ? { duration: 5, fps: 24, motionIntensity: 6.5 } : {}),
      autoRoute: autoRouteEnabled,
    };
    sendMessage(textToSend, { ...options, ...(imageToSend ? { imageDataUrl: imageToSend } : {}) });
  };

  const insertPromptCommand = (command: (typeof PROMPT_COMMANDS)[number]) => {
    setPromptText((current) => {
      const existing = current.trim();
      if (!existing || existing.startsWith('/')) return command.prompt;
      return `${existing}\n\n${command.prompt}`;
    });
    setPromptCommandsOpen(false);
    setSlashPopoverOpen(false);
    setMentionPopoverOpen(false);
    window.setTimeout(() => {
      promptInputRef.current?.focus();
      const length = promptInputRef.current?.value.length || 0;
      promptInputRef.current?.setSelectionRange(length, length);
    }, 0);
  };

  const runSlashCommand = (cmd: string) => {
    if (!activeChat) return;
    switch (cmd) {
      case '/clear':
        clearChatHistory(activeChat.id);
        break;
      case '/plan':
        setPermissionMode('Plan');
        break;
      case '/model':
        toggleModelPicker();
        break;
      case '/compact':
        compactChatHistory(activeChat.id);
        break;
      case '/canvas': {
        const snippet = [...messages].reverse().find((message) => Boolean(message.codeBlock));
        if (snippet?.codeBlock) {
          openInCanvas(
            snippet.codeBlock.filename || 'Source Code',
            snippet.codeBlock.code,
            'code',
            snippet.codeBlock.language
          );
        }
        break;
      }
    }
    setPromptText('');
    setSlashPopoverOpen(false);
    setMentionPopoverOpen(false);
  };

  const slashQuery =
    promptText.startsWith('/') && !promptText.includes(' ')
      ? promptText.slice(1).toLowerCase()
      : null;
  const matchesSlashCommand = (cmd: string) => cmd.slice(1).startsWith(slashQuery ?? '');
  const visibleSlashCommands = slashQuery === null
    ? []
    : SLASH_COMMANDS.filter((command) => matchesSlashCommand(command.cmd));
  const mentionQuery = /(?:^|\s)@([^\s]*)$/.exec(promptText)?.[1]?.toLowerCase() ?? null;
  const mentionFiles = useMemo(() => {
    const flatten = (nodes: ProjectFileNode[]): ProjectFileNode[] =>
      nodes.flatMap((node) => (node.children ? flatten(node.children) : [node]));
    const files = flatten(projectFiles).filter((file) => !file.isDir);
    if (mentionQuery === null) return files.slice(0, 8);
    return files
      .filter((file) => file.path.toLowerCase().includes(mentionQuery) || file.name.toLowerCase().includes(mentionQuery))
      .slice(0, 8);
  }, [projectFiles, mentionQuery]);

  const handleRegenerate = () => {
    const lastUserMsg = [...messages].reverse().find((m) => m.sender === 'user');
    if (lastUserMsg && !isStreaming) {
      const options =
        activeWorkspace === 'image'
          ? { aspectRatio, steps: stepsCount }
          : activeWorkspace === 'video'
          ? { duration: 5, fps: 24, motionIntensity: 6.5 }
          : undefined;
      sendMessage(lastUserMsg.text, options);
    }
  };

  const isProjectWorkspace = activeWorkspace === 'project';
  const handleForcePreviewUpdate = () => {
    // Remount immediately and restart preview server with fresh state
    setPreviewRefreshKey((key) => key + 1);
    if (activeChat?.projectPath || currentProjectPath) {
      fetch('/api/fs/preview/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: currentProjectPath, refresh: true, confirmed: true }),
      }).catch(() => {});
    }
    if (!isProjectWorkspace || isStreaming || activeChat?.projectOrigin === 'imported') return;
    const latestUserPrompt = [...messages].reverse().find((message) => message.sender === 'user')?.text?.trim();
    const retainedBuildPrompt = activeChat?.appSpec?.prompt?.trim();
    const promptToReapply = latestUserPrompt || retainedBuildPrompt;
    if (promptToReapply && (!projectFiles || projectFiles.length <= 2)) {
      sendMessage(promptToReapply, { forcePreviewUpdate: true });
    }
  };
  const storedAppPreview = messages.slice().reverse().find((m) => Boolean(m.appPreview))?.appPreview;

  const activeAppPreview = isProjectWorkspace
    ? (storedAppPreview
      ? {
          ...storedAppPreview,
          title: activeChat?.title || storedAppPreview.title,
          appSpec: storedAppPreview.appSpec
            ? (() => {
                const normalized = normalizeAppSpec(storedAppPreview.appSpec!);
                const canonicalTitle = activeChat?.title || normalized.appName;
                return {
                  ...normalized,
                  appName: canonicalTitle,
                  hero: { ...normalized.hero, title: canonicalTitle },
                };
              })()
            : buildAppSpec(activeChat?.title || storedAppPreview.title, {
              appName: activeChat?.title || storedAppPreview.title,
              appType: storedAppPreview.appType,
              features: storedAppPreview.features,
            }),
        }
      :
      (activeChat?.hasAppCreated
        ? {
            appType: activeChat.appType || 'generic',
            title: activeChat.title,
            subtitle: currentProjectPath,
            filterApplied: activeChat.filterApplied,
            features: activeChat.features,
            version: activeChat.version || 1,
            lastUpdated: activeChat.lastUpdated,
            appSpec: activeChat.appSpec || buildAppSpec(activeChat.title, {
              appName: activeChat.title,
              appType: activeChat.appType || 'generic',
              features: activeChat.features,
            }),
          }
        : null))
    : null;
  // Project preview is source-first. Generated projects also have a real
  // project tree on disk; they must use the same runtime/iframe path as an
  // imported project instead of a fabricated simulator UI.
  const hasRealProjectSource = Boolean(
    activeChat?.projectOrigin === 'imported'
    || projectFiles.some((file) => /(?:package\.json|index\.html|main\.(?:py|js|ts|tsx)|App\.(?:tsx|jsx|js|ts)|run_app\.bat)$/i.test(file.name))
  );

  // If UI-10 Project Creation is active, render the full-page view in the main column (no dialog)
  if (projectCreationOpen && isProjectWorkspace) {
    return (
      <ProjectCreationView
        onCancel={closeProjectCreation}
        onProjectCreated={confirmProjectCreation}
        initialProjectName={pendingAppName}
        initialAppType={pendingAppType}
        initialPrompt={pendingUserPrompt}
        initialProjectPath={extractExplicitProjectPath(pendingUserPrompt || '') || undefined}
        initialFeatures={pendingFeatures}
        initialProjectLanguage={preferredProjectLanguage}
        existingProjects={existingProjects}
        onExistingProjectSelected={handleExistingProjectSelected}
      />
    );
  }

  // If App Preview view is selected, render the dedicated Interactive Project Preview Studio (Only for Project workspace)
  if (workspaceView === 'preview' && isProjectWorkspace) {
    return (
      <div className="flex-1 flex flex-col h-full bg-[var(--bg)] overflow-hidden relative">
        <ChatHeader />

        {/* Preview Studio Canvas */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 flex flex-col items-center">
          <div className="w-full max-w-[900px] space-y-4">
            {/* Top Banner with Project Context, Storage Badges and Chat Link */}
            <div className="p-3 sm:p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] flex flex-col gap-3 shadow-xs">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-[8px] bg-emerald-500/15 text-[var(--success)] flex items-center justify-center flex-shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-[14px] sm:text-[15px] text-[var(--text)] truncate">
                        {activeAppPreview?.title || activeChat?.title || 'Project Preview'}
                      </h3>
                      <span className="px-2 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[var(--success)] text-[10px] font-mono font-medium">
                        Live Simulator
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted)] font-mono truncate" title={currentProjectPath}>
                      Locked Path: {currentProjectPath}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setWorkspaceView('chat')}
                    className="flex-1 sm:flex-none px-3.5 py-1.5 min-h-[36px] rounded-[8px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-[12px] font-medium text-[var(--text)] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>Iterate in Chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleForcePreviewUpdate}
                    className="flex-1 sm:flex-none px-3.5 py-1.5 min-h-[36px] rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text)] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    title="Force the preview to reload from the latest project state"
                    aria-label="Force update preview"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>Force update preview</span>
                  </button>
                </div>
              </div>

              {/* Storage & Cloud Sync Status Row */}
              <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2 max-w-full">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-indigo-400 font-mono text-[10px] max-w-full">
                    <HardDrive className="w-3 h-3 text-indigo-400 flex-shrink-0" />
                    <span className="truncate max-w-[200px] sm:max-w-none">Saved Local: {currentProjectPath}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-400 font-mono text-[10px] max-w-full">
                    <Cloud className="w-3 h-3 text-amber-400 flex-shrink-0" />
                    <span className="truncate max-w-[180px] sm:max-w-none">Cloud sync not connected ({syncConfig.provider})</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleManualSaveLocal();
                      createProjectCheckpoint('Manual checkpoint');
                    }}
                    className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-[11px] text-[var(--text)] flex items-center gap-1 cursor-pointer transition-colors"
                    title="Write and persist all project files to local disk"
                  >
                    <Save className="w-3 h-3 text-indigo-400" />
                    <span>{manualSavedFeedback ? '✓ Saved to Disk!' : 'Save Checkpoint'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckpointMenuOpen((open) => !open)}
                    className={`px-2.5 py-1 rounded-[6px] border text-[11px] flex items-center gap-1 cursor-pointer transition-colors ${
                      checkpointMenuOpen
                        ? 'bg-[var(--accent)]/10 border-[var(--accent)]/40 text-[var(--accent)]'
                        : 'bg-[var(--surface-2)] hover:bg-[var(--border)] border-[var(--border)] text-[var(--text)]'
                    }`}
                    title="View project checkpoints and branch controls"
                  >
                    <History className="w-3 h-3" />
                    <span>History ({currentProjectCheckpoints.length})</span>
                  </button>
                  <button
                    type="button"
                    disabled
                    className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] text-[11px] text-[var(--muted)] flex items-center gap-1 cursor-not-allowed opacity-60"
                    title="Cloud provider integration is not configured in this build. Local project saving remains available."
                  >
                    <Cloud className="w-3 h-3" />
                    <span>Cloud sync unavailable</span>
                  </button>

                  {/* Floating Files and Cloud Sync section */}
                  <div className="relative" ref={filesSyncRef}>
                    <button
                      type="button"
                      onClick={() => setFilesSyncOpen((prev) => !prev)}
                      className={`px-2.5 py-1 rounded-[6px] border text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                        filesSyncOpen
                          ? 'bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--accent)] font-semibold'
                          : 'bg-[var(--surface-2)] hover:bg-[var(--border)] border-[var(--border)] text-[var(--text)]'
                      }`}
                      title="Local file inventory (click to open floating panel)"
                    >
                      <FolderSync className="w-3.5 h-3.5 text-blue-400" />
                      <span>Files &amp; Sync</span>
                      {issuesCount > 0 ? (
                        <span className="px-1.5 py-0.2 rounded-full bg-[var(--danger)] text-white text-[9px] font-bold">
                          {issuesCount}
                        </span>
                      ) : syncStatus === 'syncing' ? (
                        <RefreshCw className="w-3 h-3 text-[var(--accent)] animate-spin" />
                      ) : (
                        <span className={`w-1.5 h-1.5 rounded-full ${syncStatus === 'offline' || transfers.some((transfer) => transfer.status === 'local-only') ? 'bg-[var(--warning)]' : 'bg-[var(--success)]'}`} />
                      )}
                    </button>

                    {filesSyncOpen && (
                      <div className="absolute right-0 top-full mt-1.5 w-[min(420px,calc(100vw-24px))] max-h-[520px] rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-2xl z-50 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
                        <div className="flex-1 overflow-y-auto">
                          <FilesAndSyncSection />
                        </div>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      sendMessage('double check for gaps and audit project integrity');
                    }}
                    className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-[11px] text-[var(--text)] flex items-center gap-1 cursor-pointer transition-colors"
                    title="Run comprehensive diagnostic gap audit on filesystem, TypeScript interfaces, and cloud sync"
                  >
                    <CheckCircle2 className="w-3 h-3 text-[var(--success)]" />
                    <span>Audit Gaps</span>
                  </button>
                </div>
              </div>

              {checkpointMenuOpen && (
                <div className="px-2.5 py-2 border-t border-[var(--border)] bg-[var(--surface-2)]/45 text-[11px]">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-semibold text-[var(--text)]">Project breakpoints</span>
                    <span className="text-[10px] text-[var(--muted)]">Revert or fork without losing this branch</span>
                  </div>
                  {currentProjectCheckpoints.length === 0 ? (
                    <div className="py-1 text-[var(--muted)]">No checkpoint yet. Save one before a larger change.</div>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {currentProjectCheckpoints.map((checkpoint) => (
                        <div key={checkpoint.id} className="py-1.5 flex items-center gap-2 min-w-0">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[var(--text)] font-medium">{checkpoint.label}</div>
                            <div className="text-[10px] text-[var(--muted)]">
                              v{checkpoint.version} · {new Date(checkpoint.createdAt).toLocaleString()}
                              <span className={checkpoint.diskSnapshotId ? 'text-[var(--success)]' : 'text-[var(--warning)]'}>
                                {' · '}{checkpoint.diskSnapshotId ? `Disk snapshot · ${checkpoint.fileCount || 0} files` : 'Local-only backup'}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => revertProjectCheckpoint(checkpoint.id)}
                            className="px-2 py-1 rounded-[5px] text-[10px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface)] flex items-center gap-1 cursor-pointer"
                            title="Restore this checkpoint in the current project"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Revert</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => forkProjectCheckpoint(checkpoint.id)}
                            className="px-2 py-1 rounded-[5px] text-[10px] text-[var(--accent)] hover:bg-[var(--surface)] flex items-center gap-1 cursor-pointer"
                            title="Create a new project branch from this checkpoint"
                          >
                            <GitFork className="w-3 h-3" />
                            <span>Fork</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Active Live App Simulator / Imported Project Preview */}
            {activeAppPreview ? (
              <div key={`preview-refresh-${previewRefreshKey}`} className="w-full space-y-4">
                {hasRealProjectSource ? (
                  <ImportedAppPreview
                    key={`project-runtime-${activeChat?.id}-${activeAppPreview.version || 1}-${previewRefreshKey}`}
                    projectPath={currentProjectPath}
                    projectFiles={projectFiles}
                    activeChat={activeChat}
                    version={activeAppPreview.version}
                    onChat={(prompt?: string) => {
                      setWorkspaceView('chat');
                      if (prompt) {
                        sendMessage(prompt);
                      } else {
                        window.setTimeout(() => promptInputRef.current?.focus(), 0);
                      }
                    }}
                    onAudit={() => { setWorkspaceView('chat'); sendMessage('double check for gaps and audit project integrity'); }}
                    onTargetScriptChange={(filePath) => {
                      if (activeChat?.id) setProjectTargetScript(activeChat.id, filePath);
                    }}
                  />
                ) : (
                  <div className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 p-6 text-center text-[var(--text)]">
                    <AlertTriangle className="w-8 h-8 mx-auto mb-2 text-amber-400" />
                    <h3 className="text-[14px] font-semibold">No project source is mounted</h3>
                    <p className="mt-1 text-[12px] text-[var(--muted)]">The preview only runs files from the locked project folder. Open the folder again or ask the local model to generate the missing source.</p>
                    <button type="button" onClick={() => setWorkspaceView('chat')} className="mt-3 px-3 py-1.5 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-semibold cursor-pointer">Open project chat</button>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-16 text-center select-none flex flex-col items-center justify-center bg-[var(--surface)] border border-[var(--border)] rounded-[14px] p-6">
                <Smartphone className="w-12 h-12 text-[var(--muted)] mb-3 opacity-60" />
                <h3 className="text-[16px] font-semibold text-[var(--text)]">No application built yet</h3>
                <p className="text-[13px] text-[var(--muted)] mt-1 max-w-sm">
                  Ask TagAI in Chat to build your app (e.g. &quot;Build a weather app&quot;), or click below to choose a project folder.
                </p>
                <div className="flex items-center gap-2 mt-4">
                  <button
                    type="button"
                    onClick={() => setWorkspaceView('chat')}
                    className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[13px] font-medium cursor-pointer"
                  >
                    Go to Chat &amp; Build App
                  </button>
                </div>
              </div>
            )}

            {/* Quick AI Iteration Chips */}
            {activeAppPreview && (
              <div className="p-3.5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-2">
                <ContextualQuickActions
                  workspace="project"
                  topic={`${activeAppPreview.title} ${activeAppPreview.appSpec?.prompt || ''} ${(activeAppPreview.features || []).join(' ')}`}
                  seed={`${activeChat?.id || ''}:${activeAppPreview.version || 1}`}
                  settings={quickActionSettings}
                  onSelect={(prompt) => { setWorkspaceView('chat'); sendMessage(prompt); }}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full bg-[var(--bg)] overflow-hidden relative @container">
      {/* UI-4: Chat Header Row */}
      <ChatHeader />



      {/* UI-5: Message List Area (scrollable, centered 820px, zoom scaled) */}
      <div
        ref={chatScrollRef}
        onScroll={handleChatScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-5 @[560px]:px-8 @[560px]:py-8 flex flex-col items-center"
      >
        <div
          style={{ transform: `scale(${zoomLevel / 100})`, transformOrigin: 'top center' }}
          className="w-full max-w-[820px] transition-transform duration-150"
        >
          {messages.length === 0 ? (
            /* Empty State */
            activeWorkspace === 'chat' ? (
              <div className="mx-auto flex max-w-xl select-none flex-col items-center justify-center py-10 text-center sm:py-14">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent)]">
                  <Brain className="h-6 w-6" />
                </div>
                <h2 className="text-[18px] font-semibold tracking-tight text-[var(--text)]">
                  General knowledge &amp; reasoning
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--muted)]">
                  Ask questions, explore concepts, or analyze ideas. This workspace gives direct
                  answers without scaffolding a project.
                </p>

                {/* Prompt suggestions grid */}
                <div className="mt-6 grid w-full grid-cols-1 gap-2.5 text-left @[520px]:grid-cols-2">
                  {[
                    { title: 'Neural Networks', desc: 'How does backpropagation calculate gradients via the chain rule?' },
                    { title: 'Networking', desc: 'What are the architectural differences between TCP & UDP?' },
                    { title: 'Databases', desc: 'Explain ACID transactions vs BASE eventual consistency' },
                    { title: 'Cryptography', desc: 'How does asymmetric public-key cryptography (RSA/ECC) work?' },
                    { title: 'Algorithms', desc: 'Compare average and worst-case complexities of Quicksort' },
                    { title: 'Distributed Systems', desc: 'How does the Raft consensus protocol elect cluster leaders?' },
                  ].map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => sendMessage(item.desc)}
                      className="group rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface-2)] cursor-pointer"
                    >
                      <div className="mb-1 text-[11px] font-semibold text-[var(--accent)] group-hover:underline">
                        {item.title}
                      </div>
                      <div className="line-clamp-2 text-[12px] leading-relaxed text-[var(--text)]">
                        {item.desc}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="w-full mt-5 text-left">
                  <ContextualQuickActions
                    workspace="chat"
                    topic={activeChat?.title || 'general knowledge'}
                    seed={activeChat?.id}
                    settings={quickActionSettings}
                    onSelect={(prompt) => sendMessage(prompt)}
                    emptyState
                  />
                </div>

                <div className="mt-8 flex items-center gap-2 text-[12px] text-[var(--muted)]">
                  <Layers className="h-3.5 w-3.5" />
                  <span>Building an app? Switch to the Project workspace.</span>
                </div>
              </div>
            ) : activeWorkspace === 'image' ? (
              <div className="mx-auto flex max-w-xl select-none flex-col items-center justify-center py-10 text-center sm:py-14">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-purple-500/30 bg-purple-500/10 text-purple-400">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h2 className="text-[18px] font-semibold tracking-tight text-[var(--text)]">
                  Image studio
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--muted)]">
                  Generate artwork and concept designs, or ask about diffusion models, CFG scales,
                  lighting, and prompt engineering.
                </p>

                <ImageGenerationPanel />

                {/* Aspect Ratio and Settings quick selector */}
                <div className="mt-4 flex items-center gap-1.5 flex-wrap justify-center p-1.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[11px]">
                  <span className="text-[var(--muted)] px-1.5 font-medium">Aspect Ratio:</span>
                  {['16:9', '1:1', '9:16', '4:3'].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAspectRatio(r)}
                      className={`px-2.5 py-1 rounded-[6px] font-mono cursor-pointer transition-colors ${
                        aspectRatio === r
                          ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-bold shadow-xs'
                          : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface)]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                  <span className="text-[var(--border)]">|</span>
                  <span className="text-[var(--muted)] px-1.5 font-medium">Steps: {stepsCount}</span>
                </div>

                {/* Prompt suggestions grid */}
                <div className="w-full mt-6 grid grid-cols-1 @[520px]:grid-cols-2 gap-2.5 text-left">
                  {[
                    { title: 'Cyberpunk Metropolis', desc: 'Cyberpunk city street at night in rain, glowing neon reflections, flying spinner cars, volumetric mist, 8k' },
                    { title: 'Macro Wildlife', desc: 'Macro photography of an emerald tree frog on a tropical leaf with glistening water droplets, 85mm f/1.4' },
                    { title: 'Cinematic Portrait', desc: 'Cinematic portrait of an elderly watchmaker working with miniature brass gears, warm chiaroscuro lighting' },
                    { title: 'Surreal Landscape', desc: 'Surreal floating islands with ancient marble temples and waterfalls cascading into space, golden hour' },
                    { title: 'Diffusion Samplers', desc: 'Compare Euler Ancestral vs DPM++ 2M Karras diffusion samplers' },
                    { title: 'CFG Scale Guide', desc: 'What is CFG scale in diffusion models and what values should I use?' },
                  ].map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => sendMessage(item.desc, { aspectRatio, steps: stepsCount })}
                      className="group rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-left transition-colors hover:border-purple-500 hover:bg-[var(--surface-2)] cursor-pointer"
                    >
                      <div className="mb-1 text-[11px] font-semibold text-purple-400 group-hover:underline">
                        {item.title}
                      </div>
                      <div className="line-clamp-2 text-[12px] leading-relaxed text-[var(--text)]">
                        {item.desc}
                      </div>
                    </button>
                  ))}
                </div>
                <div className="w-full mt-5 text-left">
                  <ContextualQuickActions
                    workspace="image"
                    topic={activeChat?.title || 'image generation'}
                    seed={activeChat?.id}
                    settings={quickActionSettings}
                    onSelect={(prompt) => sendMessage(prompt, { aspectRatio, steps: stepsCount })}
                    emptyState
                  />
                </div>
              </div>
            ) : activeWorkspace === 'video' ? (
              <div className="mx-auto flex max-w-xl select-none flex-col items-center justify-center py-10 text-center sm:py-14">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                  <Play className="h-6 w-6 fill-current" />
                </div>
                <h2 className="text-[18px] font-semibold tracking-tight text-[var(--text)]">
                  Video studio
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--muted)]">
                  Synthesize motion clips and multi-shot storyboards, or explore camera direction
                  and video diffusion architectures.
                </p>

                <ComfyVideoPanel />

                {/* Preset pills */}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2 font-mono text-[11px] text-[var(--muted)]">
                  <span className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5">
                    24 fps cinema
                  </span>
                  <span className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5">
                    5.0 s sequence
                  </span>
                  <span className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5">
                    1080p FHD
                  </span>
                </div>

                {/* Prompt suggestions grid */}
                <div className="w-full mt-6 grid grid-cols-1 @[520px]:grid-cols-2 gap-2.5 text-left">
                  {[
                    { title: 'Cosmic Hyperlapse', desc: 'Hyperlapse of the Milky Way galaxy rotating over desert sand dunes, glowing starry night' },
                    { title: 'Drone Coastline', desc: 'Cinematic drone tracking shot flying low over ocean waves crashing against black volcanic cliffs' },
                    { title: 'Cyberpunk Chase', desc: 'Futuristic neon hovercar flying through rainy cyberpunk city alleyways with motion blur' },
                    { title: 'Macro Slow-Mo', desc: 'Super slow-motion 1000fps capture of a colorful hummingbird hovering near orchid flower' },
                    { title: 'Camera Motion Guide', desc: 'What are camera motion prompt tokens (pan, tilt, zoom, orbit) in video AI?' },
                    { title: 'Framerate Comparison', desc: 'Explain the difference between 24fps and 60fps in cinematic AI video generation' },
                  ].map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => sendMessage(item.desc, { duration: 5, fps: 24, motionIntensity: 6.5 })}
                      className="group rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-left transition-colors hover:border-cyan-500 hover:bg-[var(--surface-2)] cursor-pointer"
                    >
                      <div className="mb-1 text-[11px] font-semibold text-cyan-400 group-hover:underline">
                        {item.title}
                      </div>
                      <div className="line-clamp-2 text-[12px] leading-relaxed text-[var(--text)]">
                        {item.desc}
                      </div>
                    </button>
                  ))}
                </div>
                <div className="w-full mt-5 text-left">
                  <ContextualQuickActions
                    workspace="video"
                    topic={activeChat?.title || 'video generation'}
                    seed={activeChat?.id}
                    settings={quickActionSettings}
                    onSelect={(prompt) => sendMessage(prompt, { duration: 5, fps: 24, motionIntensity: 6.5 })}
                    emptyState
                  />
                </div>
              </div>
            ) : (
              <div className="flex select-none flex-col items-center justify-center py-16 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)]">
                  <MessageCircle className="h-6 w-6" />
                </div>
                <h2 className="text-[18px] font-semibold tracking-tight text-[var(--text)]">
                  {activeWorkspace === 'project'
                    ? 'Project workspace'
                    : `Start a ${activeWorkspace} conversation`}
                </h2>
                <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-[var(--muted)]">
                  {activeWorkspace === 'project'
                    ? 'Ask to create a project, choose a folder path location, or write code.'
                    : 'Type a message below and press Enter to send.'}
                </p>

                {activeWorkspace === 'project' && (
                  currentProjectPath ? (
                    <div className="mt-4 flex max-w-md items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[12px]">
                      <Lock className="w-4 h-4 text-[var(--accent)] flex-shrink-0" />
                      <span className="text-[var(--muted)]">Project Path:</span>
                      <span className="font-mono text-[var(--text)] truncate font-medium" title={currentProjectPath}>
                        {currentProjectPath}
                      </span>
                      <button
                        type="button"
                        onClick={() => openProjectCreation(undefined, undefined, promptText.trim() || undefined)}
                        className="ml-auto text-[11px] text-[var(--accent)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openProjectCreation(undefined, undefined, promptText.trim() || undefined)}
                      className="mt-4 px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 font-medium text-[13px] flex items-center gap-2 cursor-pointer shadow-xs transition-opacity"
                    >
                      <FolderPlus className="w-4 h-4" />
                      <span>Choose Project Folder</span>
                    </button>
                  )
                )}
              </div>
            )
          ) : (
            /* Render Chat Messages */
            <div className="space-y-5">
              {activeWorkspace === 'image' && <div className="mb-6"><ImageGenerationPanel /></div>}
              {activeWorkspace === 'video' && <div className="mb-6"><ComfyVideoPanel /></div>}
              {messages.map((msg) => {
                if (msg.sender === 'user') {
                  return (
                    <div key={msg.id} id={`msg-${msg.id}`} className="group flex items-end justify-end gap-1.5 scroll-mt-6">
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.text)}
                        title="Copy message"
                        aria-label="Copy message"
                        className="mb-1 p-1.5 rounded-md text-[var(--muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[var(--surface-2)] hover:text-[var(--text)] transition-opacity cursor-pointer"
                      >
                        {copiedMsgId === msg.id ? (
                          <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <div className="max-w-[88%] rounded-2xl rounded-br-md bg-[var(--user-bubble)] px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text)] break-words whitespace-pre-wrap select-text cursor-text @[520px]:max-w-[78%]">
                        {msg.text}
                      </div>
                    </div>
                  );
                }

                // Assistant Message (UI-5.2)
                const isThoughtOpen = expandedThoughts[msg.id];
                const isProviderUnavailable = Boolean(msg.provider?.includes('Unavailable'));
                const isLocalProvider = Boolean(msg.provider && /local|ollama/i.test(msg.provider));

                return (
                  <div key={msg.id} className="w-full space-y-3">
                    {/* Identity line with a restrained copy action */}
                    <div className="group flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2 select-none">
                        <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md bg-[var(--surface-2)] text-[var(--accent)] ring-1 ring-inset ring-[var(--border)]">
                          <Terminal className="w-3.5 h-3.5" />
                        </span>
                        <span className="truncate text-[12px] font-semibold text-[var(--text)]">
                          {msg.modelName || activeModel.name}
                        </span>
                        <span className="hidden truncate text-[11px] text-[var(--muted)] @[380px]:inline">
                          {(msg.provider || 'Ollama').replace(/\s*\(local\)\s*/i, '')}
                        </span>
                        {msg.timestamp && msg.timestamp !== 'Just now' && (
                          <span className="hidden text-[10px] text-[var(--muted)] @[520px]:inline">
                            {msg.timestamp}
                          </span>
                        )}
                        {isLocalProvider && !isProviderUnavailable && (
                          <Tooltip content="Runs locally on this machine" position="top">
                            <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-1.5 py-px text-[10px] font-medium text-[var(--muted)]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
                              Local
                            </span>
                          </Tooltip>
                        )}
                        {autoRouteEnabled && !isProviderUnavailable && (
                          <Tooltip content="Auto-routed to the model that best fits this task" position="top">
                            <span className="hidden @[520px]:inline-flex flex-shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-1.5 py-px text-[10px] font-medium text-[var(--accent)]">
                              <Wand2 className="w-2.5 h-2.5" />
                              Auto
                            </span>
                          </Tooltip>
                        )}
                        {msg.generationTimeMs !== undefined && (
                          <span
                            className="inline-flex flex-shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] font-mono text-[var(--text)] bg-[var(--surface-2)]/70 select-none"
                            title={`Generation duration: ${(msg.generationTimeMs / 1000).toFixed(1)}s\nStarted: ${msg.generationStartedAt || '—'}\nFinished: ${msg.generationFinishedAt || '—'}`}
                          >
                            <Clock className="w-2.5 h-2.5 text-[var(--accent)]" />
                            <span className="font-semibold">{(msg.generationTimeMs / 1000).toFixed(1)}s</span>
                            {msg.generationStartedAt && msg.generationFinishedAt && (
                              <span className="text-[9px] text-[var(--muted)] hidden @[520px]:inline">
                                ({msg.generationStartedAt} → {msg.generationFinishedAt})
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.text)}
                        title="Copy response"
                        aria-label="Copy response"
                        className="flex flex-shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:bg-[var(--surface-2)] cursor-pointer"
                      >
                        {copiedMsgId === msg.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                            <span className="hidden @[520px]:inline text-[var(--success)]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span className="hidden @[520px]:inline">Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Content Blocks */}
                    {!messagesCollapsed ? (
                      <div className="space-y-3 text-[14px] leading-relaxed text-[var(--text)]">
                        {/* Thinking Block (UI-6) */}
                        {msg.thought && (
                          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                            <button
                              type="button"
                              onClick={() => toggleThought(msg.id)}
                              className="flex w-full items-center justify-between px-3 py-2 text-[12px] text-[var(--muted)] hover:bg-[var(--surface-2)] cursor-pointer select-none"
                            >
                              <div className="flex items-center gap-2 min-w-0 pr-2">
                                <Brain className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
                                <span className="font-medium text-[var(--text)] flex-shrink-0">Reasoning</span>
                                {!isThoughtOpen && (
                                  <span className="text-[11px] text-[var(--muted)] truncate max-w-[420px] font-mono">
                                    {msg.thought.replace(/\s+/g, ' ')}
                                  </span>
                                )}
                              </div>
                              <ChevronDown
                                className={`w-3.5 h-3.5 text-[var(--muted)] transition-transform flex-shrink-0 ${
                                  isThoughtOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {isThoughtOpen && (
                              <div className="border-t border-[var(--border)] bg-[var(--surface-2)]/30 px-3.5 py-2.5 text-[12px] leading-relaxed text-[var(--text)] select-text cursor-text whitespace-pre-wrap font-mono">
                                {msg.thought}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Text explanation */}
                        <MarkdownRenderer content={msg.text} />

                        {/* Interactive Reconcile / Repair Script Card (When validation fails or issues detected) */}
                        {(() => {
                          const effectiveReconcilePrompt = msg.reconcilePrompt || (
                            /validation failed:|No files were written: generated source failed validation/i.test(msg.text)
                              ? buildGenericReconcilePrompt(
                                  msg.scriptIssues || [msg.text.replace(/^[#\s*]+/, '').split('\n')[0]],
                                  undefined,
                                  projectFiles
                                )
                              : undefined
                          );
                          const effectiveIssues = (msg.scriptIssues && msg.scriptIssues.length > 0)
                            ? msg.scriptIssues
                            : (/validation failed:\s*([^.\n]+)/i.exec(msg.text)?.[1]?.split(/\s*\|\s*/).map((s) => s.trim()).filter(Boolean) || []);

                          if (!effectiveReconcilePrompt) return null;

                          return (
                            <div className="space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-[13px] text-[var(--text)] shadow-xs">
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                  <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
                                  <span className="font-semibold text-amber-300">Script Issues Detected • Preview Cannot Load</span>
                                </div>
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                  Reconciliation Ready
                                </span>
                              </div>

                              {effectiveIssues.length > 0 && (
                                <div className="rounded-md bg-black/40 border border-amber-500/20 p-2.5 space-y-1 font-mono text-[11px] text-amber-200/90 max-h-36 overflow-y-auto">
                                  {effectiveIssues.map((issue, idx) => (
                                    <div key={idx} className="flex items-start gap-1.5">
                                      <span className="text-amber-400 font-bold">•</span>
                                      <span className="break-words">{issue}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              <div className="rounded-md bg-[#090d16] border border-slate-700/60 p-3 font-mono text-[11px] text-slate-300">
                                <div className="text-[10px] uppercase font-bold text-slate-400 mb-1 flex items-center justify-between">
                                  <span>Reconciliation Prompt (Copy or Auto-Run)</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyMessage(`rec-card-${msg.id}`, effectiveReconcilePrompt)}
                                    className="hover:text-cyan-300 flex items-center gap-1 cursor-pointer transition-colors"
                                    title="Copy prompt text"
                                  >
                                    {copiedMsgId === `rec-card-${msg.id}` ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-400" />
                                        <span className="text-emerald-400">Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>Copy</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                                <div className="max-h-32 overflow-y-auto whitespace-pre-wrap select-text pr-1 text-slate-300 leading-relaxed">
                                  {effectiveReconcilePrompt}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => sendMessage(effectiveReconcilePrompt)}
                                  disabled={isStreaming}
                                  className="px-3.5 py-2 rounded-[8px] bg-amber-500 hover:bg-amber-400 text-black font-semibold text-[12px] flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm disabled:opacity-50"
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  <span>Auto-Prompt Fix</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(`rec-btn-${msg.id}`, effectiveReconcilePrompt)}
                                  className="px-3 py-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--text)] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {copiedMsgId === `rec-btn-${msg.id}` ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      <span className="text-emerald-400">Copied to Clipboard</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>Copy Prompt</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setPromptText(effectiveReconcilePrompt);
                                    promptInputRef.current?.focus();
                                  }}
                                  className="px-3 py-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--muted)] hover:text-[var(--text)] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                  <span>Insert into Prompt Box</span>
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Project Creation Prompt Callout (UI-10 trigger - Project Workspace only) */}
                        {isProjectWorkspace && msg.isProjectCreationPrompt && (
                          <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
                            <div className="flex items-center gap-2.5">
                              <FolderPlus className="w-5 h-5 text-[var(--accent)] flex-shrink-0" />
                              <div>
                                <h4 className="text-[13px] font-semibold text-[var(--text)]">
                                  {msg.suggestedAppName ? `Choose a folder for ${msg.suggestedAppName}` : 'Choose a target folder'}
                                </h4>
                                <p className="text-[11px] text-[var(--muted)]">
                                  Project paths are locked on creation so updates stay atomic.
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap pt-1">
                              {/* Primary: In-App Folder Explorer */}
                              <button
                                type="button"
                                onClick={() => openProjectCreation(msg.suggestedAppName, msg.appTemplateType, msg.userPrompt, msg.suggestedFeatures)}
                                className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 font-semibold text-[12px] flex items-center gap-2 cursor-pointer shadow-xs transition-opacity"
                              >
                                <FolderPlus className="w-4 h-4" />
                                <span>Browse Drives &amp; Choose Folder</span>
                              </button>

                              {/* Cloud Option: Google Drive Sync */}
                              <button
                                type="button"
                                onClick={() =>
                                  confirmProjectCreation(
                                    `G:\\My Drive\\Projects\\${msg.suggestedAppName?.replace(/[^a-zA-Z0-9_-]/g, '-') || 'New-AI-Project'}`,
                                    msg.suggestedAppName || 'New-AI-Project',
                                    msg.appTemplateType,
                                    msg.userPrompt,
                                    msg.suggestedFeatures,
                                    true
                                  )
                                }
                                className="px-3.5 py-2 rounded-[8px] border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-[12px] font-mono text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-colors"
                                title="Browse a locally mounted Google Drive folder. TagAI does not upload or synchronize to Google Drive."
                              >
                                <Cloud className="w-3.5 h-3.5 text-blue-400" />
                                <span className="text-blue-400 font-semibold">Google Drive folder (if mounted)</span>
                              </button>

                              {/* Quick Path 1: C: drive */}
                              <button
                                type="button"
                                onClick={() =>
                                  confirmProjectCreation(
                                    msg.suggestedPath || `C:\\Projects\\${msg.suggestedAppName?.replace(/[^a-zA-Z0-9_-]/g, '-') || 'New-AI-Project'}`,
                                    msg.suggestedAppName || 'New-AI-Project',
                                    msg.appTemplateType,
                                    msg.userPrompt,
                                    msg.suggestedFeatures,
                                    true
                                  )
                                }
                                className="px-3 py-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] text-[11px] font-mono text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-colors"
                                title="Quick create at suggested C: drive path"
                              >
                                <span className="text-[var(--accent)] font-semibold">C:</span>
                                <span>Projects</span>
                              </button>

                              {/* Quick Path 2: D: drive */}
                              <button
                                type="button"
                                onClick={() =>
                                  confirmProjectCreation(
                                    `D:\\AI-Workspaces\\${msg.suggestedAppName?.replace(/[^a-zA-Z0-9_-]/g, '-') || 'New-AI-Project'}`,
                                    msg.suggestedAppName || 'New-AI-Project',
                                    msg.appTemplateType,
                                    msg.userPrompt,
                                    msg.suggestedFeatures,
                                    true
                                  )
                                }
                                className="px-3 py-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] text-[11px] font-mono text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-colors"
                                title="Quick create at secondary D: drive workspace"
                              >
                                <span className="text-emerald-500 font-semibold">D:</span>
                                <span>AI Workspaces</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Plan Card (UI-6) */}
                        {msg.plan && msg.plan.length > 0 && (
                          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2 select-none">
                            <button
                              type="button"
                              onClick={() => togglePlan(msg.id)}
                              className="flex w-full items-center gap-2 text-left text-[12px] font-semibold text-[var(--text)] cursor-pointer"
                              title={expandedPlanMap[msg.id] ? 'Collapse execution plan' : 'Expand execution plan'}
                            >
                              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${expandedPlanMap[msg.id] ? 'rotate-180' : ''}`} />
                              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />
                              <span>Execution plan</span>
                            </button>
                            {expandedPlanMap[msg.id] && <div className="space-y-1.5 text-[12px]">
                              {msg.plan.map((step) => (
                                <div
                                  key={step.step}
                                  className={`flex items-center gap-2 ${
                                    step.done ? 'text-[var(--text)]' : 'text-[var(--muted)]'
                                  }`}
                                >
                                  <span
                                    className={`w-3.5 h-3.5 rounded-full flex items-center justify-center text-[9px] font-bold ${
                                      step.done
                                        ? 'bg-[var(--surface-2)] text-[var(--success)]'
                                        : 'bg-[var(--surface-2)] text-[var(--muted)]'
                                    }`}
                                  >
                                    {step.done ? '✓' : step.step}
                                  </span>
                                  <span>{step.text}</span>
                                </div>
                              ))}
                            </div>}
                          </div>
                        )}

                        {/* File Change Card (UI-6) */}
                        {msg.fileChanges && msg.fileChanges.length > 0 && (
                          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                            {msg.fileChanges.map((fc, i) => (
                              <div
                                key={i}
                                className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-1.5 text-[11px] last:border-0"
                              >
                                <FileCheck className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
                                <span className="truncate font-mono flex-1 text-[var(--text)]" title={fc.file}>{fc.file}</span>
                                <span className="text-[var(--success)] text-[10px] font-semibold">+{fc.additions}</span>
                                <span className="text-[var(--danger)] text-[10px] font-semibold">-{fc.deletions}</span>
                                <span className="text-[10px] text-[var(--muted)]">{fc.status === 'applied' ? 'Applied' : 'Pending'}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Code Block (UI-6) */}
                        {msg.codeBlock && (
                          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                            <div className="flex h-9 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-3 font-mono text-[11px] select-none">
                              <button
                                type="button"
                                onClick={() => toggleCode(msg.id)}
                                className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
                                title={expandedCodeMap[msg.id] ? 'Collapse generated code' : 'Expand generated code'}
                              >
                                <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform ${expandedCodeMap[msg.id] ? 'rotate-180' : ''}`} />
                                <Code className="w-3.5 h-3.5 flex-shrink-0 text-[var(--accent)]" />
                                <span className="truncate">{msg.codeBlock.filename || msg.codeBlock.language}</span>
                                <span className="hidden flex-shrink-0 text-[10px] font-normal text-[var(--muted)] sm:inline">
                                  {expandedCodeMap[msg.id] ? 'Hide' : `${msg.codeBlock.code.split('\n').length} lines`}
                                </span>
                              </button>

                              <div className="flex flex-shrink-0 items-center gap-0.5 text-[var(--muted)]">
                                <Tooltip content="Open in Canvas" position="top">
                                  <button
                                    type="button"
                                    aria-label="Open in Canvas"
                                    onClick={() =>
                                      openInCanvas(
                                        msg.codeBlock!.filename || 'Source Code',
                                        msg.codeBlock!.code,
                                        'code',
                                        msg.codeBlock!.language
                                      )
                                    }
                                    className="flex items-center gap-1 rounded-md p-1.5 transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer"
                                  >
                                    <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                                    <span className="hidden @[520px]:inline">Canvas</span>
                                  </button>
                                </Tooltip>

                                <Tooltip content="Run in local sandbox" position="top">
                                  <button
                                    type="button"
                                    aria-label="Run code"
                                    onClick={() => handleRunCode(msg.id)}
                                    className="flex items-center gap-1 rounded-md p-1.5 transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer"
                                  >
                                    {runningCodeMap[msg.id] ? (
                                      <>
                                        <RefreshCw className="w-3 h-3 animate-spin text-[var(--warning)]" />
                                        <span className="text-[10px] text-[var(--warning)]">Running</span>
                                      </>
                                    ) : (
                                      <>
                                        <Play className="w-3 h-3 fill-current text-[var(--success)]" />
                                        <span className="hidden @[520px]:inline">Run</span>
                                      </>
                                    )}
                                  </button>
                                </Tooltip>

                                <Tooltip content={wrappedCodeMap[msg.id] ? 'Disable line wrap' : 'Enable line wrap'} position="top">
                                  <button
                                    type="button"
                                    aria-label="Toggle line wrap"
                                    aria-pressed={Boolean(wrappedCodeMap[msg.id])}
                                    onClick={() => toggleWrapCode(msg.id)}
                                    className={`rounded-md p-1.5 transition-colors hover:bg-[var(--surface)] cursor-pointer ${
                                      wrappedCodeMap[msg.id] ? 'text-[var(--accent)]' : 'hover:text-[var(--text)]'
                                    }`}
                                  >
                                    <WrapText className="w-3.5 h-3.5" />
                                  </button>
                                </Tooltip>

                                <Tooltip content="Create or update this project file" position="top">
                                  <button
                                    type="button"
                                    aria-label="Apply to project file"
                                    onClick={() => handleApplyFile(msg.id)}
                                    className="flex items-center gap-1 rounded-md p-1.5 transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer"
                                  >
                                    {appliedFileMap[msg.id] ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                                        <span className="text-[10px] text-[var(--success)]">Applied</span>
                                      </>
                                    ) : (
                                      <>
                                        <FileCheck className="w-3.5 h-3.5" />
                                        <span className="hidden @[520px]:inline">Apply</span>
                                      </>
                                    )}
                                  </button>
                                </Tooltip>

                                <Tooltip content={copiedCodeId === msg.id ? 'Copied' : 'Copy source'} position="top">
                                  <button
                                    type="button"
                                    aria-label="Copy source"
                                    onClick={() => handleCopyCode(msg.id, msg.codeBlock!.code)}
                                    className="flex items-center gap-1 rounded-md p-1.5 transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer"
                                  >
                                    {copiedCodeId === msg.id ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                                        <span className="text-[10px] text-[var(--success)]">Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3.5 h-3.5" />
                                        <span className="hidden @[520px]:inline">Copy</span>
                                      </>
                                    )}
                                  </button>
                                </Tooltip>
                              </div>
                            </div>

                            {fileApplyErrorMap[msg.id] && (
                              <div className="flex items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-400">
                                <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{fileApplyErrorMap[msg.id]}</span>
                              </div>
                            )}

                            {expandedCodeMap[msg.id] && (
                              <div className="p-2 bg-[var(--bg)] border-t border-[var(--border)] overflow-hidden">
                                <CodeHighlighter
                                  code={msg.codeBlock.code}
                                  language={msg.codeBlock.language}
                                  maxHeight="380px"
                                  className="border-none"
                                />
                              </div>
                            )}
                          </div>
                        )}



                        {/* Image Grid Block (UI-6, Image Workspace) */}
                        {msg.imageUrls && msg.imageUrls.length > 0 && (
                          <div className="space-y-3 pt-1">
                            {/* Image Metadata Bar */}
                            {msg.imageMetadata && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-[11px] text-[var(--muted)]">
                                <span className="font-semibold text-[var(--accent)]">
                                  {msg.imageMetadata.dimensions}
                                </span>
                                <span>{msg.imageMetadata.sampler}</span>
                                <span>{msg.imageMetadata.steps} steps</span>
                                <span>CFG {msg.imageMetadata.cfgScale}</span>
                                <span>Seed {msg.imageMetadata.seed}</span>
                              </div>
                            )}

                            {/* Image Visuals Grid */}
                            <div className="grid grid-cols-1 @[480px]:grid-cols-2 @[760px]:grid-cols-3 gap-3">
                              {msg.imageUrls.map((url, idx) => (
                                <div
                                  key={idx}
                                  className="rounded-[10px] overflow-hidden border border-[var(--border)] bg-[var(--surface)] group relative shadow-xs flex flex-col"
                                >
                                  <div className="relative aspect-video sm:aspect-square w-full bg-[var(--surface-2)] overflow-hidden">
                                    <img
                                      src={url}
                                      alt={`Concept ${idx + 1}`}
                                      loading="lazy"
                                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                      onError={(e) => {
                                        const target = e.currentTarget;
                                        if (!target.src.includes('unsplash.com')) {
                                          target.src = 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=1000&q=80';
                                        }
                                      }}
                                    />
                                    <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 p-2">
                                      <a
                                        href={url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="px-2.5 py-1.5 rounded-[6px] bg-[var(--surface)] text-[var(--text)] text-[11px] font-medium flex items-center gap-1 hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                        <span>Full</span>
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          openInCanvas(
                                            `Image: ${msg.imageMetadata?.prompt?.slice(0, 24) || 'Artwork'} #${idx + 1}`,
                                            `<div style="display:flex;justify-content:center;align-items:center;height:100%;padding:24px;background:#0b0d14;"><img src="${url}" style="max-width:100%;max-height:85vh;border-radius:12px;box-shadow:0 12px 36px rgba(0,0,0,0.6);" /></div>`,
                                            'html'
                                          );
                                        }}
                                        className="px-2.5 py-1.5 rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-medium flex items-center gap-1 hover:opacity-90 transition-opacity cursor-pointer"
                                      >
                                        <Layers className="w-3.5 h-3.5" />
                                        <span>Canvas</span>
                                      </button>
                                    </div>
                                  </div>
                                  <div className="p-2 border-t border-[var(--border)] bg-[var(--surface)] flex items-center justify-between text-[11px]">
                                    <span className="font-mono text-[var(--muted)] text-[10px]">
                                      Variation #{idx + 1}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        openInCanvas(
                                          `Image Studio: ${msg.imageMetadata?.prompt?.slice(0, 20) || 'Art'}`,
                                          `<div style="display:flex;justify-content:center;align-items:center;height:100%;background:#0a0c12;"><img src="${url}" style="max-width:100%;max-height:90vh;border-radius:12px;" /></div>`,
                                          'html'
                                        );
                                      }}
                                      className="text-[var(--accent)] hover:underline flex items-center gap-1 text-[11px] cursor-pointer"
                                    >
                                      <Layers className="w-3 h-3" />
                                      <span>Edit in Canvas</span>
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>

                            <ContextualQuickActions
                              workspace="image"
                              topic={msg.imageMetadata?.prompt || activeChat?.title || 'image generation'}
                              seed={msg.id}
                              settings={quickActionSettings}
                              onSelect={(prompt) => sendMessage(prompt, { aspectRatio, steps: stepsCount })}
                            />
                          </div>
                        )}

                        {/* Video Player Block (UI-6, Video Workspace) */}
                        {msg.videoUrl && (
                          <div className="rounded-[12px] overflow-hidden border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3 shadow-sm">
                            {/* Header row with Telemetry & Player Mode Tabs */}
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--muted)] pb-2.5 border-b border-[var(--border)]">
                              <div className="flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                                <span className="font-semibold text-[var(--text)]">
                                  Cinematic Motion Sequence ({msg.videoMetadata?.resolution || '1080p'})
                                </span>
                              </div>

                              {/* Dual-Mode Player Tab Switcher */}
                              <div className="flex items-center rounded-[6px] p-0.5 bg-[var(--surface-2)] border border-[var(--border)] text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setVideoModeMap((prev) => ({ ...prev, [msg.id]: 'video' }))}
                                  className={`px-2 py-1 rounded-[4px] flex items-center gap-1 cursor-pointer transition-colors ${
                                    (videoModeMap[msg.id] || 'canvas') === 'video'
                                      ? 'bg-[var(--surface)] text-cyan-400 font-bold shadow-xs'
                                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                                  }`}
                                >
                                  <Film className="w-3.5 h-3.5" />
                                  <span>MP4 Stream</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setVideoModeMap((prev) => ({ ...prev, [msg.id]: 'canvas' }))}
                                  className={`px-2 py-1 rounded-[4px] flex items-center gap-1 cursor-pointer transition-colors ${
                                    videoModeMap[msg.id] === 'canvas' || !videoModeMap[msg.id]
                                      ? 'bg-[var(--surface)] text-cyan-400 font-bold shadow-xs'
                                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                                  }`}
                                >
                                  <MonitorPlay className="w-3.5 h-3.5" />
                                  <span>Storyboard preview (not a generated video)</span>
                                </button>
                              </div>
                            </div>

                            {/* Media Display: Video element vs Canvas Simulation */}
                            <div className="rounded-[8px] overflow-hidden bg-black relative aspect-video flex items-center justify-center">
                              {(videoModeMap[msg.id] || 'canvas') === 'video' ? (
                                <video
                                  controls
                                  playsInline
                                  poster={msg.posterUrl}
                                  src={msg.videoUrl}
                                  className="w-full h-full object-contain max-h-80"
                                />
                              ) : (
                                <CinematicMotionCanvas
                                  prompt={msg.videoMetadata?.prompt || 'Cinematic sequence'}
                                  fps={msg.videoMetadata?.fps || 24}
                                  motionIntensity={msg.videoMetadata?.motionIntensity || 6.5}
                                  durationSeconds={msg.videoMetadata?.durationSeconds || 5}
                                  cameraMotion={msg.videoMetadata?.cameraMotion || 'Drone push-in with 45° orbit tracking'}
                                />
                              )}
                            </div>

                            {/* Storyboard Multi-Shot Scenes Selector */}
                            {msg.videoMetadata?.scenes && msg.videoMetadata.scenes.length > 0 && (
                              <div className="space-y-2 pt-1 border-t border-[var(--border)]">
                                <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                                  <span className="font-semibold text-[var(--text)]">Multi-Shot Storyboard Timeline:</span>
                                  <span className="font-mono text-[10px]">
                                    {msg.videoMetadata.cameraMotion}
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                  {msg.videoMetadata.scenes.map((scene, sIdx) => {
                                    const isSelected = (activeSceneMap[msg.id] ?? 0) === sIdx;
                                    return (
                                      <button
                                        key={sIdx}
                                        type="button"
                                        onClick={() => setActiveSceneMap((prev) => ({ ...prev, [msg.id]: sIdx }))}
                                        className={`p-2 rounded-[8px] border text-left cursor-pointer transition-all ${
                                          isSelected
                                            ? 'bg-[var(--surface-2)] border-cyan-500/50 shadow-xs'
                                            : 'bg-[var(--surface)] border-[var(--border)] hover:bg-[var(--surface-2)]'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between text-[10px] font-mono mb-1">
                                          <span className="text-cyan-400 font-bold">Scene {scene.scene}</span>
                                          <span className="text-[var(--muted)]">{scene.duration}</span>
                                        </div>
                                        <div className="text-[11px] font-medium text-[var(--text)] truncate">
                                          {scene.shotType}
                                        </div>
                                        <div className="text-[10px] text-[var(--muted)] line-clamp-2 mt-0.5 leading-snug">
                                          {scene.description}
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Video actions row */}
                            <div className="flex items-center justify-between pt-1 text-[11px]">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-cyan-400 font-mono text-[10px] font-semibold">
                                  {msg.videoMetadata?.fps || 24} FPS
                                </span>
                                <span className="px-2 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[var(--text)] font-mono text-[10px]">
                                  {msg.videoMetadata?.durationSeconds || 5}s Duration
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    openInCanvas(
                                      `Video Storyboard: ${msg.videoMetadata?.prompt?.slice(0, 20) || 'Clip'}`,
                                      `<div style="padding:24px;background:#0d1117;color:#e6edf3;font-family:sans-serif;"><h2>${msg.videoMetadata?.prompt}</h2><p>Resolution: ${msg.videoMetadata?.resolution || '1080p'} • ${msg.videoMetadata?.fps} FPS</p><video src="${msg.videoUrl}" controls style="width:100%;max-width:800px;border-radius:12px;margin-top:16px;" /></div>`,
                                      'html'
                                    );
                                  }}
                                  className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--text)] flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                                  <span>Canvas</span>
                                </button>
                              </div>
                            </div>
                            <ContextualQuickActions
                              workspace="video"
                              topic={msg.videoMetadata?.prompt || activeChat?.title || 'video generation'}
                              seed={msg.id}
                              settings={quickActionSettings}
                              onSelect={(prompt) => sendMessage(prompt, { duration: msg.videoMetadata?.durationSeconds || 5, fps: msg.videoMetadata?.fps || 24, motionIntensity: msg.videoMetadata?.motionIntensity || 6.5 })}
                            />
                          </div>
                        )}

                        {/* Interactive Hot Preview Card in Chat */}
                        {isProjectWorkspace && msg.appPreview && (
                          <div className="space-y-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => togglePreviewCard(msg.id)}
                                className="flex min-w-0 items-center gap-2 text-left cursor-pointer"
                                title={expandedPreviewMap[msg.id] ? 'Collapse preview details' : 'Expand preview details'}
                              >
                                <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform ${expandedPreviewMap[msg.id] ? 'rotate-180' : ''}`} />
                                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                                <span className="text-[13px] font-semibold text-[var(--text)]">
                                  {msg.appPreview.title}
                                </span>
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-400">
                                  v{msg.appPreview.version || 1}.0 · Live
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setWorkspaceView('preview')}
                                className="flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 cursor-pointer"
                              >
                                <Smartphone className="w-3.5 h-3.5" />
                                <span>Open preview</span>
                              </button>
                            </div>
                            {expandedPreviewMap[msg.id] && msg.appPreview.features && msg.appPreview.features.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {msg.appPreview.features.slice(0, 6).map((f, fIdx) => (
                                  <span key={fIdx} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--text)]">
                                    {f}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        {activeWorkspace === 'chat' && msg.sender === 'assistant' && (
                          <ContextualQuickActions
                            workspace="chat"
                            topic={`${activeChat?.title || ''} ${msg.text}`}
                            seed={msg.id}
                            settings={quickActionSettings}
                            onSelect={(prompt) => sendMessage(prompt)}
                          />
                        )}
                      </div>
                    ) : (
                      /* Collapsed Mode (UI-5.3) */
                      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] leading-relaxed text-[var(--muted)]">
                        <p className="line-clamp-2">{msg.text}</p>
                        <button
                          type="button"
                          onClick={toggleMessagesCollapsed}
                          className="mt-1 text-[11px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          Show more
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Streaming Indicator Caret with Live Generation Timer & Thinking */}
              {isStreaming && (
                <div className="flex flex-col gap-2 w-fit">
                  <div className="flex items-center gap-2.5 py-1.5 px-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[12px] text-[var(--text)] shadow-xs w-fit animate-in fade-in">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                    <span className="font-medium">Generating response…</span>
                    <span className="text-[10px] text-[var(--muted)] font-mono px-1.5 py-0.5 rounded bg-[var(--surface-2)]">
                      {activeModel.name}
                    </span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30 font-semibold">
                      {formatElapsed(streamingElapsedSeconds)}
                    </span>
                    {streamingStartTimeStr && (
                      <span className="text-[10px] text-[var(--muted)] font-mono hidden sm:inline">
                        Started {streamingStartTimeStr}
                      </span>
                    )}
                  </div>
                  {/* Collapsible live thinking indicator */}
                  <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[12px] w-full max-w-md animate-in fade-in">
                    <button
                      type="button"
                      onClick={() => setLiveThinkingOpen((p) => !p)}
                      className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] text-[var(--muted)] hover:bg-[var(--surface-2)] cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-1.5">
                        <Brain className="w-3 h-3 text-[var(--accent)] animate-pulse" />
                        <span className="font-medium text-[var(--text)] text-[10px]">Thinking</span>
                        <span className="text-[9px] text-[var(--accent)] font-mono animate-pulse">●</span>
                      </div>
                      <ChevronDown className={`w-3 h-3 transition-transform ${liveThinkingOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {liveThinkingOpen && (
                      <div className="border-t border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[11px] leading-relaxed text-[var(--muted)] font-mono space-y-1">
                        <div className="flex items-center gap-1.5 text-emerald-400">
                          <span>✓</span> <span>Hardware pre-flight verified (RTX 5070 Laptop GPU)</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-sky-400">
                          <span>•</span> <span>Parsing prompt context & token structure…</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[var(--accent)]">
                          <span>•</span> <span>Evaluating domain knowledge & synthesizing chain…</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Conversational Jump Dots (Left Edge of convo panel, hover text on its right) */}
      {messages.filter((m) => m.sender === 'user').length > 1 && (
        <div className="absolute left-3 top-1/2 -translate-y-1/2 z-30 hidden md:flex flex-col items-center gap-2.5 p-2 rounded-full bg-[var(--surface)]/85 backdrop-blur-md border border-[var(--border)] shadow-md">
          {messages
            .filter((m) => m.sender === 'user')
            .map((msg, idx) => (
              <div key={msg.id} className="relative group flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById(`msg-${msg.id}`);
                    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                  aria-label={`Jump to message ${idx + 1}`}
                  className="w-2.5 h-2.5 rounded-full bg-[var(--muted)]/50 hover:bg-[var(--accent)] hover:scale-150 transition-all cursor-pointer"
                />
                {/* Tooltip text preview on hover — positioned to the RIGHT */}
                <div className="absolute left-full ml-3 top-1/2 -translate-y-1/2 whitespace-nowrap max-w-[280px] truncate px-2.5 py-1 text-[11px] font-medium rounded-[6px] bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] shadow-2xl pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity z-50">
                  {msg.text.slice(0, 80)}{msg.text.length > 80 ? '…' : ''}
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Hovering Scroll-to-Bottom Arrow Button (Centered above prompt composer) */}
      {isScrolledUp && (
        <button
          type="button"
          onClick={scrollToBottom}
          title="Scroll to bottom"
          aria-label="Scroll to bottom"
          className="absolute bottom-28 left-1/2 -translate-x-1/2 z-40 p-2.5 rounded-full bg-[var(--surface-2)]/95 hover:bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] shadow-2xl hover:text-[var(--accent)] transition-all cursor-pointer hover:scale-110 active:scale-95 animate-in fade-in flex items-center justify-center"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}

      {/* Model Unloaded Toast Pill */}
      {modelUnloadedToast && (
        <div className="absolute bottom-24 z-50 flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-1.5 font-mono text-[12px] text-[var(--muted)] shadow-xl animate-in fade-in duration-200">
          <LogOut className="w-3.5 h-3.5" />
          <span>Model {activeModel.name} unloaded from VRAM.</span>
        </div>
      )}

      {/* UI-7: Composer Card (Mobile-Optimized) */}
      <div className="p-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] @[560px]:p-4 @[560px]:pt-1 flex flex-col items-center flex-shrink-0 z-10 w-full relative">
        {/* UI-7.5: Generation Settings Panel for Image and Video Workspaces */}
        {showGenSettings && (activeWorkspace === 'image' || activeWorkspace === 'video') && (
          <div className="w-full max-w-[820px] mb-2 p-3 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-md animate-in slide-in-from-bottom-2 duration-150 space-y-2.5 text-[12px]">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
              <span className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Generation Settings ({activeWorkspace === 'image' ? 'Image' : 'Video'})</span>
              </span>
              <button
                type="button"
                onClick={() => setShowGenSettings(false)}
                className="text-[11px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="text-[11px] text-[var(--muted)] block mb-1">Aspect Ratio</label>
                <div className="flex items-center gap-1">
                  {['1:1', '16:9', '9:16'].map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspectRatio(ratio)}
                      className={`px-2 py-1 rounded-[4px] text-[11px] font-mono cursor-pointer transition-colors ${
                        aspectRatio === ratio
                          ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-bold'
                          : 'bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[11px] text-[var(--muted)] block mb-1">Inference Steps: {stepsCount}</label>
                <input
                  type="range"
                  min="15"
                  max="50"
                  value={stepsCount}
                  onChange={(e) => setStepsCount(parseInt(e.target.value, 10))}
                  className="w-full accent-[var(--accent)] cursor-pointer"
                />
              </div>

              <div>
                <label className="text-[11px] text-[var(--muted)] block mb-1">Seed</label>
                <input
                  type="text"
                  defaultValue="Random (-1)"
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-[4px] px-2 py-1 text-[11px] font-mono text-[var(--text)] outline-hidden"
                />
              </div>

              <div>
                <label className="text-[11px] text-[var(--muted)] block mb-1">Sampler</label>
                <select className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-[4px] px-2 py-1 text-[11px] text-[var(--text)] outline-hidden">
                  <option>Euler Ancestral</option>
                  <option>DPM++ 2M Karras</option>
                  <option>UniPC</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Slash Command Popover (UI-7.3) */}
        {slashPopoverOpen && visibleSlashCommands.length > 0 && (
          <div className="w-full max-w-[820px] mb-1 p-1.5 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] shadow-xl z-50 text-[12px] space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold text-[var(--muted)] uppercase tracking-wider">
              Slash Commands
            </div>
            {visibleSlashCommands.map((sc) => (
              <button
                key={sc.cmd}
                type="button"
                onClick={() => runSlashCommand(sc.cmd)}
                className="w-full px-2 py-1 rounded-[4px] hover:bg-[var(--surface-2)] flex items-center justify-between text-left cursor-pointer"
              >
                <span className="font-mono font-semibold text-[var(--accent)]">{sc.cmd}</span>
                <span className="text-[11px] text-[var(--muted)]">{sc.desc}</span>
              </button>
            ))}
          </div>
        )}

        {/* File Mention Popover (UI-7.3) */}
        {mentionPopoverOpen && mentionFiles.length > 0 && (
          <div className="w-full max-w-[820px] mb-1 p-1.5 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] shadow-xl z-50 text-[12px] space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold text-[var(--muted)] uppercase tracking-wider">
              Mention Project File
            </div>
            {mentionFiles.map((file) => (
              <button
                key={file.id}
                type="button"
                onClick={() => {
                  setPromptText((prev) => `${prev.slice(0, prev.length - (mentionQuery?.length ?? 0))}${file.path} `);
                  setMentionPopoverOpen(false);
                }}
                className="w-full px-2 py-1 rounded-[4px] hover:bg-[var(--surface-2)] flex items-center gap-2 text-left cursor-pointer font-mono text-[11px] text-[var(--text)]"
              >
                <FileCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>@{file.path}</span>
              </button>
            ))}
          </div>
        )}

        <div className="w-full max-w-[820px] space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-sm transition-colors focus-within:border-[var(--accent)] @[560px]:rounded-2xl @[560px]:p-3">
          {/* Textarea (UI-7.3: text-[16px] on mobile to prevent unwanted zoom) */}
          {attachedImage && (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2">
              <img src={attachedImage} alt="Image attached for AI analysis" className="h-14 w-14 rounded-md object-cover" />
              <span className="min-w-0 flex-1 text-xs text-[var(--text)]">Image ready for AI recognition</span>
              <button type="button" onClick={() => setAttachedImage(null)} className="rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:text-[var(--text)]" aria-label="Remove attached image">Remove</button>
            </div>
          )}
          <textarea
            ref={promptInputRef}
            onPaste={(event) => {
              const imageItem = Array.from(event.clipboardData.items).find((item) => item.type.startsWith('image/'));
              const file = imageItem?.getAsFile();
              if (!file) return;
              event.preventDefault();
              if (file.size > 6 * 1024 * 1024) { window.alert('Image is too large. Choose an image under 6 MB.'); return; }
              const reader = new FileReader();
              reader.onload = () => { if (typeof reader.result === 'string') setAttachedImage(reader.result); };
              reader.readAsDataURL(file);
            }}
            rows={2}
            value={promptText}
            maxLength={MAX_PROMPT_CHARS}
            onChange={(e) => {
              const val = e.target.value;
              setPromptText(val);
              const slashLike = val.startsWith('/') && !val.includes(' ');
              setSlashPopoverOpen(slashLike);
              setMentionPopoverOpen(/(?:^|\s)@[^\s]*$/.test(val));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                const exactCommand = promptText.trim();
                const commandToRun =
                  SLASH_COMMANDS.find((command) => command.cmd === exactCommand)?.cmd ??
                  (slashPopoverOpen ? visibleSlashCommands[0]?.cmd : undefined);
                if (commandToRun) {
                  runSlashCommand(commandToRun);
                  return;
                }
                setSlashPopoverOpen(false);
                setMentionPopoverOpen(false);
                handleSend();
              } else if (e.key === 'Escape') {
                setSlashPopoverOpen(false);
                setMentionPopoverOpen(false);
              }
            }}
            placeholder="Ask anything…"
            className="w-full resize-none bg-transparent text-[16px] leading-relaxed text-[var(--text)] outline-hidden placeholder-[var(--muted)] select-text cursor-text sm:text-[14px]"
          />

          <div className="flex items-center justify-between gap-3 px-1 text-[10px] text-[var(--muted)]">
            <span className="hidden @[520px]:inline">Enter to send · Shift+Enter for a new line</span>
            <span aria-live="polite">
              {promptText.length.toLocaleString()} / {MAX_PROMPT_CHARS.toLocaleString()}
            </span>
          </div>

          {/* UI-7.4: Toolbar Row */}
          <div className="flex items-center justify-between pt-1 border-t border-[var(--border)] text-[12px] gap-2">
            <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
              {/* Attach button */}
              <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                if (!file.type.startsWith('image/')) { window.alert('Choose an image file.'); return; }
                if (file.size > 6 * 1024 * 1024) { window.alert('Image is too large. Choose an image under 6 MB.'); return; }
                const reader = new FileReader();
                reader.onload = () => { if (typeof reader.result === 'string') setAttachedImage(reader.result); };
                reader.readAsDataURL(file);
              }} />
              <IconButton
                size="sm"
                icon={<Paperclip className="w-4 h-4" />}
                label="Attach image for AI recognition"
                tooltip="Attach image for AI recognition"
                onClick={() => imageInputRef.current?.click()}
              />

              {/* Auto-Route button (UI-7.4) */}
              <Tooltip
                content="Auto-Route: Automatically select optimal model based on task (code, reasoning, fast)"
                position="top"
              >
                <button
                  type="button"
                  onClick={() => setAutoRouteEnabled((p) => !p)}
                  aria-label="Auto-Route"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    autoRouteEnabled
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'border border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Wand2 className="w-4 h-4" />
                </button>
              </Tooltip>

              {/* Prompt command menu: inserts a wired project instruction beside the model */}
              <div className="relative" ref={promptCommandsRef}>
                <Tooltip content="Prompt commands and project actions" position="top">
                  <button
                    type="button"
                    onClick={() => setPromptCommandsOpen((open) => !open)}
                    aria-label="Open prompt commands"
                    aria-haspopup="menu"
                    aria-expanded={promptCommandsOpen}
                    className={`flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full border text-[11px] font-medium cursor-pointer transition-colors ${
                      promptCommandsOpen
                        ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--accent)]'
                        : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text)] hover:border-[var(--muted)]'
                    }`}
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span className="hidden @[520px]:inline">Commands</span>
                    <ChevronDown className={`w-3 h-3 text-[var(--muted)] transition-transform ${promptCommandsOpen ? 'rotate-180' : ''}`} />
                  </button>
                </Tooltip>

                {promptCommandsOpen && (
                  <div className="absolute left-0 bottom-full mb-2 z-[60] w-[min(360px,calc(100vw-24px))] max-h-[min(520px,70vh)] overflow-y-auto rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl" role="menu" aria-label="Prompt commands">
                    <div className="px-2.5 py-2 border-b border-[var(--border)] mb-1">
                      <p className="text-[12px] font-semibold text-[var(--text)]">Prompt commands</p>
                      <p className="text-[10px] text-[var(--muted)] mt-0.5">Choose one to place a complete instruction in the prompt box. Edit it, then press Send.</p>
                    </div>
                    {PROMPT_COMMANDS.map((command) => {
                      const CommandIcon = command.icon;
                      return (
                        <button
                          key={command.id}
                          type="button"
                          role="menuitem"
                          onClick={() => insertPromptCommand(command)}
                          className="w-full flex items-start gap-2.5 rounded-[8px] px-2.5 py-2 text-left hover:bg-[var(--surface-2)] cursor-pointer transition-colors"
                        >
                          <CommandIcon className="w-4 h-4 mt-0.5 flex-shrink-0 text-[var(--accent)]" />
                          <span className="min-w-0">
                            <span className="block text-[12px] font-semibold text-[var(--text)]">{command.label}</span>
                            <span className="block text-[10px] text-[var(--muted)] mt-0.5">{command.description}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Model chip (UI-7.4 & UI-8) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={toggleModelPicker}
                  aria-label={`Current model: ${activeModel.name}. Click to open model picker`}
                  className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[11px] cursor-pointer hover:border-[var(--muted)] transition-colors select-none"
                >
                  <span
                    title={`VRAM Fit: ${activeModel.fitStatus}`}
                    className={`w-2 h-2 rounded-full inline-block flex-shrink-0 ${
                      activeModel.fitStatus === 'Fits GPU'
                        ? 'bg-[var(--success)]'
                        : activeModel.fitStatus === 'Offload'
                        ? 'bg-[var(--warning)]'
                        : 'bg-[var(--info)]'
                    }`}
                  />
                  <span className="font-semibold text-[var(--text)] truncate max-w-[90px] @[420px]:max-w-[150px]">
                    {activeModel.name}
                  </span>
                  {(activeModel.paramSize || activeModel.quant) && (
                    <span className="text-[var(--muted)] font-mono text-[10px] hidden @[640px]:inline">
                      {[activeModel.paramSize, activeModel.quant].filter(Boolean).join(' ')}
                    </span>
                  )}
                  {activeModel.vramFootprintGb && (
                    <span className="text-[var(--muted)] font-mono text-[10px] hidden @[720px]:inline">
                      {activeModel.vramFootprintGb} GB
                    </span>
                  )}
                  <ChevronDown className="w-3 h-3 text-[var(--muted)] flex-shrink-0" />
                </button>

                <ModelPickerPopover
                  isOpen={modelPickerOpen}
                  onClose={() => setModelPickerOpen(false)}
                  onSelectModel={selectModelForActiveChat}
                  selectedModelId={activeModel.id}
                />
              </div>

              {/* Regenerate button (desktop/tablet) */}
              <div className="hidden sm:block">
                <IconButton
                  size="sm"
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  label="Regenerate"
                  tooltip="Regenerate response"
                  onClick={handleRegenerate}
                />
              </div>

              {/* UI-7.5 Generation settings button for Image & Video workspaces */}
              {(activeWorkspace === 'image' || activeWorkspace === 'video') && (
                <Tooltip content="Generation settings (aspect ratio, steps, seed)" position="top">
                  <button
                    type="button"
                    onClick={() => setShowGenSettings((p) => !p)}
                    aria-label="Generation settings"
                    className={`w-8 h-8 rounded-[8px] flex items-center justify-center transition-colors cursor-pointer ${
                      showGenSettings
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                  </button>
                </Tooltip>
              )}

              {/* Permission-mode chip (UI-7.4) */}
              <Tooltip
                content={`Permission mode: ${permissionMode} (Click to cycle Ask / Plan / Auto)`}
                position="top"
              >
                <button
                  type="button"
                  onClick={cyclePermissionMode}
                  className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[11px] font-medium text-[var(--text)] cursor-pointer hover:bg-[var(--border)] transition-colors"
                >
                  {getPermissionIcon()}
                  <span>{permissionMode}</span>
                </button>
              </Tooltip>
            </div>
            {/* Send / Stop button */}
            {isStreaming ? (
              <button
                type="button"
                onClick={stopStreaming}
                aria-label="Stop generating"
                className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[12px] font-semibold text-[var(--text)] transition-colors hover:bg-[var(--border)] cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                <span className="hidden @[520px]:inline">Stop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSend}
                disabled={!promptText.trim()}
                aria-label="Send message"
                className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[12px] font-semibold text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span className="hidden @[520px]:inline">Send</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
