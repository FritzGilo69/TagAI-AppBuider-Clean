/**
 * hardwareEngine.ts
 * Core logic for the TagAI Hardware Optimizer.
 * Handles: memory fit calculations, layer offload planning,
 * quantization estimates, and smart auto-routing decisions.
 */

import type {
  HardwareProfile,
  HwOffloadEstimate,
  QuantLevel,
  MemoryProfile,
  CloudFallbackMode,
} from '../types/index.ts';

// ── Default built-in memory profiles ─────────────────────────────────────────

export const DEFAULT_MEMORY_PROFILES: MemoryProfile[] = [
  {
    id: 'low-power',
    label: '🔋 Low-Power',
    quantLevel: 'Q2_K',
    gpuLayersOverride: 0,
    contextTokens: 2048,
    chunking: true,
    flashAttention: false,
    thermalTarget: 'quiet',
    cloudFallback: 'ask',
  },
  {
    id: 'balanced',
    label: '⚖️ Balanced',
    quantLevel: 'Q4_K_M',
    gpuLayersOverride: -1, // auto
    contextTokens: 8192,
    chunking: false,
    flashAttention: true,
    thermalTarget: 'balanced',
    cloudFallback: 'ask',
  },
  {
    id: 'max-performance',
    label: '🚀 Max Performance',
    quantLevel: 'Q6_K',
    gpuLayersOverride: -1,
    contextTokens: 32768,
    chunking: false,
    flashAttention: true,
    thermalTarget: 'performance',
    cloudFallback: 'never',
  },
  {
    id: 'cloud-only',
    label: '☁️ Cloud Only',
    quantLevel: 'Q4_K_M',
    gpuLayersOverride: 0,
    contextTokens: 8192,
    chunking: false,
    flashAttention: false,
    thermalTarget: 'balanced',
    cloudFallback: 'auto',
  },
];

// ── VRAM cost per quant level (GB per billion parameters) ─────────────────────
// These are empirical estimates based on llama.cpp / Ollama measurements.
export const VRAM_GB_PER_BILLION: Record<QuantLevel, number> = {
  F32: 4.0,
  F16: 2.0,
  BF16: 2.0,
  Q8_0: 1.1,
  Q6_K: 0.82,
  Q5_K_M: 0.72,
  Q4_K_M: 0.63,
  Q4_K_S: 0.60,
  Q3_K_M: 0.48,
  Q2_K: 0.35,
  IQ1_M: 0.22,
};

// ── Quality score per quant (relative to F16 = 100) ──────────────────────────
export const QUANT_QUALITY_SCORE: Record<QuantLevel, number> = {
  F32: 100,
  F16: 100,
  BF16: 100,
  Q8_0: 99,
  Q6_K: 97,
  Q5_K_M: 95,
  Q4_K_M: 92,
  Q4_K_S: 90,
  Q3_K_M: 85,
  Q2_K: 76,
  IQ1_M: 60,
};

export interface ModelMemoryOptions {
  contextTokens?: number;
  totalLayers?: number;
  embeddingLength?: number;
  attentionHeads?: number;
  kvHeads?: number;
  kvCacheBytesPerValue?: 1 | 2;
  runtimeOverheadGb?: number;
}

/**
 * Estimate model weights + runtime + (when architecture metadata is available)
 * context-dependent KV cache. Parameter count is in billions.
 */
export function estimateVramGb(paramBillions: number, quant: QuantLevel, memory: ModelMemoryOptions = {}): number {
  if (!Number.isFinite(paramBillions) || paramBillions <= 0) throw new RangeError('Model parameter count must be a positive finite number.');
  const cost = VRAM_GB_PER_BILLION[quant];
  if (!Number.isFinite(cost)) throw new RangeError(`Unsupported quantization level: ${String(quant)}`);
  const { contextTokens, totalLayers, embeddingLength, attentionHeads, kvHeads } = memory;
  let kvCacheGb = 0;
  const hasKvMetadata = [contextTokens, totalLayers, embeddingLength, attentionHeads, kvHeads]
    .every((value) => Number.isFinite(value) && Number(value) > 0);
  if (hasKvMetadata) {
    if (Number(embeddingLength) % Number(attentionHeads) !== 0) {
      throw new RangeError('Embedding length must be divisible by attention head count.');
    }
    const headDim = Number(embeddingLength) / Number(attentionHeads);
    const bytesPerValue = memory.kvCacheBytesPerValue ?? 2;
    const kvBytes = 2 * Number(totalLayers) * Number(contextTokens) * Number(kvHeads) * headDim * bytesPerValue;
    kvCacheGb = kvBytes / (1024 ** 3);
  } else if (Number.isFinite(contextTokens) && Number(contextTokens) > 0) {
    // When Ollama does not expose architecture metadata, reserve a conservative
    // context-scaled KV allowance rather than treating a 16k context like 4k.
    kvCacheGb = 0.25 * (Number(contextTokens) / 4096) * Math.sqrt(paramBillions / 3);
  }
  const runtimeOverhead = memory.runtimeOverheadGb ?? 0.5;
  if (!Number.isFinite(runtimeOverhead) || runtimeOverhead < 0) throw new RangeError('Runtime overhead must be a non-negative finite number.');
  return Math.round((paramBillions * cost + kvCacheGb + runtimeOverhead) * 100) / 100;
}

/**
 * Given free VRAM and model total layers, calculate optimal GPU layer count.
 * Returns the number of layers that fit without exceeding freeVramGb.
 */
export function calcOptimalGpuLayers(
  totalLayers: number,
  paramBillions: number,
  quant: QuantLevel,
  freeVramGb: number,
  memory: ModelMemoryOptions = {},
): number {
  if (!Number.isInteger(totalLayers) || totalLayers <= 0) throw new RangeError('Total model layers must be a positive integer.');
  if (!Number.isFinite(freeVramGb) || freeVramGb < 0) throw new RangeError('Free VRAM must be a non-negative finite number.');
  const totalVram = estimateVramGb(paramBillions, quant, memory);
  const vramPerLayer = totalVram / totalLayers;
  const maxLayers = Math.floor(freeVramGb / vramPerLayer);
  return Math.max(0, Math.min(maxLayers, totalLayers));
}

/**
 * Compute full offload estimate for a given model and hardware config.
 */
export function computeOffloadEstimate(
  totalLayers: number,
  paramBillions: number,
  quant: QuantLevel,
  gpuLayersTarget: number, // -1 = auto (all that fit)
  hw: HardwareProfile,
  memory: ModelMemoryOptions = {},
): HwOffloadEstimate {
  if (!Number.isInteger(totalLayers) || totalLayers <= 0) throw new RangeError('Total model layers must be a positive integer.');
  if (!Number.isFinite(hw.vramFreeGb) || hw.vramFreeGb < 0 || !Number.isFinite(hw.ramFreeGb) || hw.ramFreeGb < 0) {
    throw new RangeError('Available VRAM and RAM must be non-negative finite numbers.');
  }
  if (!Number.isInteger(gpuLayersTarget) || gpuLayersTarget < -1) throw new RangeError('GPU layer target must be -1 (auto) or a non-negative integer.');
  const totalVram = estimateVramGb(paramBillions, quant, memory);
  const vramPerLayer = totalVram / totalLayers;

  const autoGpuLayers = calcOptimalGpuLayers(totalLayers, paramBillions, quant, hw.vramFreeGb, memory);
  const gpuLayers = gpuLayersTarget === -1 ? autoGpuLayers : Math.min(gpuLayersTarget, totalLayers);
  const cpuLayers = totalLayers - gpuLayers;

  const vramEstGb = Math.round(gpuLayers * vramPerLayer * 100) / 100;
  const ramEstGb = Math.round(cpuLayers * vramPerLayer * 100) / 100;

  // Speed heuristic: full GPU = baseline, each CPU layer costs ~15% speed penalty per 10% CPU fraction
  const gpuFraction = gpuLayers / totalLayers;
  const baseSpeedTokPerSec = 40; // rough average for a 7B model full-GPU
  const speedEstTokPerSec = Math.round(baseSpeedTokPerSec * (gpuFraction * 0.85 + 0.15));

  return {
    gpuLayers,
    cpuLayers,
    vramEstGb,
    ramEstGb,
    speedEstTokPerSec,
    fits: vramEstGb <= hw.vramFreeGb && ramEstGb <= hw.ramFreeGb,
  };
}

/**
 * Find the best-fitting quant level for a model given available VRAM.
 * Returns the highest quality quant that fits in the supplied VRAM budget, or null if none fit.
 */
export function findBestFitQuant(
  paramBillions: number,
  freeVramGb: number,
  preferred: QuantLevel = 'Q4_K_M',
): QuantLevel | null {
  const ordered: QuantLevel[] = [
    'F16', 'Q8_0', 'Q6_K', 'Q5_K_M', 'Q4_K_M', 'Q4_K_S', 'Q3_K_M', 'Q2_K', 'IQ1_M',
  ];
  // Try preferred first, then step down
  const startIdx = ordered.indexOf(preferred);
  const candidates = startIdx >= 0
    ? [...ordered.slice(startIdx), ...ordered.slice(0, startIdx)]
    : ordered;

  for (const quant of candidates) {
    if (estimateVramGb(paramBillions, quant) <= freeVramGb) {
      return quant;
    }
  }
  return null; // Even IQ1_M doesn't fit — needs CPU offload
}

/**
 * Smart auto-router decision. Returns recommended action.
 */
export type RouterDecision =
  | { action: 'load-local'; quant: QuantLevel; gpuLayers: number }
  | { action: 'offload'; quant: QuantLevel; gpuLayers: number; cpuLayers: number }
  | { action: 'cloud-auto' }
  | { action: 'cloud-ask'; reason: string }
  | { action: 'blocked'; reason: string };

export function resolveRouterDecision(
  paramBillions: number,
  totalLayers: number,
  quant: QuantLevel,
  hw: HardwareProfile,
  cloudFallback: CloudFallbackMode,
  memory: ModelMemoryOptions = {},
): RouterDecision {
  if (!Number.isInteger(totalLayers) || totalLayers <= 0) throw new RangeError('Total model layers must be a positive integer.');
  if (!Number.isFinite(hw.vramFreeGb) || hw.vramFreeGb < 0 || !Number.isFinite(hw.ramFreeGb) || hw.ramFreeGb < 0) {
    throw new RangeError('Available VRAM and RAM must be non-negative finite numbers.');
  }
  const vramNeeded = estimateVramGb(paramBillions, quant, memory);

  // Case 1: Fits fully in VRAM
  if (vramNeeded <= hw.vramFreeGb) {
    return { action: 'load-local', quant, gpuLayers: totalLayers };
  }

  // Case 2: Partial offload is possible
  const gpuLayers = calcOptimalGpuLayers(totalLayers, paramBillions, quant, hw.vramFreeGb, memory);
  const cpuLayers = totalLayers - gpuLayers;
  const ramNeeded = estimateVramGb(paramBillions, quant, memory) * (cpuLayers / totalLayers);
  if (ramNeeded <= hw.ramFreeGb) {
    return { action: 'offload', quant, gpuLayers, cpuLayers };
  }

  // Case 3: Too large even for offload → cloud fallback
  const reason = `Model requires ~${vramNeeded.toFixed(1)} GB VRAM (only ${hw.vramFreeGb.toFixed(1)} GB free)`;
  if (cloudFallback === 'auto') return { action: 'cloud-auto' };
  if (cloudFallback === 'ask') return { action: 'cloud-ask', reason };
  return { action: 'blocked', reason };
}

/**
 * Parse a paramSize string like "7B", "14.8B", "70.6B" → number in billions.
 */
export function parseParamBillions(paramSize: string): number {
  const match = /^([\d.]+)\s*B/i.exec(paramSize.trim());
  return match ? parseFloat(match[1]) : 7;
}

/**
 * Estimate speed penalty for thermal throttle at different levels.
 */
export function thermalThrottleMultiplier(tempC: number, threshold: number): number {
  if (tempC < threshold) return 1.0;
  if (tempC < threshold + 10) return 0.75;
  if (tempC < threshold + 20) return 0.5;
  return 0.25;
}
