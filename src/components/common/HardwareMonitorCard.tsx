import React, { useState, useEffect, useCallback } from 'react';
import { Cpu, HardDrive, Thermometer, Zap, RefreshCw, Wifi, Lightbulb, X } from 'lucide-react';
import { HwTelemetrySnapshot } from '../../types';
import { classifyThermal, thermalColor, thermalLabel } from '../../utils/thermalGuard';

interface HardwareMonitorCardProps {
  compact?: boolean;
  pollIntervalMs?: number;
  className?: string;
}

function GaugeBar({ value, max, color, label, sublabel }: {
  value: number; max: number; color: string; label: string; sublabel?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--muted)] truncate">{label}</span>
        <span className="font-mono font-medium text-[var(--text)] flex-shrink-0 ml-1">
          {sublabel || `${value.toFixed(1)} / ${max.toFixed(1)} GB`}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-[var(--surface-2)] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}

export const HardwareMonitorCard: React.FC<HardwareMonitorCardProps> = ({
  compact = false,
  pollIntervalMs = 2000,
  className = '',
}) => {
  const [telemetry, setTelemetry] = useState<HwTelemetrySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [showTips, setShowTips] = useState(false);

  const fetchTelemetry = useCallback(async () => {
    try {
      const res = await fetch('/api/hw/telemetry');
      if (res.ok) {
        const data: HwTelemetrySnapshot = await res.json();
        setTelemetry(data);
        setLastUpdated(new Date());
      }
    } catch { /* silent */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    fetchTelemetry();
    const interval = setInterval(fetchTelemetry, pollIntervalMs);
    return () => clearInterval(interval);
  }, [fetchTelemetry, pollIntervalMs]);

  const thermalStatus = classifyThermal(telemetry?.gpuTempC ?? null);
  const vramPct = telemetry && telemetry.vramTotalGb > 0
    ? (telemetry.vramUsedGb / telemetry.vramTotalGb) * 100 : 0;
  const vramColor = vramPct > 90 ? 'var(--danger)' : vramPct > 70 ? '#f97316' : 'var(--accent)';

  if (loading) {
    return (
      <div className={`flex items-center gap-2 text-[var(--muted)] text-xs p-3 ${className}`}>
        <RefreshCw className="w-3 h-3 animate-spin" />
        <span>Probing hardware…</span>
      </div>
    );
  }

  if (!telemetry) {
    return (
      <div className={`text-[var(--muted)] text-xs p-3 ${className}`}>
        Hardware monitor unavailable
      </div>
    );
  }

  if (compact) {
    return (
      <div className={`flex items-center gap-3 text-[11px] font-mono ${className}`}>
        {telemetry.gpuName && (
          <>
            <span className="flex items-center gap-1" title={`VRAM: ${telemetry.vramUsedGb.toFixed(1)}/${telemetry.vramTotalGb.toFixed(1)} GB`}>
              <Zap className="w-3 h-3" style={{ color: vramColor }} />
              <span style={{ color: vramColor }}>{telemetry.vramUsedGb.toFixed(1)}/{telemetry.vramTotalGb.toFixed(1)}GB</span>
            </span>
            {telemetry.gpuTempC !== null && (
              <span className="flex items-center gap-1" title={`GPU: ${thermalLabel(thermalStatus.state)}`}>
                <Thermometer className="w-3 h-3" style={{ color: thermalColor(thermalStatus.state) }} />
                <span style={{ color: thermalColor(thermalStatus.state) }}>{telemetry.gpuTempC}°C</span>
              </span>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className={`bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3.5 space-y-3 ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-[var(--accent)]" />
          <span className="text-[13px] font-semibold text-[var(--text)]">Hardware Monitor</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setShowTips(true)} className="p-1 rounded hover:bg-[var(--surface-2)] transition-colors" title="Speed Tips">
            <Lightbulb className="w-3 h-3 text-[var(--muted)]" />
          </button>
          <div className="w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse" />
          <span className="text-[10px] text-[var(--muted)]">
            {lastUpdated ? `${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Live'}
          </span>
          <button onClick={fetchTelemetry} className="p-1 rounded hover:bg-[var(--surface-2)] transition-colors" title="Refresh">
            <RefreshCw className="w-3 h-3 text-[var(--muted)]" />
          </button>
        </div>
      </div>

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

      {/* GPU Section */}
      {telemetry.gpuName ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Zap className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
            <span className="text-[11px] font-medium text-[var(--text)] truncate">{telemetry.gpuName}</span>
            {telemetry.gpuTempC !== null && (
              <span
                className="ml-auto text-[11px] font-mono font-semibold flex-shrink-0"
                style={{ color: thermalColor(thermalStatus.state) }}
              >
                {telemetry.gpuTempC}°C · {thermalLabel(thermalStatus.state)}
              </span>
            )}
          </div>

          <GaugeBar
            value={telemetry.vramUsedGb}
            max={telemetry.vramTotalGb}
            color={vramColor}
            label="VRAM"
            sublabel={`${telemetry.vramUsedGb.toFixed(1)} / ${telemetry.vramTotalGb.toFixed(1)} GB (${Math.round(vramPct)}%)`}
          />

          {telemetry.gpuUtilPercent !== null && (
            <GaugeBar
              value={telemetry.gpuUtilPercent}
              max={100}
              color="var(--accent)"
              label="GPU Util"
              sublabel={`${telemetry.gpuUtilPercent}%`}
            />
          )}

          {/* Thermal warning banner */}
          {thermalStatus.throttling && (
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--danger)]/10 border border-[var(--danger)]/30 text-[10px] text-[var(--danger)]">
              <Thermometer className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Thermal throttle active — {thermalStatus.recommendedAction === 'reduce-layers' ? 'reducing GPU layers' : thermalStatus.recommendedAction === 'reduce-batch' ? 'reducing batch size' : 'pausing inference'}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2 text-[11px] text-[var(--muted)] py-1">
          <Wifi className="w-3.5 h-3.5" />
          <span>No discrete GPU detected — CPU mode</span>
        </div>
      )}

      {/* System RAM */}
      <GaugeBar
        value={telemetry.ramUsedGb}
        max={telemetry.ramTotalGb}
        color={telemetry.ramUsedGb / telemetry.ramTotalGb > 0.85 ? 'var(--danger)' : 'var(--success)'}
        label="RAM"
        sublabel={`${telemetry.ramUsedGb.toFixed(1)} / ${telemetry.ramTotalGb.toFixed(1)} GB`}
      />

      {/* Free VRAM callout */}
      {telemetry.vramTotalGb > 0 && (
        <div className="text-[10px] text-[var(--muted)] flex items-center justify-between pt-0.5 border-t border-[var(--border)]/50">
          <span>Free VRAM</span>
          <span className="font-mono font-semibold" style={{ color: vramColor }}>
            {telemetry.vramFreeGb.toFixed(1)} GB available
          </span>
        </div>
      )}
    </div>
  );
};
