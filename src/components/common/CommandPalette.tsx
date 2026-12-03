import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Folder,
  MessageSquare,
  Image as ImageIcon,
  Video,
  Store,
  Sparkles,
  Columns3,
  Gauge,
  Bot,
  Settings,
  Sun,
  Moon,
  PanelRight,
  Cloud,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PageId, ThemeId, WorkspaceKind } from '../../types';

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setPage,
    switchWorkspace,
    theme,
    toggleTheme,
    toggleRightPanel,
    setRightPanelOpen,
    setRightPanelTab,
  } = useApp();

  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = [
    { id: 'sync', label: 'Cloud Sync Status (Not Connected)', icon: <Cloud className="w-4 h-4" />, action: () => { setRightPanelTab('sync'); setRightPanelOpen(true); } },
    { id: 'sync-panel', label: 'Open Files & Sync Drawer (Status, Transfers & Conflicts)', icon: <Cloud className="w-4 h-4" />, action: () => { setRightPanelTab('sync'); setRightPanelOpen(true); } },
    { id: 'p', label: 'Go to Project Workspace', icon: <Folder className="w-4 h-4" />, action: () => { setPage('project'); switchWorkspace('project'); } },
    { id: 'c', label: 'Go to Chat Workspace', icon: <MessageSquare className="w-4 h-4" />, action: () => { setPage('chat'); switchWorkspace('chat'); } },
    { id: 'i', label: 'Go to Image Workspace', icon: <ImageIcon className="w-4 h-4" />, action: () => { setPage('image'); switchWorkspace('image'); } },
    { id: 'v', label: 'Go to Video Workspace', icon: <Video className="w-4 h-4" />, action: () => { setPage('video'); switchWorkspace('video'); } },
    { id: 'hub', label: 'Open Model Hub', icon: <Store className="w-4 h-4" />, action: () => setPage('model-hub') },
    { id: 'qnt', label: 'Open Quantize Manager', icon: <Sparkles className="w-4 h-4" />, action: () => setPage('quantize') },
    { id: 'cmp', label: 'Open Model Compare', icon: <Columns3 className="w-4 h-4" />, action: () => setPage('compare') },
    { id: 'bm', label: 'Open Benchmark Suite', icon: <Gauge className="w-4 h-4" />, action: () => setPage('benchmark') },
    { id: 'ag', label: 'Open Autonomous Agent', icon: <Bot className="w-4 h-4" />, action: () => setPage('agent') },
    { id: 'set', label: 'Open Settings', icon: <Settings className="w-4 h-4" />, action: () => setPage('settings') },
    { id: 'thm', label: `Toggle Theme (current: ${theme})`, icon: theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />, action: toggleTheme },
    { id: 'pnl', label: 'Toggle Right Search & Project Panel', icon: <PanelRight className="w-4 h-4" />, action: toggleRightPanel },
  ];


  const filtered = commands.filter((c) =>
    c.label.toLowerCase().includes(search.toLowerCase().trim())
  );

  useEffect(() => {
    if (commandPaletteOpen) {
      setSearch('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [search]);

  if (!commandPaletteOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setCommandPaletteOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % (filtered.length || 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filtered.length) % (filtered.length || 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[selectedIndex]) {
        filtered[selectedIndex].action();
        setCommandPaletteOpen(false);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center pt-24 select-none backdrop-blur-xs"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-100"
      >
        <div className="p-3 border-b border-[var(--border)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--muted)] pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a command or jump to page... (Esc to close)"
            className="flex-1 bg-transparent text-[13px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden"
          />
        </div>

        <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="p-4 text-center text-[12px] text-[var(--muted)]">
              No matching commands
            </div>
          ) : (
            filtered.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  item.action();
                  setCommandPaletteOpen(false);
                }}
                className={`w-full px-3 py-2 rounded-[8px] flex items-center gap-3 text-[13px] text-left transition-colors cursor-pointer ${
                  index === selectedIndex
                    ? 'bg-[var(--surface-2)] text-[var(--text)] font-medium'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span className="text-[var(--accent)]">{item.icon}</span>
                <span className="flex-1 truncate">{item.label}</span>
              </button>
            ))
          )}
        </div>

        <div className="px-3 py-1.5 bg-[var(--surface-2)] border-t border-[var(--border)] flex items-center justify-between text-[11px] text-[var(--muted)]">
          <span>Navigate with &uarr; &darr;</span>
          <span>Press Enter to select</span>
        </div>
      </div>
    </div>
  );
};
