import React, { useEffect, useState } from 'react';
import { Sun, Moon, PanelRight, Sparkles, Menu, Cloud, RefreshCw, AlertCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSync } from '../../context/SyncContext';
import { getPageDisplayTitle } from '../../utils/workspace';
import { IconButton } from '../common/IconButton';
import { SyncChipPopover } from '../sync/SyncChipPopover';

export const TopBar: React.FC = () => {
  const {
    page,
    demoMode,
    theme,
    toggleTheme,
    toggleRightPanel,
    rightPanelOpen,
    isMobile,
    mobileRightDrawerOpen,
    toggleMobileLeftDrawer,
    toggleMobileRightDrawer,
  } = useApp();
  const { syncConfig, syncStatus } = useSync();
  const [syncPopoverOpen, setSyncPopoverOpen] = useState(false);
  const [rebuildState, setRebuildState] = useState<'idle' | 'building' | 'error'>('idle');
  const [rebuildMessage, setRebuildMessage] = useState('');
  const [updateInfo, setUpdateInfo] = useState<{ updateAvailable?: boolean; mode?: string; reason?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadUpdateStatus = async () => {
      try {
        const response = await fetch('/api/app/update-status');
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled) setUpdateInfo(data);
      } catch {
        // Update detection is best-effort; the refresh button still works.
      }
    };
    void loadUpdateStatus();
    const interval = window.setInterval(loadUpdateStatus, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  const title = getPageDisplayTitle(page);

  const refreshPage = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('tagai_build', String(Date.now()));
    window.location.assign(url.toString());
  };

  const handleRebuildRestart = async () => {
    if (rebuildState === 'building') return;

    if (updateInfo && !updateInfo.updateAvailable) {
      setRebuildMessage(updateInfo.mode?.startsWith('web') ? 'No new update detected. Refreshing…' : 'No new update detected.');
      if (updateInfo.mode?.startsWith('web')) refreshPage();
      return;
    }

    setRebuildState('building');
    setRebuildMessage(updateInfo?.updateAvailable ? 'Update found. Rebuilding…' : 'Rebuilding…');
    try {
      const response = await fetch('/api/app/rebuild-restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: updateInfo?.updateAvailable === true }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'TagAI rebuild failed.');

      if (data?.skipped) {
        setRebuildState('idle');
        setRebuildMessage('No new update detected.');
        if (data?.mode?.startsWith('web')) refreshPage();
        return;
      }

      setRebuildMessage(data?.message || 'Build complete. Refreshing…');
      const delay = String(data?.mode || '').startsWith('web') ? 2600 : 800;
      window.setTimeout(refreshPage, delay);
    } catch (error: any) {
      setRebuildState('error');
      setRebuildMessage(error?.message || 'TagAI rebuild failed.');
    }
  };

  return (
    <header className="h-12 relative border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:px-4 flex items-center justify-between flex-shrink-0 z-40 select-none">
      {/* Left: Mobile Menu Button (UI-17) + Page Title in 16 px semibold */}
      <div className="flex items-center gap-2 sm:gap-3">
        {isMobile && (
          <IconButton
            icon={<Menu className="w-5 h-5" />}
            label="Open navigation drawer"
            tooltip="Navigation menu"
            onClick={toggleMobileLeftDrawer}
          />
        )}
        <h1 className="text-[16px] font-semibold text-[var(--text)] tracking-tight">
          {title}
        </h1>
      </div>

      {/* Right, in exact order: Demo chip, Sync chip, Mode chip (hidden), Theme button, Right panel button */}
      <div className="flex items-center gap-2 relative">
        {/* 1. Demo Chip */}
        {demoMode && (
          <div
            aria-label="Demo mode active"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-[11px] font-medium bg-[var(--surface-2)] text-[var(--accent)] border border-[var(--border)]"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>Demo</span>
          </div>
        )}

        {/* 2. Sync chip (UI-3: provider icon plus "Synced", "Syncing" or "Offline"; hidden until cloud storage is enabled) */}
        {syncConfig.enabled && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setSyncPopoverOpen((prev) => !prev)}
              aria-label={`Cloud Sync: ${syncStatus}. Click to manage.`}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-[11px] font-medium bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] hover:border-[var(--muted)] cursor-pointer transition-colors"
            >
              {syncStatus === 'syncing' ? (
                <RefreshCw className="w-3.5 h-3.5 text-[var(--accent)] animate-spin" />
              ) : syncStatus === 'synced' ? (
                <Cloud className="w-3.5 h-3.5 text-[var(--success)]" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-[var(--muted)]" />
              )}
              <span className="capitalize">
                {syncStatus === 'syncing' ? 'Syncing...' : syncStatus === 'synced' ? 'Synced' : 'Offline'}
              </span>
            </button>
            {syncPopoverOpen && (
              <SyncChipPopover onClose={() => setSyncPopoverOpen(false)} />
            )}
          </div>
        )}

        {/* Check for source updates, rebuild the current runtime, then restart. */}
        <span className="relative inline-flex">
          {updateInfo?.updateAvailable && (
            <span className="absolute -top-1 -right-1 z-10 w-2 h-2 rounded-full bg-[var(--accent)] border border-[var(--surface)]" />
          )}
          <IconButton
            size="sm"
            variant="surface"
            icon={
              rebuildState === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 text-[var(--danger)]" />
              ) : rebuildState === 'building' ? (
                <RefreshCw className="w-3.5 h-3.5 text-[var(--accent)] animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )
            }
            label="Check for updates and rebuild TagAI"
            tooltip={rebuildMessage || (updateInfo?.updateAvailable ? 'Update available — rebuild and restart' : 'Check for updates and refresh')}
            onClick={handleRebuildRestart}
            disabled={rebuildState === 'building'}
          />
        </span>

        {/* 3. Mode chip (hidden until remote access enabled) */}


        {/* 4. Theme Button: Sun in dark, Moon in light */}
        <IconButton
          icon={theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          tooltip={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          onClick={toggleTheme}
        />

        {/* 5. Show/Hide Right Panel button */}
        <IconButton
          icon={
            <PanelRight
              className={`w-4 h-4 transition-transform ${rightPanelOpen || mobileRightDrawerOpen ? 'text-[var(--accent)]' : ''}`}
            />
          }
          label="Show/hide search and project panel"
          tooltip="Show/hide search and project panel"
          onClick={isMobile ? toggleMobileRightDrawer : toggleRightPanel}
        />
      </div>
    </header>
  );
};
