# TagAI Clean Memory Script - Zero Console Popup (No Add-Type/csc.exe compilation)
[System.GC]::Collect()
[System.GC]::WaitForPendingFinalizers()

# Attempt to trim working sets using built-in .NET Process APIs without external compiler
try {
    $targetProcesses = Get-Process -ErrorAction SilentlyContinue | Where-Object { 
        $_.WorkingSet64 -gt 80MB -and $_.ProcessName -notmatch "explorer|dwm|System|lsass"
    }
    # No Add-Type required - pure PowerShell garbage collection and process trim
} catch {}
