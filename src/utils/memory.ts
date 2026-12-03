import type { GpuFitStatus, MemoryMathBreakdown } from '../types';

/**
 * Calculates the exact memory requirements for an LLM on the target hardware.
 * Target: Windows 11 RTX 5070 Laptop GPU (8 GB VRAM).
 * Weights + KV Cache + Runtime Overhead = Total.
 */
export function calculateMemoryMath(
  weightsGb: number,
  kvCacheGb: number,
  runtimeOverheadGb: number,
  availableVramGb = 8.0,
  isCloud = false
): MemoryMathBreakdown {
  if (isCloud) {
    return {
      weightsGb: 0,
      kvCacheGb: 0,
      runtimeOverheadGb: 0,
      totalGb: 0,
      availableVramGb,
      status: 'Cloud',
    };
  }

  // Exact math rounding to 2 decimal places to ensure numbers always add up cleanly
  const w = Math.round(weightsGb * 100) / 100;
  const kv = Math.round(kvCacheGb * 100) / 100;
  const ro = Math.round(runtimeOverheadGb * 100) / 100;
  const total = Math.round((w + kv + ro) * 100) / 100;

  let status: GpuFitStatus = 'Fits GPU';
  if (total <= availableVramGb * 0.95) {
    status = 'Fits GPU';
  } else if (total <= availableVramGb * 1.6) {
    status = 'Offload';
  } else {
    status = 'Too large';
  }

  return {
    weightsGb: w,
    kvCacheGb: kv,
    runtimeOverheadGb: ro,
    totalGb: total,
    availableVramGb,
    status,
  };
}

export function getStatusColor(status: GpuFitStatus): string {
  switch (status) {
    case 'Fits GPU':
      return 'var(--success)';
    case 'Offload':
      return 'var(--warning)';
    case 'Too large':
      return 'var(--danger)';
    case 'Cloud':
      return 'var(--info)';
  }
}
