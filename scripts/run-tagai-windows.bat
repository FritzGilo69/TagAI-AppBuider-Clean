@echo off
cd /d "%~dp0"
title TagAI - AI Workspace (RTX 5070 ^& Ollama)
cls
echo ========================================================
echo   TagAI: Professional AI Workspace for Local Ollama
echo   Targeting Windows 11 ^& NVIDIA RTX 5070 Laptop GPU
echo ========================================================
echo.

set "NODE_EXE=%~dp0runtime\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"
"%NODE_EXE%" --version >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] The bundled Node runtime is missing and Node.js is not installed or not in PATH.
    echo Rebuild the launcher with Build-TagAI-Launcher.bat.
    pause
    exit /b 1
)

echo [1/3] Checking packaged runtime...
if not exist "server.js" (
    echo [ERROR] The packaged server is missing. Run scripts\build-windows-exe.bat first.
    pause
    exit /b 1
)

echo [2/3] Checking Ollama service...
curl -s http://127.0.0.1:11434/api/tags >nul 2>nul
if %errorlevel% neq 0 (
    echo [NOTICE] Ollama is not detected on http://127.0.0.1:11434
    echo Real-time mode will fallback to cloud free providers until Ollama is started.
) else (
    echo [OK] Ollama is running and connected!
)

echo [3/3] Launching TagAI Native Desktop App...
"%NODE_EXE%" windows-launcher.cjs

pause
