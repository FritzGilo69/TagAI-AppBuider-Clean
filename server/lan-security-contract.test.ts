import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const security = readFileSync(new URL('./security.ts', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../src/components/shell/AppShell.tsx', import.meta.url), 'utf8');
const lanPage = readFileSync(new URL('../src/components/pages/LanDeployPage.tsx', import.meta.url), 'utf8');
const projectBrowser = readFileSync(new URL('../src/components/pages/ProjectCreationView.tsx', import.meta.url), 'utf8');

test('LAN PIN generation uses a cryptographically secure random integer', () => {
  assert.match(server, /randomInt\(100000,\s*1000000\)/);
  assert.doesNotMatch(server, /Math\.random\(\).*900000/);
});

test('LAN status never returns the PIN to remote clients', () => {
  assert.match(server, /accessCode:\s*isLocalClient\s*&&\s*accessCodeEnabled\s*\?\s*lanModeAccessCode\s*:\s*''/);
  assert.match(server, /setLanPinRequired\(getSavedSetting<boolean>\('tagai_lan_access_code_enabled', true\)\)/);
  assert.match(server, /authenticated:\s*isLocalClient\s*\|\|\s*!accessCodeEnabled\s*\|\|\s*hasLanSession/);
  assert.match(server, /availableInterfaces:\s*ips/);
  assert.match(server, /const ips = isLocalClient \? getLanIpAddresses\(\) : \[\]/);
});

test('PIN verification requires a real six-digit configured PIN and issues a device session', () => {
  assert.match(server, /const validCode = \/\^\\d\{6\}\$\//);
  assert.match(server, /expected\.length === 6 && timingSafeEqual\(expected, supplied\)/);
  assert.match(server, /issueLanSession\(res\)/);
  assert.match(server, /getLanAttemptState\(clientIp\)/);
  assert.match(server, /recordLanAttempt\(clientIp, false\)/);
  assert.doesNotMatch(server, /!lanModeAccessCode\s*\|\|\s*code\s*===\s*lanModeAccessCode/);
});

test('remote API middleware requires an issued HttpOnly session cookie', () => {
  assert.match(security, /HttpOnly; SameSite=Strict/);
  assert.match(security, /remoteClient && lanPinRequired && !hasLanSession\(req\)/);
  assert.match(security, /pathname === '\/api\/lan\/status' \|\| pathname === '\/api\/lan\/verify-code'/);
});

test('LAN admin operations are strictly loopback-only', () => {
  for (const route of ['/api/lan/start', '/api/lan/stop', '/api/lan/regenerate-code', '/api/lan/firewall-unblock']) {
    assert.match(server, new RegExp(`app\\.(?:post|get)\\('${route.replaceAll('/', '\\/')}', rejectNonLoopback`));
  }
  assert.match(security, /This is an administrative boundary[\s\S]*?if \(!isLoopbackAddress\(req\.socket\.remoteAddress/);
  assert.doesNotMatch(security, /if \(isRemoteAllowed\(\)\)\s*\{\s*next\(\)/);
});

test('remote LAN authentication fails closed and never stores the PIN in localStorage', () => {
  assert.match(shell, /if \(active\) setLanAuthed\(false\)/);
  assert.doesNotMatch(shell, /setLanAuthed\(true\)\s*\)\s*\.catch/);
  assert.doesNotMatch(shell, /tagai_lan_verified_code/);
});

test('LAN UI describes a shared host workspace without claiming cloud live sync', () => {
  assert.match(lanPage, /Shared Host Workspace/);
  assert.doesNotMatch(lanPage, /Multi-Device Live Sync/);
  assert.doesNotMatch(server, /allowFileAccess:\s*getSavedSetting/);
  assert.match(server, /delete merged\.tagai_lan_allow_file_access/);
});

test('drive discovery failures are visible instead of being shown as empty drives', () => {
  assert.match(projectBrowser, /driveLoadError/);
  assert.match(projectBrowser, /Unable to discover drives/);
});

test('LAN QR and domain mutation endpoints require loopback access', () => {
  assert.match(server, /app\.get\('\/api\/lan\/qr',\s*rejectNonLoopback/);
  assert.match(server, /app\.post\('\/api\/settings\/domain',\s*rejectNonLoopback/);
  assert.match(server, /app\.post\('\/api\/settings\/domain\/apply-hosts',\s*rejectNonLoopback/);
});

test('remote clients cannot disable LAN PIN policy through general settings', () => {
  assert.match(server, /remoteClient && Object\.prototype\.hasOwnProperty\.call\(incoming, 'tagai_lan_access_code_enabled'\)/);
  assert.match(server, /LAN security settings can only be changed on the host computer/);
});

test('remote health checks expose only the minimal status response', () => {
  assert.match(server, /if \(!isLoopbackAddress\(req\.socket\.remoteAddress \?\? undefined\)\) return res\.json\(\{ status: 'ok' \}\)/);
});

test('remote host-control APIs are denied centrally before route handlers', () => {
  assert.match(security, /pathname\.startsWith\('\/api\/fs\/'\)/);
  assert.match(security, /pathname === '\/api\/agent\/tool'/);
  assert.match(security, /pathname === '\/api\/projects' \|\| pathname\.startsWith\('\/api\/projects\/'\)/);
  assert.match(security, /pathname === '\/api\/gpu' \|\| pathname\.startsWith\('\/api\/gpu\/'\)/);
  assert.match(security, /pathname\.startsWith\('\/api\/hw\/'\)/);
  assert.match(security, /pathname === '\/api\/app\/rebuild-restart'/);
  assert.match(security, /pathname === '\/api\/ollama\/restart'/);
  assert.match(security, /pathname === '\/api\/open-explorer'/);
  assert.match(security, /This host-control or sensitive-settings operation must be performed on the TagAI computer/);
  assert.match(security, /pathname === '\/api\/settings'/);
  assert.match(security, /pathname\.startsWith\('\/api\/settings\/'\)/);
  assert.match(security, /pathname === '\/api\/ollama\/cloud\/keys' \|\| pathname\.startsWith\('\/api\/ollama\/cloud\/keys\/'\)/);
});

test('remote chat cannot run project diagnostics or override the Ollama endpoint', () => {
  assert.match(server, /remoteChatClient && options && typeof options === 'object'/);
  assert.match(server, /options\.allowDiagnostics === true/);
  assert.match(server, /Boolean\(options\.ollamaEndpoint\)/);
  assert.match(server, /Boolean\(options\.directEndpoint\)/);
});

test('LAN host validation does not allow arbitrary DNS names when remote mode is enabled', () => {
  assert.match(security, /return isRemoteAllowed\(\) && isIP\(host\) !== 0 && isPrivateNetworkAddress\(host\)/);
  assert.doesNotMatch(security, /if \(isRemoteAllowed\(\)\) return true/);
});


test('global Host validation runs before API, Vite, and static SPA handling', () => {
  const guard = server.indexOf('app.use(requireAllowedHost)');
  const health = server.indexOf("app.get('/api/health'");
  const api = server.indexOf("app.use('/api', requireSession)");
  assert.ok(guard > 0 && health > guard, 'Host validation must run before the unauthenticated health route');
  const vite = server.indexOf('app.use(vite.middlewares)');
  const staticFiles = server.indexOf('app.use(express.static(distPath');
  assert.ok(guard > 0 && api > guard && vite > guard && staticFiles > guard);
  assert.match(server, /import \{[\s\S]*?requireAllowedHost[\s\S]*?\} from '\.\/server\/security\.ts'/);
});


test('MCP authentication and loopback rejection run before JSON body parsing', () => {
  const gate = server.indexOf("app.use('/mcp', rejectNonLoopback, requireSession)");
  const parser = server.indexOf('app.use(express.json({ limit: \'10mb\' }))');
  assert.ok(gate > 0 && parser > gate, 'unauthenticated MCP bodies must be rejected before Express buffers JSON');
});
