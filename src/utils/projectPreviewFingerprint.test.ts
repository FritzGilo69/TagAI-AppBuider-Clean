import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProjectPreviewFingerprint } from './projectPreviewFingerprint';

test('preview fingerprint changes when an existing file content changes', () => {
  const before = [{ path: 'src/App.tsx', content: 'export default function App(){return <main>A</main>}' }];
  const after = [{ path: 'src/App.tsx', content: 'export default function App(){return <main>B</main>}' }];
  assert.notEqual(createProjectPreviewFingerprint(before), createProjectPreviewFingerprint(after));
});

test('preview fingerprint is stable when file ordering changes', () => {
  const first = [
    { path: 'src/App.tsx', content: 'app' },
    { path: 'src/main.tsx', content: 'main' },
  ];
  assert.equal(
    createProjectPreviewFingerprint(first),
    createProjectPreviewFingerprint([...first].reverse()),
  );
});

test('preview fingerprint includes nested files and ignores directory placeholders', () => {
  const nested = [{ path: 'src', isDir: true, children: [{ name: 'App.tsx', content: 'app' }] }];
  const flat = [{ path: 'src/App.tsx', content: 'app' }];
  assert.equal(createProjectPreviewFingerprint(nested), createProjectPreviewFingerprint(flat));
  assert.notEqual(
    createProjectPreviewFingerprint(nested),
    createProjectPreviewFingerprint([{ path: 'src/App.tsx', content: 'changed' }]),
  );
});

test('preview fingerprint detects file additions and removals', () => {
  const one = [{ path: 'index.html', content: '<main>one</main>' }];
  const two = [...one, { path: 'src/App.tsx', content: 'app' }];
  assert.notEqual(createProjectPreviewFingerprint(one), createProjectPreviewFingerprint(two));
  assert.notEqual(createProjectPreviewFingerprint(two), createProjectPreviewFingerprint(one));
});
