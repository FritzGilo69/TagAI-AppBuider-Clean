@echo off
setlocal
title TagAI - Browser Workspace
cd /d "%~dp0"
set "TAGAI_BROWSER_MODE=1"

if exist "%~dp0runtime\node.exe" (
  call "%~dp0TagAI.bat"
  exit /b %errorlevel%
)

if exist "%~dp0dist\TagAI-Windows\runtime\node.exe" (
  call "%~dp0dist\TagAI-Windows\TagAI.bat"
  exit /b %errorlevel%
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or is not on PATH.
  echo Build the portable package first or install Node.js.
  pause
  exit /b 1
)

if exist "%~dp0windows-launcher.cjs" (
  node "%~dp0windows-launcher.cjs"
) else (
  node "%~dp0native\windows-launcher.cjs"
)
exit /b %errorlevel%
