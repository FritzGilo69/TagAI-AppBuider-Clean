import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { useApp } from '../../context/AppContext';
import { ALL_MODELS } from '../../data/models';
import { Zap, Thermometer } from 'lucide-react';
import { classifyThermal, thermalColor } from '../../utils/thermalGuard';

const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

const formatTokenCount = (value: number) => {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(Math.round(value));
};

export const StatusBar: React.FC = () => {
  const { activeWorkspace, chats, chatMessages, activeChatId, activeChat, isStreaming, isMobile } = useApp();

  const formattedWorkspace = activeWorkspace.charAt(0).toUpperCase() + activeWorkspace.slice(1);

  const contextInfo = useMemo(() => {
    const modelName = activeChat?.modelName || chats[0]?.modelName || ALL_MODELS.find((m) => m.isFree)?.name || '';
    const descriptor = ALL_MODELS.find((m) => (m.name === modelName || m.id === modelName) && m.isFree)
      || ALL_MODELS.find((m) => m.isFree)
      || ALL_MODELS[0];
    const rawCtx = Number(String(descriptor?.contextSize || '0').replace(/[^0-9]/g, ''));
    const contextLimit = Number.isFinite(rawCtx) && rawCtx > 0 ? rawCtx * (String(descriptor?.contextSize).includes('M') ? 1_000_000 : 1000) : 32_768;
    const chatId = activeChatId || activeChat?.id;
    const messages = chatId ? chatMessages[chatId] || [] : [];
    const usedTokens = messages.reduce((total, msg) => {
      const text = [msg.text, msg.thought || '', msg.codeBlock?.code || ''].join(' ');
      return total + estimateTokens(text);
    }, 0);
    const percent = Math.min(100, Math.round((usedTokens / contextLimit) * 100));
    return { modelName: descriptor?.name || modelName, provider: descriptor?.provider || 'Local', contextLimit, usedTokens, percent, isStreaming };
  }, [activeChatId, activeChat, chats, chatMessages, isStreaming]);

  // Hardware chips state
  const [vram, setVram] = useState<{ usedGb: number; totalGb: number; available: boolean } | null>(null);
  const [tempC, setTempC] = useState<number | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [cleanedToast, setCleanedToast] = useState(false);
  const [autoRoute, setAutoRoute] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('tagai_auto_route');
      return stored ? Boolean(JSON.parse(stored)) : false;
    } catch {
      return false;
    }
  });

  const toggleAutoRoute = () => {
    const next = !autoRoute;
    setAutoRoute(next);
    try {
      localStorage.setItem('tagai_auto_route', JSON.stringify(next));
    } catch { /* Storage can be unavailable in restricted browser contexts. */ }
  };

  const handleCleanVram = async () => {
    if (cleaning) return;
    setCleaning(true);
    try {
      await fetch('/api/hw/memory/clean', { method: 'POST' });
      fetchHw();
      setCleanedToast(true);
      setTimeout(() => setCleanedToast(false), 2500);
    } catch { /* Hardware cleanup is best-effort; the UI state is reset below. */ }
    finally {
      setCleaning(false);
    }
  };

  const fetchHw = useCallback(async () => {
    try {
      const [vramRes, thermalRes] = await Promise.all([
        fetch('/api/hw/vram').then(r => r.ok ? r.json() : null),
        fetch('/api/hw/thermals').then(r => r.ok ? r.json() : null),
      ]);
      if (vramRes) setVram(vramRes);
      if (thermalRes?.tempC !== undefined) setTempC(thermalRes.tempC);
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    fetchHw();
    const id = setInterval(fetchHw, 3000);
    return () => clearInterval(id);
  }, [fetchHw]);

  const contextLabel = `${formatTokenCount(contextInfo.usedTokens)} / ${formatTokenCount(contextInfo.contextLimit)} context`;
  const thermalStatus = classifyThermal(tempC);
  const vramPct = vram && vram.totalGb > 0 ? (vram.usedGb / vram.totalGb) * 100 : 0;
  const vramColor = vramPct > 90 ? 'var(--danger)' : vramPct > 70 ? '#f97316' : 'var(--success)';

  return (
    <footer className="min-h-7 border-t border-[var(--border)] bg-[var(--surface)] px-2 sm:px-3 py-1 flex items-center justify-between text-[11px] sm:text-[12px] text-[var(--muted)] flex-shrink-0 z-20 select-none pb-[max(0.25rem,env(safe-area-inset-bottom,0px))]">
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: 'var(--success)' }} />
        <span className="font-medium text-[var(--text)] truncate">{formattedWorkspace}</span>
        {contextInfo.isStreaming && (
          <span className="text-[10px] font-medium text-[var(--accent)] truncate">Generating…</span>
        )}
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5 text-[11px] font-mono overflow-hidden">
        {/* VRAM chip */}
        {vram?.available && (
          <>
            <span
              className="flex items-center gap-1 cursor-default"
              title={`VRAM: ${vram.usedGb.toFixed(1)} / ${vram.totalGb.toFixed(1)} GB used (${Math.round(vramPct)}%)`}
              style={{ color: vramColor }}
            >
              <Zap className="w-3 h-3 flex-shrink-0" />
              <span>{vram.usedGb.toFixed(1)}/{vram.totalGb.toFixed(1)}GB</span>
            </span>
            <button
              type="button"
              onClick={handleCleanVram}
              disabled={cleaning}
              title="Unlock memory and purge loaded Ollama models from VRAM"
              className="hover:text-[var(--text)] transition-colors px-1 py-0.5 rounded bg-[var(--surface-2)] text-[10px] font-sans flex items-center gap-0.5 cursor-pointer text-[var(--muted)]"
            >
              {cleaning ? 'Freeing…' : cleanedToast ? '✓ Freed' : '🧹 Free'}
            </button>
            <span className="text-[var(--border)] hidden sm:inline">|</span>
          </>
        )}
        {/* Thermal chip */}
        {tempC !== null && (
          <>
            <span
              className="flex items-center gap-1 cursor-default"
              title={`GPU Temperature: ${tempC}°C — ${thermalStatus.state}`}
              style={{ color: thermalColor(thermalStatus.state) }}
            >
              <Thermometer className="w-3 h-3 flex-shrink-0" />
              <span>{tempC}°C</span>
            </span>
            <span className="text-[var(--border)] hidden sm:inline">|</span>
          </>
        )}
        {/* Auto-Route preserved state chip */}
        <button
          type="button"
          onClick={toggleAutoRoute}
          title={autoRoute ? 'Auto-route enabled: will try other models on failure. Click to lock.' : 'Route locked: will strictly query only chosen model. Click to toggle.'}
          className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-medium transition-colors cursor-pointer border ${autoRoute ? 'bg-amber-500/10 text-amber-500 border-amber-500/30' : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'}`}
        >
          {autoRoute ? '⚡ Route: Auto' : '🔒 Route: Locked'}
        </button>
        <span className="text-[var(--border)] hidden sm:inline">|</span>
        <span className="text-[var(--text)] truncate" title={contextLabel}>
          Context {contextLabel}
        </span>
        <span className="text-[var(--border)] hidden sm:inline">|</span>
        <span className="hidden md:inline truncate" title={`Provider: ${contextInfo.provider}`}>
          {contextInfo.provider}
        </span>
        <span className="text-[var(--border)] hidden md:inline">|</span>
        <span className="px-1.5 py-0.2 rounded-[4px] bg-[var(--surface-2)] text-[var(--success)] font-medium">
          Local
        </span>
      </div>
    </footer>
  );
};
