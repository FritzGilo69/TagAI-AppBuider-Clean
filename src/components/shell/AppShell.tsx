import React, { useState, useEffect } from 'react';
import { Wifi, Lock } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { LeftSidebar } from '../sidebar/LeftSidebar';
import { TopBar } from '../topbar/TopBar';
import { StatusBar } from '../statusbar/StatusBar';
import { RightPanel } from '../panel/RightPanel';
import { WorkspacePage } from '../pages/WorkspacePage';
import { SettingsPage } from '../pages/SettingsPage';
import { ModelHubPage } from '../pages/ModelHubPage';
import { QuantizePage } from '../pages/QuantizePage';
import { ComparePage } from '../pages/ComparePage';
import { BenchmarkPage } from '../pages/BenchmarkPage';
import { AgentPage } from '../pages/AgentPage';
import { StorageDiagnostics } from '../pages/StorageDiagnostics';
import { LanDeployPage } from '../pages/LanDeployPage';
import { CommandPalette } from '../common/CommandPalette';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { CanvasPane } from '../canvas/CanvasPane';

export const AppShell: React.FC = () => {
  const {
    page,
    isMobile,
    mobileLeftDrawerOpen,
    setMobileLeftDrawerOpen,
    mobileRightDrawerOpen,
    setMobileRightDrawerOpen,
    canvasOpen,
    activeArtifact,
    closeCanvas,
    updateActiveArtifact,
  } = useApp();

  // Remote client detection: if connecting over LAN (not localhost)
  const isRemoteClient = typeof window !== 'undefined' &&
    !['localhost', '127.0.0.1', '::1'].includes(window.location.hostname.toLowerCase());
  const [lanAuthed, setLanAuthed] = useState<boolean>(!isRemoteClient);
  const [checkingLanAuth, setCheckingLanAuth] = useState<boolean>(isRemoteClient);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);

  useEffect(() => {
    if (!isRemoteClient) return;
    let active = true;
    fetch('/api/lan/status', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`LAN status unavailable (HTTP ${res.status}).`);
        return res.json();
      })
      .then((data) => {
        if (active) setLanAuthed(data?.authenticated === true);
      })
      .catch(() => {
        // Fail closed: a failed status check must never unlock the application.
        if (active) setLanAuthed(false);
      })
      .finally(() => { if (active) setCheckingLanAuth(false); });
    return () => { active = false; };
  }, [isRemoteClient]);

  const handleVerifyPin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pinInput.trim()) return;
    setVerifyingPin(true);
    setPinError(null);
    try {
      const res = await fetch('/api/lan/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pinInput.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setLanAuthed(true);
      } else {
        setPinError(data.message || 'Incorrect 6-digit access code.');
      }
    } catch {
      setPinError('Connection error. Please try again.');
    } finally {
      setVerifyingPin(false);
    }
  };

  if (isRemoteClient && !lanAuthed) {
    if (checkingLanAuth) {
      return (
        <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg)] text-[var(--muted)]">
          <div className="animate-spin w-8 h-8 border-2 border-[var(--accent)] border-t-transparent rounded-full" />
        </div>
      );
    }
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--bg)] p-4 select-none">
        <form onSubmit={handleVerifyPin} className="w-full max-w-sm rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl space-y-4">
          <div className="text-center space-y-1.5">
            <div className="w-12 h-12 mx-auto rounded-full bg-[var(--accent)]/15 border border-[var(--accent)]/30 flex items-center justify-center text-[var(--accent)]">
              <Wifi className="w-6 h-6" />
            </div>
            <h2 className="text-[18px] font-bold text-[var(--text)]">TagAI LAN Access</h2>
            <p className="text-[12px] text-[var(--muted)]">Enter the 6-digit access code displayed on the host machine to continue.</p>
          </div>
          <div className="space-y-2">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                setPinError(null);
              }}
              placeholder="••••••"
              autoFocus
              className="w-full text-center text-[24px] font-mono font-bold tracking-[0.4em] py-3 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
            />
            {pinError && (
              <p className="text-[12px] text-red-400 text-center font-medium">{pinError}</p>
            )}
          </div>
          <button
            type="submit"
            disabled={verifyingPin || pinInput.length < 6}
            className="w-full py-2.5 rounded-[10px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[13px] font-semibold cursor-pointer disabled:opacity-50 hover:opacity-90 transition-opacity"
          >
            {verifyingPin ? 'Verifying…' : 'Connect to TagAI'}
          </button>
        </form>
      </div>
    );
  }

  const renderMainContent = () => {
    switch (page) {
      case 'project':
      case 'chat':
      case 'image':
      case 'video':
        return <WorkspacePage />;
      case 'model-hub':
        return <ModelHubPage />;
      case 'quantize':
        return <QuantizePage />;
      case 'compare':
        return <ComparePage />;
      case 'benchmark':
        return <BenchmarkPage />;
      case 'agent':
        return <AgentPage />;
      case 'settings':
        return <SettingsPage />;
      case 'storage-diagnostics':
        return <StorageDiagnostics />;
      case 'lan-deploy':
        return <LanDeployPage />;
      default:
        return <WorkspacePage />;
    }
  };

  return (
    <div className="h-[100dvh] min-h-[100dvh] max-h-[100dvh] w-screen flex overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* UI-1 & UI-2: Left Sidebar (spans all rows on the left) */}
      {!isMobile ? (
        <LeftSidebar />
      ) : (
        /* Mobile Drawer (UI-17) */
        mobileLeftDrawerOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/60 flex"
            onClick={() => setMobileLeftDrawerOpen(false)}
          >
            <div
              className="w-[85%] max-w-[320px] h-full bg-[var(--sidebar)] flex flex-col pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] animate-in slide-in-from-left duration-200"
              onClick={(e) => e.stopPropagation()}
            >
              <LeftSidebar />
            </div>
          </div>
        )
      )}

      {/* Main column + Right panel with TopBar and StatusBar */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden">
        {/* UI-3: Top Bar (spans main column and right panel) */}
        <TopBar />

        {/* Content Area: Main page + Right Panel */}
        <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden relative">
          {/* Main workspace or settings page */}
          <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
             <ErrorBoundary>{renderMainContent()}</ErrorBoundary>
          </main>

          {/* UI-12: Canvas Pane (between main column and right panel) */}
          {canvasOpen && activeArtifact && (
            <CanvasPane
              artifact={activeArtifact}
              onClose={closeCanvas}
              onUpdateArtifact={updateActiveArtifact}
            />
          )}

          {/* UI-9: Right Panel */}
          {!isMobile ? (
            <RightPanel />
          ) : (
            /* Mobile Right Drawer (UI-17) */
            mobileRightDrawerOpen && (
              <div
                className="fixed inset-0 z-50 bg-black/60 flex justify-end"
                onClick={() => setMobileRightDrawerOpen(false)}
              >
                <div
                  className="w-[88%] max-w-[360px] h-full bg-[var(--sidebar)] flex flex-col pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] animate-in slide-in-from-right duration-200 shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <RightPanel />
                </div>
              </div>
            )
          )}
        </div>

        {/* UI-11: Status Bar (spans main column and right panel) */}
        <StatusBar />
      </div>

      {/* UI-19: Command Palette Overlay */}
      <CommandPalette />
    </div>
  );
};
