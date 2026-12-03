# TagAI Cleanup Script
# This script removes build artifacts and temporary files to reduce folder size

Write-Host "TagAI Cleanup Script" -ForegroundColor Cyan
Write-Host "===================" -ForegroundColor Cyan
Write-Host ""

# Function to get folder size
function Get-FolderSize {
    param([string]$Path)
    if (Test-Path $Path) {
        $size = (Get-ChildItem $Path -Recurse -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
        return [math]::Round($size / 1MB, 2)
    }
    return 0
}

# Calculate initial size
$initialSize = Get-FolderSize "."
Write-Host "Initial folder size: $initialSize MB" -ForegroundColor Yellow
Write-Host ""

# Clean dist folder (except index.html if you need it)
if (Test-Path "dist") {
    $distSize = Get-FolderSize "dist"
    Write-Host "Removing dist/ folder ($distSize MB)..." -ForegroundColor Green
    Remove-Item -Recurse -Force dist -ErrorAction SilentlyContinue
}

# Clean .aistudio artifacts folder
if (Test-Path ".aistudio") {
    $aistudioSize = Get-FolderSize ".aistudio"
    Write-Host "Removing .aistudio/ folder ($aistudioSize MB)..." -ForegroundColor Green
    Remove-Item -Recurse -Force .aistudio -ErrorAction SilentlyContinue
}

# Clean .tagai_storage/preview-workspaces (can be large)
if (Test-Path ".tagai_storage/preview-workspaces") {
    $previewSize = Get-FolderSize ".tagai_storage/preview-workspaces"
    Write-Host "Removing .tagai_storage/preview-workspaces/ ($previewSize MB)..." -ForegroundColor Green
    Remove-Item -Recurse -Force .tagai_storage/preview-workspaces -ErrorAction SilentlyContinue
}

# Optional: Clean node_modules (uncomment if needed)
# if (Test-Path "node_modules") {
#     $nodeSize = Get-FolderSize "node_modules"
#     Write-Host "Removing node_modules/ folder ($nodeSize MB)..." -ForegroundColor Green
#     Remove-Item -Recurse -Force node_modules -ErrorAction SilentlyContinue
# }

Write-Host ""
$finalSize = Get-FolderSize "."
$saved = $initialSize - $finalSize
Write-Host "Final folder size: $finalSize MB" -ForegroundColor Yellow
Write-Host "Space saved: $saved MB" -ForegroundColor Green
Write-Host ""
Write-Host "Cleanup complete! Run 'npm run build' to rebuild if needed." -ForegroundColor Cyan
