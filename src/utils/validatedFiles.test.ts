import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyValidatedProjectFiles } from './validatedFiles.ts';

test('applies server-guarded code to the matching candidate files', () => {
  const candidates = [
    { filename: 'src/App.tsx', code: 'raw app', language: 'typescript' },
    { filename: 'src/main.tsx', code: 'raw main', language: 'typescript' },
  ];
  const result = applyValidatedProjectFiles(candidates, [
    { filename: 'src/main.tsx', code: 'guarded main' },
    { filename: 'src/App.tsx', code: 'guarded app' },
  ]);
  assert.deepEqual(result, [
    { filename: 'src/App.tsx', code: 'guarded app', language: 'typescript' },
    { filename: 'src/main.tsx', code: 'guarded main', language: 'typescript' },
  ]);
});

test('matches Windows separators and case without changing candidate paths', () => {
  const result = applyValidatedProjectFiles(
    [{ filename: 'src/App.tsx', code: 'raw' }],
    [{ filename: 'SRC\\APP.TSX', code: 'validated' }],
  );
  assert.equal(result?.[0].filename, 'src/App.tsx');
  assert.equal(result?.[0].code, 'validated');
});

test('rejects missing, duplicate, malformed, and unexpected validator output', () => {
  const candidates = [{ filename: 'src/App.tsx', code: 'raw' }];
  assert.equal(applyValidatedProjectFiles(candidates, []), null);
  assert.equal(applyValidatedProjectFiles(candidates, [{ filename: 'src/App.tsx', code: 'a' }, { filename: 'src/app.tsx', code: 'b' }]), null);
  assert.equal(applyValidatedProjectFiles(candidates, [{ filename: 'src/App.tsx' }]), null);
  assert.equal(applyValidatedProjectFiles(candidates, [{ filename: 'src/Other.tsx', code: 'other' }]), null);
  assert.equal(applyValidatedProjectFiles(candidates, null), null);
});
