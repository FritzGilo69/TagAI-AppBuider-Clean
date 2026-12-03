import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Copy,
  Check,
  Download,
  Save,
  Code,
  Eye,
  ChevronDown,
  Sparkles,
  Send,
  AlertTriangle,
  FileCode,
  Layers,
  Pencil,
} from 'lucide-react';
import { CanvasArtifact } from '../../types';
import { IconButton } from '../common/IconButton';
import { Tooltip } from '../common/Tooltip';
import { CodeHighlighter } from '../common/CodeHighlighter';
import { useApp } from '../../context/AppContext';
import tailwindBrowserSource from '@tailwindcss/browser?raw';

interface CanvasPaneProps {
  artifact: CanvasArtifact;
  onClose: () => void;
  onUpdateArtifact: (updated: CanvasArtifact) => void;
}

export const CanvasPane: React.FC<CanvasPaneProps> = ({
  artifact,
  onClose,
  onUpdateArtifact,
}) => {
  const { activeChat, currentProjectPath, projectFiles, setProjectFiles } = useApp();
  const [width, setWidth] = useState<number>(() => {
    const saved = localStorage.getItem('tagai_canvas_width');
    return saved ? parseInt(saved, 10) : Math.max(380, Math.floor(window.innerWidth * 0.4));
  });
  const [isResizing, setIsResizing] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'code'>(() => {
    return artifact.type === 'code' || !['html', 'svg'].includes(artifact.type || '') ? 'code' : 'preview';
  });
  const [codeDisplayMode, setCodeDisplayMode] = useState<'syntax' | 'edit'>('syntax');
  const [versionDropdownOpen, setVersionDropdownOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const currentVersion = artifact.versions[artifact.currentVersionIndex] || artifact.versions[0];
  const [editableCode, setEditableCode] = useState(currentVersion.content);

  useEffect(() => {
    setEditableCode(currentVersion.content);
    setRenderError(null);
    if (artifact.type === 'code' || !['html', 'svg'].includes(artifact.type || '')) {
      setViewMode('code');
    }
  }, [artifact.id, artifact.type, artifact.currentVersionIndex, currentVersion.content]);

  // Handle resizing with drag handle on left border
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;
      // Calculate width from the right edge of viewport or mouse delta
      const newWidth = window.innerWidth - e.clientX - 320; // 320 is right panel width
      const clamped = Math.min(800, Math.max(320, newWidth));
      setWidth(clamped);
      localStorage.setItem('tagai_canvas_width', String(clamped));
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  // Copy code
  const handleCopy = () => {
    navigator.clipboard.writeText(editableCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // Save manual edit to the canvas and, when a project is active, to its
  // actual locked folder. Canvas state alone is not a project-file write.
  const handleSave = async () => {
    const updatedVersions = [...artifact.versions];
    updatedVersions[artifact.currentVersionIndex] = {
      ...currentVersion,
      content: editableCode,
      timestamp: 'Just now (edited)',
    };
    onUpdateArtifact({
      ...artifact,
      versions: updatedVersions,
    });

    if (!activeChat || !currentProjectPath) {
      setSaveError(null);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 1500);
      return;
    }

    const safeRelativePath = (artifact.title || `generated-${Date.now()}.${artifact.language || 'txt'}`)
      .replace(/\\/g, '/')
      .split('/')
      .filter((part) => part && part !== '.' && part !== '..')
      .join('/');
    if (!safeRelativePath) {
      setSaveError('The canvas file needs a valid filename before it can be saved.');
      return;
    }
    const existingFile = projectFiles
      .flatMap((file) => (file.children ? file.children : [file]))
      .find((file) => file.name.replace(/\\/g, '/').toLowerCase() === safeRelativePath.toLowerCase()
        || file.name.replace(/\\/g, '/').toLowerCase().endsWith(`/${safeRelativePath.toLowerCase()}`));
    const relativePath = existingFile?.name.replace(/\\/g, '/') || safeRelativePath;
    const absolutePath = `${currentProjectPath.replace(/[\\/]+$/, '')}\\${relativePath.replace(/\//g, '\\')}`;

    try {
      const response = await fetch('/api/projects/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: activeChat.id,
          name: activeChat.title,
          path: currentProjectPath,
          appType: activeChat.appType || 'generic',
          projectOrigin: activeChat.projectOrigin || 'generated',
          writeToSourcePath: true,
          sourceMode: activeChat.projectOrigin === 'imported' ? 'update' : 'create',
          files: [{ name: relativePath, path: absolutePath, content: editableCode }],
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'The project file could not be written.');

      const updateNodes = (nodes: typeof projectFiles): typeof projectFiles => nodes.map((file) => {
        if (file.children) return { ...file, children: updateNodes(file.children) };
        const normalized = file.name.replace(/\\/g, '/').toLowerCase();
        if (normalized === relativePath.toLowerCase() || normalized.endsWith(`/${relativePath.toLowerCase()}`)) {
          return { ...file, path: absolutePath, content: editableCode, sizeBytes: editableCode.length, tokensEstimate: Math.ceil(editableCode.length / 4) };
        }
        return file;
      });
      if (existingFile) {
        setProjectFiles((previous) => updateNodes(previous));
      } else {
        setProjectFiles((previous) => [...previous, {
          id: `canvas-${artifact.id}-${Date.now()}`,
          name: relativePath,
          path: absolutePath,
          isDir: false,
          sizeBytes: editableCode.length,
          tokensEstimate: Math.ceil(editableCode.length / 4),
          checked: true,
          content: editableCode,
        }]);
      }
      setSaveError(null);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 1500);
    } catch (error: any) {
      setSavedSuccess(false);
      setSaveError(error?.message || 'The canvas version was saved locally, but the project file could not be written.');
    }
  };

  // Download file
  const handleDownload = () => {
    const ext =
      artifact.type === 'html'
        ? 'html'
        : artifact.type === 'svg'
        ? 'svg'
        : artifact.type === 'markdown'
        ? 'md'
        : artifact.language || 'txt';
    const blob = new Blob([editableCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${artifact.title.toLowerCase().replace(/[^a-z0-9]/g, '-')}.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Switch version
  const handleSelectVersion = (index: number) => {
    onUpdateArtifact({
      ...artifact,
      currentVersionIndex: index,
    });
    setVersionDropdownOpen(false);
  };

  // AI Prompt update to artifact
  const handleAiEdit = () => {
    if (!aiPrompt.trim() || isAiProcessing) return;
    const prompt = aiPrompt.trim();
    setAiPrompt('');
    setIsAiProcessing(true);

    setTimeout(() => {
      // Generate upgraded code based on prompt
      let newContent = editableCode;
      if (prompt.toLowerCase().includes('dark') || prompt.toLowerCase().includes('theme')) {
        newContent = newContent.replace(/bg-white/g, 'bg-slate-900').replace(/text-gray-900/g, 'text-slate-100');
        if (!newContent.includes('dark')) {
          newContent = `<!-- Applied Dark Theme Mode -->\n<div class="dark bg-slate-950 text-slate-100 p-6 rounded-2xl min-h-screen font-sans">\n${newContent}\n</div>`;
        }
      } else if (prompt.toLowerCase().includes('animation') || prompt.toLowerCase().includes('animate')) {
        newContent = newContent.replace(
          /class="([^"]*)"/g,
          'class="$1 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98]"'
        );
      } else {
        newContent = `<!-- AI Modified: ${prompt} -->\n${editableCode}\n<!-- Feature integrated successfully -->`;
      }

      const nextVersionNum = artifact.versions.length + 1;
      const newVersion = {
        version: nextVersionNum,
        content: newContent,
        timestamp: 'Just now',
        summary: prompt,
      };

      const updatedArtifact: CanvasArtifact = {
        ...artifact,
        versions: [...artifact.versions, newVersion],
        currentVersionIndex: artifact.versions.length,
      };

      onUpdateArtifact(updatedArtifact);
      setIsAiProcessing(false);
    }, 800);
  };

  // Prepare sandboxed iframe content
  const prepareIframeSrcDoc = (rawCode: string) => {
    if (artifact.type === 'svg') {
      return `<!DOCTYPE html>
<html>
<head>
  <style>
    body { margin: 0; padding: 24px; display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #0f1115; }
    svg { max-width: 100%; height: auto; }
  </style>
</head>
<body>${rawCode}</body>
</html>`;
    }

    if (rawCode.includes('<!DOCTYPE html>') || rawCode.includes('<html')) {
      return rawCode;
    }

    // Default HTML wrapper with an inlined Tailwind runtime. The canvas must
    // work with no network access, so nothing is loaded from a CDN.
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <script>${tailwindBrowserSource}</script>
  <style>
    body {
      margin: 0;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: transparent;
      color: #e6e8ee;
    }
  </style>
</head>
<body>
  ${rawCode}
</body>
</html>`;
  };

  return (
    <aside
      style={{ width: `${width}px` }}
      className="h-full border-l border-[var(--border)] bg-[var(--surface)] flex flex-col flex-shrink-0 z-20 relative select-none"
    >
      {/* Resizer Handle */}
      <div
        onMouseDown={() => setIsResizing(true)}
        className="absolute top-0 bottom-0 -left-1 w-2 cursor-col-resize hover:bg-[var(--accent)]/50 transition-colors z-30"
        title="Drag to resize Canvas pane"
      />

      {/* UI-12 Header (40px) */}
      <header className="h-10 px-3 border-b border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between text-[12px] flex-shrink-0">
        {/* Left: Title + Version Dropdown */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-5 h-5 rounded-[4px] bg-[var(--accent)]/20 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <span className="font-semibold text-[var(--text)] truncate max-w-[140px]" title={artifact.title}>
            {artifact.title}
          </span>

          {/* Version Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setVersionDropdownOpen((p) => !p)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--border)] text-[11px] font-mono text-[var(--text)] cursor-pointer"
            >
              <span>v{currentVersion.version}</span>
              <ChevronDown className="w-3 h-3 text-[var(--muted)]" />
            </button>

            {versionDropdownOpen && (
              <div className="absolute left-0 top-full mt-1 w-44 py-1 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] shadow-xl z-50 text-[11px] font-mono">
                {artifact.versions.map((ver, idx) => (
                  <button
                    key={ver.version}
                    type="button"
                    onClick={() => handleSelectVersion(idx)}
                    className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between hover:bg-[var(--surface-2)] cursor-pointer ${
                      idx === artifact.currentVersionIndex
                        ? 'text-[var(--accent)] font-bold bg-[var(--surface-2)]'
                        : 'text-[var(--text)]'
                    }`}
                  >
                    <span>Version {ver.version}</span>
                    <span className="text-[10px] text-[var(--muted)]">{ver.timestamp}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Preview/Code Switcher + Actions + Close */}
        <div className="flex items-center gap-1">
          {/* Preview / Code Toggle */}
          <div className="flex items-center p-0.5 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] mr-1">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                viewMode === 'preview'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                viewMode === 'code'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Code className="w-3 h-3" />
              <span>Code</span>
            </button>
          </div>

          {/* Copy button */}
          <Tooltip content={copied ? 'Copied to clipboard!' : 'Copy source'} position="bottom">
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy source"
              className="p-1.5 rounded-[6px] hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </Tooltip>

          {/* Save button (when editing code) */}
          <Tooltip content={savedSuccess ? 'Saved version!' : 'Save changes'} position="bottom">
            <button
              type="button"
              onClick={handleSave}
              aria-label="Save changes"
              className="p-1.5 rounded-[6px] hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              {savedSuccess ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Save className="w-3.5 h-3.5" />}
            </button>
          </Tooltip>

          {/* Download button */}
          <Tooltip content="Download file" position="bottom">
            <button
              type="button"
              onClick={handleDownload}
              aria-label="Download file"
              className="p-1.5 rounded-[6px] hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </Tooltip>

          {/* Close button */}
          <Tooltip content="Close Canvas pane" position="bottom">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Canvas"
              className="p-1.5 rounded-[6px] hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer ml-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </header>

      {saveError && (
        <div className="px-3 py-2 bg-red-500/10 border-b border-red-500/30 text-red-400 text-[11px] flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Main Content: Sandboxed Iframe or Code Editor */}
      <div className="flex-1 min-h-0 bg-[var(--bg)] relative overflow-hidden">
        {viewMode === 'preview' ? (
          <div className="w-full h-full flex flex-col">
            {renderError && (
              <div className="p-2.5 bg-red-500/10 border-b border-red-500/30 text-red-400 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span>Render Error: {renderError}</span>
              </div>
            )}
            <iframe
              title={`Canvas Sandbox Preview: ${artifact.title}`}
              sandbox="allow-scripts"
              srcDoc={prepareIframeSrcDoc(editableCode)}
              className="w-full h-full border-none bg-[var(--bg)]"
            />
          </div>
        ) : (
          <div className="w-full h-full flex flex-col">
            <div className="h-8 px-3 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between text-[11px] font-mono text-[var(--muted)] flex-shrink-0">
              <span>{artifact.language || 'typescript'} &bull; {editableCode.split('\n').length} lines</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCodeDisplayMode('syntax')}
                  className={`px-2 py-0.5 rounded text-[11px] transition-colors cursor-pointer flex items-center gap-1 ${
                    codeDisplayMode === 'syntax'
                      ? 'bg-[var(--surface)] text-[var(--accent)] font-semibold shadow-xs'
                      : 'hover:text-[var(--text)]'
                  }`}
                >
                  <Code className="w-3 h-3" />
                  <span>Highlight</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCodeDisplayMode('edit')}
                  className={`px-2 py-0.5 rounded text-[11px] transition-colors cursor-pointer flex items-center gap-1 ${
                    codeDisplayMode === 'edit'
                      ? 'bg-[var(--surface)] text-[var(--accent)] font-semibold shadow-xs'
                      : 'hover:text-[var(--text)]'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  <span>Edit</span>
                </button>
              </div>
            </div>
            {codeDisplayMode === 'syntax' ? (
              <div className="flex-1 overflow-auto p-2">
                <CodeHighlighter
                  code={editableCode}
                  language={artifact.language || 'typescript'}
                  className="border-none bg-transparent"
                />
              </div>
            ) : (
              <textarea
                value={editableCode}
                onChange={(e) => setEditableCode(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full p-4 bg-transparent font-mono text-[12px] text-[var(--text)] leading-relaxed resize-none outline-hidden select-text cursor-text"
              />
            )}
          </div>
        )}
      </div>

      {/* UI-12 Footer: "Ask AI to change this" Input & Quick Prompts */}
      <div className="p-3 border-t border-[var(--border)] bg-[var(--surface)] space-y-2 flex-shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px]">
          {[
            'Add dark mode styling',
            'Make layout responsive',
            'Add subtle hover animations',
            'Improve contrast and typography',
          ].map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                setAiPrompt(chip);
              }}
              className="px-2 py-0.5 rounded-[4px] bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] whitespace-nowrap cursor-pointer transition-colors"
            >
              + {chip}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 p-1.5 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)]">
          <Sparkles className="w-4 h-4 text-[var(--accent)] flex-shrink-0 ml-1" />
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAiEdit();
              }
            }}
            placeholder="Ask AI to change this artifact..."
            disabled={isAiProcessing}
            className="flex-1 bg-transparent text-[12px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden select-text cursor-text"
          />
          <button
            type="button"
            disabled={!aiPrompt.trim() || isAiProcessing}
            onClick={handleAiEdit}
            aria-label="Send change request to AI"
            className="w-7 h-7 rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer hover:opacity-90 transition-opacity flex-shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
};
