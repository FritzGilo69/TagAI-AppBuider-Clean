/**
 * TagAI Native Windows Desktop Launcher
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Launches TagAI backend on an available localhost port and mounts the native
 * Windows application window using Microsoft Edge app mode.
 */

const { spawn, execFileSync } = require('child_process');
const http = require('http');
const net = require('net');
const path = require('path');
const fs = require('fs');
const { waitForServer } = require('./launcher-health.cjs');

let serverProcess = null;
let appUrl = '';
let shuttingDown = false;
const logDirectory = path.join(process.env.LOCALAPPDATA || process.env.APPDATA || process.cwd(), 'TagAI');
const logPath = path.join(logDirectory, 'launcher.log');

// Do not terminate other TagAI processes during startup. Multiple installations
// or user sessions may be active; findAvailablePort() safely selects another
// localhost port instead of killing a user's existing workspace.

function log(message, error) {
  const suffix = error ? ` ${error?.stack || error?.message || error}` : '';
  const line = `[${new Date().toISOString()}] ${message}${suffix}`;
  try {
    fs.mkdirSync(logDirectory, { recursive: true });
    fs.appendFileSync(logPath, `${line}\n`, 'utf8');
  } catch {}
  console.log(line);
}

function cleanup(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (serverProcess && !serverProcess.killed) {
    log('Stopping bundled TagAI server.');
    serverProcess.kill();
  }
  process.exit(exitCode);
}

console.log('====================================================');
console.log(' TagAI - AI Workspace for Local Ollama & RTX 5070 GPU');
console.log(' Starting Native Windows Desktop Application...');
console.log('====================================================');
log(`Launcher started from ${__dirname}.`);
log(`Launcher diagnostics are written to ${logPath}.`);

function canBindPort(port) {
  return new Promise((resolve) => {
    // On Windows a short-lived bind probe can report success even while an
    // existing listener owns the port. Check for an active TCP listener first,
    // then perform the bind probe only after ECONNREFUSED.
    const connection = net.createConnection({ port, host: '127.0.0.1' });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      connection.destroy();
      resolve(value);
    };
    const bindProbe = () => {
      const probe = net.createServer();
      probe.once('error', () => finish(false));
      probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
        probe.close(() => finish(true));
      });
    };
    connection.once('connect', () => finish(false));
    connection.once('error', (error) => {
      if (error.code === 'ECONNREFUSED') bindProbe();
      else finish(false);
    });
    connection.setTimeout(500, () => finish(false));
  });
}

async function findAvailablePort(preferred = 3000) {
  for (let offset = 0; offset < 50; offset += 1) {
    const candidate = preferred + offset;
    if (await canBindPort(candidate)) return candidate;
  }
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => port ? resolve(port) : reject(new Error('The operating system did not provide a localhost port.')));
    });
  });
}


async function start() {
  const port = await findAvailablePort(3000);
  if (!port) throw new Error('No available localhost port was found.');
  appUrl = `http://127.0.0.1:${port}`;
  console.log(`Using localhost port ${port}.`);

  // Start TagAI Node Server. Packaged builds contain the bundled server next
  // to this launcher; development runs still use the TypeScript source file.
  const bundledServer = path.join(__dirname, 'server.js');
  const developmentServer = path.join(__dirname, '..', 'server.ts');
  const isPackaged = fs.existsSync(bundledServer);
  const serverScript = isPackaged ? bundledServer : developmentServer;
  const serverCommand = isPackaged ? process.execPath : (process.platform === 'win32' ? 'npx.cmd' : 'npx');
  const serverArgs = isPackaged ? [serverScript] : ['tsx', serverScript];
  serverProcess = spawn(serverCommand, serverArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
    cwd: isPackaged ? __dirname : path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: isPackaged ? 'production' : (process.env.NODE_ENV || 'development'), PORT: String(port) },
  });

  let serverOutputBuffer = '';
  let serverReportedReady = false;
  const serverReadySignal = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('The bundled server did not report that it started listening within 30 seconds.')), 30_000);
    serverProcess.stdout.on('data', (chunk) => {
      const text = String(chunk);
      serverOutputBuffer = `${serverOutputBuffer}${text}`.slice(-8_000);
      // Match both 127.0.0.1 and localhost in the ready signal
      const readyMatch = serverOutputBuffer.match(/TagAI server active on http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/i);
      if (!serverReportedReady && readyMatch) {
        serverReportedReady = true;
        // Use the port the server actually bound to (may differ from our picked port)
        const actualPort = parseInt(readyMatch[1], 10);
        if (actualPort && actualPort !== port) {
          log(`Server bound to port ${actualPort} instead of expected ${port}; updating app URL.`);
          appUrl = `http://127.0.0.1:${actualPort}`;
        }
        clearTimeout(timeout);
        resolve();
      }
    });
    serverProcess.once('exit', (code, signal) => {
      if (!serverReportedReady) {
        clearTimeout(timeout);
        reject(new Error(`The bundled server exited before startup completed (code ${code ?? 'null'}${signal ? `, ${signal}` : ''}).`));
      }
    });
    serverProcess.once('error', (error) => {
      clearTimeout(timeout);
      reject(new Error(`The bundled server process could not be started: ${error.message}`));
    });
  });
  serverProcess.stdout.on('data', (chunk) => log(`[server] ${String(chunk).trimEnd()}`));
  serverProcess.stderr.on('data', (chunk) => log(`[server:error] ${String(chunk).trimEnd()}`));
  serverProcess.on('error', (error) => log('Bundled server process failed to start.', error));
  serverProcess.on('exit', (code, signal) => {
    log(`Bundled server exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}.`);
    if (!shuttingDown && code && code !== 0) process.exitCode = code;
  });

  await serverReadySignal;
  await waitForServer(appUrl);
  log(`TagAI server is ready at ${appUrl}.`);
  console.log(`\nTagAI Server Ready at ${appUrl}`);
  console.log(`Launcher log: ${logPath}`);
  console.log('Opening native desktop app window...');

  // Use Microsoft Edge in app mode (installed on all Windows 10/11 machines)
  // This provides a dedicated window with no browser address bar or tabs
  const edgeCandidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const edgePath = edgeCandidates.find((candidate) => fs.existsSync(candidate));
  const userDataDir = path.join(process.env.APPDATA || process.env.USERPROFILE || '.', 'TagAI', 'WebProfile');
  // Edge can keep an app-mode document alive after a package rebuild. A
  // build-stamped URL forces the newly launched window to load the current
  // index and hashed assets while retaining the same profile/localStorage.
  const indexPath = path.join(__dirname, 'index.html');
  const indexContents = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
  const assetMarker = indexContents.match(/assets\/index-([A-Za-z0-9_-]+)\.js/);
  const buildStamp = assetMarker?.[1] || (
    fs.existsSync(indexPath) ? String(Math.floor(fs.statSync(indexPath).mtimeMs)) : String(Date.now())
  );
  const launchUrl = `${appUrl}/?tagai_build=${encodeURIComponent(buildStamp)}`;

  const browserMode = process.env.TAGAI_BROWSER_MODE === '1';
  if (edgePath && !browserMode) {
    edgeStartedAt = Date.now();
    const edge = spawn(edgePath, [
      `--app=${launchUrl}`,
      '--start-maximized',
      `--user-data-dir=${userDataDir}`,
      '--new-window',
      '--disable-http-cache',
      '--disable-extensions',
    ], { detached: true, windowsHide: false, stdio: 'ignore' });
    edge.on('error', (error) => {
      log('Microsoft Edge failed to start.', error);
      openExternal(launchUrl);
    });
    edge.on('exit', (code, signal) => {
      log(`Microsoft Edge app process exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}. The TagAI server will remain available.`);
      // Edge exits immediately when it hands --app= to an already-running Edge
      // instance. That is normal and the window will appear. Only fall back to
      // the default browser if Edge exits with a non-zero code after a delay,
      // suggesting it actually failed rather than delegated.
      if (!shuttingDown && Date.now() - edgeStartedAt > 3000 && code && code !== 0) {
        log('Edge exited with error; opening the URL with the default browser as a fallback.');
        openExternal(launchUrl);
      }
    });
  } else if (edgePath) {
    // Browser mode deliberately keeps the normal browser chrome available,
    // but always opens a fresh window and bypasses the previous page cache so
    // an older TagAI tab cannot make a newly rebuilt package look stale.
    const edge = spawn(edgePath, [
      launchUrl,
      '--new-window',
      '--disable-http-cache',
      '--disable-extensions',
    ], { detached: true, windowsHide: false, stdio: 'ignore' });
    edge.on('error', (error) => {
      log('Microsoft Edge browser mode failed to start.', error);
      openExternal(launchUrl);
    });
    edge.on('exit', (code, signal) => {
      if (!shuttingDown && code && code !== 0) {
        log(`Microsoft Edge browser mode exited with code ${code}${signal ? ` (${signal})` : ''}; opening the default browser as a fallback.`);
        openExternal(launchUrl);
      }
    });
  } else {
    // Fallback for systems where Edge is not installed.
    openExternal(launchUrl);
  }
}

function openExternal(url) {
  const cmdExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  const child = spawn(cmdExe, ['/d', '/c', 'start', '', url], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.on('error', (err) => log('cmd.exe fallback failed; URL may need to be opened manually.', err));
  child.unref();
  log(`Requested the default browser for ${url}.`);
}

let edgeStartedAt = 0;

start().catch((error) => {
  log('Failed to start TagAI.', error);
  console.error('Failed to start TagAI:', error?.message || error);
  if (serverProcess && !serverProcess.killed) serverProcess.kill();
  process.exitCode = 1;
});

// Clean up only when the launcher itself is stopped. Closing an Edge child
// process is not a reliable signal that the app window is gone.
process.on('SIGINT', () => cleanup(0));
process.on('SIGTERM', () => cleanup(0));
