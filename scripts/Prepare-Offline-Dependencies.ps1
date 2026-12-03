[CmdletBinding()]
param(
    [string]$Registry = $(if ($env:TAGAI_NPM_REGISTRY) { $env:TAGAI_NPM_REGISTRY } else { 'https://registry.npmjs.org/' }),
    [string[]]$FallbackRegistries = @('https://registry.npmmirror.com/', 'https://repo.huaweicloud.com/repository/npm/', 'https://mirrors.cloud.tencent.com/npm/'),
    [string]$CacheDirectory = '.tagai-npm-cache',
    [string]$OutputPath = '..\TagAI-npm-offline-cache.zip'
)

$ErrorActionPreference = 'Stop'
Write-Host 'TagAI offline dependency cache preparation' -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js 22.12+ (or 20.19+) with npm before preparing the cache.'
}
if (-not (Test-Path 'package.json') -or -not (Test-Path 'package-lock.json')) {
    throw 'Run this script from the TagAI project root; package.json/package-lock.json are missing.'
}

$projectRoot = [System.IO.Path]::GetFullPath((Get-Location).Path).TrimEnd('\', '/')
$cache = [System.IO.Path]::GetFullPath($CacheDirectory)
$output = [System.IO.Path]::GetFullPath($OutputPath)
$separator = [System.IO.Path]::DirectorySeparatorChar
$projectPrefix = $projectRoot + $separator
$cachePrefix = $cache.TrimEnd('\', '/') + $separator

# The preparation script deletes and recreates its cache directory. Restrict it
# to a dedicated first-level .tagai-* directory so values such as '.', '..',
# 'src', or 'node_modules' can never erase project files.
$cacheParent = [System.IO.Path]::GetDirectoryName($cache.TrimEnd('\', '/'))
$cacheName = [System.IO.Path]::GetFileName($cache.TrimEnd('\', '/'))
if (-not $cacheParent.Equals($projectRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
    -not $cacheName.StartsWith('.tagai-', [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "CacheDirectory must be a dedicated first-level .tagai-* folder inside the project root. Received: $cache"
}
if ($cache.Equals($projectRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'CacheDirectory cannot be the project root.'
}
if (-not [System.IO.Path]::GetExtension($output).Equals('.zip', [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'OutputPath must use the .zip extension.'
}
if ($output.Equals($cache, [System.StringComparison]::OrdinalIgnoreCase) -or $output.StartsWith($cachePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'OutputPath must be outside CacheDirectory.'
}
$protectedFiles = @('package.json', 'package-lock.json', 'README.md', 'REMAINING_ISSUES.md')
foreach ($protectedFile in $protectedFiles) {
    $protectedPath = [System.IO.Path]::GetFullPath((Join-Path $projectRoot $protectedFile))
    if ($output.Equals($protectedPath, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "OutputPath cannot overwrite protected project file: $protectedFile"
    }
}

# Never serialize credentials or query tokens into the portable manifest.
$registries = @($Registry) + @($FallbackRegistries)
$normalizedRegistries = @()
foreach ($candidate in $registries) {
    if (-not $candidate) { continue }
    $candidate = $candidate.Trim()
    $parsedRegistry = $null
    if (-not [System.Uri]::TryCreate($candidate, [System.UriKind]::Absolute, [ref]$parsedRegistry) -or
        $parsedRegistry.Scheme -notin @('http', 'https') -or
        -not $parsedRegistry.Host -or $parsedRegistry.UserInfo -or
        $parsedRegistry.Query -or $parsedRegistry.Fragment) {
        throw "Registry must be a public HTTP(S) URL without credentials, query, or fragment: $candidate"
    }
    $normalized = $parsedRegistry.AbsoluteUri.TrimEnd('/') + '/'
    if (-not ($normalizedRegistries | Where-Object { $_ -ieq $normalized })) { $normalizedRegistries += $normalized }
}
if ($normalizedRegistries.Count -eq 0) { throw 'At least one valid npm registry must be configured.' }
$registries = $normalizedRegistries
$Registry = $registries[0]

if (Test-Path -LiteralPath $cache) {
    $cacheItem = Get-Item -LiteralPath $cache -Force
    if (($cacheItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw 'CacheDirectory cannot be a symbolic link, junction, or other reparse point.'
    }
    if (-not $cacheItem.PSIsContainer) { throw 'CacheDirectory exists but is not a directory.' }
    $nestedReparsePoint = Get-ChildItem -LiteralPath $cache -Force -Recurse -ErrorAction Stop |
        Where-Object { ($_.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0 } |
        Select-Object -First 1
    if ($nestedReparsePoint) { throw "CacheDirectory contains a symbolic link or reparse point: $($nestedReparsePoint.FullName)" }
    Remove-Item -LiteralPath $cache -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $cache | Out-Null

Write-Host "Downloading exact lockfile artifacts into $cache" -ForegroundColor Cyan
# package-lock.json pins exact versions and integrity hashes. Try the official
# registry first, then independent mirrors. npm verifies each downloaded tarball
# against the lockfile integrity field; never rewrite package.json/package-lock.
$registries = @($Registry) + @($FallbackRegistries)
$registries = @($registries | Where-Object { $_ } | ForEach-Object { $_.Trim().TrimEnd('/') + '/' } | Select-Object -Unique)
$installed = $false
$attemptErrors = @()
foreach ($candidate in $registries) {
    Write-Host "Trying npm registry: $candidate" -ForegroundColor Cyan
    if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
    & npm ci --include=dev --no-audit --no-fund --prefer-online --fetch-retries=1 --fetch-timeout=30000 "--registry=$candidate" '--replace-registry-host=always' "--cache=$cache"
    if ($LASTEXITCODE -eq 0) {
        $Registry = $candidate
        $installed = $true
        Write-Host "Dependency download succeeded through $candidate" -ForegroundColor Green
        break
    }
    $attemptErrors += "$candidate (npm exit $LASTEXITCODE)"
    Write-Warning "Registry attempt failed: $candidate. Retaining valid cache entries and trying the next registry."
}
if (-not $installed) {
    if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
    throw "npm ci failed against all configured registries: $($attemptErrors -join '; '). The offline cache is incomplete; do not transfer it. Check DNS, proxy, firewall, or network access."
}

try {
    Write-Host 'Verifying installed dependency tree before exporting cache...' -ForegroundColor Cyan
    & node scripts/check-dependencies.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Direct dependency verification failed; cache export cancelled.' }
    & npm ls --all --omit=optional
    if ($LASTEXITCODE -ne 0) { throw 'npm dependency tree is incomplete; cache export cancelled.' }

    Write-Host 'Verifying npm cache contents...' -ForegroundColor Cyan
    & npm cache verify "--cache=$cache"
    if ($LASTEXITCODE -ne 0) { throw 'npm cache verification failed; cache export cancelled.' }

    $lockHash = (Get-FileHash -Algorithm SHA256 -LiteralPath 'package-lock.json').Hash.ToLowerInvariant()
    $manifest = [ordered]@{
        format = 'tagai-npm-offline-cache-v1'
        project = (Get-Content 'package.json' -Raw | ConvertFrom-Json).name
        version = (Get-Content 'package.json' -Raw | ConvertFrom-Json).version
        lockfileSha256 = $lockHash
        nodeVersion = (& node --version).Trim()
        npmVersion = (& npm --version).Trim()
        platform = [ordered]@{ os = (& node -p 'process.platform').Trim(); arch = (& node -p 'process.arch').Trim() }
        registry = $Registry
        createdUtc = [DateTime]::UtcNow.ToString('o')
    }
    $manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $cache 'TAGAI-OFFLINE-CACHE.json') -Encoding UTF8
    & node scripts/verify-offline-cache.mjs $cache
    if ($LASTEXITCODE -ne 0) { throw 'The exported npm cache does not contain every lockfile tarball; cache export cancelled.' }
} catch {
    if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
    throw
}

$parent = Split-Path -Parent $output
if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
$tempOutput = "$output.tmp.zip"
if (Test-Path $tempOutput) { Remove-Item $tempOutput -Force }
try {
    Compress-Archive -Path (Join-Path $cache '*') -DestinationPath $tempOutput -CompressionLevel Optimal
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::OpenRead($tempOutput)
    try {
        $entries = @($archive.Entries | ForEach-Object { $_.FullName })
        if ($entries -notcontains 'TAGAI-OFFLINE-CACHE.json') {
            throw 'The generated ZIP is missing TAGAI-OFFLINE-CACHE.json.'
        }
        if (-not ($entries | Where-Object { $_ -like '_cacache/*' })) {
            throw 'The generated ZIP contains no npm _cacache entries; refusing to publish an empty dependency bundle.'
        }
    } finally { $archive.Dispose() }
    # Replace the previous bundle only after the new archive has been created and inspected.
    Move-Item -LiteralPath $tempOutput -Destination $output -Force
} catch {
    if (Test-Path $tempOutput) { Remove-Item $tempOutput -Force }
    throw
}

# node_modules is deliberately removed only after a verified archive exists.
if (Test-Path 'node_modules') { Remove-Item 'node_modules' -Recurse -Force }
Write-Host "Offline cache bundle created and inspected: $output" -ForegroundColor Green
Write-Host 'Transfer this ZIP together with the TagAI source ZIP. Extract the cache ZIP, then run:' -ForegroundColor Yellow
Write-Host '.\scripts\Install-Dependencies.ps1 -Offline -CacheDirectory <extracted-cache-folder>' -ForegroundColor Yellow
