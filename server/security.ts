import { randomBytes, timingSafeEqual } from 'crypto';
import { isIP } from 'net';
import type { NextFunction, Request, Response } from 'express';

/**
 * Per-process request token injected into the SPA and required on protected API
 * calls. It is not treated as a secret for LAN clients: LAN API access also
 * requires a separate server-issued HttpOnly session cookie after PIN entry.
 * Exact-host Origin validation protects browser requests against cross-site use.
 */
export const SESSION_TOKEN =
  process.env.TAGAI_SESSION_TOKEN?.trim() || randomBytes(32).toString('hex');

const ALLOW_REMOTE_ENV = process.env.TAGAI_ALLOW_REMOTE === '1';
let dynamicAllowRemote = false;

const customAllowedHosts = new Set<string>();
const LAN_SESSION_COOKIE = 'tagai_lan_session';
const LAN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const lanSessions = new Map<string, number>();
const lanAttempts = new Map<string, { count: number; resetAt: number; blockedUntil: number }>();
let lanPinRequired = true;

export function setLanPinRequired(required: boolean): void { lanPinRequired = required; }
export function clearLanSessions(): void { lanSessions.clear(); }
export function getLanAttemptState(ip: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
  const state = lanAttempts.get(ip);
  if (!state) return { allowed: true, retryAfterSeconds: 0 };
  if (state.blockedUntil > now) return { allowed: false, retryAfterSeconds: Math.ceil((state.blockedUntil - now) / 1000) };
  if (state.resetAt <= now) lanAttempts.delete(ip);
  return { allowed: true, retryAfterSeconds: 0 };
}
export function recordLanAttempt(ip: string, success: boolean, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
  if (success) { lanAttempts.delete(ip); return { allowed: true, retryAfterSeconds: 0 }; }
  for (const [address, attempt] of lanAttempts) if (attempt.resetAt <= now && attempt.blockedUntil <= now) lanAttempts.delete(address);
  if (lanAttempts.size >= 10000 && !lanAttempts.has(ip)) {
    const oldest = lanAttempts.keys().next().value;
    if (oldest) lanAttempts.delete(oldest);
  }
  const previous = lanAttempts.get(ip);
  const state = !previous || previous.resetAt <= now ? { count: 0, resetAt: now + 15 * 60 * 1000, blockedUntil: 0 } : previous;
  state.count += 1;
  if (state.count >= 5) state.blockedUntil = now + 15 * 60 * 1000;
  lanAttempts.set(ip, state);
  return getLanAttemptState(ip, now);
}
export function issueLanSession(res: Response): void {
  const now = Date.now();
  for (const [existing, expiry] of lanSessions) if (expiry <= now) lanSessions.delete(existing);
  if (lanSessions.size >= 5000) {
    const oldest = lanSessions.keys().next().value;
    if (oldest) lanSessions.delete(oldest);
  }
  const token = randomBytes(32).toString('hex');
  lanSessions.set(token, Date.now() + LAN_SESSION_TTL_MS);
  // HttpOnly prevents scripts from extracting the bearer credential. Secure is
  // intentionally omitted because TagAI's local LAN listener uses plain HTTP.
  res.setHeader('Set-Cookie', `${LAN_SESSION_COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(LAN_SESSION_TTL_MS / 1000)}`);
}
export function hasLanSession(req: Request): boolean {
  const cookie = req.headers.cookie || '';
  const match = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${LAN_SESSION_COOKIE}=`));
  const token = match?.slice(LAN_SESSION_COOKIE.length + 1) || '';
  const expiry = lanSessions.get(token);
  if (!expiry) return false;
  if (expiry <= Date.now()) { lanSessions.delete(token); return false; }
  return true;
}


/** Register a custom domain alias (e.g. "tagaitay" or "tagaitay.local") */
export function addCustomAllowedHost(hostname: string): void {
  if (!hostname) return;
  const clean = hostname.trim().toLowerCase().replace(/^https?:\/\//, '').split(':')[0].replace(/^\[|\]$/g, '');
  if (clean) {
    customAllowedHosts.add(clean);
    if (!clean.endsWith('.local') && !clean.includes('.')) {
      customAllowedHosts.add(`${clean}.local`);
    }
  }
}

export function removeCustomAllowedHost(hostname: string): void {
  if (!hostname) return;
  const clean = hostname.trim().toLowerCase().replace(/^https?:\/\//, '').split(':')[0].replace(/^\[|\]$/g, '');
  if (clean) {
    customAllowedHosts.delete(clean);
    customAllowedHosts.delete(`${clean}.local`);
  }
}

export function setCustomAllowedHosts(hostnames: string[]): void {
  customAllowedHosts.clear();
  for (const h of hostnames) {
    addCustomAllowedHost(h);
  }
}

export function getCustomAllowedHosts(): string[] {
  return Array.from(customAllowedHosts);
}

// Seed default hostname alias
addCustomAllowedHost('tagaitay');

export function setDynamicAllowRemote(allow: boolean): void {
  dynamicAllowRemote = allow;
}

export function isRemoteAllowed(): boolean {
  return ALLOW_REMOTE_ENV || dynamicAllowRemote;
}

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.replace(/^::ffff:/, '');
  return normalized === '127.0.0.1' || normalized === '::1';
}

/** Check if an IP address belongs to an RFC 1918 private network or local VPN range. */
export function isPrivateNetworkAddress(ip: string): boolean {
  if (!ip) return false;
  const clean = ip.replace(/^::ffff:/, '').trim().toLowerCase();
  if (clean === 'localhost' || clean === '127.0.0.1' || clean === '::1') return true;
  // 10.0.0.0/8
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  // 172.16.0.0/12 (172.16 - 172.31)
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  // 192.168.0.0/16
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  // 100.64.0.0/10 (CGNAT / Tailscale)
  if (/^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  // 169.254.0.0/16 (link-local)
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(clean)) return true;
  // IPv6 local / private
  if (/^fe[89ab][0-9a-f]:/i.test(clean) || clean.startsWith('fc') || clean.startsWith('fd')) return true;
  return false;
}

export function isAllowedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || host.includes('\\') || /[\s\/@?#]/.test(host)) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (customAllowedHosts.has(host)) return true;
  // LAN mode permits only literal private/local network addresses, never an
  // arbitrary DNS hostname (which would enable DNS-rebinding host attacks).
  return isRemoteAllowed() && isIP(host) !== 0 && isPrivateNetworkAddress(host);
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Mount with `app.use('/api', requireSession)` before any route registration. */
/** Reject untrusted Host headers for every route, including the SPA/Vite HTML that
 * carries the API token. API-only host checks are insufficient because a DNS-
 * rebinding request can fetch index.html before it ever calls /api.
 */
export function requireAllowedHost(req: Request, res: Response, next: NextFunction): void {
  if (!isAllowedHost(String(req.hostname || ''))) {
    res.status(403).json({ error: 'Host header is not allowed.' });
    return;
  }
  next();
}

/** Normalize paths the same way Express route matching does before applying security policy.
 * Express routes are case-insensitive by default and accept a trailing slash; checking
 * the raw URL here would let /API/FS/list or /api/agent/tool/ evade exact/prefix rules.
 */
export function normalizeApiPath(rawUrl: string): string | null {
  const rawPath = String(rawUrl || '').split('?', 1)[0];
  try {
    const decoded = decodeURIComponent(rawPath);
    const normalized = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
    if (!normalized.startsWith('/')) return null;
    return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
  } catch {
    return null;
  }
}

export function requireSession(req: Request, res: Response, next: NextFunction): void {
  if (!isAllowedHost(String(req.hostname || ''))) {
    res.status(403).json({ error: 'Host header is not allowed. TagAI only accepts loopback hosts.' });
    return;
  }

  const origin = req.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      const requestHost = String(req.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
      const sameHost = originHost === requestHost;
      const bothLoopback = (originHost === 'localhost' || isLoopbackAddress(originHost)) && (requestHost === 'localhost' || isLoopbackAddress(requestHost));
      if (!sameHost && !bothLoopback) {
        res.status(403).json({ error: 'Origin must match the TagAI host.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Origin is not allowed.' });
      return;
    }
  }

  const pathname = normalizeApiPath(String(req.originalUrl || req.url || ''));
  if (!pathname) { res.status(400).json({ error: 'Malformed API path.' }); return; }
  const isLanBootstrap = pathname === '/api/lan/status' || pathname === '/api/lan/verify-code';
  if (isLanBootstrap) { next(); return; }

  if (!safeEqual(req.get('x-tagai-token') || '', SESSION_TOKEN)) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  const remoteClient = !isLoopbackAddress(req.socket.remoteAddress ?? undefined);
  if (remoteClient && Object.prototype.hasOwnProperty.call(req.query || {}, 'endpoint')) {
    res.status(403).json({ error: 'Remote LAN requests cannot override host service endpoints.' });
    return;
  }
  if (remoteClient) {
    // A shared LAN PIN grants access to the web workspace, not arbitrary host
    // filesystem browsing, process execution, or native desktop control.
    const hostControlPath =
      pathname === '/api/fs' || pathname.startsWith('/api/fs/') ||
      pathname === '/api/agent/tool' ||
      pathname === '/api/projects' || pathname.startsWith('/api/projects/') ||
      pathname === '/api/gpu' || pathname.startsWith('/api/gpu/') ||
      pathname === '/api/open-explorer' ||
      pathname.startsWith('/api/terminal/') ||
      pathname.startsWith('/api/system/') ||
      pathname.startsWith('/api/hw/') ||
      pathname === '/api/app/rebuild-restart' ||
      pathname === '/api/ollama/restart' ||
      pathname === '/api/settings' ||
      pathname.startsWith('/api/settings/') ||
      pathname === '/api/ollama/cloud/keys' || pathname.startsWith('/api/ollama/cloud/keys/');
    if (hostControlPath) {
      res.status(403).json({ error: 'This host-control or sensitive-settings operation must be performed on the TagAI computer.' });
      return;
    }
  }
  if (remoteClient && lanPinRequired && !hasLanSession(req)) {
    res.status(401).json({ error: 'LAN access code verification is required.' });
    return;
  }

  next();
}

export function rejectNonLoopback(req: Request, res: Response, next: NextFunction): void {
  // This is an administrative boundary, not a LAN-availability check. It must
  // remain loopback-only even while remote clients are allowed onto the app.
  if (!isLoopbackAddress(req.socket.remoteAddress ?? undefined)) {
    res.status(403).json({ error: 'This endpoint is loopback-only.' });
    return;
  }
  next();
}
