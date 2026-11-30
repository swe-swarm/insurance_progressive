#Requires -Version 5.1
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
if ($PSVersionTable.PSVersion -lt [version]'7.2') {
    $pwsh = Get-Command pwsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $pwsh) {
        throw 'PowerShell 7.2 or later is required. Install it with: winget install --id Microsoft.PowerShell --exact'
    }
    $runtimeVersion = & $pwsh.Source -NoLogo -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
    if ($LASTEXITCODE -ne 0 -or [version]$runtimeVersion -lt [version]'7.2') {
        throw 'Upgrade PowerShell with: winget upgrade --id Microsoft.PowerShell --exact'
    }
    $arguments = @('-NoLogo', '-NoProfile', '-File', $PSCommandPath, '-Profile', $Profile, '-Step', $Step)
    if ($NativeOnly) { $arguments += '-NativeOnly' }
    if ($CertificateThumbprint) { $arguments += @('-CertificateThumbprint', $CertificateThumbprint) }
    & $pwsh.Source @arguments
    exit $LASTEXITCODE
}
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
$repoPath = (Resolve-Path -LiteralPath $PSScriptRoot).ProviderPath.ToUpperInvariant()
$digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($repoPath)))
$mutex = [Threading.Mutex]::new($false, "Local\a2swe-toolbox-$digest")
$ownsMutex = $false
try {
    try { $ownsMutex = $mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) {
        Write-Host 'Waiting for the current Flobot build to finish...'
        try { $ownsMutex = $mutex.WaitOne([TimeSpan]::FromHours(2)) }
        catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
        if (-not $ownsMutex) { throw 'Timed out waiting for the current Flobot build.' }
    }
} finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
if (!(Test-Path -LiteralPath $desktop -PathType Leaf) -or !(Test-Path -LiteralPath $worker -PathType Leaf)) {
    Write-Host 'Building Flobot for the first launch...'
    $options = @{ Step = 'NativeBuild'; NoUprev = $true }
    if ($CertificateThumbprint) { $options.CertificateThumbprint = $CertificateThumbprint }
    & $toolbox @options
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    if (!(Test-Path -LiteralPath $desktop -PathType Leaf) -or !(Test-Path -LiteralPath $worker -PathType Leaf)) {
        throw 'The Flobot build did not produce both application executables.'
    }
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
