import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response } from 'express';
import { SESSION_TOKEN, isAllowedHost, isLoopbackAddress, requireSession, rejectNonLoopback, addCustomAllowedHost, setDynamicAllowRemote, setLanPinRequired, clearLanSessions, issueLanSession, recordLanAttempt, getLanAttemptState, normalizeApiPath, requireAllowedHost } from './security.ts';

type HeaderBag = Record<string, string>;

function mockRequest(headers: HeaderBag, remoteAddress = '127.0.0.1', originalUrl = '/api/test'): Request {
  return {
    hostname: remoteAddress === '127.0.0.1' ? '127.0.0.1' : '192.168.1.20',
    originalUrl,
    url: originalUrl,
    query: Object.fromEntries(new URL(originalUrl, 'http://localhost').searchParams.entries()),
    socket: { remoteAddress },
    headers: { cookie: headers.cookie || '' },
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

function runGuard(headers: HeaderBag, remoteAddress = '127.0.0.1'): { status: number; body: unknown; next: boolean } {
  let status = 0;
  let body: unknown = null;
  let next = false;
  const res = {
    setHeader() { return this; },
    status(code: number) {
      status = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  requireSession(mockRequest(headers, remoteAddress), res, () => {
    next = true;
  });

  return { status, body, next };
}

test('loopback addresses are recognized', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('192.168.1.20'), false);
  assert.equal(isLoopbackAddress(undefined), false);
});

test('non-loopback hosts are rejected', () => {
  setDynamicAllowRemote(false);
  assert.equal(isAllowedHost('evil.example.com'), false);
  assert.equal(isAllowedHost('192.168.1.20'), false);
  assert.equal(isAllowedHost('10.0.0.12'), false);
  assert.equal(isAllowedHost('localhost'), true);
  assert.equal(isAllowedHost('127.0.0.1'), true);
  assert.equal(isAllowedHost('[::1]'), true);
  // Default custom hostname alias
  assert.equal(isAllowedHost('tagaitay'), true);
  assert.equal(isAllowedHost('tagaitay.local'), true);
  setDynamicAllowRemote(true);
  assert.equal(isAllowedHost('192.168.1.20'), true);
  setDynamicAllowRemote(false);
});

test('custom hostname aliases can be registered dynamically', () => {
  assert.equal(isAllowedHost('mycustomdomain'), false);
  addCustomAllowedHost('mycustomdomain');
  assert.equal(isAllowedHost('mycustomdomain'), true);
  assert.equal(isAllowedHost('mycustomdomain.local'), true);
});

test('API requests without a token are unauthorized', () => {
  const result = runGuard({});
  assert.equal(result.status, 401);
  assert.equal(result.next, false);
});

test('API requests with a wrong token are unauthorized', () => {
  const result = runGuard({ 'x-tagai-token': 'not-the-token' });
  assert.equal(result.status, 401);
  assert.equal(result.next, false);
});

test('API requests with the session token pass from loopback', () => {
  setLanPinRequired(true);
  const result = runGuard({ 'x-tagai-token': SESSION_TOKEN });
  assert.equal(result.next, true);
  assert.equal(result.status, 0);
});

test('foreign origins are rejected even with a valid token', () => {
  const result = runGuard({ 'x-tagai-token': SESSION_TOKEN, origin: 'https://evil.example.com' });
  assert.equal(result.status, 403);
  assert.equal(result.next, false);
});

test('loopback origins are accepted', () => {
  const result = runGuard({ 'x-tagai-token': SESSION_TOKEN, origin: 'http://localhost:3000' });
  assert.equal(result.next, true);
});


test('remote API calls require a server-issued LAN session even with the HTML token', () => {
  setDynamicAllowRemote(true);
  setLanPinRequired(true);
  const result = runGuard({ 'x-tagai-token': SESSION_TOKEN }, '192.168.1.20');
  assert.equal(result.status, 401);
  assert.equal(result.next, false);
  setDynamicAllowRemote(false);
});

test('successful PIN verification can issue a cookie accepted by remote API middleware', () => {
  clearLanSessions();
  let cookie = '';
  const response = { setHeader(name: string, value: string) { if (name.toLowerCase() === 'set-cookie') cookie = value; } } as unknown as Response;
  issueLanSession(response);
  assert.match(cookie, /^tagai_lan_session=[a-f0-9]{64}; Path=\/api; HttpOnly; SameSite=Strict;/);
  setDynamicAllowRemote(true);
  setLanPinRequired(true);
  const result = runGuard({ 'x-tagai-token': SESSION_TOKEN, cookie: cookie.split(';')[0] }, '192.168.1.20');
  assert.equal(result.next, true);
  setDynamicAllowRemote(false);
  clearLanSessions();
});

test('LAN bootstrap endpoints do not require the exposed HTML token', () => {
  setDynamicAllowRemote(true);
  const result = (() => {
    let next = false;
    const res = { status() { return this; }, json() { return this; } } as unknown as Response;
    requireSession(mockRequest({}, '192.168.1.20', '/api/lan/status'), res, () => { next = true; });
    return next;
  })();
  assert.equal(result, true);
  setDynamicAllowRemote(false);
});

test('administrative loopback guard remains strict while LAN access is enabled', () => {
  setDynamicAllowRemote(true);
  let status = 0;
  let next = false;
  const res = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
  rejectNonLoopback(mockRequest({}, '192.168.1.20'), res, () => { next = true; });
  assert.equal(status, 403);
  assert.equal(next, false);
  setDynamicAllowRemote(false);
});

test('five failed PIN attempts trigger a 15-minute lockout', () => {
  const ip = '192.0.2.55';
  const start = 1_000_000;
  for (let i = 0; i < 4; i++) assert.equal(recordLanAttempt(ip, false, start + i).allowed, true);
  const locked = recordLanAttempt(ip, false, start + 4);
  assert.equal(locked.allowed, false);
  assert.equal(locked.retryAfterSeconds, 900);
  assert.equal(getLanAttemptState(ip, start + 5).allowed, false);
  assert.equal(recordLanAttempt(ip, true, start + 6).allowed, true);
});

test('foreign origins remain blocked even when LAN mode permits remote hosts', () => {
  setDynamicAllowRemote(true);
  const result = runGuard({ 'x-tagai-token': SESSION_TOKEN, origin: 'https://attacker.example' }, '192.168.1.20');
  assert.equal(result.status, 403);
  assert.equal(result.next, false);
  setDynamicAllowRemote(false);
});

test('LAN mode rejects arbitrary DNS hostnames while accepting private IP hosts', () => {
  setDynamicAllowRemote(true);
  assert.equal(isAllowedHost('attacker.example'), false);
  assert.equal(isAllowedHost('192.168.1.20'), true);
  assert.equal(isAllowedHost('10.2.3.4'), true);
  assert.equal(isAllowedHost('172.32.0.1'), false);
  assert.equal(isAllowedHost('fe80::1'), true);
  assert.equal(isAllowedHost('fe90::1'), true);
  assert.equal(isAllowedHost('fea0::1'), true);
  assert.equal(isAllowedHost('febf::1'), true);
  assert.equal(isAllowedHost('fec0::1'), false);
  setDynamicAllowRemote(false);
});


test('remote clients cannot override the host Ollama endpoint through query parameters', () => {
  setDynamicAllowRemote(true);
  setLanPinRequired(false);
  let status = 0;
  let next = false;
  const response = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
  requireSession(mockRequest({ 'x-tagai-token': SESSION_TOKEN }, '192.168.1.20', '/api/models/health?endpoint=http://169.254.169.254/latest/meta-data'), response, () => { next = true; });
  assert.equal(status, 403);
  assert.equal(next, false);
  setLanPinRequired(true);
  setDynamicAllowRemote(false);
});

test('remote clients cannot use the LAN session to browse files or control host processes', () => {
  setDynamicAllowRemote(true);
  setLanPinRequired(false);
  const cookie = 'tagai_lan_session=not-needed-when-pin-disabled';
  for (const route of ['/api/fs/list', '/api/fs/inspect', '/api/fs/run-script', '/api/fs/preview/start', '/api/agent/tool', '/api/hw/ollama/configure', '/api/hw/ollama/unload', '/api/hw/memory/clean', '/api/hw/quantize', '/api/open-explorer', '/api/app/rebuild-restart', '/api/ollama/restart', '/api/settings', '/api/settings/keys', '/api/settings/keys/multi', '/api/ollama/cloud/keys', '/api/projects/save', '/api/projects/list', '/api/projects/checkpoints', '/api/projects/checkpoints/cp-12345678/restore', '/api/gpu/telemetry']) {
    let status = 0;
    let next = false;
    const response = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
    requireSession(mockRequest({ 'x-tagai-token': SESSION_TOKEN, cookie }, '192.168.1.20', route), response, () => { next = true; });
    assert.equal(status, 403, `${route} must be denied remotely`);
    assert.equal(next, false, `${route} must not reach its handler`);
  }
  setLanPinRequired(true);
  setDynamicAllowRemote(false);
});


test('API security path normalization matches Express case-insensitive and trailing-slash routing', () => {
  assert.equal(normalizeApiPath('/API/FS/list/'), '/api/fs/list');
  assert.equal(normalizeApiPath('/api/agent%2Ftool/'), '/api/agent/tool');
  assert.equal(normalizeApiPath('/api//settings/keys/'), '/api/settings/keys');
  assert.equal(normalizeApiPath('/api/%E0%A4%A'), null);
});

test('remote host-control denylist cannot be bypassed with case, encoded separators, or trailing slashes', () => {
  setDynamicAllowRemote(true);
  setLanPinRequired(false);
  const variants = [
    '/API/FS/list/', '/api/agent/tool/', '/api/agent%2ftool',
    '/API/HW/ollama/configure/', '/API/SETTINGS/keys/',
    '/api/ollama/cloud/keys/', '/API/OPEN-EXPLORER/', '/API/PROJECTS/save/', '/api/projects%2Fcheckpoints/', '/API/GPU/telemetry/',
  ];
  for (const route of variants) {
    let status = 0;
    let next = false;
    const response = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
    requireSession(mockRequest({ 'x-tagai-token': SESSION_TOKEN }, '192.168.1.20', route), response, () => { next = true; });
    assert.equal(status, 403, `${route} must be denied remotely`);
    assert.equal(next, false, `${route} must not reach its handler`);
  }
  setLanPinRequired(true);
  setDynamicAllowRemote(false);
});


test('global Host guard rejects DNS-rebinding names before serving the SPA', () => {
  setDynamicAllowRemote(true);
  let status = 0;
  let next = false;
  const response = { status(code: number) { status = code; return this; }, json() { return this; } } as unknown as Response;
  const request = { ...mockRequest({}, '192.168.1.20'), hostname: 'attacker.example' } as unknown as Request;
  requireAllowedHost(request, response, () => { next = true; });
  assert.equal(status, 403);
  assert.equal(next, false);
  setDynamicAllowRemote(false);
});

test('global Host guard accepts an enabled private LAN address', () => {
  setDynamicAllowRemote(true);
  let next = false;
  const response = { status() { return this; }, json() { return this; } } as unknown as Response;
  requireAllowedHost(mockRequest({}, '192.168.1.20'), response, () => { next = true; });
  assert.equal(next, true);
  setDynamicAllowRemote(false);
});
