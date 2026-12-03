import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSourceValidationBatch } from './sourceValidationBatch.ts';

test('source validation accepts a complete set of distinct relative files', () => {
  const result = validateSourceValidationBatch([
    { filename: 'src/App.tsx', code: 'export default function App() {}' },
    { filename: 'src/styles.css', code: 'body { margin: 0; }' },
  ]);
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.candidates.map((file) => file.filename), ['src/App.tsx', 'src/styles.css']);
});

test('source validation rejects empty or oversized batches', () => {
  assert.equal(validateSourceValidationBatch([]).ok, false);
  assert.equal(validateSourceValidationBatch(Array.from({ length: 1001 }, (_, i) => ({ filename: `f${i}.ts`, code: '' }))).ok, false);
});

test('source validation rejects malformed entries instead of silently skipping them', () => {
  for (const files of [[null], [{}], [{ filename: 'src/a.ts' }], [{ filename: ' ', code: '' }]]) {
    const result = validateSourceValidationBatch(files);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /files\[0\]/);
  }
});

test('source validation rejects POSIX and Windows absolute or traversal paths', () => {
  for (const filename of ['/tmp/App.tsx', 'C:\\temp\\App.tsx', '../App.tsx', 'src/../../App.tsx', 'src//App.tsx', './App.tsx']) {
    assert.equal(validateSourceValidationBatch([{ filename, code: '' }]).ok, false, filename);
  }
});

test('source validation rejects case-insensitive duplicate paths', () => {
  const result = validateSourceValidationBatch([
    { filename: 'src/App.tsx', code: 'a' },
    { filename: 'SRC\\app.TSX', code: 'b' },
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Duplicate source path/);
});
