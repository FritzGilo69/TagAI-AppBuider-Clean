import React, { useState, useEffect, useCallback } from 'react';
import {
  Menu,
  Tag,
  Folder,
  MessageSquare,
  Image as ImageIcon,
  Video,
  Store,
  Columns3,
  Gauge,
  Bot,
  Zap,
  Sparkles,
  Settings,
  ChevronDown,
  Plus,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PageId, WorkspaceKind } from '../../types';
import { Tooltip } from '../common/Tooltip';
import { ResourceCard } from './ResourceCard';

// UI-2.3: stored in one constant so it can be renamed
const WORKSPACES_LABEL = 'Workspaces';

// Formats the baked-in ISO build timestamp as "11:36 AM"
const formatBuildTime = (iso: string): string => {
  try {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return iso.slice(11, 16);
  }
};

const VersionBadge: React.FC = () => {
  const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '—';
  const buildTime = typeof __BUILD_DATE__ !== 'undefined' ? formatBuildTime(__BUILD_DATE__) : '';
  return (
    <span
      title={`TagAI v${version}${buildTime ? ` — built at ${buildTime}` : ''}`}
      className="flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[var(--accent)]/15 border border-[var(--accent)]/30 font-mono leading-none flex-shrink-0 select-none cursor-default"
    >
      <span className="text-[var(--accent)] font-bold text-[10px]">v{version}</span>
      {buildTime && <span className="text-[var(--muted)] text-[10px]">· {buildTime}</span>}
    </span>
  );
};

export const LeftSidebar: React.FC = () => {
  const {
    page,
    setPage,
    activeWorkspace,
    switchWorkspace,
    sidebarCollapsed,
    toggleSidebar,
    workspacesExpanded,
    toggleWorkspacesGroup,
    createNewChat,
    isMobile,
    setMobileLeftDrawerOpen,
  } = useApp();

  const [collapsedFlyoutOpen, setCollapsedFlyoutOpen] = useState(false);
  const [lanActive, setLanActive] = useState(false);

  // Poll LAN status every 5 s to show live Wi-Fi indicator
  const checkLan = useCallback(async () => {
    try {
      const res = await fetch('/api/lan/status', { headers: { 'x-tagai-token': (window as any).__TAGAI_TOKEN__ || '' } });
      if (res.ok) { const data = await res.json(); setLanActive(Boolean(data?.active)); }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    void checkLan();
    const timer = window.setInterval(checkLan, 5000);
    return () => window.clearInterval(timer);
  }, [checkLan]);

  const isWorkspaceActive = ['project', 'chat', 'image', 'video'].includes(page);

  const getWorkspaceIcon = (kind: WorkspaceKind) => {
    switch (kind) {
      case 'project': return <Folder className="w-5 h-5 flex-shrink-0" />;
      case 'chat': return <MessageSquare className="w-5 h-5 flex-shrink-0" />;
      case 'image': return <ImageIcon className="w-5 h-5 flex-shrink-0" />;
      case 'video': return <Video className="w-5 h-5 flex-shrink-0" />;
      case 'music': return <Video className="w-5 h-5 flex-shrink-0" />;
    }
  };

  const navigateToPage = (targetPage: PageId) => {
    setPage(targetPage);
    if (isMobile) setMobileLeftDrawerOpen(false);
  };

  const handleSelectWorkspace = (kind: WorkspaceKind) => {
    if (kind === 'music') return; // Greyed, not clickable (UI-2.3)
    switchWorkspace(kind);
    setPage(kind as PageId);
    setCollapsedFlyoutOpen(false);
    if (isMobile) setMobileLeftDrawerOpen(false);
  };

  const navItemClass = (isActive: boolean) =>
    `h-10 w-full flex items-center rounded-[8px] transition-colors duration-150 cursor-pointer ${
      sidebarCollapsed ? 'justify-center px-0' : 'px-3 gap-3'
    } ${
      isActive
        ? 'bg-[var(--surface-2)] text-[var(--text)] font-semibold shadow-xs'
        : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] font-normal'
    }`;

  return (
    <aside
      className={`h-full flex flex-col border-r border-[var(--border)] bg-[var(--sidebar)] transition-[width] duration-200 select-none z-30 ${
        isMobile ? 'w-full border-none' : sidebarCollapsed ? 'w-16' : 'w-[260px]'
      }`}
    >
      {/* UI-2.1: Header row (48 px) */}
      <div className="h-12 flex items-center justify-between border-b border-[var(--border)] px-3 gap-3 flex-shrink-0">
        <div className="flex items-center gap-3 overflow-hidden min-w-0">
          {!isMobile && (
            <button
              type="button"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={toggleSidebar}
              className="w-8 h-8 flex items-center justify-center rounded-[8px] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          {(!sidebarCollapsed || isMobile) && (
            <div className="flex items-center gap-2 overflow-hidden min-w-0">
              <div className="w-6 h-6 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center text-[var(--accent)] flex-shrink-0">
                <Tag className="w-3.5 h-3.5" />
              </div>
              <span className="text-[18px] font-semibold tracking-tight text-[var(--text)] flex-shrink-0">
                TagAI
              </span>
              {/* Version badge + build date — baked in at build time */}
              <VersionBadge />
            </div>
          )}
        </div>

        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileLeftDrawerOpen(false)}
            aria-label="Close navigation"
            className="w-8 h-8 flex items-center justify-center rounded-[8px] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* UI-2.2: Navigation list */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 space-y-1">
        {/* UI-2.3: Workspaces Group Header */}
        {!sidebarCollapsed ? (
          <div>
            <button
              type="button"
              onClick={toggleWorkspacesGroup}
              aria-expanded={workspacesExpanded}
              className={`h-10 w-full flex items-center justify-between px-3 rounded-[8px] transition-colors cursor-pointer ${
                !workspacesExpanded && isWorkspaceActive
                  ? 'bg-[var(--surface-2)] text-[var(--text)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
              }`}
            >
              <div className="flex items-center gap-3">
                {!workspacesExpanded ? (
                  getWorkspaceIcon(activeWorkspace)
                ) : (
                  <Folder className="w-5 h-5 flex-shrink-0" />
                )}
                <span className="text-[14px] truncate">
                  {!workspacesExpanded && isWorkspaceActive
                    ? `${WORKSPACES_LABEL} (${activeWorkspace.charAt(0).toUpperCase() + activeWorkspace.slice(1)})`
                    : WORKSPACES_LABEL}
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-200 ${
                  workspacesExpanded ? 'rotate-0' : '-rotate-90'
                }`}
              />
            </button>

            {/* Workspaces Children (indented 24px, 200ms animation) */}
            <div
              className={`overflow-hidden transition-all duration-200 pl-6 space-y-1 ${
                workspacesExpanded ? 'max-h-64 opacity-100 mt-1' : 'max-h-0 opacity-0'
              }`}
            >
              {[
                { kind: 'project' as const, label: 'Project', icon: <Folder className="w-5 h-5 flex-shrink-0" /> },
                { kind: 'chat' as const, label: 'Chat', icon: <MessageSquare className="w-5 h-5 flex-shrink-0" /> },
                { kind: 'image' as const, label: 'Image', icon: <ImageIcon className="w-5 h-5 flex-shrink-0" /> },
                { kind: 'video' as const, label: 'Video', icon: <Video className="w-5 h-5 flex-shrink-0" /> },
              ].map(({ kind, label, icon }) => (
                <div
                  key={kind}
                  className={`group/ws flex items-center justify-between rounded-[8px] transition-colors ${
                    page === kind
                      ? 'bg-[var(--surface-2)] text-[var(--accent)] font-semibold'
                      : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspace(kind)}
                    className="flex items-center gap-3 flex-1 min-w-0 h-10 px-3 cursor-pointer text-left"
                  >
                    {icon}
                    <span className="text-[14px] truncate">{label}</span>
                  </button>
                  <button
                    type="button"
                    title={`New ${label} session (+)`}
                    aria-label={`New ${label} session`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectWorkspace(kind);
                      createNewChat(kind);
                    }}
                    className="mr-2.5 w-6 h-6 rounded-full bg-[#536FB5] hover:bg-[#4a63a3] text-white flex items-center justify-center shadow-xs transition-all hover:scale-110 active:scale-95 cursor-pointer flex-shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  </button>
                </div>
              ))}

            </div>
          </div>
        ) : (
          /* Collapsed Workspaces Icon with Flyout */
          <div className="relative">
            <Tooltip content="Workspaces" position="right">
              <button
                type="button"
                aria-label="Workspaces"
                onClick={() => setCollapsedFlyoutOpen((p) => !p)}
                className={navItemClass(isWorkspaceActive)}
              >
                {getWorkspaceIcon(activeWorkspace)}
              </button>
            </Tooltip>

            {collapsedFlyoutOpen && (
              <div className="absolute left-full top-0 ml-2 w-48 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] shadow-xl z-50 space-y-0.5">
                {(['project', 'chat', 'image', 'video'] as WorkspaceKind[]).map((kind) => {
                  const label = kind.charAt(0).toUpperCase() + kind.slice(1);
                  return (
                    <div
                      key={kind}
                      className="group/fly flex items-center justify-between px-2 py-1 hover:bg-[var(--surface-2)] rounded-[6px]"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectWorkspace(kind)}
                        className={`flex items-center gap-2.5 text-[13px] text-left flex-1 min-w-0 cursor-pointer ${
                          activeWorkspace === kind && isWorkspaceActive ? 'text-[var(--accent)] font-semibold' : 'text-[var(--text)]'
                        }`}
                      >
                        {getWorkspaceIcon(kind)}
                        <span>{label}</span>
                      </button>
                      <button
                        type="button"
                        title={`New ${label} session`}
                        aria-label={`New ${label} session`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectWorkspace(kind);
                          createNewChat(kind);
                          setCollapsedFlyoutOpen(false);
                        }}
                        className="w-5 h-5 rounded-full bg-[#536FB5] hover:bg-[#4a63a3] text-white flex items-center justify-center shadow-xs transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                      >
                        <Plus className="w-3 h-3 stroke-[2.5]" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* UI-2.4: Items below Workspaces Group */}
        <Tooltip content="Model Hub" position="right">
          <button
            type="button"
            aria-label="Model Hub"
            onClick={() => navigateToPage('model-hub')}
            className={navItemClass(page === 'model-hub')}
          >
            <Store className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Model Hub</span>}
          </button>
        </Tooltip>

        <Tooltip content={lanActive ? 'LAN Deploy (Active)' : 'LAN Deploy'} position="right">
          <button
            type="button"
            aria-label="LAN Deploy"
            onClick={() => navigateToPage('lan-deploy')}
            className={`${navItemClass(page === 'lan-deploy')} relative`}
          >
            {lanActive
              ? <Wifi className="w-5 h-5 flex-shrink-0 text-emerald-400" />
              : <WifiOff className="w-5 h-5 flex-shrink-0" />
            }
            {!sidebarCollapsed && (
              <span className="text-[14px] flex items-center gap-1.5">
                LAN Deploy
                {lanActive && (
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                )}
              </span>
            )}
            {sidebarCollapsed && lanActive && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400 border border-[var(--sidebar)]" />
            )}
          </button>
        </Tooltip>

        <Tooltip content="Quantize Models" position="right">
          <button
            type="button"
            aria-label="Quantize Models"
            onClick={() => navigateToPage('quantize')}
            className={navItemClass(page === 'quantize')}
          >
            <Sparkles className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Quantize</span>}
          </button>
        </Tooltip>

        <Tooltip content="Compare" position="right">
          <button
            type="button"
            aria-label="Compare"
            onClick={() => navigateToPage('compare')}
            className={navItemClass(page === 'compare')}
          >
            <Columns3 className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Compare</span>}
          </button>
        </Tooltip>

        <Tooltip content="Benchmark" position="right">
          <button
            type="button"
            aria-label="Benchmark"
            onClick={() => navigateToPage('benchmark')}
            className={navItemClass(page === 'benchmark')}
          >
            <Gauge className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Benchmark</span>}
          </button>
        </Tooltip>

        <Tooltip content="Hardware Optimizer" position="right">
          <button
            type="button"
            aria-label="Hardware Optimizer"
            onClick={() => {
              try {
                localStorage.setItem('tagai_settings_section', JSON.stringify('hardware'));
              } catch { /* ignore */ }
              navigateToPage('settings');
            }}
            className={navItemClass(false)}
          >
            <Zap className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Hardware</span>}
          </button>
        </Tooltip>

        <Tooltip content="Agent" position="right">
          <button
            type="button"
            aria-label="Agent"
            onClick={() => navigateToPage('agent')}
            className={navItemClass(page === 'agent')}
          >
            <Bot className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Agent</span>}
          </button>
        </Tooltip>
      </div>

      {/* UI-2.5 & UI-2.6: Resource Card */}
      <ResourceCard />

      {/* UI-2.7: Settings Pinned at Bottom */}
      <div className="p-2 border-t border-[var(--border)] flex-shrink-0">
        <Tooltip content="Settings" position="right">
          <button
            type="button"
            aria-label="Settings"
            onClick={() => navigateToPage('settings')}
            className={navItemClass(page === 'settings')}
          >
            <Settings className="w-5 h-5 flex-shrink-0" />
            {!sidebarCollapsed && <span className="text-[14px]">Settings</span>}
          </button>
        </Tooltip>
      </div>
    </aside>
  );
};
