#Requires -Version 7.2
[CmdletBinding()]
param(
    [ValidateSet('flobot-analyst', 'flobot-flashcard', 'flobot-swe', 'flobot-claims')]
    [string]$Profile = 'flobot-analyst',
    [ValidateSet('Launch', 'Build', 'Setup')]
    [string]$Step = 'Launch',
    [switch]$NativeOnly,
    [string]$CertificateThumbprint
)

$ErrorActionPreference = 'Stop'
$env:A2SWE_WORKSPACE = $PSScriptRoot
$env:FLOBOT_PROFILE = $Profile
$env:A2SWE_DESKTOP_CHANNEL = $Profile
if ($NativeOnly) { $env:A2SWE_NATIVE_ONLY = '1' }

$toolbox = Join-Path $PSScriptRoot 'scripts/toolbox.ps1'
if ($Step -eq 'Setup') {
    & $toolbox -Step Deps -NoUprev
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    if (!$NativeOnly) {
        Push-Location -LiteralPath $PSScriptRoot
        try {
            & npm.cmd ci --ignore-scripts
            if ($LASTEXITCODE) { exit $LASTEXITCODE }
            & npm.cmd --prefix library/integrations/copilot ci --ignore-scripts
            if ($LASTEXITCODE) { exit $LASTEXITCODE }
        } finally {
            Pop-Location
        }
    }
    exit 0
}
if ($Step -eq 'Build') {
    $options = @{ Step = 'NativeBuild'; NoUprev = $true }
    if ($CertificateThumbprint) { $options.CertificateThumbprint = $CertificateThumbprint }
    & $toolbox @options
    exit $LASTEXITCODE
}

$build = Join-Path $PSScriptRoot 'apps/desktop/src-tauri/target/release'
$desktop = Join-Path $build 'a2swe-desktop.exe'
$worker = Join-Path $build 'A2swe.Production.exe'
if (!(Test-Path -LiteralPath $desktop -PathType Leaf) -or !(Test-Path -LiteralPath $worker -PathType Leaf)) {
    throw 'Build this checkout with .\Flobot.ps1 -Step Build before launching.'
}

# Windows locks running executables. Stage both release files together so a
# subsequent build can replace its own outputs while Flobot is open.
$runtimeRoot = Join-Path $PSScriptRoot '.a2swe/runtime'
$desktopHash = (Get-FileHash -LiteralPath $desktop).Hash
$workerHash = (Get-FileHash -LiteralPath $worker).Hash
$runtime = Join-Path $runtimeRoot "$desktopHash-$workerHash"
if (!(Test-Path -LiteralPath $runtime -PathType Container)) {
    $staging = Join-Path $runtimeRoot ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $staging -Force | Out-Null
    try {
        Copy-Item -LiteralPath $desktop, $worker -Destination $staging
        try { [IO.Directory]::Move($staging, $runtime) }
        catch [IO.IOException] {
            if (!(Test-Path -LiteralPath $runtime -PathType Container)) { throw }
        }
    } finally {
        if (Test-Path -LiteralPath $staging) {
            Get-ChildItem -LiteralPath $staging -File | Remove-Item
            Remove-Item -LiteralPath $staging
        }
    }
}
Start-Process -FilePath (Join-Path $runtime 'a2swe-desktop.exe') -WorkingDirectory $PSScriptRoot
