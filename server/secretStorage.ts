import { execFileSync } from 'child_process';

const DPAPI_PREFIX = 'TAGAI-DPAPI-V1:';
const SECRET_SERVICE_PREFIX = 'TAGAI-SECRET-SERVICE-V1:';
const SECRET_SERVICE_ATTRIBUTES = ['application', 'tagai', 'purpose', 'managed-provider-credentials'];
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

function hasSecretTool(): boolean {
  if (process.platform !== 'linux') return false;
  try {
    execFileSync('which', ['secret-tool'], { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch { return false; }
}

/**
 * Windows credentials use per-user DPAPI. Linux uses Secret Service through
 * secret-tool when installed and available; if the binary is absent, the
 * existing user-only file-permission fallback is retained for compatibility.
 * If Secret Service exists but cannot store/read a secret, persistence fails
 * closed rather than silently writing plaintext.
 */
export function encodeSecretStoreJson(json: string, storeId = 'provider-keys'): string {
  if (process.platform === 'win32') {
    const encrypted = runDpapi(Buffer.from(json, 'utf8').toString('base64'), 'protect');
    return DPAPI_PREFIX + encrypted;
  }
  if (process.platform === 'linux' && hasSecretTool()) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(storeId)) throw new Error('Invalid Secret Service store identifier.');
    execFileSync('secret-tool', ['store', '--label=TagAI managed provider credentials', ...SECRET_SERVICE_ATTRIBUTES, 'store', storeId], {
      input: json, encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 16 * 1024 * 1024,
    });
    return SECRET_SERVICE_PREFIX + storeId;
  }
  return json;
}

export function decodeSecretStoreJson(serialized: string, storeId = 'provider-keys'): string {
  if (serialized.startsWith(DPAPI_PREFIX)) {
    if (process.platform !== 'win32') throw new Error('This credential store is protected for a different operating system account.');
    const decrypted = runDpapi(serialized.slice(DPAPI_PREFIX.length), 'unprotect');
    return Buffer.from(decrypted, 'base64').toString('utf8');
  }
  if (serialized.startsWith(SECRET_SERVICE_PREFIX)) {
    if (process.platform !== 'linux' || !hasSecretTool()) throw new Error('This credential store requires the Linux Secret Service keyring.');
    const storedId = serialized.slice(SECRET_SERVICE_PREFIX.length);
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(storedId) || storedId !== storeId) throw new Error('Credential store identifier does not match the requested keyring item.');
    return execFileSync('secret-tool', ['lookup', ...SECRET_SERVICE_ATTRIBUTES, 'store', storedId], {
      encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 16 * 1024 * 1024,
    });
  }
  return serialized;
}

export function isSecretStoreEncrypted(serialized: string): boolean {
  return serialized.startsWith(DPAPI_PREFIX) || serialized.startsWith(SECRET_SERVICE_PREFIX);
}

export function shouldProtectSecretStore(serialized: string): boolean {
  if (isSecretStoreEncrypted(serialized)) return false;
  if (process.platform === 'win32') return true;
  return process.platform === 'linux' && hasSecretTool();
}
