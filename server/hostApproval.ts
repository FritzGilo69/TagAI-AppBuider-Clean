import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const APPROVAL_TIMEOUT_MS = 120_000;

/**
 * Ask for write approval outside the browser process. The API's session token
 * and request body are not treated as proof of user consent.
 * If no interactive host dialog can be shown, the write fails closed.
 */
export async function confirmAgentWriteOnHost(projectPath: string, relativePath: string): Promise<boolean> {
  const message = [
    'TagAI is requesting permission to modify a project file.',
    '',
    `Project: ${projectPath}`,
    `File: ${relativePath}`,
    '',
    'Allow this one file write?',
  ].join('\n');

  if (process.platform === 'win32') {
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$message = [Environment]::GetEnvironmentVariable("TAGAI_APPROVAL_MESSAGE")',
      '$title = "TagAI file-write approval"',
      '$result = [System.Windows.Forms.MessageBox]::Show($message, $title, [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Warning, [System.Windows.Forms.MessageBoxDefaultButton]::Button2)',
      'if ($result -eq [System.Windows.Forms.DialogResult]::Yes) { exit 0 } else { exit 1 }',
    ].join('; ');
    try {
      await execFileAsync('powershell.exe', ['-NoProfile', '-STA', '-Command', script], {
        timeout: APPROVAL_TIMEOUT_MS,
        windowsHide: false,
        env: { ...process.env, TAGAI_APPROVAL_MESSAGE: message },
        maxBuffer: 16 * 1024,
      });
      return true;
    } catch {
      return false;
    }
  }

  if (process.platform === 'darwin') {
    const appleScriptText = message.split('\\n').map((line) => `"${line.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(' & return & ');
    try {
      await execFileAsync('osascript', ['-e', `display dialog (${appleScriptText}) with title "TagAI file-write approval" buttons {"Cancel", "Allow"} default button "Cancel" with icon caution`], {
        timeout: APPROVAL_TIMEOUT_MS,
        maxBuffer: 16 * 1024,
      });
      return true;
    } catch {
      return false;
    }
  }

  if (process.platform === 'linux') {
    try {
      await execFileAsync('zenity', ['--question', '--title=TagAI file-write approval', `--text=${message}`, '--ok-label=Allow', '--cancel-label=Cancel'], {
        timeout: APPROVAL_TIMEOUT_MS,
        maxBuffer: 16 * 1024,
      });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
