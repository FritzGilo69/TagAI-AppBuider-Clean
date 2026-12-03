import React, { useState, useRef, useEffect } from 'react';
import {
  ZoomIn,
  ZoomOut,
  ChevronsUpDown,
  MoreHorizontal,
  Download,
  Trash2,
  Edit2,
  FolderOpen,
  Smartphone,
  MessageSquare,
  Lock,
  Unlock,
  Check,
  X,
  Layers,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { calculateMemoryMath, getStatusColor } from '../../utils/memory';
import { ALL_MODELS } from '../../data/models';
import { IconButton } from '../common/IconButton';
import { Tooltip } from '../common/Tooltip';
import { ProjectLanguageIcon } from '../common/ProjectLanguagePicker';

export const ChatHeader: React.FC = () => {
  const {
    activeChat,
    activeWorkspace,
    workspaceView,
    setWorkspaceView,
    renameChat,
    deleteChat,
    clearChatHistory,
    zoomLevel,
    setZoomLevel,
    adjustZoom,
    resetZoom,
    messagesCollapsed,
    toggleMessagesCollapsed,
    openInCanvas,
    chatMessages,
  } = useApp();

  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editedTitle, setEditedTitle] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [memoryPopoverOpen, setMemoryPopoverOpen] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const memoryChipRef = useRef<HTMLDivElement>(null);

  // Close menus on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (memoryChipRef.current && !memoryChipRef.current.contains(e.target as Node)) {
        setMemoryPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (isEditingTitle) {
      setEditedTitle(activeChat?.title || '');
      setTimeout(() => titleInputRef.current?.focus(), 50);
    }
  }, [isEditingTitle, activeChat?.title]);

  const handleSaveTitle = () => {
    if (activeChat && editedTitle.trim()) {
      renameChat(activeChat.id, editedTitle.trim());
    }
    setIsEditingTitle(false);
  };

  const handleKeyDownTitle = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveTitle();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsEditingTitle(false);
    }
  };

  // Determine model descriptor and memory calculation
  const modelName = activeChat?.modelName || 'qwen3:14b';
  const modelDesc = ALL_MODELS.find((m) => m.name === modelName || m.id === modelName);
  const isCloudModel = modelDesc ? !modelDesc.isLocal : false;
  const weightsGb = modelDesc?.vramFootprintGb || 4.4;
  const kvCacheGb = 0.85;
  const runtimeOverheadGb = 0.45;
  const memMath = calculateMemoryMath(weightsGb, kvCacheGb, runtimeOverheadGb, 8.0, isCloudModel);

  const statusColor = getStatusColor(memMath.status);

  // Export handlers
  const handleExport = (format: 'markdown' | 'json') => {
    if (!activeChat) return;
    const conversation = chatMessages[activeChat.id] ?? [];
    const markdown = [
      `# ${activeChat.title}`,
      '',
      `- Workspace: ${activeChat.kind}`,
      `- Model: ${activeChat.modelName}`,
      `- Exported: ${new Date().toISOString()}`,
      '',
      ...conversation.flatMap((message) => [
        `## ${message.sender === 'user' ? 'User' : 'Assistant'}${message.modelName ? ` (${message.modelName})` : ''}`,
        '',
        message.text || '_(no text content)_',
        '',
      ]),
    ].join('\n');
    const data =
      format === 'json'
        ? JSON.stringify({ chat: activeChat, messages: conversation, exportedAt: new Date().toISOString() }, null, 2)
        : markdown;

    const blob = new Blob([data], { type: format === 'json' ? 'application/json' : 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeChat.title.toLowerCase().replace(/[^a-z0-9]/g, '_')}.${format === 'json' ? 'json' : 'md'}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setMenuOpen(false);
  };

  const isProjectWorkspace = activeWorkspace === 'project';

  return (
    <div className="h-11 border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:px-4 flex items-center justify-between flex-shrink-0 z-30 select-none @container">
      {/* Left: Chat Title (Editable inline, UI-4) & Memory Status Chip with Popover */}
      <div className="flex items-center gap-2.5 min-w-0">
        {isEditingTitle ? (
          <div className="flex items-center gap-1">
            <input
              ref={titleInputRef}
              value={editedTitle}
              onChange={(e) => setEditedTitle(e.target.value)}
              onKeyDown={handleKeyDownTitle}
              onBlur={handleSaveTitle}
              className="h-7 px-2 text-[14px] font-semibold bg-[var(--surface-2)] border border-[var(--accent)] rounded-[6px] text-[var(--text)] outline-none"
            />
            <button
              type="button"
              onClick={handleSaveTitle}
              className="p-1 text-[var(--success)] hover:bg-[var(--surface-2)] rounded cursor-pointer"
            >
              <Check className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsEditingTitle(false)}
              className="p-1 text-[var(--muted)] hover:bg-[var(--surface-2)] rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsEditingTitle(true)}
            title="Click to rename"
            className="text-[14px] font-semibold text-[var(--text)] truncate max-w-[110px] @[420px]:max-w-[320px] hover:text-[var(--accent)] cursor-pointer text-left transition-colors"
          >
            {activeChat?.title || 'Chat'}
          </button>
        )}

        {isProjectWorkspace && (
          <ProjectLanguageIcon
            language={activeChat?.projectLanguage}
            className="w-4 h-4 flex-shrink-0"
            title="Primary project language"
          />
        )}

        {/* Memory Math Status Chip (UI-4) */}
        <div className="relative hidden @[380px]:block" ref={memoryChipRef}>
          <button
            type="button"
            onClick={() => setMemoryPopoverOpen((p) => !p)}
            className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--surface-2)] border border-[var(--border)] text-[11px] font-medium text-[var(--text)] hover:border-[var(--muted)] cursor-pointer transition-colors"
            title="Hardware fit status (click for memory math breakdown)"
          >
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: statusColor }}
            />
            <span className="font-mono text-[10px] whitespace-nowrap">{memMath.status}</span>
          </button>

          {/* Memory Math Popover */}
          {memoryPopoverOpen && (
            <div className="absolute left-0 top-full mt-2 w-72 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 z-50 text-[12px] shadow-xl animate-in fade-in zoom-in-95 duration-150">
              <div className="mb-2 flex items-center justify-between border-b border-[var(--border)] pb-2 font-semibold text-[var(--text)]">
                <span>Memory estimate</span>
                <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[11px]" style={{ color: statusColor }}>
                  {memMath.status}
                </span>
              </div>

              {memMath.status === 'Cloud' ? (
                <p className="text-[11px] text-[var(--muted)]">
                  Running on Cloud server infrastructure. No local VRAM footprint allocated.
                </p>
              ) : (
                <div className="space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-[var(--muted)]">
                    <span>Model Weights:</span>
                    <span className="text-[var(--text)]">{memMath.weightsGb.toFixed(2)} GB</span>
                  </div>
                  <div className="flex justify-between text-[var(--muted)]">
                    <span>KV Cache ({modelDesc?.contextSize || '32k'}):</span>
                    <span className="text-[var(--text)]">{memMath.kvCacheGb.toFixed(2)} GB</span>
                  </div>
                  <div className="flex justify-between text-[var(--muted)]">
                    <span>Runtime Overhead:</span>
                    <span className="text-[var(--text)]">{memMath.runtimeOverheadGb.toFixed(2)} GB</span>
                  </div>
                  <div className="pt-1.5 border-t border-[var(--border)] flex justify-between font-bold text-[var(--text)]">
                    <span>Total Required:</span>
                    <span style={{ color: statusColor }}>{memMath.totalGb.toFixed(2)} GB</span>
                  </div>
                  <div className="flex justify-between text-[10px] text-[var(--muted)] pt-0.5">
                    <span>Available VRAM:</span>
                    <span>{memMath.availableVramGb.toFixed(1)} GB</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Controls: App Preview Toggle (Project only), Zoom, Collapse, and Menu (UI-4) */}
      <div className="flex items-center gap-1 sm:gap-1.5">
        {/* App Preview vs Chat Toggle (Project Workspace Only) */}
        {isProjectWorkspace && (
          <div className="mr-1 flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
            <button
              type="button"
              onClick={() => setWorkspaceView('chat')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                workspaceView === 'chat'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-2xs font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
              title="Chat & Prompt View"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden @[400px]:inline">Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView('preview')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                workspaceView === 'preview'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-2xs font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
              title="Interactive Live Simulator & App Preview"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span className="hidden @[440px]:inline">Preview</span>
            </button>
          </div>
        )}

        {/* Zoom Controls (UI-4) */}
        <div className="hidden @[520px]:flex items-center gap-0.5">
          <IconButton
            size="sm"
            icon={<ZoomOut className="w-3.5 h-3.5" />}
            label="Zoom out messages"
            tooltip="Zoom out"
            onClick={() => adjustZoom(-10)}
            disabled={zoomLevel <= 50}
          />
          <button
            type="button"
            onClick={resetZoom}
            className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer"
            title="Reset zoom to 100%"
          >
            {zoomLevel}%
          </button>
          <IconButton
            size="sm"
            icon={<ZoomIn className="w-3.5 h-3.5" />}
            label="Zoom in messages"
            tooltip="Zoom in"
            onClick={() => adjustZoom(10)}
            disabled={zoomLevel >= 200}
          />
        </div>

        {/* Collapse / Expand all messages (UI-4) */}
        <IconButton
          size="sm"
          icon={<ChevronsUpDown className="w-3.5 h-3.5" />}
          label={messagesCollapsed ? 'Expand all messages' : 'Collapse all messages'}
          tooltip={messagesCollapsed ? 'Expand all messages' : 'Collapse all messages'}
          onClick={toggleMessagesCollapsed}
        />

        {/* Action Menu (...) */}
        <div className="relative" ref={menuRef}>
          <IconButton
            size="sm"
            icon={<MoreHorizontal className="w-4 h-4" />}
            label="Chat actions menu"
            tooltip="Chat actions"
            onClick={() => setMenuOpen((p) => !p)}
          />

          {menuOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-48 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 z-50 text-[12px] shadow-xl animate-in fade-in duration-100">
              <button
                type="button"
                onClick={() => {
                  setIsEditingTitle(true);
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer text-left"
              >
                <Edit2 className="w-3.5 h-3.5 text-[var(--muted)]" />
                <span>Rename Chat</span>
              </button>

              <button
                type="button"
                onClick={() => handleExport('markdown')}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer text-left"
              >
                <Download className="w-3.5 h-3.5 text-[var(--muted)]" />
                <span>Export Markdown</span>
              </button>

              <button
                type="button"
                onClick={() => handleExport('json')}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer text-left"
              >
                <Download className="w-3.5 h-3.5 text-[var(--muted)]" />
                <span>Export JSON</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsPrivate((p) => !p);
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer text-left"
              >
                {isPrivate ? <Lock className="w-3.5 h-3.5 text-[var(--accent)]" /> : <Unlock className="w-3.5 h-3.5 text-[var(--muted)]" />}
                <span>{isPrivate ? 'Private Chat: On' : 'Private Chat: Off'}</span>
              </button>

              {activeChat && (
                <button
                  type="button"
                  onClick={() => {
                    clearChatHistory(activeChat.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer text-left"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear History</span>
                </button>
              )}

              {activeChat && (
                <button
                  type="button"
                  onClick={() => {
                    deleteChat(activeChat.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--danger)] hover:bg-[var(--surface-2)] cursor-pointer text-left border-t border-[var(--border)] mt-1 pt-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Session</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
