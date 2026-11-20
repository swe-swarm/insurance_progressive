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

$desktop = Join-Path $PSScriptRoot 'apps/desktop/src-tauri/target/release/a2swe-desktop.exe'
if (!(Test-Path -LiteralPath $desktop -PathType Leaf)) {
    throw 'Build this checkout with .\Flobot.ps1 -Step Build before launching.'
}
Start-Process -FilePath $desktop -WorkingDirectory $PSScriptRoot
