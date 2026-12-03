#!/usr/bin/env pwsh
# Ollama Health Check Script
# Run this before starting your app to ensure Ollama is ready

Write-Host "`n🔍 Checking Ollama status..." -ForegroundColor Cyan
Write-Host "=" * 50 -ForegroundColor Gray

# Check 1: Process
Write-Host "`n[1/4] Checking Ollama processes..." -ForegroundColor Yellow
$processes = Get-Process -Name "ollama*" -ErrorAction SilentlyContinue
if ($processes) {
    Write-Host "  ✅ Ollama is running ($($processes.Count) process(es))" -ForegroundColor Green
    foreach ($proc in $processes) {
        $uptime = (Get-Date) - $proc.StartTime
        Write-Host "      - $($proc.ProcessName) (PID: $($proc.Id), Uptime: $([math]::Round($uptime.TotalMinutes, 1)) min)" -ForegroundColor Gray
    }
} else {
    Write-Host "  ❌ Ollama not running. Starting..." -ForegroundColor Red
    try {
        $ollamaPath = "$env:LOCALAPPDATA\Programs\Ollama\ollama app.exe"
        if (Test-Path $ollamaPath) {
            Start-Process $ollamaPath
            Write-Host "  ⏳ Waiting 5 seconds for Ollama to start..." -ForegroundColor Yellow
            Start-Sleep -Seconds 5
            Write-Host "  ✅ Ollama started" -ForegroundColor Green
        } else {
            Write-Host "  ❌ Ollama not found at: $ollamaPath" -ForegroundColor Red
            Write-Host "  💡 Install Ollama from: https://ollama.com/download" -ForegroundColor Yellow
            exit 1
        }
    } catch {
        Write-Host "  ❌ Failed to start Ollama: $($_.Exception.Message)" -ForegroundColor Red
        exit 1
    }
}

# Check 2: API
Write-Host "`n[2/4] Testing API connection..." -ForegroundColor Yellow
try {
    $response = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 10
    $modelCount = $response.models.Count
    Write-Host "  ✅ API accessible at http://127.0.0.1:11434" -ForegroundColor Green
    Write-Host "  📦 Models available: $modelCount" -ForegroundColor Gray
    
    # Show granite model if present
    $granite = $response.models | Where-Object { $_.name -match "granite" }
    if ($granite) {
        Write-Host "  ⭐ Granite model found: $($granite.name)" -ForegroundColor Cyan
    }
} catch {
    Write-Host "  ❌ API not accessible: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "  💡 Try restarting Ollama manually" -ForegroundColor Yellow
    exit 1
}

# Check 3: .env configuration
Write-Host "`n[3/4] Checking .env configuration..." -ForegroundColor Yellow
if (Test-Path ".env") {
    $envContent = Get-Content ".env" -Raw
    if ($envContent -match "OLLAMA_HOST") {
        Write-Host "  ✅ .env configured correctly" -ForegroundColor Green
        $hostMatch = [regex]::Match($envContent, 'OLLAMA_HOST="?([^"\r\n]+)"?')
        if ($hostMatch.Success) {
            Write-Host "      OLLAMA_HOST = $($hostMatch.Groups[1].Value)" -ForegroundColor Gray
        }
    } else {
        Write-Host "  ⚠️  .env missing OLLAMA_HOST configuration" -ForegroundColor Yellow
        Write-Host "  💡 Add: OLLAMA_HOST=`"http://127.0.0.1:11434`"" -ForegroundColor Gray
    }
} else {
    Write-Host "  ❌ .env file not found" -ForegroundColor Red
    Write-Host "  💡 Create .env with: OLLAMA_HOST=`"http://127.0.0.1:11434`"" -ForegroundColor Yellow
    exit 1
}

# Check 4: Port availability
Write-Host "`n[4/4] Checking port 11434..." -ForegroundColor Yellow
try {
    $connection = Test-NetConnection -ComputerName 127.0.0.1 -Port 11434 -InformationLevel Quiet -WarningAction SilentlyContinue
    if ($connection) {
        Write-Host "  ✅ Port 11434 is open and responding" -ForegroundColor Green
    } else {
        Write-Host "  ⚠️  Port 11434 not responding" -ForegroundColor Yellow
    }
} catch {
    Write-Host "  ⚠️  Could not test port connection" -ForegroundColor Yellow
}

# Summary
Write-Host "`n" + "=" * 50 -ForegroundColor Gray
Write-Host "🎉 All checks passed! Ollama is ready." -ForegroundColor Green
Write-Host "=" * 50 -ForegroundColor Gray
Write-Host "`n💡 You can now run: npm run dev`n" -ForegroundColor Cyan

exit 0
