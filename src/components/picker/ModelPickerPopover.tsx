import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Eye,
  Wrench,
  Brain,
  Code,
  Star,
  Check,
  Key,
  HelpCircle,
  Clock,
  Sparkles,
  Server,
  Cloud,
  ChevronRight,
  RefreshCw,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ModelDescriptor } from '../../types';
import { ALL_MODELS } from '../../data/models';
import { ModelStatusBadge } from './ModelStatusBadge';

type ModelHealthResult = {
  status: 'online' | 'offline' | 'unconfigured';
  tested: boolean;
  reason: string;
  latencyMs?: number;
};

type ModelSortMode = 'default' | 'context' | 'best';

function contextSizeToTokens(value: string): number {
  const normalized = String(value || '').toLowerCase().replace(/,/g, '').trim();
  const number = parseFloat(normalized);
  if (!Number.isFinite(number)) return 0;
  if (normalized.endsWith('m')) return number * 1_000_000;
  if (normalized.endsWith('k')) return number * 1_000;
  return number;
}

interface ModelPickerPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectModel: (model: ModelDescriptor) => void;
  selectedModelId: string;
}

export const ModelPickerPopover: React.FC<ModelPickerPopoverProps> = ({
  isOpen,
  onClose,
  onSelectModel,
  selectedModelId,
}) => {
  const { activeWorkspace, allModels, refreshInstalledModels, isMobile } = useApp();
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      return localStorage.getItem('tagai_model_active_tab') || 'All';
    } catch {
      return 'All';
    }
  });
  const [activeFilter, setActiveFilter] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<ModelSortMode>(() => {
    try {
      const saved = localStorage.getItem('tagai_model_sort');
      return saved === 'context' || saved === 'best' ? saved : 'default';
    } catch {
      return 'default';
    }
  });
  const [favoriteModelIds, setFavoriteModelIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('tagai_model_favorites');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.filter((id): id is string => typeof id === 'string');
      }
    } catch { /* use built-in defaults */ }
    return ALL_MODELS.filter((model) => model.isFavorite).map((model) => model.id);
  });
  const [modelPreferencesHydrated, setModelPreferencesHydrated] = useState(false);
  const [whyExpanded, setWhyExpanded] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [modelHealth, setModelHealth] = useState<Record<string, ModelHealthResult>>(() => {
    try {
      const saved = localStorage.getItem('tagai_model_health');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch { /* ignore */ }
    return {};
  });
  const [healthRunning, setHealthRunning] = useState(false);
  const [healthCompletedCount, setHealthCompletedCount] = useState(() => {
    try {
      const saved = localStorage.getItem('tagai_model_health');
      if (saved) {
        const parsed = JSON.parse(saved);
        return parsed ? Object.keys(parsed).length : 0;
      }
    } catch { /* ignore */ }
    return 0;
  });
  const [healthTestedCount, setHealthTestedCount] = useState(() => {
    try {
      const saved = localStorage.getItem('tagai_model_health');
      if (saved) {
        const parsed = JSON.parse(saved);
        return parsed ? Object.values(parsed).filter((r: any) => r?.tested).length : 0;
      }
    } catch { /* ignore */ }
    return 0;
  });
  const [healthCatalogCount, setHealthCatalogCount] = useState(ALL_MODELS.length);
  const [healthRefreshToken, setHealthRefreshToken] = useState(0);

  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Stretchable & resizable panel with persistent size & horizontal offset
  const DEFAULT_WIDTH = 620;
  const DEFAULT_HEIGHT = 460;
  const MIN_WIDTH = 480;
  const MIN_HEIGHT = 350;

  const [panelSize, setPanelSize] = useState<{ width: number; height: number; offsetLeft: number }>(() => {
    try {
      const saved = localStorage.getItem('tagai_model_picker_size');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.width === 'number' && typeof parsed?.height === 'number') {
          return {
            width: Math.max(MIN_WIDTH, Math.min(window.innerWidth - 32, parsed.width)),
            height: Math.max(MIN_HEIGHT, Math.min(window.innerHeight - 80, parsed.height)),
            offsetLeft: typeof parsed?.offsetLeft === 'number' ? parsed.offsetLeft : 0,
          };
        }
      }
    } catch { /* ignore */ }
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, offsetLeft: 0 };
  });

  const isResizingRef = useRef<{
    direction: 'left' | 'right' | 'top' | 'top-left' | 'top-right' | 'move';
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    startOffsetLeft: number;
  } | null>(null);

  const handleResizeMouseDown = (direction: 'left' | 'right' | 'top' | 'top-left' | 'top-right' | 'move', e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    isResizingRef.current = {
      direction,
      startX: e.clientX,
      startY: e.clientY,
      startWidth: panelSize.width,
      startHeight: panelSize.height,
      startOffsetLeft: panelSize.offsetLeft,
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isResizingRef.current) return;
      const { direction: dir, startX, startY, startWidth, startHeight, startOffsetLeft } = isResizingRef.current;
      let newWidth = startWidth;
      let newHeight = startHeight;
      let newOffsetLeft = startOffsetLeft;

      if (dir === 'move') {
        const deltaX = moveEvent.clientX - startX;
        newOffsetLeft = startOffsetLeft + deltaX;
      }
      if (dir === 'left' || dir === 'top-left') {
        const deltaX = moveEvent.clientX - startX;
        const potentialWidth = startWidth - deltaX;
        if (potentialWidth >= MIN_WIDTH && potentialWidth <= window.innerWidth - 40) {
          newWidth = potentialWidth;
          newOffsetLeft = startOffsetLeft + deltaX;
        }
      }
      if (dir === 'right' || dir === 'top-right') {
        const deltaX = moveEvent.clientX - startX;
        newWidth = Math.max(MIN_WIDTH, Math.min(window.innerWidth - 40, startWidth + deltaX));
      }
      if (dir === 'top' || dir === 'top-left' || dir === 'top-right') {
        const deltaY = startY - moveEvent.clientY;
        newHeight = Math.max(MIN_HEIGHT, Math.min(window.innerHeight - 80, startHeight + deltaY));
      }

      setPanelSize({ width: newWidth, height: newHeight, offsetLeft: newOffsetLeft });
    };

    const handleMouseUp = () => {
      if (isResizingRef.current) {
        setPanelSize((current) => {
          try {
            localStorage.setItem('tagai_model_picker_size', JSON.stringify(current));
          } catch { /* ignore */ }
          return current;
        });
        isResizingRef.current = null;
      }
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  useEffect(() => {
    let mounted = true;
    fetch('/api/settings')
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!mounted) return;
        const preferences = data?.settings?.modelPreferences;
        if (preferences && typeof preferences === 'object') {
          if (Array.isArray(preferences.favoriteModelIds)) {
            setFavoriteModelIds(preferences.favoriteModelIds.filter((id: unknown): id is string => typeof id === 'string'));
          }
          if (preferences.sortMode === 'context' || preferences.sortMode === 'best' || preferences.sortMode === 'default') {
            setSortMode(preferences.sortMode);
          }
          if (typeof preferences.activeTab === 'string' && preferences.activeTab.trim()) {
            setActiveTab(preferences.activeTab);
          }
        }
        setModelPreferencesHydrated(true);
      })
      .catch(() => {
        if (mounted) setModelPreferencesHydrated(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('tagai_model_active_tab', activeTab);
      localStorage.setItem('tagai_model_sort', sortMode);
      localStorage.setItem('tagai_model_favorites', JSON.stringify(favoriteModelIds));
    } catch { /* ignore storage failures */ }
    if (!modelPreferencesHydrated) return;
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modelPreferences: {
          activeTab,
          sortMode,
          favoriteModelIds,
        },
      }),
    }).catch(() => {});
  }, [activeTab, sortMode, favoriteModelIds, modelPreferencesHydrated]);

  const isFavorite = (model: ModelDescriptor) => favoriteModelIds.includes(model.id);
  const toggleFavorite = (modelId: string) => {
    setFavoriteModelIds((previous) => previous.includes(modelId)
      ? previous.filter((id) => id !== modelId)
      : [...previous, modelId]);
  };

  // Close on Escape or click outside
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown);
      document.addEventListener('mousedown', handleClickOutside);
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const directEnabled = (() => {
      try {
        const saved = localStorage.getItem('tagai_direct_local_enabled');
        return saved ? JSON.parse(saved) === true : false;
      } catch { return false; }
    })();
    const endpoint = (() => {
      try {
        if (directEnabled) {
          const directSaved = localStorage.getItem('tagai_direct_local_endpoint');
          const directParsed = directSaved ? JSON.parse(directSaved) : '';
          if (typeof directParsed === 'string' && directParsed.trim()) return directParsed.trim();
        }
        const saved = localStorage.getItem('tagai_ollama_endpoint');
        const parsed = saved ? JSON.parse(saved) : '';
        return typeof parsed === 'string' && parsed.trim() ? parsed.trim() : 'http://127.0.0.1:11434';
      } catch {
        return 'http://127.0.0.1:11434';
      }
    })();
    let firstPoll = true;

    const pollHealth = async () => {
      try {
        const refresh = healthRefreshToken > 0 && firstPoll ? '&refresh=1' : '';
        const directParam = directEnabled ? '&direct=1' : '';
        firstPoll = false;
        const response = await fetch(`/api/models/health?endpoint=${encodeURIComponent(endpoint)}${directParam}${refresh}`);
        const data = await response.json();
        if (cancelled) return;
        const nextHealth: Record<string, ModelHealthResult> = {};
        for (const result of Array.isArray(data?.results) ? data.results : []) {
          if (result?.id) nextHealth[result.id] = result;
        }
        setModelHealth(nextHealth);
        try {
          localStorage.setItem('tagai_model_health', JSON.stringify(nextHealth));
        } catch { /* ignore */ }
        setHealthCompletedCount(Number(data?.completedCount) || 0);
        setHealthTestedCount(Number(data?.testedCount) || 0);
        setHealthCatalogCount(Number(data?.catalogCount) || ALL_MODELS.length);
        setHealthRunning(data?.running === true);
        if (data?.running === true) timer = setTimeout(pollHealth, 900);
      } catch {
        if (!cancelled) setHealthRunning(false);
      }
    };

    setHealthRunning(true);
    pollHealth();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [isOpen, healthRefreshToken]);

  // Refresh installed Ollama models whenever the picker is opened
  useEffect(() => {
    if (isOpen) {
      refreshInstalledModels();
    }
  }, [isOpen, refreshInstalledModels]);

  if (!isOpen) return null;

  // Workspace-aware filtering (UI-8)
  const categoryFilter =
    activeWorkspace === 'image' ? 'image' : activeWorkspace === 'video' ? 'video' : 'text';

  const workspaceModels = allModels.filter((m) => {
    if (categoryFilter === 'image') return m.category === 'image';
    if (categoryFilter === 'video') return m.category === 'video';
    return m.category === 'text';
  });

  // Free-only lock (default ON): non-free models hidden
  const freeModels = workspaceModels.filter((m) => m.isFree);
  const hiddenNonFreeCount = workspaceModels.filter((m) => !m.isFree).length;

  // Tabs calculation
  const providers = Array.from(new Set(freeModels.map((m) => m.provider)));
  const tabs = [
    { id: 'All', label: 'All', count: freeModels.length, icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'Favorites', label: 'Favorites', count: freeModels.filter(isFavorite).length, icon: <Star className="w-3.5 h-3.5" /> },
    { id: 'Local', label: 'Local', count: freeModels.filter((m) => m.isLocal).length, icon: <Server className="w-3.5 h-3.5" /> },
    ...providers.map((p) => ({
      id: p,
      label: p,
      count: freeModels.filter((m) => m.provider === p).length,
      icon: <Cloud className="w-3.5 h-3.5" />,
    })),
  ].filter((t) => t.count > 0);

  // Filtered by tab, search, filter chip
  const displayedModels = freeModels.filter((m) => {
    if (activeTab === 'Favorites' && !isFavorite(m)) return false;
    if (activeTab === 'Local' && !m.isLocal) return false;
    if (activeTab !== 'All' && activeTab !== 'Favorites' && activeTab !== 'Local' && m.provider !== activeTab) {
      return false;
    }

    if (activeFilter === 'Vision' && !m.capabilities.vision) return false;
    if (activeFilter === 'Tools' && !m.capabilities.tools) return false;
    if (activeFilter === 'Thinking' && !m.capabilities.thinking) return false;
    if (activeFilter === 'Coder' && !m.capabilities.coder) return false;
    if (activeFilter === 'Local' && !m.isLocal) return false;

    if (search.trim()) {
      const q = search.toLowerCase().trim();
      return m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q);
    }
    return true;
  });

  const sortedModels = [...displayedModels].sort((left, right) => {
    if (sortMode === 'context') {
      return contextSizeToTokens(right.contextSize) - contextSizeToTokens(left.contextSize);
    }
    if (sortMode === 'best') {
      const score = (model: ModelDescriptor) => {
        const health = modelHealth[model.id]?.status;
        const healthScore = health === 'online' ? 1_000_000_000 : health === 'unconfigured' ? 500_000_000 : 0;
        const capabilityScore = (model.capabilities.thinking ? 40_000 : 0)
          + (model.capabilities.tools ? 30_000 : 0)
          + (model.capabilities.coder ? 20_000 : 0)
          + (model.capabilities.vision ? 10_000 : 0);
        return healthScore + capabilityScore + contextSizeToTokens(model.contextSize);
      };
      return score(right) - score(left);
    }
    return 0;
  });

  const onlineCount = Object.values(modelHealth).filter((result) => result.status === 'online').length;
  const healthLabel = healthRunning
    ? `Testing models… ${healthCompletedCount}/${healthCatalogCount}`
    : `${onlineCount} reachable • ${healthTestedCount} tested / ${healthCompletedCount} evaluated`;

  const renderModelRow = (m: ModelDescriptor) => {
    const isSelected = m.id === selectedModelId;
    const availability = modelHealth[m.id];
    const availabilityClass = availability?.status === 'online' ? 'bg-[var(--success)]' : 'bg-[var(--muted)]';
    const availabilityTitle = availability
      ? `${availability.status === 'online' ? 'Accessible' : availability.status === 'offline' ? 'Unavailable' : 'Not configured'}: ${availability.reason}`
      : 'Waiting for the model health sweep.';

    return (
      <div
        key={m.id}
        onClick={() => {
          if (m.hasKey !== false) {
            onSelectModel(m);
            onClose();
          }
        }}
        className={`min-h-[44px] py-1.5 px-2.5 rounded-[8px] flex items-center justify-between gap-2 transition-colors cursor-pointer border ${
          isSelected
            ? 'border-[var(--accent)] bg-[var(--surface-2)] font-semibold'
            : 'border-transparent hover:bg-[var(--surface-2)]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1" title={m.name}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${availabilityClass}`} title={availabilityTitle} />
              <span className="text-[13px] text-[var(--text)] font-medium break-words truncate max-w-full">{m.name}</span>
              {m.isCustomQuant && (
                <span className="text-[9px] px-1.5 py-0.2 rounded-[4px] bg-purple-500/20 text-purple-600 dark:text-purple-300 border border-purple-500/25 font-bold tracking-tight flex-shrink-0">
                  Quantized {m.quant ? `· ${m.quant}` : ''}
                </span>
              )}
              <ModelStatusBadge status={availability?.status} />
              {m.noKeyNeeded ? (
                <span className="text-[9px] px-1.5 py-0.2 rounded-[4px] bg-emerald-500/20 text-emerald-400 font-bold tracking-tight">
                  NO KEY
                </span>
              ) : m.isFree ? (
                <span className="text-[10px] px-1 py-0.2 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--success)] font-medium">
                  Free
                </span>
              ) : null}
            </div>
            <div className="text-[10px] text-[var(--muted)] flex items-center gap-1 flex-wrap mt-0.5">
              <span>{m.provider}</span>
              <span>&bull;</span>
              <span>{m.contextSize}</span>
              {m.paramSize && <span>&bull; {m.paramSize}</span>}
              {m.quant && (
                <>
                  <span>&bull;</span>
                  <span className="text-purple-600 dark:text-purple-400 font-medium">{m.quant}</span>
                </>
              )}
              {m.speed && (
                <>
                  <span>&bull;</span>
                  <span className="text-[var(--accent)] font-mono font-medium">{m.speed}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(m.id);
            }}
            className={`p-1 rounded hover:bg-[var(--surface)] cursor-pointer ${isFavorite(m) ? 'text-amber-400' : 'text-[var(--muted)]'}`}
            title={isFavorite(m) ? 'Remove from favorites' : 'Add to favorites'}
            aria-label={isFavorite(m) ? `Remove ${m.name} from favorites` : `Add ${m.name} to favorites`}
          >
            <Star className="w-3.5 h-3.5" fill={isFavorite(m) ? 'currentColor' : 'none'} />
          </button>
          {m.capabilities.vision && <Eye className="w-3.5 h-3.5 text-[var(--muted)]" />}
          {m.capabilities.tools && <Wrench className="w-3.5 h-3.5 text-[var(--muted)]" />}
          {m.capabilities.thinking && <Brain className="w-3.5 h-3.5 text-[var(--muted)]" />}
          {m.capabilities.coder && <Code className="w-3.5 h-3.5 text-[var(--muted)]" />}
          {m.hasKey === false ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                alert('Add API key in Settings > Providers');
              }}
              className="px-2 py-0.5 rounded-[4px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[10px] font-semibold"
            >
              Add key
            </button>
          ) : isSelected ? (
            <Check className="w-4 h-4 text-[var(--accent)]" />
          ) : null}
        </div>
      </div>
    );
  };

  // Mobile Adaptation (UI-8 / Responsive)
  if (isMobile) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/70 flex flex-col justify-end items-center animate-in fade-in duration-150"
        onClick={onClose}
      >
        <div
          ref={popoverRef}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-h-[90dvh] rounded-t-[20px] bg-[var(--surface)] border-t border-[var(--border)] shadow-2xl flex flex-col overflow-hidden pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] animate-in slide-in-from-bottom duration-200 select-none"
        >
          {/* Top Grab Bar */}
          <div className="w-full flex items-center justify-center pt-2.5 pb-1 bg-[var(--surface-2)]">
            <div className="w-12 h-1.5 rounded-full bg-[var(--muted)]/40" />
          </div>

          {/* Mobile Header */}
          <div className="px-4 py-2 border-b border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text)]">Select Model</h3>
              <p className="text-[11px] text-[var(--muted)]">Choose a model for this conversation</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close model picker"
              className="w-8 h-8 rounded-full hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Search & Filter Bar */}
          <div className="p-3 border-b border-[var(--border)] bg-[var(--surface-2)] space-y-2 flex-shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search models, provider, tags..."
                className="w-full h-9 pl-9 pr-3 text-[13px] bg-[var(--surface)] border border-[var(--border)] rounded-[8px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden focus:border-[var(--accent)]"
              />
            </div>

            {/* Quick chips (horizontal scroll) */}
            <div className="flex items-center gap-1.5 overflow-x-auto text-[11px] pb-1">
              {['Free', 'Local', 'Vision', 'Tools', 'Thinking', 'Coder'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setActiveFilter(activeFilter === chip ? null : chip)}
                  className={`px-2.5 py-1 rounded-full border transition-colors flex-shrink-0 cursor-pointer ${
                    activeFilter === chip
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Sort & Health */}
            <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)]">
              <div className="flex items-center gap-1 overflow-x-auto">
                {([
                  ['default', 'Default'],
                  ['context', 'Context'],
                  ['best', 'Best'],
                ] as Array<[ModelSortMode, string]>).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSortMode(value)}
                    className={`px-2 py-0.5 rounded border text-[10px] cursor-pointer transition-colors ${
                      sortMode === value
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border)] hover:text-[var(--text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 flex-shrink-0">
                <span className={`w-2 h-2 rounded-full ${healthRunning ? 'bg-[var(--warning)] animate-pulse' : onlineCount > 0 ? 'bg-[var(--success)]' : 'bg-[var(--muted)]'}`} />
                <span>{onlineCount} online</span>
              </div>
            </div>
          </div>

          {/* Horizontal Category Tabs */}
          <div className="flex items-center gap-1 px-3 py-1.5 border-b border-[var(--border)] bg-[var(--surface-2)] overflow-x-auto flex-shrink-0 text-[11px]">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-shrink-0 px-2.5 py-1 rounded-[6px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-[var(--surface)] text-[var(--text)] font-semibold shadow-xs'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span>{tab.icon}</span>
                <span>{tab.label}</span>
                <span className="text-[9px] font-mono px-1 rounded-[3px] bg-[var(--border)] text-[var(--muted)]">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Model List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {sortedModels.length === 0 ? (
              <div className="p-8 text-center text-[12px] text-[var(--muted)]">
                No models match your search or filter.
              </div>
            ) : (
              sortedModels.map((m) => renderModelRow(m))
            )}
          </div>

          {/* Footer note */}
          <div className="px-3 py-1.5 border-t border-[var(--border)] bg-[var(--surface-2)] text-[10px] text-[var(--muted)] flex items-center justify-between flex-shrink-0">
            <span>{hiddenNonFreeCount} non-free models hidden</span>
            <span className="font-mono text-[var(--success)]">Free-only Lock ON</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={popoverRef}
      style={{
        width: `${panelSize.width}px`,
        height: `${panelSize.height}px`,
        transform: `translateX(${panelSize.offsetLeft}px)`,
        maxWidth: 'calc(100vw - 2rem)',
        maxHeight: 'calc(100vh - 4.5rem)',
      }}
      className="absolute bottom-full left-0 mb-2 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-2xl flex flex-col overflow-hidden z-50 select-none animate-in fade-in zoom-in-95 duration-150"
    >
      {/* Resizing handles for all edges and corners */}
      {/* Left Edge Handle */}
      <div
        onMouseDown={(e) => handleResizeMouseDown('left', e)}
        className="absolute top-4 left-0 bottom-0 w-2 cursor-ew-resize hover:bg-[var(--accent)]/40 transition-colors z-40"
        title="Drag left or right to resize width from left side"
      />
      {/* Top-Left Corner Handle */}
      <div
        onMouseDown={(e) => handleResizeMouseDown('top-left', e)}
        className="absolute top-0 left-0 w-5 h-5 cursor-nwse-resize hover:bg-[var(--accent)]/30 transition-colors flex items-center justify-center z-50 group"
        title="Drag corner to stretch width and height from top-left"
      >
        <div className="w-2.5 h-2.5 border-t-2 border-l-2 border-[var(--muted)] group-hover:border-[var(--accent)] rounded-tl-xs transition-colors" />
      </div>
      {/* Top Edge Handle */}
      <div
        onMouseDown={(e) => handleResizeMouseDown('top', e)}
        className="absolute top-0 left-6 right-6 h-2 cursor-ns-resize hover:bg-[var(--accent)]/40 transition-colors z-40"
        title="Drag up or down to resize height"
      />
      {/* Right Edge Handle */}
      <div
        onMouseDown={(e) => handleResizeMouseDown('right', e)}
        className="absolute top-4 right-0 bottom-0 w-2 cursor-ew-resize hover:bg-[var(--accent)]/40 transition-colors z-40"
        title="Drag left or right to resize width"
      />
      {/* Top-Right Corner Handle */}
      <div
        onMouseDown={(e) => handleResizeMouseDown('top-right', e)}
        className="absolute top-0 right-0 w-5 h-5 cursor-nesw-resize hover:bg-[var(--accent)]/30 transition-colors flex items-center justify-center z-50 group"
        title="Drag corner to stretch both width & height"
      >
        <div className="w-2.5 h-2.5 border-t-2 border-r-2 border-[var(--muted)] group-hover:border-[var(--accent)] rounded-tr-xs transition-colors" />
      </div>

      {/* Top Reposition / Drag Bar */}
      <div
        onMouseDown={(e) => handleResizeMouseDown('move', e)}
        className="h-2.5 w-full cursor-grab active:cursor-grabbing hover:bg-[var(--accent)]/20 transition-colors flex items-center justify-center py-0.5 bg-[var(--surface-2)] border-b border-[var(--border)]/40"
        title="Click and drag to reposition search panel horizontally"
      >
        <div className="w-12 h-1 rounded-full bg-[var(--muted)]/40" />
      </div>
      {/* Top Search & Filter Bar (UI-8) */}
      <div className="p-3 border-b border-[var(--border)] bg-[var(--surface-2)] space-y-2 flex-shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search models (Ctrl+M to open)..."
            className="w-full h-8 pl-8 pr-3 text-[12px] bg-[var(--surface)] border border-[var(--border)] rounded-[6px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden focus:border-[var(--accent)]"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto text-[11px]">
          {['Free', 'Local', 'Vision', 'Tools', 'Thinking', 'Coder'].map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setActiveFilter(activeFilter === chip ? null : chip)}
              className={`px-2 py-0.5 rounded-full border transition-colors cursor-pointer ${
                activeFilter === chip
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              {chip}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)]">
          <span>Sort models</span>
          <div className="flex items-center gap-1">
            {([
              ['default', 'Default'],
              ['context', 'Largest context'],
              ['best', 'Best available'],
            ] as Array<[ModelSortMode, string]>).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setSortMode(value)}
                className={`px-1.5 py-0.5 rounded border cursor-pointer transition-colors ${sortMode === value
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'border-[var(--border)] hover:text-[var(--text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)]">
          <span className="flex items-center gap-1.5" title="Green means the model passed a real availability and inference check.">
            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${healthRunning ? 'bg-[var(--warning)] animate-pulse' : onlineCount > 0 ? 'bg-[var(--success)]' : 'bg-[var(--muted)]'}`} />
            <span>{healthLabel}</span>
          </span>
          <button
            type="button"
            onClick={() => setHealthRefreshToken((value) => value + 1)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border)] hover:text-[var(--text)] cursor-pointer"
            title="Run the full declared-model sweep again"
          >
            <RefreshCw className={`w-3 h-3 ${healthRunning ? 'animate-spin' : ''}`} />
            Test all
          </button>
        </div>
      </div>

      {/* Main Container: Left Tabs (140px) + Right List (UI-8) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Column (140 px tabs) */}
        <div className="w-[140px] border-r border-[var(--border)] bg-[var(--surface-2)] p-1.5 space-y-0.5 overflow-y-auto flex-shrink-0 text-[12px]">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`w-full px-2 py-1.5 rounded-[6px] flex items-center justify-between text-left transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[var(--surface)] text-[var(--text)] font-semibold shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface)]'
              }`}
            >
              <div className="flex items-center gap-1.5 truncate">
                <span className="text-[var(--muted)]">{tab.icon}</span>
                <span className="truncate">{tab.label}</span>
              </div>
              <span className="text-[10px] font-mono px-1 rounded-[4px] bg-[var(--border)] text-[var(--muted)]">
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Right List: 44px rows */}
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {sortedModels.length === 0 ? (
            <div className="p-8 text-center text-[12px] text-[var(--muted)]">
              No models match your filter.
            </div>
          ) : (
            sortedModels.map((m) => renderModelRow(m))
          )}
        </div>
      </div>

      {/* Footer: Hidden non-free models (UI-8) */}
      <div className="px-3 py-1.5 border-t border-[var(--border)] bg-[var(--surface-2)] text-[11px] text-[var(--muted)] flex-shrink-0">
        <div className="flex items-center justify-between">
          <span>
            {hiddenNonFreeCount} hidden non-free models.{' '}
            <button
              type="button"
              onClick={() => setWhyExpanded((p) => !p)}
              className="text-[var(--accent)] hover:underline cursor-pointer inline-flex items-center gap-0.5"
            >
              Why?
            </button>
          </span>
          <span className="text-[10px] font-mono">Free-only Lock ON</span>
        </div>
        {whyExpanded && (
          <p className="mt-1 text-[10px] leading-tight text-[var(--text)] animate-in fade-in">
            TagAI enforces Free-Only mode by default to ensure you never incur unexpected API charges. You can unlock paid models anytime in Settings &gt; Models.
          </p>
        )}
      </div>
    </div>
  );
};
