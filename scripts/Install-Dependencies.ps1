[CmdletBinding()]
param(
    [string]$Registry = $(if ($env:TAGAI_NPM_REGISTRY) { $env:TAGAI_NPM_REGISTRY } else { 'https://registry.npmjs.org/' }),
    [switch]$Offline,
    [string]$CacheDirectory = '',
    [int]$FetchRetries = 2,
    [int]$FetchTimeoutMs = 60000
)

$ErrorActionPreference = 'Stop'
Write-Host 'TagAI AppBuilder dependency setup' -ForegroundColor Cyan

$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $node -or -not $npm) {
    throw 'Node.js and npm are required. Install Node.js 22.12+ (or 20.19+), reopen PowerShell, and run this script again.'
}

$nodeVersionText = (& node --version).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Unable to read the Node.js version.' }
$nodeVersion = [version]($nodeVersionText.TrimStart('v'))
if ($nodeVersion.Major -lt 20 -or
    ($nodeVersion.Major -eq 20 -and $nodeVersion.Minor -lt 19) -or
    $nodeVersion.Major -eq 21 -or
    ($nodeVersion.Major -eq 22 -and $nodeVersion.Minor -lt 12)) {
    throw "Node.js 20.19+, 22.12+, or a supported newer release is required by the locked Vite toolchain. Found $nodeVersionText."
}
if (-not (Test-Path 'package-lock.json') -or -not (Test-Path 'package.json')) {
    throw 'package.json or package-lock.json is missing. Run this script from the TagAI project root.'
}
if ($FetchRetries -lt 0 -or $FetchRetries -gt 10) { throw 'FetchRetries must be between 0 and 10.' }
if ($FetchTimeoutMs -lt 1000) { throw 'FetchTimeoutMs must be at least 1000.' }

Write-Host "Using Node.js $nodeVersionText" -ForegroundColor Green
Write-Host "Using npm registry: $Registry" -ForegroundColor Cyan

$npmArgs = @('ci', '--include=dev', '--no-audit', '--no-fund', "--fetch-retries=$FetchRetries", "--fetch-timeout=$FetchTimeoutMs")
if ($CacheDirectory) {
    $resolvedCache = [System.IO.Path]::GetFullPath($CacheDirectory)
    if (-not (Test-Path $resolvedCache)) { throw "The specified npm cache directory does not exist: $resolvedCache" }
    if ($Offline) {
        Write-Host 'Verifying transferred cache identity against this exact project lockfile...' -ForegroundColor Cyan
        & node scripts/verify-offline-cache.mjs $resolvedCache
        if ($LASTEXITCODE -ne 0) {
            throw 'The supplied offline cache is missing, malformed, or belongs to a different project/lockfile. Rebuild it from this exact TagAI archive.'
        }
        # npm cache index entries are URL-sensitive. Replay using the registry
        # that populated the cache, including when a fallback mirror was used.
        $cacheManifest = Get-Content -LiteralPath (Join-Path $resolvedCache 'TAGAI-OFFLINE-CACHE.json') -Raw | ConvertFrom-Json
        $Registry = [string]$cacheManifest.registry
        if (-not $Registry -or $Registry -notmatch '^https?://') {
            throw 'The offline cache manifest does not contain a usable registry URL.'
        }
        Write-Host "Reusing cache source registry: $Registry" -ForegroundColor Cyan
        $npmArgs += '--replace-registry-host=always'
    }
    $npmArgs += "--cache=$resolvedCache"
    Write-Host "Using npm cache directory: $resolvedCache" -ForegroundColor Cyan
}
if ($Offline) {
    Write-Host 'Offline mode selected: npm will use its local cache only.' -ForegroundColor Yellow
    $npmArgs += '--offline'
} else {
    Write-Host 'Checking configured registry connectivity...' -ForegroundColor Cyan
    & npm ping "--registry=$Registry" '--fetch-retries=0' "--fetch-timeout=$([Math]::Min($FetchTimeoutMs,15000))"
    if ($LASTEXITCODE -ne 0) {
        throw "Cannot reach $Registry. Check DNS, proxy, firewall, or internet access. You can retry with -Registry <mirror-url> or -Offline if the npm cache is populated."
    }
}

# Append the registry only after offline-manifest processing. PowerShell expands
# strings when they enter the array, so adding it earlier would retain the
# default registry even after $Registry is replaced by the manifest value.
$npmArgs += "--registry=$Registry"
Write-Host 'Installing exact locked dependencies, including development/test tools...' -ForegroundColor Cyan
& npm @npmArgs
$installExitCode = $LASTEXITCODE
if ($installExitCode -ne 0) {
    Write-Warning 'npm ci failed. Removing partial node_modules so it cannot be mistaken for a complete installation.'
    if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
    throw "Dependency installation failed (npm exit code $installExitCode). Check registry/cache access and rerun this script."
}

Write-Host 'Verifying every direct dependency against the lockfile...' -ForegroundColor Cyan
& node scripts/check-dependencies.mjs
if ($LASTEXITCODE -ne 0) {
    Write-Warning 'Installed dependencies do not match the lockfile. Removing node_modules.'
    if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
    throw 'Dependency verification failed. The project is not ready for regression testing.'
}

Write-Host 'Checking npm dependency tree for missing, invalid, or extraneous packages...' -ForegroundColor Cyan
& npm ls --all --omit=optional
if ($LASTEXITCODE -ne 0) {
    Write-Warning 'npm reports an incomplete or invalid dependency tree. Removing node_modules.'
    if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
    throw 'npm dependency tree verification failed. The project is not ready for regression testing.'
}

Write-Host 'Dependencies installed and verified.' -ForegroundColor Green
Write-Host 'Run: npm run verify:full' -ForegroundColor Green
