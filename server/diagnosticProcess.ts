import { execFile } from 'node:child_process';

export interface DiagnosticProcessOptions {
  cwd: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxOutputChars?: number;
}

/** Run an explicitly opted-in project diagnostic with bounded time/output and disconnect cancellation. */
export function runDiagnosticProcess(
  executable: string,
  args: string[],
  options: DiagnosticProcessOptions,
): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (_error: Error | null, stdout?: string | Buffer, stderr?: string | Buffer) => {
      if (settled) return;
      settled = true;
      const maxChars = Math.max(256, Math.min(20_000, options.maxOutputChars ?? 3_000));
      const output = [stdout, stderr]
        .filter(Boolean)
        .map((value) => String(value))
        .join('\n')
        .slice(0, maxChars);
      resolve(output || (options.signal?.aborted ? '(process stopped after client disconnect)' : '(no output — process exited silently)'));
    };

    try {
      execFile(executable, args, {
        cwd: options.cwd,
        timeout: Math.max(1_000, Math.min(60_000, options.timeoutMs ?? 15_000)),
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        ...(options.signal ? { signal: options.signal } : {}),
      }, finish);
    } catch (error) {
      finish(error as Error);
    }
  });
}
