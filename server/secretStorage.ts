import { execFileSync } from 'child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { fileURLToPath } from 'url';

const DPAPI_PREFIX = 'TAGAI-DPAPI-V1:';
const SECRET_SERVICE_PREFIX = 'TAGAI-SECRET-SERVICE-V1:';
const MAC_KEYCHAIN_PREFIX = 'TAGAI-MAC-KEYCHAIN-V1:';
const SECRET_SERVICE_ATTRIBUTES = ['application', 'tagai', 'purpose', 'credential-encryption-key'];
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
function getMacSecretKey(storeId: string): Buffer {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(storeId)) throw new Error('Invalid macOS Keychain store identifier.');
  const helper = fileURLToPath(new URL('./keychain-secret.swift', import.meta.url));
  const args = [helper, 'TagAI Managed Credential Encryption', storeId];
  const run = (operation: 'lookup' | 'store', input?: Buffer): Buffer => execFileSync('swift', [...args, operation], {
    input, encoding: 'buffer', windowsHide: true, timeout: 30_000, maxBuffer: 4096,
  });
  try {
    const key = run('lookup');
    if (key.length !== 32) throw new Error('macOS Keychain credential encryption key has an invalid length.');
    return key;
  } catch (error: any) {
    if (error?.status !== 2) throw error;
    const key = randomBytes(32);
    try {
      run('store', key);
      return key;
    } catch (storeError: any) {
      if (storeError?.status === 3) {
        const existing = run('lookup');
        if (existing.length === 32) return existing;
      }
      throw storeError;
    }
  }
}

function getLinuxSecretKey(storeId: string): Buffer {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(storeId)) throw new Error('Invalid Secret Service store identifier.');
  if (!hasSecretTool()) throw new Error('Linux Secret Service is unavailable.');
  const attributes = [...SECRET_SERVICE_ATTRIBUTES, 'store', storeId];
  try {
    const encoded = execFileSync('secret-tool', ['lookup', ...attributes], {
      encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 4096,
    }).trim();
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32) throw new Error('Linux credential encryption key has an invalid length.');
    return key;
  } catch (error: any) {
    if (error?.message?.includes('invalid length')) throw error;
    const key = randomBytes(32);
    execFileSync('secret-tool', ['store', '--label=TagAI credential encryption key', ...attributes], {
      input: key.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 4096,
    });
    return key;
  }
}

/**
 * Windows credentials use per-user DPAPI. Linux uses a random AES-256-GCM
 * data-encryption key stored in the user's Secret Service keyring. If the
 * secret-tool binary is absent, the legacy user-only file-permission fallback
 * remains for compatibility; if keyring operations fail, writes fail closed.
 */
export function encodeSecretStoreJson(json: string, storeId = 'provider-keys'): string {
  if (process.platform === 'win32') {
    const encrypted = runDpapi(Buffer.from(json, 'utf8').toString('base64'), 'protect');
    return DPAPI_PREFIX + encrypted;
  }
  if (process.platform === 'darwin') {
    const key = getMacSecretKey(storeId);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    return MAC_KEYCHAIN_PREFIX + storeId + ':' + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
  }
  if (process.platform === 'linux' && hasSecretTool()) {
    const key = getLinuxSecretKey(storeId);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([iv, tag, ciphertext]).toString('base64');
    return SECRET_SERVICE_PREFIX + storeId + ':' + payload;
  }
  return json;
}

export function decodeSecretStoreJson(serialized: string, storeId = 'provider-keys'): string {
  if (serialized.startsWith(DPAPI_PREFIX)) {
    if (process.platform !== 'win32') throw new Error('This credential store is protected for a different operating system account.');
    const decrypted = runDpapi(serialized.slice(DPAPI_PREFIX.length), 'unprotect');
    return Buffer.from(decrypted, 'base64').toString('utf8');
  }
  if (serialized.startsWith(MAC_KEYCHAIN_PREFIX)) {
    if (process.platform !== 'darwin') throw new Error('This credential store requires the macOS Keychain.');
    const [storedId, encodedPayload] = serialized.slice(MAC_KEYCHAIN_PREFIX.length).split(':');
    if (storedId !== storeId || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(storedId || '') || !encodedPayload) {
      throw new Error('Credential store identifier or encrypted payload is invalid.');
    }
    const payload = Buffer.from(encodedPayload, 'base64');
    if (payload.length < 28) throw new Error('Encrypted credential payload is truncated.');
    const key = getMacSecretKey(storedId);
    const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8');
  }
  if (serialized.startsWith(SECRET_SERVICE_PREFIX)) {
    if (process.platform !== 'linux') throw new Error('This credential store requires the Linux Secret Service keyring.');
    const [storedId, encodedPayload] = serialized.slice(SECRET_SERVICE_PREFIX.length).split(':');
    if (storedId !== storeId || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(storedId || '') || !encodedPayload) {
      throw new Error('Credential store identifier or encrypted payload is invalid.');
    }
    const payload = Buffer.from(encodedPayload, 'base64');
    if (payload.length < 28) throw new Error('Encrypted credential payload is truncated.');
    const key = getLinuxSecretKey(storedId);
    const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8');
  }
  return serialized;
}

export function isSecretStoreEncrypted(serialized: string): boolean {
  return serialized.startsWith(DPAPI_PREFIX) || serialized.startsWith(SECRET_SERVICE_PREFIX) || serialized.startsWith(MAC_KEYCHAIN_PREFIX);
}

export function shouldProtectSecretStore(serialized: string): boolean {
  if (isSecretStoreEncrypted(serialized)) return false;
  if (process.platform === 'win32' || process.platform === 'darwin') return true;
  return process.platform === 'linux' && hasSecretTool();
}
