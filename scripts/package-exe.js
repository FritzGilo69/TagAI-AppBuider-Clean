/**
 * TagAI Windows Executable Packager
 * Generates Windows launch manifest and packages binaries for Windows 11.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolveWindowsPreviewDependencies } from './windows-preview-dependencies.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const targetDir = path.join(__dirname, '..', 'dist', 'TagAI-Windows');
for (const requiredFile of ['server.js', 'index.html', 'windows-launcher.cjs', 'launcher-health.cjs', 'TagAI.bat', 'TagAI-Browser.bat']) {
  const requiredPath = path.join(targetDir, requiredFile);
  if (!fs.existsSync(requiredPath) || !fs.statSync(requiredPath).isFile() || fs.statSync(requiredPath).size === 0) {
    throw new Error(`Required Windows build artifact is missing or empty: ${requiredPath}. Run scripts\\build-windows-exe.bat from the project root.`);
  }
}
const packagedAssets = path.join(targetDir, 'assets');
if (!fs.existsSync(packagedAssets) || !fs.statSync(packagedAssets).isDirectory() || fs.readdirSync(packagedAssets).length === 0) {
  throw new Error(`Packaged frontend assets are missing or empty: ${packagedAssets}.`);
}
if (!fs.existsSync(targetDir)) {
  fs.mkdirSync(targetDir, { recursive: true });
}

// The package directory is intentionally preserved between builds so an open
// preview does not lock the directory. Remove only known generated remnants;
// keep the bundled runtime, dependencies, and saved project storage intact.
const staleGeneratedEntries = [
  'public',
  'rebuild.bat',
  'TagAI-Run-Silent.vbs',
  'TagAI-Run.bat',
  'tagai-runner.cjs',
];
for (const entry of staleGeneratedEntries) {
  const entryPath = path.join(targetDir, entry);
  if (fs.existsSync(entryPath)) fs.rmSync(entryPath, { recursive: true, force: true });
}

// Include the Node runtime used to build this package so the packaged
// launcher works on machines where `node` is not installed or not on PATH.
if (process.platform === 'win32' && fs.existsSync(process.execPath)) {
  const runtimeDir = path.join(targetDir, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const bundledRuntime = path.join(runtimeDir, 'node.exe');
  // Compare content, not file size: distinct Node builds can have equal-size
  // executables. A stale runtime must never be accepted as current.
  const digest = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  const runtimeMatches = fs.existsSync(bundledRuntime) && digest(process.execPath) === digest(bundledRuntime);
  if (!runtimeMatches) fs.copyFileSync(process.execPath, bundledRuntime);
  if (digest(process.execPath) !== digest(bundledRuntime)) {
    throw new Error('Bundled Node.js runtime verification failed after copying.');
  }
}

// The packaged server can mount a generated project with Vite directly. Ship
// only Vite's runtime dependency graph instead of the entire development
// node_modules tree, so source previews remain available offline.
const lockfile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8'));
const previewPackages = resolveWindowsPreviewDependencies(lockfile).map((key) => key.slice('node_modules/'.length));
const previewNodeModules = path.join(targetDir, 'node_modules');
for (const packageName of previewPackages) {
  const sourcePackage = path.join(__dirname, '..', 'node_modules', packageName);
  const targetPackage = path.join(previewNodeModules, packageName);
  if (!fs.existsSync(sourcePackage)) {
    throw new Error(`Required Windows preview dependency is missing: ${packageName}. Run npm ci on Windows x64 before packaging.`);
  }
  {
    // Never silently retain an older dependency after a failed copy: the
    // package may then combine new Vite/config code with an incompatible
    // native binary. A failed refresh must fail the build visibly.
    fs.cpSync(sourcePackage, targetPackage, { recursive: true, force: true });
  }
}

// 1. Create Windows launcher manifest. Keep the packaged executable
// version synchronized with the root application manifest.
const rootPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const manifest = {
  name: 'TagAI',
  version: String(rootPackage.version || '0.0.0'),
  description: 'AI Workspace for Local Ollama and RTX 5070 Laptop GPU',
  main: 'windows-launcher.cjs',
  window: {
    title: 'TagAI',
    width: 1440,
    height: 900,
    icon: 'icon.ico',
    frame: true,
  },
};

fs.writeFileSync(
  path.join(targetDir, 'package.json'),
  JSON.stringify(manifest, null, 2)
);

// 2. Create a silent double-click launcher (no visible console window).
// This is intentionally a script launcher: it uses the bundled runtime when
// available and only falls back to PATH for development packages.
const vbsScript = [
  'Option Explicit',
  'Dim WshShell, FileSystem, ScriptDir, NodePath, LauncherPath, CommandLine, LogPath, ExitCode',
  'Set WshShell = CreateObject("WScript.Shell")',
  'Set FileSystem = CreateObject("Scripting.FileSystemObject")',
  'ScriptDir = FileSystem.GetParentFolderName(WScript.ScriptFullName)',
  'WshShell.CurrentDirectory = ScriptDir',
  'LogPath = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%\\TagAI\\launcher.log")',
  'NodePath = FileSystem.BuildPath(ScriptDir, "runtime\\node.exe")',
  'If Not FileSystem.FileExists(NodePath) Then NodePath = "node.exe"',
  'LauncherPath = FileSystem.BuildPath(ScriptDir, "windows-launcher.cjs")',
  'If Not FileSystem.FileExists(LauncherPath) Then',
  '    MsgBox "windows-launcher.cjs not found in " & ScriptDir & vbCrLf & "Script: " & WScript.ScriptFullName & vbCrLf & "See: " & LogPath, vbCritical, "TagAI"',
  '    WScript.Quit 1',
  'End If',
  'CommandLine = Chr(34) & NodePath & Chr(34) & " " & Chr(34) & LauncherPath & Chr(34)',
  'On Error Resume Next',
  'ExitCode = WshShell.Run(CommandLine, 0, True)',
  'If Err.Number <> 0 Then',
  '    MsgBox "TagAI could not start." & vbCrLf & Err.Description & vbCrLf & "Script: " & WScript.ScriptFullName & vbCrLf & "See: " & LogPath, vbCritical, "TagAI"',
  '    WScript.Quit 1',
  'End If',
  'On Error GoTo 0',
  'If ExitCode <> 0 Then',
  '    MsgBox "TagAI stopped before opening." & vbCrLf & "Exit code: " & ExitCode & vbCrLf & "Script: " & WScript.ScriptFullName & vbCrLf & "See: " & LogPath, vbCritical, "TagAI"',
  '    WScript.Quit ExitCode',
  'End If',
  'Set FileSystem = Nothing',
  'Set WshShell = Nothing',
  '',
].join('\n');
fs.writeFileSync(path.join(targetDir, 'TagAI-Silent.vbs'), vbsScript);

console.log('[OK] Generated Windows app-style launcher package at:', targetDir);
