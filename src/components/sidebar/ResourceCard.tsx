import React, { useState } from 'react';
import { Cpu, Zap, Sparkles, RefreshCw, ChevronRight, Lightbulb, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Tooltip } from '../common/Tooltip';

export const ResourceCard: React.FC = () => {
  const { telemetry, sidebarCollapsed, setPage, cleanMemory } = useApp();
  const [cleaning, setCleaning] = useState(false);
  const [cleanFeedback, setCleanFeedback] = useState<string | null>(null);
  const [showTips, setShowTips] = useState(false);

  const handleOpenHardware = () => {
    try {
      localStorage.setItem('tagai_settings_section', JSON.stringify('hardware'));
    } catch { /* ignore */ }
    setPage('settings');
  };

  const handleCleanMemory = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (cleaning) return;
    setCleaning(true);
    setCleanFeedback(null);
    try {
      const res = await cleanMemory();
      setCleanFeedback(res.success ? '✓ Memory Cleared' : 'Cleaner Failed');
      setTimeout(() => setCleanFeedback(null), 3000);
    } catch {
      setCleanFeedback('Cleaner Failed');
      setTimeout(() => setCleanFeedback(null), 3000);
    } finally {
      setCleaning(false);
    }
  };

  const getBarColor = (percent: number) => {
    if (percent >= 92) return 'var(--danger)';
    if (percent >= 80) return '#f97316';
    return 'var(--accent)';
  };

  const percentOf = (used: number | null, total: number | null): number | null => {
    if (used === null || total === null || total <= 0) return null;
    return Math.min(100, Math.round((used / total) * 100));
  };

  const vramPercent = percentOf(telemetry.vramUsedGb, telemetry.vramTotalGb) ?? 0;
  const ramPercent = percentOf(telemetry.ramUsedGb, telemetry.ramTotalGb) ?? 0;
  const cpuPercent = telemetry.cpuPercent;
  const loading = telemetry.updatedAt === 0;
  const showGpu = telemetry.gpuAvailable || Boolean(telemetry.gpuName);

  const tooltipLines: string[] = [];
  if (showGpu) {
    tooltipLines.push(
      `${telemetry.gpuName || 'RTX 5070'} (${telemetry.gpuTempC ?? '—'}°C, ${telemetry.gpuUtilPercent ?? '—'}% util)`
    );
    tooltipLines.push(`VRAM: ${telemetry.vramUsedGb ?? 0}/${telemetry.vramTotalGb ?? 8} GB (${vramPercent}%)`);
  } else {
    tooltipLines.push('GPU: checking nvidia-smi...');
  }
  tooltipLines.push(`CPU: ${cpuPercent === null ? 'measuring…' : `${cpuPercent}%`}`);
  tooltipLines.push(`RAM: ${telemetry.ramUsedGb}/${telemetry.ramTotalGb} GB (${ramPercent}%)`);
  const tooltipDetails = tooltipLines.join('\n');

  if (sidebarCollapsed) {
    return (
      <Tooltip content={`${tooltipDetails}\n\n👉 Click to open Hardware Optimizer`} position="right">
        <div
          aria-label="System Resources"
          tabIndex={0}
          onClick={handleOpenHardware}
          className="mx-auto my-2 p-2 w-10 h-16 rounded-[10px] bg-[var(--surface)] border border-[var(--border)] flex flex-col items-center justify-between cursor-pointer hover:bg-[var(--surface-2)] hover:border-[var(--accent)] transition-colors"
        >
          {/* Mini vertical bars */}
          <div className="w-full flex-1 flex items-end justify-center gap-1 overflow-hidden pb-1">
            {showGpu && (
              <div className="w-1.5 h-full bg-[var(--surface-2)] rounded-full flex items-end overflow-hidden">
                <div
                  className="w-full rounded-full transition-all duration-300"
                  style={{
                    height: `${Math.max(10, vramPercent)}%`,
                    backgroundColor: getBarColor(vramPercent),
                  }}
                />
              </div>
            )}
            <div className="w-1.5 h-full bg-[var(--surface-2)] rounded-full flex items-end overflow-hidden">
              <div
                className="w-full rounded-full transition-all duration-300"
                style={{
                  height: `${Math.max(10, cpuPercent ?? 0)}%`,
                  backgroundColor: getBarColor(cpuPercent ?? 0),
                }}
              />
            </div>
            <div className="w-1.5 h-full bg-[var(--surface-2)] rounded-full flex items-end overflow-hidden">
              <div
                className="w-full rounded-full transition-all duration-300"
                style={{
                  height: `${Math.max(10, ramPercent)}%`,
                  backgroundColor: getBarColor(ramPercent),
                }}
              />
            </div>
          </div>
          <button
            type="button"
            onClick={handleCleanMemory}
            title="Clean RAM & VRAM"
            className="w-6 h-4 rounded text-[9px] bg-[var(--surface-2)] hover:bg-[var(--accent)] hover:text-white transition-colors flex items-center justify-center text-[var(--muted)]"
          >
            <Sparkles className="w-2.5 h-2.5" />
          </button>
        </div>
      </Tooltip>
    );
  }

  return (
    <div className="px-2 my-2 w-full flex-shrink-0">
      {/* Tips Button */}
      <button
        onClick={(e) => { e.stopPropagation(); setShowTips(true); }}
        className="w-full mb-2 px-3 py-2 rounded-[10px] bg-gradient-to-r from-[var(--accent)]/10 to-[var(--accent)]/5 border border-[var(--accent)]/20 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15 hover:border-[var(--accent)]/40 transition-all flex items-center justify-center gap-2"
      >
        <Lightbulb className="w-3.5 h-3.5" />
        <span>Speed Tips</span>
      </button>

      {/* Speed Tips Modal */}
      {showTips && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lightbulb className="w-5 h-5 text-[var(--accent)]" />
                <h3 className="text-[14px] font-semibold text-[var(--text)]">Speed Tips</h3>
              </div>
              <button onClick={() => setShowTips(false)} className="p-1 rounded hover:bg-[var(--surface-2)]">
                <X className="w-4 h-4 text-[var(--muted)]" />
              </button>
            </div>
            <div className="space-y-3 text-[12px] text-[var(--text)]">
              <div className="p-3 rounded-lg bg-[var(--surface-2)] space-y-2">
                <div className="font-semibold">Reduce Context Window</div>
                <div className="text-[var(--muted)]">Lower context size (4096 tokens) = faster inference. Adjust in Settings → Models & Ollama.</div>
              </div>
              <div className="p-3 rounded-lg bg-[var(--surface-2)] space-y-2">
                <div className="font-semibold">Use Smaller Models</div>
                <div className="text-[var(--muted)]">7B-8B models are 2-3x faster than 30B+ models. Use them when possible.</div>
              </div>
              <div className="p-3 rounded-lg bg-[var(--surface-2)] space-y-2">
                <div className="font-semibold">Warm Up Models</div>
                <div className="text-[var(--muted)]">Preload models via Model Hub → Optimize → Warm Up to reduce first-request latency.</div>
              </div>
              <div className="p-3 rounded-lg bg-[var(--surface-2)] space-y-2">
                <div className="font-semibold">GPU Layer Offload</div>
                <div className="text-[var(--muted)]">More GPU layers = faster. Adjust in Settings → Hardware & Perf → Offload.</div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        aria-label="Hardware & System Telemetry"
        tabIndex={0}
        onClick={handleOpenHardware}
        className="w-full p-3 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] text-[12px] cursor-pointer hover:border-[var(--accent)]/60 hover:bg-[var(--surface-2)]/30 transition-all shadow-sm select-none"
      >
        {/* Header: Title + Clean Button */}
        <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-[var(--border)]/60">
          <div className="flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="text-[11px] font-semibold text-[var(--text)] tracking-tight">Hardware Monitor</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleCleanMemory}
              disabled={cleaning}
              title="Unload inactive models from VRAM and free system RAM"
              className="px-2 py-0.5 rounded-[6px] bg-[var(--accent)]/10 text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition-all text-[10px] font-medium flex items-center gap-1 border border-[var(--accent)]/20"
            >
              <RefreshCw className={`w-2.5 h-2.5 ${cleaning ? 'animate-spin' : ''}`} />
              <span>{cleaning ? 'Cleaning…' : cleanFeedback || 'Clean RAM'}</span>
            </button>
            <ChevronRight className="w-3 h-3 text-[var(--muted)]" />
          </div>
        </div>

        {/* 1. GPU / VRAM Row */}
        <div className="mb-2.5">
          <div className="flex justify-between items-center text-[11px] mb-1">
            <span className="flex items-center gap-1 text-[var(--text)] font-medium truncate max-w-[130px]">
              <Cpu className="w-3 h-3 text-emerald-500 flex-shrink-0" />
              <span className="truncate">{telemetry.gpuName ? telemetry.gpuName.replace('NVIDIA GeForce ', '') : 'NVIDIA GPU'}</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--muted)]">
              {telemetry.gpuTempC !== null ? `${telemetry.gpuTempC}°C` : '—'} &bull; {telemetry.gpuUtilPercent !== null ? `${telemetry.gpuUtilPercent}%` : '0%'}
            </span>
          </div>

          {/* VRAM bar */}
          <div className="flex justify-between items-center text-[10px] text-[var(--muted)] mb-0.5 font-mono">
            <span>VRAM</span>
            <span>{telemetry.vramUsedGb ?? 0.0} / {telemetry.vramTotalGb ?? 8.0} GB ({vramPercent}%)</span>
          </div>
          <div className="w-full h-1.5 bg-[var(--surface-2)] rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${vramPercent}%`,
                backgroundColor: getBarColor(vramPercent),
              }}
            />
          </div>
        </div>

        {/* 2. CPU Row */}
        <div className="mb-2.5">
          <div className="flex justify-between items-center text-[10px] mb-0.5">
            <span className="text-[var(--text)] font-medium">CPU</span>
            <span className="font-mono text-[var(--muted)]">
              {cpuPercent === null ? 'measuring…' : `${cpuPercent}%`}
            </span>
          </div>
          <div className="w-full h-1.5 bg-[var(--surface-2)] rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${cpuPercent ?? 0}%`,
                backgroundColor: getBarColor(cpuPercent ?? 0),
              }}
            />
          </div>
        </div>

        {/* 3. RAM Row */}
        <div>
          <div className="flex justify-between items-center text-[10px] mb-0.5">
            <span className="text-[var(--text)] font-medium">RAM</span>
            <span className="font-mono text-[var(--muted)]">
              {loading ? '—' : `${telemetry.ramUsedGb} / ${telemetry.ramTotalGb} GB (${ramPercent}%)`}
            </span>
          </div>
          <div className="w-full h-1.5 bg-[var(--surface-2)] rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${ramPercent}%`,
                backgroundColor: getBarColor(ramPercent),
              }}
            />
          </div>
        </div>

        {/* Status info bar */}
        {cleanFeedback && (
          <div className="mt-2 text-[10px] text-center font-mono py-1 rounded bg-[var(--accent)]/10 text-[var(--accent)] animate-in fade-in">
            {cleanFeedback}
          </div>
        )}
      </div>
    </div>
  );
};
