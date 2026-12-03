/**
 * thermalGuard.ts
 * Thermal monitoring and auto-throttle logic for the Hardware Optimizer.
 */

export type ThermalState = 'cool' | 'warm' | 'hot' | 'critical';

export interface ThermalStatus {
  tempC: number | null;
  state: ThermalState;
  throttling: boolean;
  recommendedAction: 'none' | 'reduce-layers' | 'reduce-batch' | 'pause';
}

export function classifyThermal(tempC: number | null, threshold = 80): ThermalStatus {
  if (tempC === null) {
    return { tempC: null, state: 'cool', throttling: false, recommendedAction: 'none' };
  }
  if (tempC < 70) return { tempC, state: 'cool', throttling: false, recommendedAction: 'none' };
  if (tempC < threshold) return { tempC, state: 'warm', throttling: false, recommendedAction: 'none' };
  if (tempC < threshold + 10) return { tempC, state: 'hot', throttling: true, recommendedAction: 'reduce-layers' };
  if (tempC < threshold + 20) return { tempC, state: 'critical', throttling: true, recommendedAction: 'reduce-batch' };
  return { tempC, state: 'critical', throttling: true, recommendedAction: 'pause' };
}

export function thermalColor(state: ThermalState): string {
  switch (state) {
    case 'cool': return 'var(--success)';
    case 'warm': return 'var(--warning)';
    case 'hot': return '#f97316';
    case 'critical': return 'var(--danger)';
  }
}

export function thermalLabel(state: ThermalState): string {
  switch (state) {
    case 'cool': return 'Cool';
    case 'warm': return 'Warm';
    case 'hot': return 'Hot — Throttling';
    case 'critical': return 'Critical!';
  }
}
