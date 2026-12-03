import React, { useMemo } from 'react';
import { Zap, Cpu } from 'lucide-react';
import { computeOffloadEstimate, parseParamBillions } from '../../utils/hardwareEngine';
import { HardwareProfile, QuantLevel } from '../../types';

interface LayerMapSliderProps {
  totalLayers: number;
  gpuLayers: number;
  onGpuLayersChange: (n: number) => void;
  paramSize: string; // e.g. "14.8B"
  quant: QuantLevel;
  hardwareProfile: HardwareProfile;
  disabled?: boolean;
}

export const LayerMapSlider: React.FC<LayerMapSliderProps> = ({
  totalLayers,
  gpuLayers,
  onGpuLayersChange,
  paramSize,
  quant,
  hardwareProfile,
  disabled = false,
}) => {
  const paramBillions = useMemo(() => parseParamBillions(paramSize), [paramSize]);

  const estimate = useMemo(
    () => computeOffloadEstimate(totalLayers, paramBillions, quant, gpuLayers, hardwareProfile),
    [totalLayers, paramBillions, quant, gpuLayers, hardwareProfile]
  );

  const gpuPct = totalLayers > 0 ? (gpuLayers / totalLayers) * 100 : 0;
  const vramPct = hardwareProfile.vramTotalGb > 0
    ? (estimate.vramEstGb / hardwareProfile.vramTotalGb) * 100 : 0;
  const vramColor = vramPct > 90 ? 'var(--danger)' : vramPct > 70 ? '#f97316' : 'var(--accent)';

  return (
    <div className="space-y-3">
      {/* Visual layer map */}
      <div className="relative h-7 rounded-lg overflow-hidden border border-[var(--border)] flex">
        <div
          className="flex items-center justify-center transition-all duration-200"
          style={{ width: `${gpuPct}%`, backgroundColor: 'var(--accent)', minWidth: gpuLayers > 0 ? '2px' : 0 }}
        >
          {gpuPct > 15 && (
            <span className="text-[9px] font-bold text-white truncate px-1 flex items-center gap-0.5">
              <Zap className="w-2.5 h-2.5" />GPU {gpuLayers}L
            </span>
          )}
        </div>
        <div
          className="flex items-center justify-center transition-all duration-200 flex-1"
          style={{ backgroundColor: 'var(--surface-2)' }}
        >
          {estimate.cpuLayers > 0 && (
            <span className="text-[9px] font-medium text-[var(--muted)] truncate px-1 flex items-center gap-0.5">
              <Cpu className="w-2.5 h-2.5" />CPU {estimate.cpuLayers}L
            </span>
          )}
        </div>
      </div>

      {/* Slider */}
      <div className="space-y-1">
        <input
          type="range"
          min={0}
          max={totalLayers}
          value={gpuLayers}
          onChange={e => onGpuLayersChange(Number(e.target.value))}
          disabled={disabled}
          className="w-full h-1.5 accent-[var(--accent)] cursor-pointer disabled:opacity-40"
        />
        <div className="flex items-center justify-between text-[10px] text-[var(--muted)]">
          <span>0 (CPU only)</span>
          <span className="font-mono font-semibold text-[var(--text)]">{gpuLayers} / {totalLayers} GPU layers</span>
          <span>{totalLayers} (Full GPU)</span>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-3 gap-2 text-[11px]">
        <div className="bg-[var(--surface-2)] rounded-lg p-2 space-y-0.5">
          <div className="text-[var(--muted)]">VRAM</div>
          <div className="font-mono font-semibold" style={{ color: vramColor }}>
            {estimate.vramEstGb.toFixed(1)} GB
          </div>
        </div>
        <div className="bg-[var(--surface-2)] rounded-lg p-2 space-y-0.5">
          <div className="text-[var(--muted)]">RAM</div>
          <div className="font-mono font-semibold text-[var(--text)]">
            {estimate.ramEstGb.toFixed(1)} GB
          </div>
        </div>
        <div className="bg-[var(--surface-2)] rounded-lg p-2 space-y-0.5">
          <div className="text-[var(--muted)]">Est. Speed</div>
          <div className="font-mono font-semibold text-[var(--text)]">
            ~{estimate.speedEstTokPerSec} tok/s
          </div>
        </div>
      </div>

      {/* Quick presets */}
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => onGpuLayersChange(0)}
          disabled={disabled}
          className="text-[10px] px-2.5 py-1 rounded-md bg-[var(--surface-2)] hover:bg-[var(--border)] transition-colors disabled:opacity-40"
        >
          CPU Only
        </button>
        <button
          type="button"
          onClick={() => {
            const vramPerL = estimate.vramEstGb / Math.max(1, gpuLayers);
            const autoLayers = vramPerL > 0
              ? Math.min(totalLayers, Math.max(0, Math.floor(hardwareProfile.vramFreeGb / vramPerL)))
              : totalLayers;
            onGpuLayersChange(autoLayers);
          }}
          disabled={disabled}
          className="text-[10px] px-2.5 py-1 rounded-md bg-[var(--accent)]/15 text-[var(--accent)] hover:bg-[var(--accent)]/25 transition-colors disabled:opacity-40"
        >
          ⚡ Best Fit
        </button>
        <button
          type="button"
          onClick={() => onGpuLayersChange(totalLayers)}
          disabled={disabled}
          className="text-[10px] px-2.5 py-1 rounded-md bg-[var(--surface-2)] hover:bg-[var(--border)] transition-colors disabled:opacity-40"
        >
          VRAM Max
        </button>
      </div>
    </div>
  );
};
