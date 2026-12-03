import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMemoryMath } from './memory.ts';

test('memory math adds up exactly: weights + kvCache + runtimeOverhead = total', () => {
  const breakdown = calculateMemoryMath(1.92, 0.45, 0.35, 8.0);
  assert.equal(breakdown.weightsGb, 1.92);
  assert.equal(breakdown.kvCacheGb, 0.45);
  assert.equal(breakdown.runtimeOverheadGb, 0.35);
  assert.equal(breakdown.totalGb, 2.72);
  assert.equal(breakdown.status, 'Fits GPU');
});

test('categorizes model as Offload when exceeding 95% of 8 GB VRAM but under 160%', () => {
  const breakdown = calculateMemoryMath(7.5, 1.5, 0.5, 8.0);
  assert.equal(breakdown.totalGb, 9.5);
  assert.equal(breakdown.status, 'Offload');
});

test('categorizes model as Too large when exceeding 160% of VRAM', () => {
  const breakdown = calculateMemoryMath(38.0, 4.0, 1.0, 8.0);
  assert.equal(breakdown.totalGb, 43.0);
  assert.equal(breakdown.status, 'Too large');
});

test('categorizes cloud models properly with Cloud status', () => {
  const breakdown = calculateMemoryMath(0, 0, 0, 8.0, true);
  assert.equal(breakdown.status, 'Cloud');
});
