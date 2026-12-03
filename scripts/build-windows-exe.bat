@echo off
title TagAI - Windows Desktop Launcher Builder
setlocal
cls
echo ========================================================
echo   TagAI: Windows Desktop Launcher Builder
echo ========================================================
echo.

node --version >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is required to build TagAI.
    goto :failed
)

rem Vite can preserve old hashed assets when the packaged output is present.
rem Clear only the generated frontend asset directory before rebuilding.
if exist "dist\assets" rmdir /s /q "dist\assets"
if errorlevel 1 (
    echo [ERROR] Could not clear dist\assets.
    goto :failed
)

echo [1/4] Building Vite frontend assets...
call npm run build
if errorlevel 1 (
    echo [ERROR] Vite frontend build failed.
    goto :failed
)
if not exist "dist\index.html" (
    echo [ERROR] Vite build did not create dist\index.html.
    goto :failed
)
if not exist "dist\assets\" (
    echo [ERROR] Vite build did not create dist\assets.
    goto :failed
)

echo [2/4] Transpiling server into standalone bundle...
if not exist "dist\TagAI-Windows" mkdir "dist\TagAI-Windows"
if errorlevel 1 (
    echo [ERROR] Could not create dist\TagAI-Windows.
    goto :failed
)
call npx esbuild server.ts --bundle --platform=node --target=node18 --format=cjs --outfile=dist\TagAI-Windows\server.js --external:vite --external:esbuild
if errorlevel 1 (
    echo [ERROR] Server bundling failed.
    goto :failed
)
if not exist "dist\TagAI-Windows\server.js" (
    echo [ERROR] Server bundle was not created.
    goto :failed
)

echo [3/4] Creating Windows application bundle in dist\TagAI-Windows...
node scripts\copy-windows-assets.js
if errorlevel 1 (
    echo [ERROR] Frontend asset packaging failed.
    goto :failed
)
copy /Y "dist\index.html" "dist\TagAI-Windows\index.html" >nul
if errorlevel 1 (
    echo [ERROR] Could not copy the frontend index.html.
    goto :failed
)
copy /Y "native\windows-launcher.cjs" "dist\TagAI-Windows\windows-launcher.cjs" >nul
if errorlevel 1 (
    echo [ERROR] Could not copy the Windows launcher.
    goto :failed
)
copy /Y "native\launcher-health.cjs" "dist\TagAI-Windows\launcher-health.cjs" >nul
if errorlevel 1 (
    echo [ERROR] Could not copy the launcher health-check helper.
    goto :failed
)
copy /Y "scripts\run-tagai-windows.bat" "dist\TagAI-Windows\TagAI.bat" >nul
if errorlevel 1 (
    echo [ERROR] Could not copy TagAI.bat.
    goto :failed
)
copy /Y "Start-TagAI-Browser.bat" "dist\TagAI-Windows\TagAI-Browser.bat" >nul
if errorlevel 1 (
    echo [ERROR] Could not copy TagAI-Browser.bat.
    goto :failed
)

echo [4/4] Creating the double-click Windows launcher package...
node scripts\package-exe.js
if errorlevel 1 (
    echo [ERROR] Windows launcher packaging failed.
    goto :failed
)

rem Do not report success unless every required launcher artifact exists.
for %%F in ("dist\TagAI-Windows\server.js" "dist\TagAI-Windows\index.html" "dist\TagAI-Windows\windows-launcher.cjs" "dist\TagAI-Windows\launcher-health.cjs" "dist\TagAI-Windows\TagAI.bat" "dist\TagAI-Windows\TagAI-Browser.bat" "dist\TagAI-Windows\TagAI-Silent.vbs" "dist\TagAI-Windows\package.json") do (
    if not exist "%%~F" (
        echo [ERROR] Required package artifact is missing: %%~F
        goto :failed
    )
)
if not exist "dist\TagAI-Windows\assets\" (
    echo [ERROR] Packaged frontend assets are missing.
    goto :failed
)

echo.
echo ========================================================
echo   BUILD COMPLETE!
echo   Windows launcher package located at: dist\TagAI-Windows\
echo   Double click 'TagAI-Silent.vbs' for an app-style window,
echo   or 'TagAI.bat' to see the startup log.
echo ========================================================
if /I "%~1"=="/noninteractive" goto :done
pause
:done
endlocal
exit /b 0

:failed
set "BUILD_ERROR=%errorlevel%"
if "%BUILD_ERROR%"=="0" set "BUILD_ERROR=1"
echo.
echo [FAILED] Windows launcher build stopped. No success is reported.
if /I not "%~1"=="/noninteractive" pause
endlocal & exit /b %BUILD_ERROR%
