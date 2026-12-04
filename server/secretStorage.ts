import { execFileSync } from 'child_process';

const DPAPI_PREFIX = 'TAGAI-DPAPI-V1:';
const DPAPI_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$raw = [Console]::In.ReadToEnd()',
  '$bytes = [Convert]::FromBase64String($raw)',
  '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
  'if ($env:TAGAI_DPAPI_MODE -eq "protect") { $result = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope) } else { $result = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope) }',
  '[Console]::Out.Write([Convert]::ToBase64String($result))',
].join('; ');

function runDpapi(inputBase64: string, mode: 'protect' | 'unprotect'): string {
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', DPAPI_SCRIPT], {
    input: inputBase64,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, TAGAI_DPAPI_MODE: mode },
  });
  const result = String(output).trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(result)) throw new Error('Windows credential protection returned an invalid payload.');
  return result;
}

/**
 * Windows uses CurrentUser DPAPI, so another Windows account cannot decrypt
 * TagAI's managed provider credentials. Other platforms retain JSON behind
 * restrictive user-only file permissions until a native keychain adapter is
 * available.
 */
export function encodeSecretStoreJson(json: string): string {
  if (process.platform !== 'win32') return json;
  const encrypted = runDpapi(Buffer.from(json, 'utf8').toString('base64'), 'protect');
  return DPAPI_PREFIX + encrypted;
}

export function decodeSecretStoreJson(serialized: string): string {
  if (!serialized.startsWith(DPAPI_PREFIX)) return serialized;
  if (process.platform !== 'win32') throw new Error('This credential store is protected for a different operating system account.');
  const decrypted = runDpapi(serialized.slice(DPAPI_PREFIX.length), 'unprotect');
  return Buffer.from(decrypted, 'base64').toString('utf8');
}

export function isSecretStoreEncrypted(serialized: string): boolean {
  return serialized.startsWith(DPAPI_PREFIX);
}
