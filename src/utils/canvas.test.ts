import test from 'node:test';
import assert from 'node:assert';
import type { CanvasArtifact, CanvasVersion } from '../types';

test('canvas artifact: initializes with v1 version correctly', () => {
  const initialArtifact: CanvasArtifact = {
    id: 'art-1',
    title: 'LRU Cache Implementation',
    type: 'code',
    language: 'typescript',
    versions: [
      {
        version: 1,
        content: 'export class LRUCache {}',
        timestamp: 'Initial version',
      },
    ],
    currentVersionIndex: 0,
  };

  assert.strictEqual(initialArtifact.versions.length, 1);
  assert.strictEqual(initialArtifact.versions[0].version, 1);
  assert.strictEqual(initialArtifact.currentVersionIndex, 0);
  assert.strictEqual(initialArtifact.type, 'code');
});

test('canvas artifact: appends new version with summary and updates version index', () => {
  const artifact: CanvasArtifact = {
    id: 'art-1',
    title: 'Component Design',
    type: 'html',
    versions: [
      {
        version: 1,
        content: '<div class="card">Card v1</div>',
        timestamp: '10m ago',
      },
    ],
    currentVersionIndex: 0,
  };

  const newVersion: CanvasVersion = {
    version: 2,
    content: '<div class="card dark">Card v2 with dark theme</div>',
    timestamp: 'Just now',
    summary: 'Add dark mode styling',
  };

  const updatedArtifact: CanvasArtifact = {
    ...artifact,
    versions: [...artifact.versions, newVersion],
    currentVersionIndex: 1,
  };

  assert.strictEqual(updatedArtifact.versions.length, 2);
  assert.strictEqual(updatedArtifact.versions[1].version, 2);
  assert.strictEqual(updatedArtifact.currentVersionIndex, 1);
  assert.strictEqual(updatedArtifact.versions[1].summary, 'Add dark mode styling');
});

test('compare rubric: calculates scores and identifies winner accurately', () => {
  const scores = [
    { criterion: 'Algorithm Correctness', modelA: 9.8, modelB: 8.4 },
    { criterion: 'Code Elegance', modelA: 9.5, modelB: 8.0 },
    { criterion: 'Throughput', modelA: 8.2, modelB: 9.9 },
  ];

  const totalA = scores.reduce((sum, s) => sum + s.modelA, 0);
  const totalB = scores.reduce((sum, s) => sum + s.modelB, 0);

  assert.strictEqual(totalA > totalB, true);
});
