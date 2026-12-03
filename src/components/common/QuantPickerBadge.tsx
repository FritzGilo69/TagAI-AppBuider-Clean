import React from 'react';
import { QuantLevel } from '../../types';
import { VRAM_GB_PER_BILLION, QUANT_QUALITY_SCORE } from '../../utils/hardwareEngine';

interface Props {
  paramBillions: number;
  selected: QuantLevel;
  onChange: (q: QuantLevel) => void;
  availableVramGb?: number;
  supportedQuants?: QuantLevel[];
  compact?: boolean;
}

const ALL_QUANTS: QuantLevel[] = ['F16', 'Q8_0', 'Q6_K', 'Q5_K_M', 'Q4_K_M', 'Q4_K_S', 'Q3_K_M', 'Q2_K', 'IQ1_M'];

export const QuantPickerBadge: React.FC<Props> = ({
  paramBillions,
  selected,
  onChange,
  availableVramGb,
  supportedQuants,
  compact = false,
}) => {
  const quants = supportedQuants || ALL_QUANTS;

  return (
    <div className={`flex flex-wrap gap-1 ${compact ? '' : 'mt-1'}`}>
      {quants.map((q) => {
        const vramNeeded = Math.round((paramBillions * VRAM_GB_PER_BILLION[q] + 0.5) * 10) / 10;
        const fits = availableVramGb === undefined || vramNeeded <= availableVramGb;
        const quality = QUANT_QUALITY_SCORE[q];
        const isSelected = selected === q;

        return (
          <button
            key={q}
            type="button"
            onClick={() => onChange(q)}
            title={`${q}: ~${vramNeeded} GB VRAM · Quality ${quality}%${!fits ? ' ⚠ exceeds free VRAM' : ''}`}
            className={[
              'px-2 py-0.5 rounded text-[10px] font-mono font-medium border transition-all',
              isSelected
                ? 'bg-[var(--accent)] border-[var(--accent)] text-white shadow-sm'
                : fits
                  ? 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--accent)]/40'
                  : 'bg-orange-500/10 border-orange-500/30 text-orange-400 hover:border-orange-400',
            ].join(' ')}
          >
            {q}
            {!compact && (
              <span className="ml-1 opacity-60">{vramNeeded}G</span>
            )}
            {!fits && !isSelected && (
              <span className="ml-0.5 text-orange-400">⚠</span>
            )}
          </button>
        );
      })}
    </div>
  );
};
