import React, { useState } from 'react';
import {
  Folder,
  ChevronRight,
  ChevronDown,
  FileCode,
  FileText,
  Copy,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderOpen,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ProjectFileNode } from '../../types';
import { IconButton } from '../common/IconButton';

export const ProjectFileTree: React.FC = () => {
  const { projectFiles, toggleProjectFileCheck, currentProjectPath, setWorkspaceView, openInCanvas, openExistingProjectAtPath } = useApp();
  const [copiedPath, setCopiedPath] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  const projectPath = currentProjectPath || 'No project selected';
  const estimatedTokens = projectFiles.reduce(
    (total, file) => total + (file.tokensEstimate || Math.ceil((file.content?.length || file.sizeBytes || 0) / 4)),
    0
  );

  const handleCopyPath = () => {
    navigator.clipboard.writeText(projectPath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1500);
  };

  const toggleFolder = (id: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const collapseAll = () => {
    const collapsed: Record<string, boolean> = {};
    const recurse = (nodes: ProjectFileNode[]) => {
      nodes.forEach((n) => {
        if (n.isDir) {
          collapsed[n.id] = true;
          if (n.children) recurse(n.children);
        }
      });
    };
    recurse(projectFiles);
    setCollapsedFolders(collapsed);
  };

  const expandAll = () => setCollapsedFolders({});

  const renderNode = (node: ProjectFileNode, depth = 0) => {
    const isCollapsed = collapsedFolders[node.id];

    return (
      <div key={node.id} className="select-none">
        <div
          className="flex items-center gap-1.5 py-1 px-2 rounded-[6px] hover:bg-[var(--surface-2)] transition-colors group text-[12px]"
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
        >
          {node.isDir ? (
            <button
              type="button"
              onClick={() => toggleFolder(node.id)}
              aria-label={isCollapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}
              className="text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <input
              type="checkbox"
              checked={node.checked}
              onChange={() => toggleProjectFileCheck(node.id)}
              aria-label={`Include ${node.name} in context`}
              className="w-3.5 h-3.5 rounded-[4px] accent-[var(--accent)] cursor-pointer"
            />
          )}

          {node.isDir ? (
            <Folder className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
          ) : (
            <FileCode className="w-3.5 h-3.5 text-[var(--muted)] flex-shrink-0" />
          )}

          <span
            onClick={() => {
              if (!node.isDir && node.content) {
                const lang = node.name.endsWith('.json')
                  ? 'json'
                  : node.name.endsWith('.bat')
                  ? 'bat'
                  : node.name.endsWith('.md')
                  ? 'markdown'
                  : 'typescript';
                openInCanvas(node.name, node.content, 'code', lang);
              }
            }}
            className={`truncate flex-1 text-[var(--text)] ${!node.isDir && node.content ? 'hover:text-[var(--accent)] cursor-pointer hover:underline' : ''}`}
            title={!node.isDir ? `Click to view ${node.name} in Canvas` : undefined}
          >
            {node.name}
          </span>

          {node.tokensEstimate && (
            <span className="text-[10px] font-mono text-[var(--muted)] opacity-0 group-hover:opacity-100">
              ~{node.tokensEstimate}t
            </span>
          )}
        </div>

        {node.isDir && !isCollapsed && node.children && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full border-t border-[var(--border)] bg-[var(--surface)] text-[12px]">
      {/* Header row with Folder icon, Title, Action buttons (UI-9.3) */}
      <div className="h-10 px-3 border-b border-[var(--border)] flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
          <Folder className="w-4 h-4 text-[var(--accent)]" />
          <span>Project Workspace</span>
        </div>

        <div className="flex items-center gap-0.5">
          <IconButton
            size="sm"
            icon={<ChevronsDownUp className="w-3.5 h-3.5" />}
            label="Collapse all"
            tooltip="Collapse all folders"
            onClick={collapseAll}
          />
          <IconButton
            size="sm"
            icon={<ChevronsUpDown className="w-3.5 h-3.5" />}
            label="Expand all"
            tooltip="Expand all folders"
            onClick={expandAll}
          />
          <IconButton
            size="sm"
            icon={<FolderOpen className="w-3.5 h-3.5" />}
            label="Open in Windows File Explorer"
            tooltip="Open folder in Windows File Explorer"
            onClick={async () => {
              if (!currentProjectPath) return;
              try {
                await fetch('/api/fs/open-folder', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ path: currentProjectPath }),
                });
              } catch (e) {
                console.warn('Failed to open folder:', e);
              }
            }}
          />
          <IconButton
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            label="Refresh files"
            tooltip="Refresh file tree"
            onClick={() => currentProjectPath && openExistingProjectAtPath(currentProjectPath)}
          />
        </div>
      </div>

      {/* Read-only project path with copy button (UI-9.3) */}
      <div className="px-3 py-1.5 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between text-[11px]">
        <span className="truncate font-mono text-[var(--muted)] max-w-[210px]" title={projectPath}>
          {projectPath}
        </span>
        <button
          type="button"
          onClick={handleCopyPath}
          aria-label="Copy project folder path"
          className="text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
        >
          {copiedPath ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Direct App Preview Trigger Button */}
      <div className="p-1.5 bg-[var(--surface)] border-b border-[var(--border)]">
        <button
          type="button"
          onClick={() => setWorkspaceView('preview')}
          className="w-full py-1.5 px-2 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] border border-[var(--border)] text-[11px] font-semibold text-[var(--accent)] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>Open App Preview</span>
        </button>
      </div>

      {/* File Tree List */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {projectFiles.map((node) => renderNode(node, 0))}
      </div>

      {/* Footer reflects the actual inspected project, not a prototype fixture. */}
      <div className="px-3 py-2 border-t border-[var(--border)] bg-[var(--surface)] text-[11px] flex justify-between items-center text-[var(--warning)] font-medium">
        <span>{projectFiles.length} files, ~{(estimatedTokens / 1000).toFixed(1)}k tokens</span>
        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)]">
          {estimatedTokens > 0 ? `${Math.ceil(estimatedTokens / 1000)}k loaded` : 'No files'}
        </span>
      </div>
    </div>
  );
};
