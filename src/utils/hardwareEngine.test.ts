import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateVramGb,
  calcOptimalGpuLayers,
  computeOffloadEstimate,
  findBestFitQuant,
  resolveRouterDecision,
  parseParamBillions,
  thermalThrottleMultiplier,
} from './hardwareEngine.ts';
import { classifyThermal, thermalColor, thermalLabel } from './thermalGuard.ts';
import type { HardwareProfile } from '../types/index.ts';

const mockHardware: HardwareProfile = {
  cpuName: 'AMD Ryzen 7 7840HS',
  cpuCores: 8,
  cpuThreads: 16,
  ramTotalGb: 32,
  ramFreeGb: 22.4,
  gpuName: 'NVIDIA GeForce RTX 5070 Laptop GPU',
  vramTotalGb: 8.0,
  vramFreeGb: 6.8,
  cudaVersion: '12.8',
  rocmVersion: null,
  osName: 'Windows 11',
  detectedAt: Date.now(),
};

test('Hardware Engine: estimates VRAM accurately across quantization levels', () => {
  // 7B parameter model
  const vramQ4 = estimateVramGb(7, 'Q4_K_M');
  assert.ok(vramQ4 > 4.0 && vramQ4 < 5.5, `Expected 7B Q4_K_M to be ~4.9GB, got ${vramQ4}`);

  const vramQ2 = estimateVramGb(7, 'Q2_K');
  assert.ok(vramQ2 < vramQ4, 'Q2_K should require significantly less VRAM than Q4_K_M');

  // 14B parameter model
  const vram14B_Q4 = estimateVramGb(14, 'Q4_K_M');
  assert.ok(vram14B_Q4 > 8.0, `Expected 14B Q4_K_M to exceed 8GB, got ${vram14B_Q4}`);
});

test('Hardware Engine: computes layer offloading without exceeding free VRAM', () => {
  const estimate = computeOffloadEstimate(48, 14, 'Q4_K_M', -1, mockHardware);

  assert.equal(estimate.gpuLayers + estimate.cpuLayers, 48, 'GPU + CPU layers must equal total layers');
  assert.ok(estimate.vramEstGb <= mockHardware.vramFreeGb, 'VRAM estimate must not exceed free VRAM');
  assert.ok(estimate.fits, 'Should fit into combined VRAM + RAM');
  assert.ok(estimate.speedEstTokPerSec > 0, 'Estimated tokens/sec must be positive');
});

test('Hardware Engine: selects best fit quant level for available VRAM', () => {
  // On 6.8 GB free VRAM:
  // 7B fits at Q4_K_M (~4.9 GB)
  const bestFit7B = findBestFitQuant(7, 6.8);
  assert.ok(bestFit7B !== null, '7B should have a fitting quant');

  // On 2.0 GB free VRAM, 7B should downgrade to Q2_K or smaller
  const bestFitConstrained = findBestFitQuant(7, 3.0);
  assert.ok(bestFitConstrained === 'Q2_K' || bestFitConstrained === 'IQ1_M');
});

test('Hardware Engine: auto-router decision branches correctly', () => {
  // Model that fits in GPU VRAM
  const decisionSmall = resolveRouterDecision(3, 28, 'Q4_K_M', mockHardware, 'ask');
  assert.equal(decisionSmall.action, 'load-local');

  // Model that needs layer offload
  const decisionMed = resolveRouterDecision(14, 48, 'Q4_K_M', mockHardware, 'ask');
  assert.equal(decisionMed.action, 'offload');

  // Huge model exceeding both VRAM and RAM
  const constrainedHw: HardwareProfile = {
    ...mockHardware,
    vramFreeGb: 1.0,
    ramFreeGb: 2.0,
  };
  const decisionHuge = resolveRouterDecision(70, 80, 'Q4_K_M', constrainedHw, 'auto');
  assert.equal(decisionHuge.action, 'cloud-auto');
});

test('Hardware Engine: parses param sizes cleanly', () => {
  assert.equal(parseParamBillions('7B'), 7);
  assert.equal(parseParamBillions('14.8B'), 14.8);
  assert.equal(parseParamBillions('70.6B'), 70.6);
  assert.equal(parseParamBillions('3.2B'), 3.2);
});

test('Thermal Guard: classifies thermal states and actions', () => {
  const cool = classifyThermal(60, 80);
  assert.equal(cool.state, 'cool');
  assert.equal(cool.throttling, false);
  assert.equal(cool.recommendedAction, 'none');

  const hot = classifyThermal(85, 80);
  assert.equal(hot.state, 'hot');
  assert.equal(hot.throttling, true);
  assert.equal(hot.recommendedAction, 'reduce-layers');

  const critical = classifyThermal(95, 80);
  assert.equal(critical.state, 'critical');
  assert.equal(critical.throttling, true);

  assert.equal(thermalLabel(cool.state), 'Cool');
  assert.equal(thermalColor(critical.state), 'var(--danger)');
});


test('Hardware Engine: offload fit requires both VRAM and RAM to be sufficient', () => {
  const constrained: HardwareProfile = { ...mockHardware, vramFreeGb: 1, ramFreeGb: 2 };
  const estimate = computeOffloadEstimate(80, 70, 'Q4_K_M', -1, constrained);
  assert.equal(estimate.fits, false, 'A low-RAM system must not be marked as fitting');
  assert.ok(estimate.ramEstGb > constrained.ramFreeGb);
  assert.equal(resolveRouterDecision(70, 80, 'Q4_K_M', constrained, 'never').action, 'blocked');
});

test('Hardware Engine: CPU-only inference is allowed when the complete model fits in RAM', () => {
  const cpuOnly: HardwareProfile = { ...mockHardware, vramFreeGb: 0, ramFreeGb: 12 };
  const estimate = computeOffloadEstimate(28, 3, 'Q4_K_M', -1, cpuOnly);
  assert.equal(estimate.gpuLayers, 0);
  assert.equal(estimate.fits, true);
  assert.equal(resolveRouterDecision(3, 28, 'Q4_K_M', cpuOnly, 'never').action, 'offload');
});

test('Hardware Engine: rejects invalid layer and memory inputs', () => {
  assert.throws(() => computeOffloadEstimate(0, 3, 'Q4_K_M', -1, mockHardware), /layers/i);
  assert.throws(() => computeOffloadEstimate(28, 3, 'Q4_K_M', -2, mockHardware), /GPU layer target/i);
  assert.throws(() => estimateVramGb(0, 'Q4_K_M'), /parameter count/i);
});


test('Hardware Engine: KV cache estimate scales with context length and model architecture', () => {
  const architecture = { totalLayers: 28, embeddingLength: 3072, attentionHeads: 24, kvHeads: 8 };
  const shortContext = estimateVramGb(3, 'Q4_K_M', { ...architecture, contextTokens: 4096 });
  const longContext = estimateVramGb(3, 'Q4_K_M', { ...architecture, contextTokens: 8192 });
  assert.ok(longContext > shortContext, 'Doubling context must increase the KV-cache estimate');
  assert.ok(longContext - shortContext > 0.4);
});


test('Hardware Engine: context-only fallback estimate also scales for unknown architectures', () => {
  const shortContext = estimateVramGb(3, 'Q4_K_M', { contextTokens: 4096 });
  const longContext = estimateVramGb(3, 'Q4_K_M', { contextTokens: 16384 });
  assert.ok(longContext > shortContext + 0.7);
});
