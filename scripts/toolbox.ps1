#Requires -Version 7.2
<#
.SYNOPSIS
a2swe Windows toolbox: dependencies, uprev, clean no-cache production Tauri build
(native NSIS .exe, MSI, MSIX and NuGet), install, launch and verify, with full logging.

.DESCRIPTION
One entry point for the Windows release workflow of the a2swe desktop app
(apps/desktop, Tauri 2). Modeled on DarbotLM/clippyclaw scripts
(Invoke-ClippyClawTauriNative.ps1 / clippyclaw.ps1): timestamped line log plus
PowerShell transcript, explicit exit-code checks on every external command,
deterministic stop of running instances before install/launch, and a final
verification of the installed, running build.

Steps (run in this order when -Step All, the default):
  Deps     Install/verify Git, Node (>= 26.13), Python (3.15 by default,
           with a python3 alias), FFmpeg/FFprobe, Rust/cargo, the MSVC desktop toolchain and the
           Windows SDK packaging tools (makeappx, signtool). The toolbox uses
           official Node archives and WinGet for missing system tools. The renderer
           uses the separate Python version and speech lock in template/.
           Windows renderer packages are built from verified fork source with the active gh login.
  Clean    Stops running a2swe instances, removes node_modules (root, docs,
           Copilot integration, desktop), apps/desktop/dist and the whole
           apps/desktop/src-tauri/target tree. npm uses a fresh, throwaway cache
           directory for this run (deleted at the end) with --prefer-online, so
           no cached npm tarballs are reused. Cargo uses a fresh registry and
           a clean release target for a full run.
  Uprev    Bumps the version (default: patch) in every version source and keeps
           them in sync: package.json / package-lock.json (root + packages/core),
           packages/core/package.json, apps/desktop package.json + lock,
           library/integrations/copilot package.json + lock, Cargo.toml,
           Cargo.lock (a2swe-desktop entry), tauri.conf.json,
           library/plugins/a2swe/plugin.json and the MCP server version.
  Gate     Mirrors .github/workflows (core-validate + product-docs-validate):
           npm ci, contracts:check, build (typecheck), npm test, Copilot
           integration ci/typecheck/test, docs ci/typecheck/build (skip with
           -SkipDocs). Fails on any red step.
  Build    npm ci for apps/desktop, then `tauri build --ci --bundles nsis,msi`
           (release, custom-protocol) -> NSIS setup .exe and MSI, then runs Package.
  NativeBuild Builds the same React frontend using verified standalone esbuild,
           publishes the native .NET worker and uses pinned official cargo-tauri
           to create NSIS, MSIX and NuGet without Node/npm or cached dist.
           Does not install, launch or stop apps.
  Package  Packs a native MSIX plus the A2swe.Agent.Client and A2swe.Desktop
           NuGet packages from the current release binary. The installers and
           packages are signed alongside the NSIS and MSI installers when
           -CertificateThumbprint
           is given (an existing cert
           in your store); otherwise it is an unsigned package whose publisher
           carries the Windows unsigned-package OID, installable with
           Add-AppxPackage -AllowUnsigned (Developer Mode). The toolbox never
           creates, imports or trusts certificates.
  NuGet    Packs the actual .NET 10 native protocol client, matching desktop
           executable, contracts and integrity manifest; no publication or install.
  Install  Installs the NSIS .exe silently per-user (default) or the MSIX
           (-InstallKind Msix). Upgrades in place; no side-by-side copies.
  Launch   Starts the installed app.
  Workspace Registers this verified source workspace for installed Start-menu launches.
           Also runs automatically after a successful Install. No downloads or app restart.
  Verify   Process alive, main window "Progressive Insurance | Flobot" visible and
           responding, installed exe ProductVersion and registry/Appx version
           equal the repo version, artifacts SHA256 written to the log.

Exit codes: 0 ok, 1 unexpected error, 2 dependency needs user action,
3 gate failed, 4 build/package failed, 5 install failed, 6 launch/verify failed.

.EXAMPLE
pwsh -File .\scripts\toolbox.ps1                       # full release run, patch uprev
.EXAMPLE
pwsh -File .\scripts\toolbox.ps1 -Step Node -NoUprev -RepoRoot G:\a2swe
.EXAMPLE
pwsh -File $env:TEMP\a2swe-toolbox.ps1 -Step Node -RepoRoot G:\a2swe -RepoUrl https://github.com/DarbotLM/a2swe.git
.EXAMPLE
pwsh -File .\scripts\toolbox.ps1 -Step Deps            # just install/verify dependencies
.EXAMPLE
pwsh -File .\scripts\toolbox.ps1 -Step RenderDeps      # retry the locked narration environment
.EXAMPLE
pwsh -File .\scripts\toolbox.ps1 -NoUprev -SkipDocs    # rebuild current version
.EXAMPLE
pwsh -File .\scripts\toolbox.ps1 -Step Install,Launch,Verify -InstallKind Msix
#>
[CmdletBinding()]
param(
    [ValidateSet('All', 'Node', 'Deps', 'RenderDeps', 'Clean', 'Uprev', 'Gate', 'Build', 'NativeBuild', 'Package', 'NuGet', 'Install', 'Launch', 'Verify', 'Workspace')]
    [string[]]$Step = @('All'),

    [ValidateSet('Patch', 'Minor', 'Major')]
    [string]$Bump = 'Patch',
    [string]$Version,
    [switch]$NoUprev,

    [ValidatePattern('^\d+\.\d+(\.\d+)?$')]
    [string]$PythonVersion = '3.15',
    [ValidatePattern('^26\.\d+\.\d+$')]
    [string]$NodeVersion = '26.13.0',

    [ValidateSet('Nsis', 'Msix')]
    [string]$InstallKind = 'Nsis',
    [ValidateRange(0, 65535)]
    [int]$MsixRevision = 0,
    [ValidatePattern('^[A-Fa-f0-9]{40}$')]
    [string]$CertificateThumbprint,
    [string]$TimestampUrl = 'http://timestamp.digicert.com',

    [switch]$SkipDocs,
    [switch]$SkipClean,
    [switch]$SkipRenderDeps,
    [string]$KokoroOnnxModel,
    [switch]$IncludeGenaidAudio,
    [int]$LaunchTimeoutSeconds = 60,

    [string]$RepoRoot,
    [string]$CheckoutPath,
    [string]$RepoUrl = 'https://github.com/DarbotLM/a2swe.git',
    [string]$RepoRef = 'main',
    [string]$LogRoot = (Join-Path $env:LOCALAPPDATA 'a2swe\toolbox\logs'),
    [switch]$Help
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Set-StrictMode -Version 3.0
if ($Help) { Get-Help $PSCommandPath -Detailed; return }
. (Join-Path $PSScriptRoot 'workspace-registration.ps1')

# ---------------------------------------------------------------- constants
function Initialize-RepositoryPaths {
    $script:ProductName   = 'Progressive Flobot'
    $script:WindowTitle   = 'Progressive Insurance | Flobot'
    $script:DesktopDir    = Join-Path $RepoRoot 'apps\desktop'
    $script:TauriDir      = Join-Path $script:DesktopDir 'src-tauri'
    $script:TargetDir     = Join-Path $script:TauriDir 'target'
    $script:ReleaseDir    = Join-Path $script:TargetDir 'release'
    $script:BundleDir     = Join-Path $script:ReleaseDir 'bundle'
    $script:MsixDir       = Join-Path $script:BundleDir 'msix'
    $script:MsixName      = 'a2swe.desktop'
    $script:MsixPublisher = 'CN=a2swe, O=a2swe, OID.2.25.311729368913984317654407730594956997722=1'
}
$script:RunStartedAt  = Get-Date
$script:LogPath       = $null
$script:CacheRoot     = $null
$script:Artifacts     = [ordered]@{}
$script:LaunchedPid   = $null
$script:GateToolsReady = $false
$script:NativePayloadDirectory = $null
$script:NativePayloadConfig = $null
$script:NativePayloadManifest = $null

class ToolboxError : System.Exception {
    [int]$Code
    ToolboxError([string]$message, [int]$code) : base($message) { $this.Code = $code }
}
function Fail([string]$Message, [int]$Code = 1) { throw [ToolboxError]::new($Message, $Code) }

# ---------------------------------------------------------------- logging
function Initialize-Logging {
    New-Item -ItemType Directory -Force -Path $LogRoot | Out-Null
    $stamp = (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + "-$PID"
    $script:LogPath = Join-Path $LogRoot "toolbox-$stamp.log"
    $script:TranscriptPath = Join-Path $LogRoot "toolbox-$stamp.transcript.log"
    "timestamp`tlevel`tmessage" | Set-Content -Path $script:LogPath -Encoding UTF8
    try { Start-Transcript -Path $script:TranscriptPath -Force | Out-Null } catch { Write-Log 'WARN' "Transcript not started: $($_.Exception.Message)" }
}
function Stop-Logging { try { Stop-Transcript | Out-Null } catch { } }
function Write-Log {
    param([ValidateSet('INFO', 'WARN', 'ERROR', 'CMD', 'OK', 'STEP')][string]$Level, [string]$Message)
    $line = "{0}`t{1}`t{2}" -f (Get-Date).ToString('o'), $Level, ($Message -replace "`r?`n", ' ')
    if ($script:LogPath) { Add-Content -Path $script:LogPath -Value $line -Encoding UTF8 }
    $color = switch ($Level) { 'ERROR' { 'Red' } 'WARN' { 'Yellow' } 'OK' { 'Green' } 'STEP' { 'Cyan' } 'CMD' { 'DarkGray' } default { 'Gray' } }
    Write-Host "[$Level] $Message" -ForegroundColor $color
}
function Format-CommandLine([string]$FilePath, [string[]]$Arguments) {
    (@($FilePath) + @($Arguments) | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
}
function Invoke-Logged {
    param([string]$FilePath, [string[]]$Arguments = @(), [string]$WorkingDirectory = $RepoRoot, [int]$FailCode = 1, [switch]$AllowFailure)
    $display = Format-CommandLine $FilePath $Arguments
    Write-Log 'CMD' "$display (cwd: $WorkingDirectory)"
    Push-Location $WorkingDirectory
    try {
        $global:LASTEXITCODE = 0
        & $FilePath @Arguments 2>&1 | ForEach-Object { Write-Log 'CMD' ([string]$_) }
        $code = if ($null -ne $LASTEXITCODE) { [int]$LASTEXITCODE } else { 0 }
    } finally { Pop-Location }
    if ($code -ne 0 -and -not $AllowFailure) { Fail "Command failed with exit code ${code}: $display" $FailCode }
    if ($code -eq 0) { Write-Log 'OK' "Completed: $display" }
    return $code
}

# ---------------------------------------------------------------- helpers
function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $paths = @($script:PathPrefix) + ($script:OriginalPath -split ';') + ($machine -split ';') + ($user -split ';')
    $env:Path = ($paths | Where-Object { $_ } | Select-Object -Unique) -join ';'
}
$script:OriginalPath = $env:Path
$script:PathPrefix = @()
function Add-PathPrefix([string]$Dir) {
    if ($Dir -and (Test-Path $Dir) -and ($script:PathPrefix -notcontains $Dir)) { $script:PathPrefix = @($Dir) + $script:PathPrefix }
    Update-SessionPath
}
function Get-Tool([string[]]$Names) {
    foreach ($n in $Names) { $c = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { return $c.Source } }
    return $null
}
function Get-Npm { $n = Get-Tool @('npm.cmd'); if (-not $n) { Fail 'npm.cmd not found on PATH.' 2 }; return $n }
function Invoke-Winget {
    param([string]$Id, [string]$WingetVersion, [string[]]$Extra = @(), [switch]$Machine)
    $winget = Get-Tool @('winget.exe')
    if (-not $winget) { Fail "winget not available; install $Id manually." 2 }
    $scope = if ($Machine) { 'machine' } else { 'user' }
    $wargs = @('install', '--id', $Id, '--exact', '--source', 'winget', '--scope', $scope,
        '--silent', '--disable-interactivity', '--accept-package-agreements', '--accept-source-agreements') + $Extra
    if ($WingetVersion) { $wargs += @('--version', $WingetVersion) }
    $code = Invoke-Logged -FilePath $winget -Arguments $wargs -AllowFailure
    if ($code -ne 0 -and $code -ne -1978335189) { Fail "WinGet failed to install $Id (exit $code)." 2 }
    Update-SessionPath
}
function Initialize-Repository {
    $candidate = $null
    if ($RepoRoot) {
        $candidate = $RepoRoot
    } elseif ($CheckoutPath) {
        $candidate = $CheckoutPath
    } else {
        $adjacent = Join-Path $PSScriptRoot '..'
        $adjacentManifest = Join-Path $adjacent 'package.json'
        if ((Test-Path -LiteralPath $adjacentManifest -PathType Leaf) -and
            (Read-Json $adjacentManifest).name -eq 'a2swe') {
            $candidate = $adjacent
        }
    }
    if (-not $candidate) {
        Fail 'No a2swe checkout was detected. Pass -RepoRoot (for example, -RepoRoot G:\a2swe) to the GitHub-hosted toolbox script.' 2
    }
    if (-not [IO.Path]::IsPathRooted($candidate)) {
        $candidate = Join-Path (Get-Location) $candidate
    }
    $script:RepoRoot = [IO.Path]::GetFullPath($candidate)
    $RepoRoot = $script:RepoRoot
    $manifest = Join-Path $RepoRoot 'package.json'
    if ((Test-Path -LiteralPath $manifest -PathType Leaf) -and (Read-Json $manifest).name -eq 'a2swe') {
        if (Test-Path -LiteralPath (Join-Path $RepoRoot '.git')) {
            Write-Log 'OK' "Using existing checkout: $RepoRoot"
        } else {
            Write-Log 'WARN' "Using extracted a2swe source tree without Git metadata: $RepoRoot"
        }
    } else {
        if ((Test-Path -LiteralPath $RepoRoot) -and @(Get-ChildItem -LiteralPath $RepoRoot -Force -ErrorAction SilentlyContinue).Count) {
            Fail "Refusing to overwrite non-empty checkout path: $RepoRoot" 2
        }
        $git = Get-Tool @('git.exe')
        if (-not $git) {
            Invoke-Winget -Id 'Git.Git'
            $git = Get-Tool @('git.exe')
        }
        if (-not $git) { Fail 'git was not found after WinGet installation.' 2 }
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $RepoRoot) | Out-Null
        Invoke-Logged $git @('clone', '--branch', $RepoRef, '--single-branch', $RepoUrl, $RepoRoot) -FailCode 2 -WorkingDirectory (Split-Path -Parent $RepoRoot) | Out-Null
        if (-not (Test-Path -LiteralPath $manifest -PathType Leaf) -or (Read-Json $manifest).name -ne 'a2swe') {
            Fail "Cloned repository is not a2swe: $RepoRoot" 2
        }
        Write-Log 'OK' "Cloned $RepoUrl at $RepoRef to $RepoRoot"
    }
    Initialize-RepositoryPaths
}
function Read-Json([string]$Path) { Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json }
function Get-RepoVersion { (Read-Json (Join-Path $RepoRoot 'package.json')).version }
function Get-Sha256([string]$Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash }
function Get-NsisPayloadHash([string]$Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $marker = 'BUNDLE_TYPE_VAR_NSS'
    $payload = [Text.Encoding]::Latin1.GetString($bytes)
    $offset = $payload.IndexOf($marker, [StringComparison]::Ordinal)
    # Tauri changes the three-byte bundle tag in the copy shipped by NSIS.
    if ($offset -ge 0 -and $offset -eq $payload.LastIndexOf($marker, [StringComparison]::Ordinal)) {
        [Array]::Copy([Text.Encoding]::ASCII.GetBytes('BUNDLE_TYPE_VAR_UNK'), 0, $bytes, $offset, $marker.Length)
    }
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
}
function Add-Artifact([string]$Label, [string]$Path) {
    $item = Get-Item -LiteralPath $Path
    $hash = Get-Sha256 $Path
    $script:Artifacts[$Label] = [pscustomobject]@{ Path = $item.FullName; Bytes = $item.Length; SHA256 = $hash }
    Write-Log 'OK' "Artifact ${Label}: $($item.FullName) bytes=$($item.Length) sha256=$hash"
}
function Initialize-PackageNetwork {
    $python = Get-Tool @('python.exe')
    if ($python) {
        $indexLine = & $python -m pip config list 2>$null | Where-Object { $_ -match '^global\.index-url=' } | Select-Object -Last 1
        $index = if ($indexLine -match "^global\.index-url=(?:'([^']+)'|`"([^`"]+)`"|(\S+))$") {
            @($Matches[1], $Matches[2], $Matches[3] | Where-Object { $_ })[0]
        } else { $null }
        if ($LASTEXITCODE -eq 0 -and $index) {
            $env:PIP_INDEX_URL = $index
            $env:UV_DEFAULT_INDEX = $index
            $env:UV_INDEX_URL = $index
            Write-Log 'INFO' "Python package index: $index"
        }
    }
    $env:UV_SYSTEM_CERTS = 'true'
    $env:UV_HTTP_TIMEOUT = '300'
    $env:UV_RETRIES = '8'
}

# ---------------------------------------------------------------- Deps
function Find-PythonExe([string]$Ver) {
    $mm = ($Ver.Split('.')[0..1]) -join ''
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Programs\Python\Python$mm\python.exe"),
        (Join-Path $env:ProgramFiles "Python$mm\python.exe"),
        "C:\Python$mm\python.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) {
            $v = (& $c -c "import platform;print(platform.python_version())" 2>$null)
            if ($v -eq $Ver -or ($Ver.Split('.').Count -eq 2 -and $v -match ('^' + [regex]::Escape($Ver) + '\.\d+$'))) { return $c }
            Write-Log 'INFO' "Found $c but version is '$v' (want $Ver)."
        }
    }
    return $null
}
function Install-Python {
    Write-Log 'STEP' "Python $PythonVersion"
    $exe = Find-PythonExe $PythonVersion
    if (-not $exe) {
        Initialize-PackageNetwork
        $uv = Get-Tool @('uv.exe')
        if (-not $uv) {
            Invoke-Winget -Id 'Astral-sh.uv'
            $uv = Get-Tool @('uv.exe')
        }
        if (-not $uv) { Fail 'uv was not found after installation.' 2 }
        Invoke-Logged $uv @('python', 'install', $PythonVersion) -FailCode 2 | Out-Null
        $exe = (& $uv python find --no-project $PythonVersion 2>$null | Select-Object -Last 1).Trim()
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe)) { $exe = $null }
        if (-not $exe) { Fail "Python $PythonVersion still not found after the uv install." 2 }
    }
    $dir = Split-Path $exe -Parent
    # Tests and project scripts call `python3`; python.org builds only ship python.exe,
    # and the WindowsApps Store stub would otherwise answer `python3`.
    $py3 = Join-Path $dir 'python3.exe'
    if (-not (Test-Path $py3)) {
        try { New-Item -ItemType HardLink -Path $py3 -Target $exe | Out-Null; Write-Log 'OK' "python3 alias created: $py3" }
        catch { Fail "Could not create python3 alias at $py3 ($($_.Exception.Message)). Run elevated: New-Item -ItemType HardLink -Path '$py3' -Target '$exe'" 2 }
    }
    Add-PathPrefix (Join-Path $dir 'Scripts'); Add-PathPrefix $dir
    $v3 = & python3 -c "import platform;print(platform.python_version())" 2>$null
    $installedVersion = & $exe -c "import platform;print(platform.python_version())"
    if ($v3 -ne $installedVersion) { Fail "python3 on PATH reports '$v3', expected installed Python $installedVersion." 2 }
    Write-Log 'OK' "python3 -> $((Get-Command python3).Source) ($v3)"
}
function Install-Ffmpeg {
    Write-Log 'STEP' 'FFmpeg'
    if (-not (Get-Tool @('ffmpeg.exe')) -or -not (Get-Tool @('ffprobe.exe'))) {
        Invoke-Winget -Id 'Gyan.FFmpeg'
        Add-PathPrefix (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links')
    }
    $ff = Get-Tool @('ffmpeg.exe'); $fp = Get-Tool @('ffprobe.exe')
    if (-not $ff -or -not $fp) { Fail 'ffmpeg/ffprobe not on PATH after install.' 2 }
    Write-Log 'OK' "ffmpeg -> $ff ($((& $ff -hide_banner -version)[0]))"
}
function Install-Node {
    Write-Log 'STEP' 'Node.js 26'
    $node = Get-Tool @('node.exe')
    $version = if ($node) { ((& $node --version) -replace '^v', '').Trim() }
    if ($version -match '^26\.\d+\.\d+$' -and [version]$version -ge [version]$NodeVersion) {
        Write-Log 'OK' "node -> $node (v$version); npm $((& (Get-Npm) --version))"
        return
    }

    $name = "node-v$NodeVersion-win-x64"
    $toolDir = Join-Path $env:LOCALAPPDATA 'a2swe\toolbox\tools'
    $installDir = Join-Path $toolDir $name
    if (-not (Test-Path -LiteralPath (Join-Path $installDir 'node.exe'))) {
        $archive = Join-Path $script:CacheRoot "$name.zip"
        $url = "https://nodejs.org/dist/v$NodeVersion"
        Write-Log 'INFO' "Downloading $url/$name.zip"
        $checksums = (Invoke-WebRequest -Uri "$url/SHASUMS256.txt" -TimeoutSec 60).Content
        $entry = [regex]::Match($checksums, "(?m)^([a-f0-9]{64}) +$([regex]::Escape("$name.zip"))\r?$")
        if (-not $entry.Success) { Fail "Node checksum missing for $name.zip." 2 }
        Invoke-WebRequest -Uri "$url/$name.zip" -OutFile $archive -TimeoutSec 180
        if ((Get-Sha256 $archive) -ne $entry.Groups[1].Value) { Fail 'Node archive checksum mismatch.' 2 }
        $stage = Join-Path $script:CacheRoot 'node'
        Expand-Archive -LiteralPath $archive -DestinationPath $stage
        New-Item -ItemType Directory -Path $toolDir -Force | Out-Null
        Move-Item -LiteralPath (Join-Path $stage $name) -Destination $installDir
    }
    Add-PathPrefix $installDir
    $node = Get-Tool @('node.exe')
    if ((& $node --version) -ne "v$NodeVersion") { Fail "Node v$NodeVersion failed verification." 2 }
    Write-Log 'OK' "node -> $node (v$NodeVersion); npm $((& (Get-Npm) --version))"
}
function Initialize-Msvc {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $installations = if (Test-Path -LiteralPath $vswhere) {
        (& $vswhere -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -format json | ConvertFrom-Json) |
            Sort-Object { [version]$_.installationVersion } -Descending | Select-Object -ExpandProperty installationPath
    }
    foreach ($installation in $installations) {
        $toolchain = Get-ChildItem -LiteralPath (Join-Path $installation 'VC\Tools\MSVC') -Directory -ErrorAction SilentlyContinue |
            Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'lib\x64\msvcrt.lib') } |
            Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
        $devCmd = Join-Path $installation 'Common7\Tools\VsDevCmd.bat'
        if (-not $toolchain -or -not (Test-Path -LiteralPath $devCmd)) { continue }
        $arguments = '/d /s /c ""' + $devCmd + '" -no_logo -arch=amd64 -host_arch=amd64 -vcvars_ver=' + $toolchain.Name + ' && set"'
        $startInfo = [Diagnostics.ProcessStartInfo]::new($env:ComSpec, $arguments)
        $startInfo.RedirectStandardOutput = $true
        $startInfo.UseShellExecute = $false
        $startInfo.CreateNoWindow = $true
        $developerShell = [Diagnostics.Process]::Start($startInfo)
        try {
            $settings = $developerShell.StandardOutput.ReadToEnd() -split '\r?\n'
            $developerShell.WaitForExit()
            if ($developerShell.ExitCode -ne 0) { continue }
        } finally { $developerShell.Dispose() }
        foreach ($setting in $settings) {
            if ($setting -match '^(Path|INCLUDE|LIB|LIBPATH|WindowsSdkDir|WindowsSDKVersion|VCToolsInstallDir)=(.*)$') {
                [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
            }
        }
        $linker = Join-Path $toolchain.FullName 'bin\Hostx64\x64\link.exe'
        $sdkLibraries = @($env:LIB -split ';' | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'kernel32.lib')) })
        if ((Test-Path -LiteralPath $linker) -and $sdkLibraries.Count) {
            $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = $linker
            $env:CC = Join-Path $toolchain.FullName 'bin\Hostx64\x64\cl.exe'
            Write-Log 'OK' "MSVC desktop linker -> $linker; Windows SDK $env:WindowsSDKVersion"
            return $true
        }
    }
    return $false
}
function Test-Rust {
    Write-Log 'STEP' 'Rust toolchain'
    $cargoBin = Join-Path ($(if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' })) 'bin'
    if (-not (Get-Tool @('cargo.exe'))) { Add-PathPrefix $cargoBin }
    if (-not (Get-Tool @('cargo.exe'))) {
        Invoke-Winget -Id 'Rustlang.Rustup'
        Add-PathPrefix $cargoBin
        $rustup = Get-Tool @('rustup.exe'); if ($rustup) { Invoke-Logged $rustup @('default', 'stable') -FailCode 2 | Out-Null }
    }
    $cargo = Get-Tool @('cargo.exe'); if (-not $cargo) { Fail 'cargo not found after rustup install.' 2 }
    Write-Log 'OK' "cargo -> $cargo ($((& $cargo --version)))"
    if (-not (Initialize-Msvc)) {
        Invoke-Winget -Id 'Microsoft.VisualStudio.2022.BuildTools' -Machine -Extra @('--override',
            '--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended')
        if (-not (Initialize-Msvc)) { Fail 'An x64 MSVC desktop toolchain with the Windows SDK could not be initialized.' 2 }
    }
}
function Get-SdkTool([string]$Name) {
    $root = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $hit = Get-ChildItem -Path $root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending |
        ForEach-Object { Join-Path $_.FullName "x64\$Name" } | Where-Object { Test-Path $_ } | Select-Object -First 1
    return $hit
}
function Test-WindowsSdk {
    Write-Log 'STEP' 'Windows SDK packaging tools'
    foreach ($t in 'makeappx.exe', 'signtool.exe') {
        $p = Get-SdkTool $t
        if (-not $p) {
            Invoke-Winget -Id 'Microsoft.WindowsSDK.10.0.26100' -Machine
            $p = Get-SdkTool $t
            if (-not $p) { Fail "$t was not found after installing the Windows SDK." 2 }
        }
        Write-Log 'OK' "$t -> $p"
    }
}
function Install-RenderDependencies {
    $lockPath = [IO.Path]::GetFullPath($RepoRoot).ToUpperInvariant()
    $key = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($lockPath)))
    $lock = [Threading.Mutex]::new($false, "Local\a2swe-render-deps-$key")
    $owned = $false
    try {
        try { $owned = $lock.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $owned = $true }
        if (-not $owned) { Fail "Another run is installing the renderer in $RepoRoot." 2 }
        Install-LockedRenderer
    } finally {
        if ($owned) { $lock.ReleaseMutex() }
        $lock.Dispose()
    }
}
function Install-LockedRenderer {
    Write-Log 'STEP' 'Locked narration and video dependencies'
    if (-not (Get-Tool @('uv.exe'))) { Invoke-Winget -Id 'Astral-sh.uv' }
    $uv = Get-Tool @('uv.exe')
    if (-not $uv) { Fail 'uv was not found after install.' 2 }
    Initialize-PackageNetwork
    $template = Join-Path $RepoRoot 'template'
    $renderVersion = (Get-Content -LiteralPath (Join-Path $template '.python-version') -Raw).Trim()
    $prefix = Join-Path $RepoRoot '.a2swe\speech315'
    $renderPython = Join-Path $prefix 'python.exe'
    $hasPython = Test-Path -LiteralPath $renderPython -PathType Leaf
    $nativeReady = $false
    if ($hasPython) {
        & $renderPython -c 'import sys; sys.path.insert(0, sys.argv[1]); from speech_runtime import configure_native_libraries; configure_native_libraries(); import numpy, scipy.signal, soundfile, onnxruntime; assert "CPUExecutionProvider" in onnxruntime.get_available_providers()' (Join-Path $template 'scripts') 2>$null
        $nativeReady = $LASTEXITCODE -eq 0
    }
    if (-not $nativeReady) {
        $archive = Join-Path $script:CacheRoot 'micromamba-win-64.tar.bz2'
        $mambaSource = 'https://conda.anaconda.org/conda-forge/win-64/micromamba-2.10.0-0.tar.bz2'
        Invoke-WebRequest -Uri $mambaSource -OutFile $archive -TimeoutSec 120
        if ((Get-Sha256 $archive) -ne '6283f25f8142606d86e81a43c7103b5d4f1d5c2027e3f9d7326eff23b33930d8') {
            Fail 'Micromamba bootstrap checksum mismatch.' 2
        }
        $bootstrap = Join-Path $script:CacheRoot 'micromamba'
        New-Item -ItemType Directory -Path $bootstrap | Out-Null
        Invoke-Logged (Get-Tool @('tar.exe')) @('-xjf', $archive, '-C', $bootstrap) -FailCode 2 | Out-Null
        $mamba = Get-ChildItem -LiteralPath $bootstrap -Filter micromamba.exe -File -Recurse | Select-Object -First 1
        if (-not $mamba) { Fail 'Micromamba did not unpack.' 2 }
        if (-not $env:MAMBA_ROOT_PREFIX) { $env:MAMBA_ROOT_PREFIX = Join-Path $env:LOCALAPPDATA 'a2swe\toolbox\mamba' }
        $operation = if ($hasPython) { 'install' } else { 'create' }
        Write-Log 'INFO' "Provisioning the native speech dependencies with micromamba $operation."
        Invoke-Logged $mamba.FullName @($operation, '--yes', '-p', $prefix, '-c', 'conda-forge', '--strict-channel-priority',
            "python=$renderVersion", 'onnxruntime=*=*_cpu', 'numpy', 'scipy', 'pysoundfile', 'pip') -FailCode 2 | Out-Null
    }
    $actual = & $renderPython -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'
    if ($actual -ne $renderVersion) { Fail "Renderer requires Python $renderVersion, got $actual." 2 }
    $git = Get-Tool @('git.exe')
    if (-not $git) { Fail 'git is required to retrieve the speech fork sources.' 2 }
    $wheelDir = Join-Path $prefix 'verified-wheels'
    New-Item -ItemType Directory -Path $wheelDir -Force | Out-Null
    $sources = (Read-Json (Join-Path $template 'speech-sources.json')).PSObject.Properties
    $receipt = [ordered]@{}
    $wheels = @()
    foreach ($entry in $sources) {
        $name = $entry.Name
        if ($entry.Value -notmatch '^https://github\.com/(DarbotLM/(?:kokoro|kokoro-onnx|misaki))/commit/([a-f0-9]{40})$') {
            Fail "Invalid speech source reference for $name." 2
        }
        $repository = $Matches[1]
        $commit = $Matches[2]
        $checkout = Join-Path $script:CacheRoot $name
        Invoke-Logged $git @('clone', '--no-checkout', '--depth=1', "https://github.com/$repository.git", $checkout) -FailCode 2 | Out-Null
        Invoke-Logged $git @('-C', $checkout, 'fetch', '--depth=1', 'origin', $commit) -FailCode 2 | Out-Null
        Invoke-Logged $git @('-C', $checkout, 'checkout', '--detach', $commit) -FailCode 2 | Out-Null
        if ((& $git -C $checkout rev-parse HEAD) -ne $commit) { Fail "Unexpected source commit for $name." 2 }
        $spec = Join-Path $checkout 'pyproject.toml'
        $pyTag = 'py' + ($renderVersion -replace '\.', '')
        $content = [IO.File]::ReadAllText($spec).Replace('Python :: 3.14', "Python :: $renderVersion").Replace('py314.1', "$pyTag.1")
        $content = [regex]::Replace($content, '(?m)^requires-python = "[^"]+"', 'requires-python = ">=3.14"')
        [IO.File]::WriteAllText($spec, $content, [Text.UTF8Encoding]::new($false))
        $wheelStage = Join-Path $script:CacheRoot "$name-wheel"
        Invoke-Logged $uv @('build', '--wheel', '--python', $renderPython, '--out-dir', $wheelStage,
            '--no-sources', $checkout) -FailCode 2 | Out-Null
        $built = @(Get-ChildItem -LiteralPath $wheelStage -Filter '*.whl' -File)
        if ($built.Count -ne 1) { Fail "Expected one built wheel for $name." 2 }
        $wheel = Copy-Item -LiteralPath $built[0].FullName -Destination $wheelDir -Force -PassThru
        $wheels += $wheel.FullName
        $receipt[$name] = @{
            source = $entry.Value
            version = $wheel.Name.Split('-')[1]
            sha256 = (Get-Sha256 $wheel.FullName).ToLowerInvariant()
        }
        Invoke-Logged $git @('-C', $checkout, 'checkout', '--', 'pyproject.toml') -FailCode 2 | Out-Null
    }
    $spacyModel = 'https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl'
    Invoke-Logged $uv (@('pip', 'install', '--python', $renderPython,
        '--reinstall-package', 'kokoro', '--reinstall-package', 'kokoro-onnx', '--reinstall-package', 'misaki') + $wheels +
        @('torch>=2.15,<3', 'spacy>=3.8.18,<3.9', 'edge-tts', 'piper-tts', 'pycparser', 'pillow', 'pymupdf', $spacyModel)) -FailCode 2 | Out-Null
    Invoke-Logged $uv @('pip', 'check', '--python', $renderPython) -FailCode 2 | Out-Null
    $receipt | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $prefix 'a2swe-speech-wheels.json') -Encoding utf8NoBOM

    Invoke-Logged $renderPython @('-c', 'import sys; from pathlib import Path; root = Path(sys.argv[1]); sys.path.insert(0, str(root / "scripts")); import speech_runtime as runtime; runtime.configure_native_libraries(); import onnxruntime, soundfile, kokoro, kokoro_onnx, misaki; assert "CPUExecutionProvider" in onnxruntime.get_available_providers(); runtime.fork_provenance(root, "kokoro_onnx"); print(sys.version.split()[0], onnxruntime.__version__, onnxruntime.get_available_providers())', $template) -FailCode 2 | Out-Null

    $models = (Read-Json (Join-Path $RepoRoot 'library\assets\speech\models.json')).models
    $voiceRelease = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0'
    $checkpointRelease = 'https://huggingface.co/hexgrad/Kokoro-82M/resolve/f3ff3571791e39611d31c381e3a41a3af07b4987'
    $speechSourceLock = Join-Path $RepoRoot 'template\speech-sources.json'
    $speechSourceHash = (Get-Sha256 $speechSourceLock).ToLowerInvariant()
    $onnxDestination = Join-Path $env:USERPROFILE $models.KOKORO_ONNX_MODEL.path.Substring(2)
    $onnxValid = (Test-Path -LiteralPath $onnxDestination -PathType Leaf) -and
        ((Get-Sha256 $onnxDestination).ToLowerInvariant() -eq $models.KOKORO_ONNX_MODEL.sha256)
    $onnxSource = $KokoroOnnxModel
    $nodeModelDir = Join-Path $env:LOCALAPPDATA 'a2swe\toolbox\models'
    $nodeOnnxPath = $null
    $nodeReceipt = Join-Path $nodeModelDir 'kokoro-v1.0.export.json'
    $cachedNodeModel = Join-Path $nodeModelDir 'kokoro-v1.0.onnx'
    if (-not $onnxValid -and -not $onnxSource -and (Test-Path -LiteralPath $cachedNodeModel -PathType Leaf) -and
        (Test-Path -LiteralPath $nodeReceipt -PathType Leaf)) {
        $receipt = Read-Json $nodeReceipt
        $cachedHash = (Get-Sha256 $cachedNodeModel).ToLowerInvariant()
        if ($receipt.sourceLockSha256 -eq $speechSourceHash -and $receipt.modelSha256 -eq $cachedHash) {
            $nodeOnnxPath = $cachedNodeModel
            Write-Log 'OK' "Reusing node-local verified ONNX export $nodeOnnxPath"
        }
    }
    if (-not $onnxValid -and -not $onnxSource -and -not $nodeOnnxPath) {
        $exportRoot = Join-Path $script:CacheRoot 'kokoro-onnx'
        $checkpoints = Join-Path $exportRoot 'checkpoints'
        New-Item -ItemType Directory -Force -Path $checkpoints | Out-Null
        foreach ($asset in @(
            @{ Key = 'A2SWE_KOKORO_CONFIG'; Name = 'config.json'; Uri = "$checkpointRelease/config.json" },
            @{ Key = 'A2SWE_KOKORO_WEIGHTS'; Name = 'kokoro-v1_0.pth'; Uri = "$checkpointRelease/kokoro-v1_0.pth" }
        )) {
            $entry = $models.($asset.Key)
            $destination = Join-Path $env:USERPROFILE $entry.path.Substring(2)
            $valid = (Test-Path -LiteralPath $destination -PathType Leaf) -and
                ((Get-Sha256 $destination).ToLowerInvariant() -eq $entry.sha256)
            if (-not $valid) {
                Write-Log 'INFO' "Downloading ONNX export input $($asset.Key)"
                $download = Join-Path $script:CacheRoot $asset.Name
                Invoke-WebRequest -Uri $asset.Uri -OutFile $download -TimeoutSec 600
                if ((Get-Sha256 $download).ToLowerInvariant() -ne $entry.sha256) {
                    Fail "Export input checksum mismatch for $($asset.Key)." 2
                }
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
                Copy-Item -LiteralPath $download -Destination $destination -Force
            }
            Copy-Item -LiteralPath $destination -Destination (Join-Path $checkpoints $asset.Name) -Force
        }
        Invoke-Logged $uv @('python', 'install', '3.14') -FailCode 2 | Out-Null
        Write-Log 'INFO' 'Exporting the checksum-pinned normalized Kokoro ONNX model.'
        Invoke-Logged $uv @('run', '--python', '3.14', 'scripts/export.py',
            '-c', 'checkpoints\config.json',
            '-p', 'checkpoints\kokoro-v1_0.pth',
            '-o', 'kokoro-v1.0.onnx',
            '-v', 'am_liam') -WorkingDirectory $exportRoot -FailCode 2 | Out-Null
        $onnxSource = Join-Path $exportRoot 'kokoro-v1.0.onnx'
        $exportHash = (Get-Sha256 $onnxSource).ToLowerInvariant()
        if ($exportHash -ne $models.KOKORO_ONNX_MODEL.sha256) {
            New-Item -ItemType Directory -Force -Path $nodeModelDir | Out-Null
            Copy-Item -LiteralPath $onnxSource -Destination $cachedNodeModel -Force
            $verification = Join-Path $exportRoot 'kokoro-v1.0.verification.json'
            $nodeVerification = Join-Path $nodeModelDir 'kokoro-v1.0.verification.json'
            if (Test-Path -LiteralPath $verification -PathType Leaf) {
                Copy-Item -LiteralPath $verification -Destination $nodeVerification -Force
            }
            [ordered]@{
                schemaVersion = '1.0.0'
                modelSha256 = $exportHash
                registeredSha256 = $models.KOKORO_ONNX_MODEL.sha256
                sourceLockSha256 = $speechSourceHash
                createdAt = (Get-Date).ToString('o')
                reason = 'Verified export stack drifted from the repository registry bytes; use this model only through explicit provenance.'
            } | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $nodeReceipt -Encoding utf8NoBOM
            $nodeOnnxPath = $cachedNodeModel
            $onnxSource = $null
            Write-Log 'WARN' "Normalized export SHA-256 drifted from the registry; retained node-local verified export: $nodeOnnxPath ($exportHash)"
        } else {
            Write-Log 'OK' 'Normalized Kokoro ONNX export matches the a2swe registry.'
        }
    }
    $modelSpecs = @()
    if (-not $nodeOnnxPath) {
        $modelSpecs += @{ Key = 'KOKORO_ONNX_MODEL'; Source = $onnxSource }
    }
    $modelSpecs += @(
        @{ Key = 'KOKORO_ONNX_VOICES'; Uri = "$voiceRelease/voices-v1.0.bin" },
        @{ Key = 'A2SWE_KOKORO_CONFIG'; Uri = "$checkpointRelease/config.json" },
        @{ Key = 'A2SWE_KOKORO_WEIGHTS'; Uri = "$checkpointRelease/kokoro-v1_0.pth" }
    )
    foreach ($model in $modelSpecs) {
        $entry = $models.($model.Key)
        if ($entry.path -notmatch '^~/(?:Downloads/kokoro-onnx|\.cache/huggingface/hub/models--hexgrad--Kokoro-82M/snapshots/[a-f0-9]{40})/[^/]+$') {
            Fail "Unexpected model registry path for $($model.Key)." 2
        }
        $destination = Join-Path $env:USERPROFILE $entry.path.Substring(2)
        $currentValid = (Test-Path -LiteralPath $destination -PathType Leaf) -and
            ((Get-Sha256 $destination).ToLowerInvariant() -eq $entry.sha256)
        if (-not $currentValid -or $model['Source']) {
            $staged = Join-Path $script:CacheRoot (Split-Path -Leaf $destination)
            if ($model['Source']) {
                Copy-Item -LiteralPath $model['Source'] -Destination $staged -Force
            } elseif ($model['Uri']) {
                Write-Log 'INFO' "Downloading narration asset $($model.Key)"
                Invoke-WebRequest -Uri $model['Uri'] -OutFile $staged -TimeoutSec 600
            } else {
                Fail "Narration asset $($model.Key) has no local source or download URI." 2
            }
            if ((Get-Sha256 $staged) -ne $entry.sha256) { Fail "Model checksum mismatch for $($model.Key)." 2 }
            New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
            Copy-Item -LiteralPath $staged -Destination $destination -Force
        }
        if ((Get-Sha256 $destination) -ne $entry.sha256) { Fail "Installed model checksum mismatch: $destination" 2 }
        Write-Log 'OK' "Verified narration asset $($model.Key)"
    }
    if ($nodeOnnxPath) {
        $voicesPath = Join-Path $env:USERPROFILE $models.KOKORO_ONNX_VOICES.path.Substring(2)
        [Environment]::SetEnvironmentVariable('KOKORO_ONNX_MODEL', $nodeOnnxPath, 'User')
        [Environment]::SetEnvironmentVariable('KOKORO_ONNX_VOICES', $voicesPath, 'User')
        $env:KOKORO_ONNX_MODEL = $nodeOnnxPath
        $env:KOKORO_ONNX_VOICES = $voicesPath
    }

    $semanticRegistry = Join-Path $RepoRoot 'library\assets\semantic\models.json'
    $semantic = (Read-Json $semanticRegistry).models.'a2swe-sentence-embedding'
    $semanticMissing = @($semantic.files.PSObject.Properties.Value | Where-Object {
        -not (Test-Path -LiteralPath (Join-Path $env:USERPROFILE $_.path.Substring(2)))
    })
    if ($semanticMissing.Count) {
        $engine = Join-Path $RepoRoot 'packages\core\src\semantic_embed.py'
        Invoke-Logged $renderPython @('-c', 'import json, runpy, sys; from pathlib import Path; entry = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))["models"]["a2swe-sentence-embedding"]; runpy.run_path(sys.argv[1])["install"](entry)', $engine, $semanticRegistry) -FailCode 2 | Out-Null
    }
    foreach ($asset in $semantic.files.PSObject.Properties.Value) {
        $file = Join-Path $env:USERPROFILE $asset.path.Substring(2)
        if ((Get-Sha256 $file) -ne $asset.sha256) { Fail "Semantic model checksum mismatch: $file" 2 }
    }
    Write-Log 'OK' 'Verified local sentence-embedding model and tokenizer.'

    if ($IncludeGenaidAudio) {
        $gh = Get-Tool @('gh.exe')
        if (-not $gh) {
            Invoke-Winget -Id 'GitHub.cli'
            $gh = Get-Tool @('gh.exe')
        }
        if (-not $gh) { Fail 'GitHub CLI is required to retrieve the optional GenAID Audio package.' 2 }
        $genaid = Join-Path $RepoRoot '.a2swe\genaid-audio'
        # Owned main verified at release preparation. Never execute a moving default branch.
        $genaidCommit = '7a0c6e2d8d59605a1999d76bf9337a97c16f2623'
        $genaidGit = Get-Tool @('git.exe')
        if (-not (Test-Path -LiteralPath (Join-Path $genaid '.git'))) {
            Invoke-Logged $gh @('repo', 'clone', 'DarbotLM/darbot-vllm', $genaid, '--', '--no-checkout', '--depth=1') -FailCode 2 | Out-Null
            Invoke-Logged $genaidGit @('-C', $genaid, 'fetch', '--depth=1', 'origin', $genaidCommit) -FailCode 2 | Out-Null
            Invoke-Logged $genaidGit @('-C', $genaid, 'checkout', '--detach', $genaidCommit) -FailCode 2 | Out-Null
        }
        if ((& $genaidGit -C $genaid rev-parse HEAD) -ne $genaidCommit) { Fail "GenAID Audio must use verified source commit $genaidCommit. Preserve local changes and provision a separate clean checkout." 2 }
        $sitePackages = & $renderPython -c 'import sysconfig; print(sysconfig.get_path("purelib"))'
        $linkPath = Join-Path $sitePackages 'a2swe_genaid_audio.pth'
        Set-Content -LiteralPath $linkPath -Value @($genaid, (Join-Path $template 'scripts'),
            'import speech_runtime; speech_runtime.configure_native_libraries()') -Encoding utf8NoBOM
        Invoke-Logged $renderPython @('-c', 'import soundfile; from genaid_audio.agentyankers import load_example_bundle; print(type(load_example_bundle()).__name__)') -FailCode 2 | Out-Null
        Write-Log 'OK' 'Verified the local GenAID Audio package.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $template 'node_modules\@remotion\cli\remotion-cli.js'))) {
        Install-Node
        Invoke-Logged (Get-Npm) @('--prefix', 'template', 'ci') -FailCode 2 | Out-Null
    }
}
function Initialize-GateTools {
    if ($script:GateToolsReady) { return }
    Install-Node
    Install-Python
    Install-Ffmpeg
    $script:GateToolsReady = $true
}
function Invoke-Deps {
    Write-Log 'STEP' '== Deps =='
    if (-not (Get-Tool @('git.exe'))) { Invoke-Winget -Id 'Git.Git' }
    Write-Log 'OK' "git -> $(Get-Tool @('git.exe')) ($((& git --version)))"
    Initialize-GateTools
    Test-WindowsSdk
    Test-Rust
    $edgeClients = @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients',
        'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients', 'HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients')
    $webview = Get-ItemProperty -Path ($edgeClients | ForEach-Object { "$_\*" }) -ErrorAction SilentlyContinue |
        Where-Object { $_.PSObject.Properties['name'] -and $_.name -eq 'Microsoft Edge WebView2 Runtime' } |
        Select-Object -First 1
    if (-not $webview) { Invoke-Winget -Id 'Microsoft.EdgeWebView2Runtime' -Machine }
    Write-Log 'OK' 'WebView2 runtime dependency ready.'
    if ($SkipRenderDeps) {
        Write-Log 'WARN' 'Locked Python renderer dependencies skipped (-SkipRenderDeps).'
    } else {
        Install-RenderDependencies
    }
}

# ---------------------------------------------------------------- Clean
function Get-A2sweProcesses {
    Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessName -in @('a2swe', 'a2swe-desktop') -or ($_.Path -and $_.Path -like "$($script:TargetDir)*")
    }
}
function Stop-A2swe {
    foreach ($p in @(Get-A2sweProcesses)) {
        Write-Log 'INFO' "Stopping PID $($p.Id) $($p.ProcessName) $($p.Path)"
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    }
    $bridges = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'integrations[\\/]copilot[\\/]desktop\.ts' -and $_.CommandLine -match 'A2SWE|a2swe' }
    foreach ($b in @($bridges)) { Write-Log 'INFO' "Stopping bridge PID $($b.ProcessId)"; Stop-Process -Id $b.ProcessId -Force -ErrorAction SilentlyContinue }
}
function Remove-IfExists([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $separator = [IO.Path]::DirectorySeparatorChar
    $repo = [IO.Path]::GetFullPath($RepoRoot).TrimEnd($separator) + $separator
    $resolved = (Resolve-Path -LiteralPath $Path).ProviderPath
    if (-not $resolved.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) {
        Fail "Cleanup target is outside the checkout: $resolved"
    }
    for ($item = Get-Item -LiteralPath $resolved -Force; $item.FullName -ne $repo.TrimEnd($separator); $item = $item.Parent) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Fail "Cleanup target crosses a reparse point: $($item.FullName)" }
    }
    Write-Log 'INFO' "Removing $resolved"
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
function Invoke-Clean {
    Write-Log 'STEP' '== Clean =='
    Stop-A2swe
    foreach ($rel in 'node_modules', 'docs\node_modules', 'docs\build', 'docs\.docusaurus', 'library\integrations\copilot\node_modules', 'apps\desktop\node_modules', 'apps\desktop\dist', 'apps\desktop\src-tauri\target') {
        Remove-IfExists (Join-Path $RepoRoot $rel)
    }
}
function Initialize-BuildCache([string[]]$Steps) {
    $script:CacheRoot = [IO.Directory]::CreateTempSubdirectory('a2swe-toolbox-').FullName
    $env:npm_config_cache = Join-Path $script:CacheRoot 'npm'
    $env:npm_config_prefer_online = 'true'
    if ($Steps -contains 'Build') {
        $env:CARGO_HOME = Join-Path $script:CacheRoot 'cargo'
        $env:CARGO_TARGET_DIR = $script:TargetDir
        $env:CARGO_INCREMENTAL = '0'
        $env:RUSTC_WRAPPER = ''
        $env:RUSTC_WORKSPACE_WRAPPER = ''
    }
    Write-Log 'INFO' "Temporary npm and Cargo downloads: $script:CacheRoot"
}

# ---------------------------------------------------------------- Uprev
function Get-NextVersion([string]$Current) {
    if ($Version) {
        if ($Version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { Fail "-Version must be MAJOR.MINOR.PATCH, got '$Version'." }
        if (@($Version.Split('.') | Where-Object { [int]$_ -gt 65535 }).Count -gt 0) {
            Fail 'Each Windows package version component must be between 0 and 65535.'
        }
        if ([version]$Version -lt [version]$Current) { Fail "Cannot uprev $Current to earlier version $Version." }
        return $Version
    }
    if ($Current -notmatch '^(\d+)\.(\d+)\.(\d+)$') { Fail "Cannot uprev non-plain semantic version '$Current'." }
    $ma = [int]$Matches[1]; $mi = [int]$Matches[2]; $pa = [int]$Matches[3]
    switch ($Bump) { 'Major' { "$($ma + 1).0.0" } 'Minor' { "$ma.$($mi + 1).0" } default { "$ma.$mi.$($pa + 1)" } }
}
function Get-VersionSources {
    $v = '(\d+\.\d+\.\d+)'
    @(
        @{ File = 'package.json'; Pattern = '^(\{\s*\r?\n\s*"name": "a2swe",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'package-lock.json'; Pattern = '^(\{\s*\r?\n\s*"name": "a2swe",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'package-lock.json'; Pattern = '("": \{\s*\r?\n\s*"name": "a2swe",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'package-lock.json'; Pattern = '("packages/core": \{\s*\r?\n\s*"name": "@a2swe/core",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'packages\core\package.json'; Pattern = '("name": "@a2swe/core",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'apps\desktop\package.json'; Pattern = '("name": "a2swe-desktop",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'apps\desktop\package-lock.json'; Pattern = '("name": "a2swe-desktop",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 2 },
        @{ File = 'library\integrations\copilot\package.json'; Pattern = '^(\{\s*\r?\n\s*"name": "[^"]+",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'library\integrations\copilot\package-lock.json'; Pattern = '^(\{\s*\r?\n\s*"name": "[^"]+",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'library\integrations\copilot\package-lock.json'; Pattern = '("": \{\s*\r?\n\s*"name": "[^"]+",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'apps\desktop\src-tauri\Cargo.toml'; Pattern = '(name = "a2swe-desktop"\r?\nversion = ")' + $v + '"'; Count = 1 },
        @{ File = 'apps\desktop\src-tauri\Cargo.lock'; Pattern = '(name = "a2swe-desktop"\r?\nversion = ")' + $v + '"'; Count = 1 },
        @{ File = 'apps\desktop\src-tauri\tauri.conf.json'; Pattern = '("productName": "[^"]+",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'apps\native\A2swe.Agent.Client\A2swe.Agent.Client.csproj'; Pattern = '(<Version>)' + $v + '</Version>'; Count = 1 },
        @{ File = 'apps\native\A2swe.Production\A2swe.Production.csproj'; Pattern = '(<Version>)' + $v + '</Version>'; Count = 1 },
        @{ File = 'library\plugins\a2swe\plugin.json'; Pattern = '^(\{\s*\r?\n\s*"name": "[^"]+",\s*\r?\n\s*"version": ")' + $v + '"'; Count = 1 },
        @{ File = 'library\integrations\copilot\mcp-server.ts'; Pattern = "(name: 'a2swe-core', version: ')" + $v + "'"; Count = 1 }
    )
}
function Get-VersionReport {
    foreach ($s in Get-VersionSources) {
        $text = [IO.File]::ReadAllText((Join-Path $RepoRoot $s.File))
        $found = [regex]::Matches($text, $s.Pattern, 'Multiline')
        if ($found.Count -ne $s.Count) { Fail "Version source pattern drifted in $($s.File): expected $($s.Count) match(es), found $($found.Count)." 4 }
        foreach ($m in $found) { [pscustomobject]@{ File = $s.File; Version = $m.Groups[2].Value } }
    }
}
function Invoke-Uprev {
    Write-Log 'STEP' '== Uprev =='
    $report = @(Get-VersionReport)
    $distinct = @($report.Version | Sort-Object -Unique)
    if ($distinct.Count -ne 1) { Fail "Version sources disagree before uprev: $(($report | ForEach-Object { "$($_.File)=$($_.Version)" }) -join ', ')" 4 }
    $current = $distinct[0]
    $next = Get-NextVersion $current
    if ($next -eq $current) { Write-Log 'INFO' "Version already $current; nothing to bump."; return }
    Write-Log 'INFO' "Uprev $current -> $next ($Bump)"
    $utf8 = New-Object Text.UTF8Encoding($false)
    foreach ($group in (Get-VersionSources | Group-Object { $_.File })) {
        $path = Join-Path $RepoRoot $group.Name
        $text = [IO.File]::ReadAllText($path)
        foreach ($s in $group.Group) { $text = [regex]::Replace($text, $s.Pattern, ('${1}' + $next + $(if ($s.File -like '*.ts') { "'" } elseif ($s.File -like '*.csproj') { '</Version>' } else { '"' })), 'Multiline') }
        [IO.File]::WriteAllText($path, $text, $utf8)
        Write-Log 'OK' "Updated $($group.Name)"
    }
    $after = @((Get-VersionReport).Version | Sort-Object -Unique)
    if ($after.Count -ne 1 -or $after[0] -ne $next) { Fail "Uprev verification failed: $($after -join ', ')" 4 }
    Write-Log 'OK' "All version sources at $next"
}

$script:FrameworkPackagesInstalled = $false
function Install-FrameworkPackages([int]$FailCode) {
    if ($script:FrameworkPackagesInstalled) { return }
    $npm = Get-Npm
    Invoke-Logged $npm @('ci', '--ignore-scripts') -FailCode $FailCode | Out-Null
    Invoke-Logged $npm @('--prefix', 'library/integrations/copilot', 'ci', '--include=optional', '--ignore-scripts') -FailCode $FailCode | Out-Null
    $script:FrameworkPackagesInstalled = $true
}

# ---------------------------------------------------------------- Gate
function Invoke-Gate {
    Write-Log 'STEP' '== Gate =='
    Stop-A2swe
    Initialize-GateTools
    $npm = Get-Npm
    Install-FrameworkPackages 3
    Invoke-Logged $npm @('run', 'contracts:check') -FailCode 3 | Out-Null
    Invoke-Logged $npm @('run', 'build') -FailCode 3 | Out-Null
    Invoke-Logged $npm @('test') -FailCode 3 | Out-Null
    Invoke-Logged $npm @('--prefix', 'library/integrations/copilot', 'run', 'typecheck') -FailCode 3 | Out-Null
    Invoke-Logged $npm @('--prefix', 'library/integrations/copilot', 'test') -FailCode 3 | Out-Null
    Invoke-Logged $npm @('run', 'assets:proof') -FailCode 3 | Out-Null
    if (-not $SkipDocs) {
        Invoke-Logged $npm @('--prefix', 'docs', 'ci') -FailCode 3 | Out-Null
        Invoke-Logged $npm @('--prefix', 'docs', 'run', 'typecheck') -FailCode 3 | Out-Null
        Invoke-Logged $npm @('--prefix', 'docs', 'run', 'build') -FailCode 3 | Out-Null
        Invoke-Logged $npm @('--prefix', 'docs', 'test') -FailCode 3 | Out-Null
    } else { Write-Log 'INFO' 'Docs gate skipped (-SkipDocs).' }
}

# ---------------------------------------------------------------- Build
function New-MsixLogos([string]$ExePath, [string]$AssetsDir) {
    Add-Type -AssemblyName System.Drawing
    New-Item -ItemType Directory -Force -Path $AssetsDir | Out-Null
    $icon = [Drawing.Icon]::ExtractAssociatedIcon($ExePath)
    if (-not $icon) { Fail "Unable to read the icon in $ExePath." 4 }
    $src = $icon.ToBitmap()
    try {
        foreach ($spec in @(@('StoreLogo.png', 50), @('Square44x44Logo.png', 44), @('Square150x150Logo.png', 150))) {
            $bmp = New-Object System.Drawing.Bitmap([int]$spec[1], [int]$spec[1])
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.DrawImage($src, 0, 0, [int]$spec[1], [int]$spec[1])
            $g.Dispose(); $bmp.Save((Join-Path $AssetsDir $spec[0]), [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
        }
    } finally { $src.Dispose(); $icon.Dispose() }
}
function Get-ReleaseExe {
    $conf = Read-Json (Join-Path $script:TauriDir 'tauri.conf.json')
    $names = @()
    if ($conf.PSObject.Properties['mainBinaryName'] -and $conf.mainBinaryName) { $names += "$($conf.mainBinaryName).exe" }
    $names += @('a2swe-desktop.exe', "$($script:ProductName).exe")
    foreach ($n in $names) { $p = Join-Path $script:ReleaseDir $n; if (Test-Path $p) { return (Get-Item $p) } }
    Fail "Release binary not found in $script:ReleaseDir" 4
}
function Initialize-NativePayload {
    if ($script:NativePayloadDirectory) { return }
    $configuration = Join-Path $script:BundleDir 'native-configuration'
    $shell = (Get-Process -Id $PID).Path
    Invoke-Logged $shell @('-NoProfile', '-File', (Join-Path $PSScriptRoot 'prepare-native-payload.ps1'), '-RepoRoot', $RepoRoot, '-OutDirectory', $configuration) -FailCode 4 | Out-Null
    $script:NativePayloadDirectory = Join-Path $RepoRoot 'apps/native/A2swe.Production/bin/Release/net10.0-windows/win-x64/publish'
    $script:NativePayloadConfig = Join-Path $configuration 'tauri-native-resources.json'
    $script:NativePayloadManifest = Join-Path $configuration 'native-payload.json'
    foreach ($file in (Get-Content -LiteralPath $script:NativePayloadManifest -Raw | ConvertFrom-Json).files) {
        $source = Join-Path $script:NativePayloadDirectory $file.name
        if ((Get-Sha256 $source).ToLowerInvariant() -ne $file.sha256) { Fail 'Native payload changed after publish.' 4 }
        Copy-Item -LiteralPath $source -Destination (Join-Path $script:ReleaseDir $file.name) -Force
    }
}
function Invoke-MsixPack([string]$Ver) {
    Initialize-NativePayload
    $makeappx = Get-SdkTool 'makeappx.exe'
    if (-not $makeappx) { Fail 'makeappx.exe not found (Windows SDK).' 2 }
    $exe = Get-ReleaseExe
    $layout = Join-Path $script:MsixDir 'layout'
    Remove-IfExists $script:MsixDir
    New-Item -ItemType Directory -Force -Path $layout | Out-Null
    Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $layout $exe.Name)
    foreach ($file in (Get-Content -LiteralPath $script:NativePayloadManifest -Raw | ConvertFrom-Json).files) {
        Copy-Item -LiteralPath (Join-Path $script:NativePayloadDirectory $file.name) -Destination (Join-Path $layout $file.name)
    }
    New-MsixLogos $exe.FullName (Join-Path $layout 'Assets')
    $publisher = $script:MsixPublisher
    if ($CertificateThumbprint) {
        $cert = Get-ChildItem -Path Cert:\CurrentUser\My, Cert:\LocalMachine\My -ErrorAction SilentlyContinue | Where-Object Thumbprint -eq $CertificateThumbprint | Select-Object -First 1
        if (-not $cert) { Fail "Certificate $CertificateThumbprint not found in CurrentUser\My or LocalMachine\My. The toolbox does not create or import certificates." 2 }
        $publisher = $cert.Subject
    }
    $pubXml = [Security.SecurityElement]::Escape($publisher)
    $manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
         xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
         xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
         IgnorableNamespaces="uap rescap">
  <Identity Name="$($script:MsixName)" Publisher="$pubXml" Version="$Ver.$MsixRevision" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>Progressive Flobot</DisplayName>
    <PublisherDisplayName>Progressive Insurance</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application Id="a2swe" Executable="$($exe.Name)" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="Progressive Flobot" Description="Progressive Insurance Flobot workspace" BackgroundColor="#0077B3"
                          Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" />
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
"@
    Set-Content -Path (Join-Path $layout 'AppxManifest.xml') -Value $manifest -Encoding UTF8
    $out = Join-Path $script:MsixDir "a2swe_$($Ver)_x64.msix"
    Invoke-Logged $makeappx @('pack', '/d', $layout, '/p', $out, '/o') -FailCode 4 | Out-Null
    if ($CertificateThumbprint) {
        $signtool = Get-SdkTool 'signtool.exe'
        Invoke-Logged $signtool @('sign', '/fd', 'SHA256', '/sha1', $CertificateThumbprint, '/tr', $TimestampUrl, '/td', 'SHA256', $out) -FailCode 4 | Out-Null
    } else {
        Write-Log 'WARN' 'MSIX left unsigned (no -CertificateThumbprint). Install with Add-AppxPackage -AllowUnsigned (Developer Mode / unsigned-package OID publisher).'
    }
    Remove-IfExists $layout
    Add-Artifact 'msix' $out
}
function Protect-NuGetPackage([string]$PackagePath) {
    if (!$CertificateThumbprint) { return }
    $dotnet = Get-Tool @('dotnet.exe')
    if (!$dotnet) { Fail 'dotnet is required to sign the NuGet package.' 4 }
    $store = 'CurrentUser'
    $signingCertificate = Get-Item -LiteralPath "Cert:/CurrentUser/My/$CertificateThumbprint" -ErrorAction SilentlyContinue
    if (!$signingCertificate) {
        $store = 'LocalMachine'
        $signingCertificate = Get-Item -LiteralPath "Cert:/LocalMachine/My/$CertificateThumbprint" -ErrorAction SilentlyContinue
    }
    if (!$signingCertificate) { Fail 'NuGet signing certificate not found.' 4 }
    $fingerprint = $signingCertificate.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256)
    Invoke-Logged $dotnet @('nuget', 'sign', $PackagePath, '--certificate-fingerprint', $fingerprint,
        '--certificate-store-location', $store, '--timestamper', $TimestampUrl, '--overwrite') -FailCode 4 | Out-Null
}

function Invoke-NuGetPackage {
    Write-Log 'STEP' '== Native NuGet client package =='
    if (-not (Get-Tool @('dotnet.exe'))) { Fail '.NET 10 SDK is required to package A2swe.Agent.Client.' 2 }
    Initialize-NativePayload
    $exe = Get-ReleaseExe
    $out = Join-Path $script:BundleDir 'nuget'
    New-Item -ItemType Directory -Force -Path $out | Out-Null
    # Public artifact metadata contains names/hashes only, never local paths or connection descriptors.
    $companions = @($script:Artifacts.GetEnumerator() | Where-Object Key -in @('release-exe', 'nsis-setup', 'msix') | ForEach-Object {
        [ordered]@{ kind = $_.Key; name = [IO.Path]::GetFileName($_.Value.Path); bytes = $_.Value.Bytes; sha256 = $_.Value.SHA256.ToLowerInvariant() }
    })
    $companionPath = Join-Path $out 'companion-artifacts.json'
    [IO.File]::WriteAllText($companionPath, (ConvertTo-Json -InputObject $companions -Depth 5), [Text.UTF8Encoding]::new($false))
    $shell = (Get-Process -Id $PID).Path
    Invoke-Logged $shell @('-NoProfile', '-File', (Join-Path $PSScriptRoot 'package-native-nuget.ps1'),
        '-RepoRoot', $RepoRoot, '-DesktopExe', $exe.FullName, '-OutDirectory', $out, '-CompanionManifest', $companionPath,
        '-NativePayloadDirectory', $script:NativePayloadDirectory) -FailCode 4 | Out-Null
    $version = Get-RepoVersion
    $package = Join-Path $out "A2swe.Agent.Client.$version.nupkg"
    Protect-NuGetPackage $package
    $hash = (Get-Sha256 $package).ToLowerInvariant()
    [IO.File]::WriteAllText("$package.sha256", "$hash  $([IO.Path]::GetFileName($package))`n")
    Add-Artifact 'nuget' $package
    Add-Artifact 'nuget-manifest' (Join-Path $out "A2swe.Agent.Client.$version.release-manifest.json")
}
function Invoke-NugetPack([string]$Ver) {
    # A tools-only NuGet package (nuget install / Chocolatey style) carrying the
    # same release binary as the NSIS, MSI and MSIX packages.
    $exe = Get-ReleaseExe
    $id = 'A2swe.Desktop'
    $dir = Join-Path $script:BundleDir 'nuget'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $out = Join-Path $dir "$id.$Ver.nupkg"
    if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out }
    $esc = { param($s) [Security.SecurityElement]::Escape([string]$s) }
    $nuspec = @"
<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata>
    <id>$id</id>
    <version>$Ver</version>
    <title>Progressive Insurance Flobot</title>
    <authors>a2swe</authors>
    <description>$(& $esc 'Progressive Insurance Flobot for Windows x64 (tools/ holds the release executable; the same binary ships in the NSIS, MSI and MSIX packages).')</description>
    <projectUrl>https://github.com/swe-swarm/insurance_progressive</projectUrl>
    <requireLicenseAcceptance>false</requireLicenseAcceptance>
    <tags>a2swe tauri desktop agent windows</tags>
  </metadata>
</package>
"@
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::Open($out, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $write = {
            param([string]$Name, [string]$Text)
            $entry = $zip.CreateEntry($Name, [IO.Compression.CompressionLevel]::Optimal)
            $writer = New-Object IO.StreamWriter($entry.Open(), (New-Object Text.UTF8Encoding($false)))
            try { $writer.Write($Text) } finally { $writer.Dispose() }
        }
        & $write "$id.nuspec" $nuspec
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $exe.FullName, "tools/$($exe.Name)", [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        $coreProps = 'package/services/metadata/core-properties/' + [guid]::NewGuid().ToString('N') + '.psmdcp'
        & $write '_rels/.rels' @"
<?xml version="1.0" encoding="utf-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Type="http://schemas.microsoft.com/packaging/2010/07/manifest" Target="/$id.nuspec" Id="R1" />
  <Relationship Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="/$coreProps" Id="R2" />
</Relationships>
"@
        & $write $coreProps @"
<?xml version="1.0" encoding="utf-8"?>
<coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://schemas.openxmlformats.org/package/2006/metadata/core-properties">
  <dc:creator>Progressive Insurance Flobot</dc:creator>
  <dc:description>Progressive Insurance project workspace</dc:description>
  <dc:identifier>$id</dc:identifier>
  <version>$Ver</version>
  <keywords>a2swe tauri desktop agent windows</keywords>
  <lastModifiedBy>a2swe toolbox</lastModifiedBy>
</coreProperties>
"@
        & $write '[Content_Types].xml' @"
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="nuspec" ContentType="application/octet" />
  <Default Extension="exe" ContentType="application/octet" />
  <Default Extension="psmdcp" ContentType="application/vnd.openxmlformats-package.core-properties+xml" />
</Types>
"@
    } finally { $zip.Dispose() }
    if ($CertificateThumbprint) {
        Protect-NuGetPackage $out
    } else {
        Write-Log 'WARN' 'NuGet package left unsigned (no -CertificateThumbprint).'
    }
    Add-Artifact 'nupkg' $out
}
function Invoke-Build {
    Write-Log 'STEP' '== Build =='
    Initialize-GateTools
    if (-not $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER -and -not (Initialize-Msvc)) { Fail 'No x64 MSVC desktop toolchain found. Run -Step Deps.' 2 }
    $npm = Get-Npm
    $ver = Get-RepoVersion
    if (@(Get-VersionReport | Where-Object Version -ne $ver).Count -gt 0) {
        Fail 'Release version sources disagree. Resolve the version mismatch before building.' 4
    }
    Install-FrameworkPackages 4
    Invoke-Logged $npm @('--prefix', 'apps/desktop', 'ci') -FailCode 4 | Out-Null
    Remove-IfExists $script:BundleDir
    $script:NativePayloadDirectory = $null
    $script:NativePayloadConfig = $null
    $script:NativePayloadManifest = $null
    Initialize-NativePayload
    $env:CARGO_TERM_COLOR = 'never'
    Invoke-Logged $npm @('run', 'tauri', '--', 'build', '--ci', '--config', $script:NativePayloadConfig, '--bundles', 'nsis,msi', '--', '--locked') -WorkingDirectory $script:DesktopDir -FailCode 4 | Out-Null
    Invoke-Package
}
function Invoke-NativeBuild {
    Write-Log 'STEP' '== Node-independent native build =='
    if (-not $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER -and -not (Initialize-Msvc)) { Fail 'No x64 MSVC desktop toolchain found.' 2 }
    $version = Get-RepoVersion
    if (@(Get-VersionReport | Where-Object Version -ne $version).Count -gt 0) { Fail 'Release version sources disagree.' 4 }
    $shell = (Get-Process -Id $PID).Path
    Invoke-Logged $shell @('-NoProfile', '-File', (Join-Path $PSScriptRoot 'build-native-webview.ps1'), '-RepoRoot', $RepoRoot) -FailCode 4 | Out-Null
    if (-not (Test-Path -LiteralPath (Join-Path $script:DesktopDir 'dist/index.html'))) { Fail 'Native frontend authoring did not produce the application entrypoint.' 4 }
    Ensure-CargoTauri
    Initialize-NativePayload
    $override = Get-Content -LiteralPath $script:NativePayloadConfig -Raw | ConvertFrom-Json -AsHashtable
    $override['build'] = @{ beforeBuildCommand = $null }
    [IO.File]::WriteAllText($script:NativePayloadConfig, ($override | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
    Invoke-Logged 'cargo' @('tauri', 'build', '--ci', '--config', $script:NativePayloadConfig, '--bundles', 'nsis', '--', '--locked') -WorkingDirectory $script:DesktopDir -FailCode 4 | Out-Null
    Invoke-Package
    Write-Log 'INFO' 'NativeBuild created the same application UI, native EXE, NSIS, MSIX and SDK package without Node/npm.'
}
function Ensure-CargoTauri {
    $pin = '2.12.6'
    $toolRoot = Join-Path $env:LOCALAPPDATA "a2swe/toolchains/tauri-cli/$pin"
    $pinned = Join-Path $toolRoot 'bin/cargo-tauri.exe'
    $candidate = if (Test-Path -LiteralPath $pinned) { $pinned } else { Get-Tool @('cargo-tauri.exe', 'cargo-tauri') }
    if ($candidate) {
        $detected = (& $candidate --version) -join "`n"
        if ($LASTEXITCODE -eq 0 -and $detected.Trim() -eq "tauri-cli $pin") { Add-PathPrefix (Split-Path -Parent $candidate); Write-Log 'OK' "Official cargo-tauri ${pin}: $candidate"; return }
    }
    Write-Log 'INFO' "Installing exact stable tauri-cli $pin from official crates.io with its lockfile."
    Invoke-Logged 'cargo' @('install', 'tauri-cli', '--version', "=$pin", '--locked', '--root', $toolRoot) -FailCode 4 | Out-Null
    Add-PathPrefix (Join-Path $toolRoot 'bin')
    $actual = (& cargo tauri --version) -join "`n"
    if ($LASTEXITCODE -ne 0 -or $actual.Trim() -ne "tauri-cli $pin") { Fail 'The exact pinned official cargo-tauri is not available.' 4 }
}
function Invoke-Package {
    Write-Log 'STEP' '== Package =='
    $ver = Get-RepoVersion
    $exe = Get-ReleaseExe
    $fileVer = $exe.VersionInfo.ProductVersion
    if ($fileVer -notin @($ver, "$ver.0")) { Fail "Release exe ProductVersion '$fileVer' does not match repo version $ver." 4 }
    $setup = Get-ChildItem -Path (Join-Path $script:BundleDir 'nsis') -Filter "*_$($ver)_*-setup.exe" -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $setup) { Fail "NSIS setup for $ver not found under $(Join-Path $script:BundleDir 'nsis')." 4 }
    # The MSI comes from the same tauri build; a Package run against an older NSIS-only build warns instead.
    $msi = Get-ChildItem -Path (Join-Path $script:BundleDir 'msi') -Filter "*_$($ver)_*.msi" -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($CertificateThumbprint) {
        foreach ($installer in @($setup) + @($msi | Where-Object { $_ })) {
            $signer = (Get-AuthenticodeSignature -LiteralPath $installer.FullName).SignerCertificate
            if (-not $signer -or $signer.Thumbprint -ne $CertificateThumbprint) {
                $signtool = Get-SdkTool 'signtool.exe'
                Invoke-Logged $signtool @('sign', '/fd', 'SHA256', '/sha1', $CertificateThumbprint,
                    '/tr', $TimestampUrl, '/td', 'SHA256', $installer.FullName) -FailCode 4 | Out-Null
            }
        }
    }
    Add-Artifact 'release-exe' $exe.FullName
    Add-Artifact 'nsis-setup' $setup.FullName
    if ($msi) { Add-Artifact 'msi' $msi.FullName } else { Write-Log 'WARN' "MSI for $ver not found under $(Join-Path $script:BundleDir 'msi'); run -Step Build to produce it." }
    Invoke-MsixPack $ver
    Invoke-NuGetPackage
    Invoke-NugetPack $ver
}

# ---------------------------------------------------------------- Install / Launch / Verify
function Get-NsisInstall {
    Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
        Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq $script:ProductName } | Select-Object -First 1
}
function Get-InstalledExe {
    if ($InstallKind -eq 'Msix') {
        Import-Module Appx -UseWindowsPowerShell -WarningAction SilentlyContinue
        $pkg = Get-AppxPackage -Name $script:MsixName -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $pkg) { return $null }
        return Get-ChildItem -Path $pkg.InstallLocation -Filter '*.exe' -File | Select-Object -First 1
    }
    $reg = Get-NsisInstall
    if (-not $reg) { return $null }
    $dir = $null
    if ($reg.PSObject.Properties['InstallLocation'] -and $reg.InstallLocation) { $dir = $reg.InstallLocation.Trim('"') }
    elseif ($reg.PSObject.Properties['UninstallString'] -and $reg.UninstallString -match '^"?([^"]+?\.exe)') { $dir = Split-Path $Matches[1] -Parent }
    if (-not $dir -or -not (Test-Path $dir)) { return $null }
    return Get-ChildItem -Path $dir -Filter '*.exe' -File | Where-Object { $_.Name -notmatch '^uninstall' } | Select-Object -First 1
}
function Invoke-Install {
    Write-Log 'STEP' "== Install ($InstallKind) =="
    Stop-A2swe
    $ver = Get-RepoVersion
    if ($InstallKind -eq 'Msix') {
        Import-Module Appx -UseWindowsPowerShell -WarningAction SilentlyContinue
        $msix = Get-ChildItem -Path $script:MsixDir -Filter "a2swe_$($ver)_x64.msix" -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $msix) { Fail "MSIX for $ver not found; run -Step Build first." 5 }
        $signed = $null -ne (Get-AuthenticodeSignature -FilePath $msix.FullName).SignerCertificate
        Write-Log 'CMD' "Add-AppxPackage -Path $($msix.FullName) -ForceUpdateFromAnyVersion$(if (-not $signed) { ' -AllowUnsigned' })"
        try {
            if ($signed) { Add-AppxPackage -Path $msix.FullName -ForceUpdateFromAnyVersion }
            else { Add-AppxPackage -Path $msix.FullName -ForceUpdateFromAnyVersion -AllowUnsigned }
        } catch { Fail "MSIX install failed: $($_.Exception.Message)" 5 }
    } else {
        $setup = Get-ChildItem -Path (Join-Path $script:BundleDir 'nsis') -Filter "*_$($ver)_*-setup.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $setup) { Fail "NSIS setup for $ver not found; run -Step Build first." 5 }
        Write-Log 'CMD' "$($setup.FullName) /S"
        $p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
        if ($p.ExitCode -ne 0) { Fail "NSIS installer exited $($p.ExitCode)." 5 }
    }
    $exe = Get-InstalledExe
    if (-not $exe) { Fail 'Installed app executable not found after install.' 5 }
    Invoke-RegisterWorkspace
    Write-Log 'OK' "Installed: $($exe.FullName)"
}
function Invoke-RegisterWorkspace {
    $portableNode = Join-Path $env:LOCALAPPDATA "a2swe\toolbox\tools\node-v$NodeVersion-win-x64\node.exe"
    $node = if (Test-Path -LiteralPath $portableNode -PathType Leaf) { $portableNode } else { Get-Tool @('node.exe', 'node') }
    if ($node) {
        $version = (& $node --version).Trim()
        if ($version -notmatch '^v26\.\d+\.\d+$') { $node = $null }
    }
    $registration = Register-A2sweWorkspace -RepoRoot $RepoRoot -NodePath $node
    Write-Log 'OK' "Workspace registered: $($registration.workspace) -> $($registration.registrationPath)"
}
function Invoke-Launch {
    Write-Log 'STEP' '== Launch =='
    Stop-A2swe
    $node = Get-Tool @('node.exe')
    if ($node) { [Environment]::SetEnvironmentVariable('A2SWE_NODE', $node, 'User') }
    [Environment]::SetEnvironmentVariable('A2SWE_WORKSPACE', $RepoRoot, 'User')
    if ($InstallKind -eq 'Msix') {
        Import-Module Appx -UseWindowsPowerShell -WarningAction SilentlyContinue
        $pkg = Get-AppxPackage -Name $script:MsixName | Select-Object -First 1
        if (-not $pkg) { Fail 'MSIX package not installed.' 6 }
        Start-Process "shell:AppsFolder\$($pkg.PackageFamilyName)!a2swe"
        Start-Sleep -Seconds 2
        $proc = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like "$($pkg.InstallLocation)*" } | Select-Object -First 1
        if (-not $proc) { Fail 'MSIX app process did not start.' 6 }
    } else {
        $exe = Get-InstalledExe
        if (-not $exe) { Fail 'Installed app executable not found.' 6 }
        $env:A2SWE_WORKSPACE = $RepoRoot
        $portableNode = Join-Path $env:LOCALAPPDATA "a2swe\toolbox\tools\node-v$NodeVersion-win-x64\node.exe"
        if (Test-Path -LiteralPath $portableNode) { $node = $portableNode }
        if ($node) {
            $env:A2SWE_NODE = $node
            [Environment]::SetEnvironmentVariable('A2SWE_NODE', $node, 'User')
        }
        $proc = Start-Process -FilePath $exe.FullName -WorkingDirectory $exe.DirectoryName -PassThru
    }
    $script:LaunchedPid = $proc.Id
    Write-Log 'OK' "Launched PID $($proc.Id)"
}
function Invoke-Verify {
    Write-Log 'STEP' '== Verify =='
    $ver = Get-RepoVersion
    $exe = Get-InstalledExe
    if (-not $exe) { Fail 'Installed app executable not found.' 6 }
    $pv = $exe.VersionInfo.ProductVersion
    Write-Log 'INFO' "Installed exe $($exe.FullName) ProductVersion=$pv FileVersion=$($exe.VersionInfo.FileVersion)"
    if ($pv -notin @($ver, "$ver.0")) { Fail "Installed exe version '$pv' != repo $ver." 6 }
    $releaseExe = Get-ChildItem -LiteralPath $script:ReleaseDir -Filter $exe.Name -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($releaseExe) {
        $installedHash = if ($InstallKind -eq 'Nsis') { Get-NsisPayloadHash $exe.FullName } else { Get-Sha256 $exe.FullName }
        if ($installedHash -ne (Get-Sha256 $releaseExe.FullName)) {
            Fail 'Installed executable SHA-256 does not match the release build in this checkout.' 6
        }
        Write-Log 'OK' 'Installed executable matches the release payload.'
    }
    if ($InstallKind -eq 'Msix') {
        $pkg = Get-AppxPackage -Name $script:MsixName | Select-Object -First 1
        if ($pkg.Version -ne "$ver.$MsixRevision") { Fail "Appx version $($pkg.Version) != $ver.$MsixRevision" 6 }
        Write-Log 'OK' "Appx package $($pkg.PackageFullName) status=$($pkg.Status)"
    } else {
        $reg = Get-NsisInstall
        if ($reg.DisplayVersion -ne $ver) { Fail "Uninstall registry DisplayVersion $($reg.DisplayVersion) != $ver" 6 }
        Write-Log 'OK' "Uninstall entry DisplayVersion=$($reg.DisplayVersion)"
    }
    $deadline = (Get-Date).AddSeconds($LaunchTimeoutSeconds)
    $proc = $null
    do {
        $proc = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe.FullName -and $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq $script:WindowTitle } | Select-Object -First 1
        if ($proc) { break }
        Start-Sleep -Milliseconds 750
    } while ((Get-Date) -lt $deadline)
    if (-not $proc) {
        $any = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe.FullName })
        Fail "No '$($script:WindowTitle)' window within ${LaunchTimeoutSeconds}s (matching processes: $($any.Count); titles: $(($any | ForEach-Object { $_.MainWindowTitle }) -join '|'))." 6
    }
    $proc.Refresh()
    if (-not $proc.Responding) { Fail "PID $($proc.Id) window is not responding." 6 }
    Start-Sleep -Seconds 3
    if ($proc.HasExited) { Fail "PID $($proc.Id) exited during verification (code $($proc.ExitCode))." 6 }
    $webview = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'a2swe' })
    Write-Log 'OK' "Running PID $($proc.Id) title='$($proc.MainWindowTitle)' responding=$($proc.Responding) webview2 processes=$($webview.Count) ws=$([math]::Round($proc.WorkingSet64 / 1MB))MB"
}

# ---------------------------------------------------------------- main
function Invoke-Toolbox {
    Initialize-Logging
    try {
        Initialize-Repository
    } catch {
        $bootstrapCode = if ($_.Exception -is [ToolboxError]) { $_.Exception.Code } else { 1 }
        Write-Log 'ERROR' "$($_.Exception.Message) (exit $bootstrapCode)"
        Write-Host "Log: $script:LogPath" -ForegroundColor Yellow
        Stop-Logging
        exit $bootstrapCode
    }
    $exitCode = 0
    $environmentNames = 'Path', 'INCLUDE', 'LIB', 'LIBPATH', 'WindowsSdkDir', 'WindowsSDKVersion',
        'VCToolsInstallDir', 'CC', 'CARGO_HOME', 'CARGO_TARGET_DIR', 'CARGO_INCREMENTAL', 'CARGO_TERM_COLOR',
        'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER', 'RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER',
        'npm_config_cache', 'npm_config_prefer_online', 'A2SWE_WORKSPACE', 'A2SWE_NODE', 'MAMBA_ROOT_PREFIX',
        'PIP_INDEX_URL', 'UV_DEFAULT_INDEX', 'UV_INDEX_URL', 'UV_SYSTEM_CERTS', 'UV_HTTP_TIMEOUT', 'UV_RETRIES'
    $savedEnvironment = @{}
    foreach ($name in $environmentNames) { $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    $repoPath = (Resolve-Path -LiteralPath $RepoRoot).ProviderPath.ToUpperInvariant()
    $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($repoPath)))
    $mutex = [Threading.Mutex]::new($false, "Local\a2swe-toolbox-$digest")
    $ownsMutex = $false
    try {
        try { $ownsMutex = $mutex.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
        if (-not $ownsMutex) { Fail "A toolbox run already owns $RepoRoot." }
        Update-SessionPath
        $steps = if ($Step -contains 'All') {
            @('Deps', 'Clean', 'Uprev', 'Gate', 'Build', 'Install', 'Launch', 'Verify')
        } elseif ($Step -contains 'Node') {
            @('Deps', 'Gate', 'Build', 'Install', 'Launch', 'Verify')
        } else { $Step }
        if ($SkipClean) { $steps = @($steps | Where-Object { $_ -ne 'Clean' }) }
        if ($NoUprev) { $steps = @($steps | Where-Object { $_ -ne 'Uprev' }) }
        Write-Log 'INFO' "RepoRoot=$RepoRoot Steps=$($steps -join ',') InstallKind=$InstallKind Python=$PythonVersion Log=$script:LogPath"
        if ((Get-Tool @('git.exe')) -and (Test-Path -LiteralPath (Join-Path $RepoRoot '.git'))) {
            Write-Log 'INFO' "git HEAD $((git -C $RepoRoot rev-parse --short HEAD)) branch $((git -C $RepoRoot branch --show-current)); version $(Get-RepoVersion)"
        } else {
            Write-Log 'INFO' "Framework source distribution without Git metadata; version $(Get-RepoVersion)."
        }
        if ($steps | Where-Object { $_ -in 'Deps', 'RenderDeps', 'Gate', 'Build' }) { Initialize-BuildCache $steps }
        foreach ($s in $steps) {
            switch ($s) {
                'Deps' { Invoke-Deps } 'RenderDeps' { Install-RenderDependencies }
                'Clean' { Invoke-Clean } 'Uprev' { Invoke-Uprev } 'Gate' { Invoke-Gate }
                'Build' { Invoke-Build } 'NativeBuild' { Invoke-NativeBuild } 'Package' { Invoke-Package } 'NuGet' { Invoke-NuGetPackage } 'Install' { Invoke-Install } 'Launch' { Invoke-Launch } 'Verify' { Invoke-Verify } 'Workspace' { Invoke-RegisterWorkspace }
            }
        }
        if ($script:Artifacts.Count -gt 0) { $script:Artifacts.GetEnumerator() | ForEach-Object { Write-Log 'OK' ("{0}: {1} ({2} bytes) SHA256 {3}" -f $_.Key, $_.Value.Path, $_.Value.Bytes, $_.Value.SHA256) } }
        Write-Log 'OK' "Toolbox complete in $([math]::Round(((Get-Date) - $script:RunStartedAt).TotalMinutes, 1)) min. Version $(Get-RepoVersion)."
    } catch {
        $exitCode = if ($_.Exception -is [ToolboxError]) { $_.Exception.Code } else { 1 }
        Write-Log 'ERROR' "$($_.Exception.Message) (exit $exitCode)"
    } finally {
        if ($script:CacheRoot) {
            try {
                $tempRoot = ([IO.Path]::GetTempPath()).TrimEnd('\')
                $cache = Get-Item -LiteralPath $script:CacheRoot -Force
                if ($cache.Parent.FullName -eq $tempRoot -and $cache.Name -like 'a2swe-toolbox-*' -and
                    -not ($cache.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                    Remove-Item -LiteralPath $cache.FullName -Recurse -Force
                }
            } catch { Write-Log 'WARN' "Temporary cache cleanup failed: $($_.Exception.Message)" }
        }
        foreach ($name in $environmentNames) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process') }
        if ($ownsMutex) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
        Write-Host "Log: $script:LogPath" -ForegroundColor $(if ($exitCode -eq 0) { 'Green' } else { 'Yellow' })
        Stop-Logging
    }
    exit $exitCode
}

Invoke-Toolbox
