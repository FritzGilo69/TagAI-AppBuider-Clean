@echo off
setlocal
title TagAI - Build Single-Click Launcher
cd /d "%~dp0"

echo ========================================================
echo   Building TagAI single-click Windows launcher
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or is not on PATH.
  pause
  exit /b 1
)

call "scripts\build-windows-exe.bat"
if errorlevel 1 exit /b %errorlevel%

echo.
echo The packaged launcher is ready in:
echo   dist\TagAI-Windows\TagAI.bat
echo.
echo For a silent app-style launch, double-click:
echo   dist\TagAI-Windows\TagAI-Silent.vbs
pause
