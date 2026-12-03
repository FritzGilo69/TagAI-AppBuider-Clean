@echo off
setlocal
title TagAI - Local AI Workspace
cd /d "%~dp0"

echo ========================================================
echo   Starting TagAI
echo ========================================================
echo.

if exist "dist\TagAI-Windows\runtime\node.exe" (
  echo Using the packaged portable launcher.
  call "dist\TagAI-Windows\TagAI.bat"
  exit /b %errorlevel%
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or is not on PATH.
  echo Install Node.js, then double-click this file again.
  pause
  exit /b 1
)

if not exist "node_modules\tsx\dist\cli.mjs" (
  echo [ERROR] Project dependencies are not installed.
  echo Run npm install once in this folder, then double-click this file again.
  pause
  exit /b 1
)

echo TagAI will choose a free local port automatically and open its app window.
node "native\windows-launcher.cjs"
set "EXIT_CODE=%errorlevel%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] TagAI stopped with code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
