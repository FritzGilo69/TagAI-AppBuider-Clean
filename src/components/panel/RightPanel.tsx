import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  Plus,
  Pin,
  MoreVertical,
  MessageSquare,
  Edit2,
  Trash2,
  Download,
  RotateCcw,
  Sparkles,
  FolderOpen,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { filterChatsByWorkspace } from '../../utils/workspace';
import { ChatItem, WorkspaceKind } from '../../types';
import { Tooltip } from '../common/Tooltip';
import { ProjectFileTree } from './ProjectFileTree';

export const RightPanel: React.FC = () => {
  const {
    activeWorkspace,
    chats,
    activeChatId,
    setActiveChatId,
    createNewChat,
    renameChat,
    deleteChat,
    undoDeleteChat,
    deletedChatUndo,
    pinChat,
    searchQuery,
    setSearchQuery,
    rightPanelWidth,
    setRightPanelWidth,
    rightPanelOpen,
    rightPanelTab,
    setRightPanelTab,
    isMobile,
    setMobileRightDrawerOpen,
  } = useApp();

  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Filter items strictly by active workspace kind (UI-9.2, Functional Spec)
  const workspaceChats = filterChatsByWorkspace(chats, activeWorkspace, searchQuery);

  const pinnedChats = workspaceChats.filter((c) => c.pinned);
  const unpinnedChats = workspaceChats.filter((c) => !c.pinned);

  const getSearchPlaceholder = (kind: WorkspaceKind) => {
    switch (kind) {
      case 'project': return 'Search projects...';
      case 'chat': return 'Search chats...';
      case 'image': return 'Search images...';
      case 'video': return 'Search videos...';
      default: return 'Search...';
    }
  };

  // Drag-to-resize handler (240px to 480px per UI-1)
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      const newWidth = window.innerWidth - e.clientX;
      if (newWidth >= 240 && newWidth <= 480) {
        setRightPanelWidth(newWidth);
      }
    };

    const handleMouseUp = () => setIsDragging(false);

    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, setRightPanelWidth]);

  if (!isMobile && !rightPanelOpen) return null;

  const renderChatRow = (chat: ChatItem) => {
    const isSelected = chat.id === activeChatId;
    const isEditing = chat.id === renamingId;

    return (
      <div
        key={chat.id}
        onClick={() => {
          setActiveChatId(chat.id);
          if (isMobile) setMobileRightDrawerOpen(false);
        }}
        className={`relative group px-3 py-2.5 rounded-[8px] cursor-pointer transition-colors duration-150 ${
          isSelected
            ? 'bg-[var(--surface-2)] border-l-2 border-[var(--accent)] font-semibold'
            : 'hover:bg-[var(--surface-2)] text-[var(--muted)]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          {/* Thumbnail for image/video workspaces (UI-9.2) */}
          {(chat.kind === 'image' || chat.kind === 'video') && (
            <div className="w-8 h-8 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center flex-shrink-0 text-[10px]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            </div>
          )}

          <div className="flex-1 min-w-0">
            {isEditing ? (
              <input
                type="text"
                value={renameText}
                autoFocus
                onChange={(e) => setRenameText(e.target.value)}
                onBlur={() => {
                  renameChat(chat.id, renameText);
                  setRenamingId(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    renameChat(chat.id, renameText);
                    setRenamingId(null);
                  } else if (e.key === 'Escape') setRenamingId(null);
                }}
                className="w-full text-[13px] bg-[var(--bg)] border border-[var(--accent)] rounded-[4px] px-1 py-0.5 outline-hidden text-[var(--text)]"
              />
            ) : (
              <div className="flex items-center gap-1.5">
                {chat.pinned && <Pin className="w-3 h-3 text-[var(--accent)] flex-shrink-0" />}
                <p className="text-[13px] font-medium text-[var(--text)] truncate">
                  {chat.title}
                </p>
              </div>
            )}

            <div className="flex items-center gap-2 text-[11px] text-[var(--muted)] mt-0.5">
              <span>{chat.timestamp}</span>
              <span>&bull;</span>
              <span className="truncate">{chat.modelName}</span>
            </div>
          </div>

          {/* Hover "..." button */}
          <div className="opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              aria-label={`Options for ${chat.title}`}
              onClick={(e) => {
                e.stopPropagation();
                setActiveMenuId(activeMenuId === chat.id ? null : chat.id);
              }}
              className="w-6 h-6 rounded-[4px] hover:bg-[var(--surface)] flex items-center justify-center text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>

            {/* Menu */}
            {activeMenuId === chat.id && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-3 top-8 w-36 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] shadow-xl text-[12px] z-50 animate-in fade-in zoom-in-95"
              >
                <button
                  type="button"
                  onClick={() => {
                    setRenamingId(chat.id);
                    setRenameText(chat.title);
                    setActiveMenuId(null);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 hover:bg-[var(--surface-2)] text-[var(--text)] text-left"
                >
                  <Edit2 className="w-3 h-3" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    pinChat(chat.id);
                    setActiveMenuId(null);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 hover:bg-[var(--surface-2)] text-[var(--text)] text-left"
                >
                  <Pin className="w-3 h-3" />
                  <span>{chat.pinned ? 'Unpin' : 'Pin'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMenuId(null)}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 hover:bg-[var(--surface-2)] text-[var(--text)] text-left"
                >
                  <Download className="w-3 h-3" />
                  <span>Export</span>
                </button>
                <div className="border-t border-[var(--border)] my-1" />
                <button
                  type="button"
                  onClick={() => {
                    deleteChat(chat.id);
                    setActiveMenuId(null);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-2 hover:bg-[var(--surface-2)] text-[var(--danger)] text-left"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <aside
      style={isMobile ? undefined : { width: `${rightPanelWidth}px` }}
      className={`h-full bg-[var(--sidebar)] flex flex-col relative select-none z-20 flex-shrink-0 ${
        isMobile ? 'w-full border-none' : 'border-l border-[var(--border)]'
      }`}
    >
      {/* Draggable resize handle (UI-1, desktop only) */}
      {!isMobile && (
        <div
          onMouseDown={handleMouseDown}
          className="absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-[var(--accent)] transition-colors z-40"
          title="Drag to resize panel"
        />
      )}

      {/* Mobile Header with close button */}
      {isMobile && (
        <div className="h-11 px-3 border-b border-[var(--border)] flex items-center justify-between bg-[var(--surface-2)] flex-shrink-0">
          <span className="text-[13px] font-semibold text-[var(--text)]">Workspace Panel</span>
          <button
            type="button"
            onClick={() => setMobileRightDrawerOpen(false)}
            aria-label="Close panel"
            className="w-7 h-7 rounded-[6px] hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Panel View Tabs: Project, Sessions. */}
      <div className="h-9 px-2 pt-1 border-b border-[var(--border)] flex items-center gap-1 bg-[var(--surface-2)] flex-shrink-0 overflow-x-auto">
        {activeWorkspace === 'project' && (
          <button
            type="button"
            onClick={() => setRightPanelTab('project')}
            aria-label="View Project Workspace"
            className={`flex-1 min-w-[76px] h-7 rounded-[6px] text-[10px] sm:text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              rightPanelTab === 'project'
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs font-semibold'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
            <span>Project</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setRightPanelTab('chats')}
          aria-label="View Chat Sessions"
          className={`flex-1 min-w-[80px] h-7 rounded-[6px] text-[10px] sm:text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            rightPanelTab === 'chats' || rightPanelTab === 'sync'
              ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs font-semibold'
              : 'text-[var(--muted)] hover:text-[var(--text)]'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Sessions</span>
          <span className="text-[10px] opacity-70">({workspaceChats.length})</span>
        </button>
      </div>

      {rightPanelTab === 'project' && activeWorkspace === 'project' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <ProjectFileTree />
        </div>
      ) : (
        <>
          {/* UI-9.1: Top row with search input and circular "+" button */}
          <div className="h-11 border-b border-[var(--border)] px-3 flex items-center gap-2 flex-shrink-0">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={getSearchPlaceholder(activeWorkspace)}
                className="w-full h-7 pl-8 pr-3 text-[12px] bg-[var(--surface)] border border-[var(--border)] rounded-[6px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {/* 10-Second Inline Undo Notification (UI-0, UI-9.2) */}
          {deletedChatUndo && (
            <div className="mx-3 mt-2 p-2 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between text-[11px] animate-in fade-in slide-in-from-top-1">
              <span className="truncate max-w-[170px] text-[var(--muted)]">
                Deleted &quot;{deletedChatUndo.item.title}&quot;
              </span>
              <button
                type="button"
                onClick={undoDeleteChat}
                className="text-[var(--accent)] hover:underline font-semibold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Undo</span>
              </button>
            </div>
          )}

          {/* UI-9.2: Chat List for ACTIVE Workspace */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {workspaceChats.length === 0 ? (
              <div className="py-12 px-4 text-center">
                <MessageSquare className="w-8 h-8 text-[var(--muted)] mx-auto mb-2 opacity-40" />
                <p className="text-[14px] font-semibold text-[var(--text)]">
                  {activeWorkspace === 'project' ? 'No projects yet' : 'No chats yet'}
                </p>
                <p className="text-[12px] text-[var(--muted)] mt-1 mb-3">
                  {activeWorkspace === 'project'
                    ? 'Choose a folder path location to start building.'
                    : 'Start your first session in this workspace.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    createNewChat(activeWorkspace);
                    if (isMobile) setMobileRightDrawerOpen(false);
                  }}
                  className="px-3 py-1.5 text-[12px] font-medium rounded-[8px] bg-[#536FB5] hover:bg-[#4a63a3] text-white transition-colors cursor-pointer"
                >
                  {activeWorkspace === 'project' ? 'Create project' : 'New chat'}
                </button>
              </div>
            ) : (
              <>
                {pinnedChats.length > 0 && (
                  <div className="mb-2">
                    <div className="px-2 py-1 text-[10px] font-bold text-[var(--muted)] uppercase tracking-wider">
                      Pinned
                    </div>
                    {pinnedChats.map(renderChatRow)}
                  </div>
                )}
                {unpinnedChats.map(renderChatRow)}
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
};

