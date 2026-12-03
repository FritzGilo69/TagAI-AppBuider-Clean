import test from 'node:test';
import assert from 'node:assert/strict';
import { runDiagnosticProcess } from './diagnosticProcess.ts';

test('diagnostic process is terminated when the browser request aborts', async () => {
  const controller = new AbortController();
  const startedAt = Date.now();
  const result = runDiagnosticProcess(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    { cwd: process.cwd(), timeoutMs: 10_000, signal: controller.signal },
  );
  await new Promise((resolve) => setTimeout(resolve, 60));
  controller.abort(new Error('browser disconnected'));
  const output = await result;
  assert.equal(controller.signal.aborted, true);
  assert.match(output, /process stopped after client disconnect/);
  assert.ok(Date.now() - startedAt < 2_000, 'the child process should terminate promptly after abort');
});

test('diagnostic process bounds captured output', async () => {
  const output = await runDiagnosticProcess(
    process.execPath,
    ['-e', 'process.stdout.write("x".repeat(10000))'],
    { cwd: process.cwd(), timeoutMs: 5_000, maxOutputChars: 512 },
  );
  assert.equal(output.length, 512);
});
