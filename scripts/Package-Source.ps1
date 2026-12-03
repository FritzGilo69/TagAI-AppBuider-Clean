[CmdletBinding()]
param(
    [string]$OutputPath = '..\TagAI-AppBuilder-source.zip'
)

$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Get-Location).Path).TrimEnd('\', '/')
$output = [System.IO.Path]::GetFullPath($OutputPath)
$tempOutput = "$output.tmp.zip"

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'package.json')) -or
    -not (Test-Path -LiteralPath (Join-Path $projectRoot 'package-lock.json'))) {
    throw 'Run this script from the TagAI project root.'
}
if (-not [System.IO.Path]::GetExtension($output).Equals('.zip', [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'OutputPath must use the .zip extension.'
}
if ($output.Equals($projectRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'OutputPath cannot be the project root.'
}

$excludedDirectories = @('.git', 'node_modules', 'dist', 'build', 'coverage', '.tagai-npm-cache', '.aistudio', '.tagai_storage', '.tagai', '.vite', 'scratch', 'TagAI-Windows')
$files = Get-ChildItem -LiteralPath $projectRoot -File -Recurse -Force | Where-Object {
    $item = $_
    $relative = $item.FullName.Substring($projectRoot.Length).TrimStart('\', '/')
    $parts = $relative -split '[\\/]'
    $isExcludedDirectory = @($parts | Where-Object { $excludedDirectories -contains $_ }).Count -gt 0
    $isSecretEnv = ($item.Name -match '^\.env(?:\.|$)') -and ($item.Name -ne '.env.example')
    $isLink = ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
    $isOutput = $item.FullName.Equals($output, [System.StringComparison]::OrdinalIgnoreCase) -or
        $item.FullName.Equals($tempOutput, [System.StringComparison]::OrdinalIgnoreCase)
    -not ($isExcludedDirectory -or $isSecretEnv -or $isLink -or $isOutput -or $item.Name.EndsWith('.log', [System.StringComparison]::OrdinalIgnoreCase))
}

if (-not ($files | Where-Object { $_.Name -eq '.env.example' })) {
    throw 'Required .env.example is missing; refusing to create an incomplete source archive.'
}
if (Test-Path -LiteralPath $tempOutput) { Remove-Item -LiteralPath $tempOutput -Force }
$parent = Split-Path -Parent $output
if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($tempOutput, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($projectRoot.Length).TrimStart('\', '/').Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive,
            $file.FullName,
            $relative,
            [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }
} finally {
    $archive.Dispose()
}

$check = [System.IO.Compression.ZipFile]::OpenRead($tempOutput)
try {
    $entries = @($check.Entries | ForEach-Object { $_.FullName })
    if ($entries -notcontains '.env.example') { throw 'Archive validation failed: .env.example is missing.' }
    if ($entries | Where-Object { $_ -match '(^|/)\.env(?:\.|$)' -and $_ -ne '.env.example' }) {
        throw 'Archive validation failed: a private .env file was included.'
    }
    if ($entries | Where-Object { $_ -match '(^|/)(node_modules|\.git|\.tagai-npm-cache|\.tagai_storage|\.tagai)(/|$)' }) {
        throw 'Archive validation failed: an excluded dependency, cache, or private TagAI data directory was included.'
    }
} finally {
    $check.Dispose()
}
Move-Item -LiteralPath $tempOutput -Destination $output -Force
Write-Host "Source archive created and inspected: $output" -ForegroundColor Green
Write-Host "Included files: $($files.Count)" -ForegroundColor Green
