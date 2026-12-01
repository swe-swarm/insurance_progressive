#Requires -Version 7.2
[CmdletBinding()]
param(
    [string]$RepoRoot = (Split-Path $PSScriptRoot),
    [string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $RepoRoot).Path
$desktop = Join-Path $root 'apps/desktop'
$dist = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Join-Path $desktop 'dist' }
$pins = Get-Content -LiteralPath (Join-Path $root 'scripts/packaging/webview-sources.json') -Raw | ConvertFrom-Json
$lock = (Get-Content -LiteralPath (Join-Path $desktop 'package-lock.json') -Raw | ConvertFrom-Json -AsHashtable).packages
$stage = Join-Path ([IO.Path]::GetTempPath()) ('a2swe-webview-' + [Guid]::NewGuid().ToString('n'))
$stage = [IO.Path]::GetFullPath($stage)
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    $web = Join-Path $stage 'apps/desktop'
    $core = Join-Path $stage 'packages/core/src'
    New-Item -ItemType Directory -Path $web,$core | Out-Null
    Copy-Item -LiteralPath (Join-Path $desktop 'src') -Destination $web -Recurse
    Copy-Item -LiteralPath (Join-Path $desktop 'tsconfig.json') -Destination $web
    Copy-Item -LiteralPath (Join-Path $root 'packages/core/src/audience-types.ts'),(Join-Path $root 'packages/core/src/project-output-card.ts') -Destination $core
    $browser = Join-Path $stage 'library/integrations/browser'
    New-Item -ItemType Directory -Path $browser -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'library/integrations/browser/capture.mjs'),(Join-Path $root 'library/integrations/browser/capture.css') -Destination $browser
    foreach ($pin in $pins) {
        $entry = $lock['node_modules/' + $pin.name]
        if ($pin.name -eq '@esbuild/win32-x64') {
            # Native builds pin the standalone compiler independently of Vite's JavaScript toolchain.
            $source = [uri]$pin.resolved
        } else {
            if (!$entry -or $entry.version -cne $pin.version) {
                throw "Refresh the native browser dependency pin for $($pin.name)."
            }
            $source = [uri]$entry.resolved
        }
        if ($source.Scheme -ne 'https' -or $source.UserInfo -or !$source.IsAbsoluteUri) { throw "Invalid registry URL for $($pin.name)" }
        $archive = Join-Path $stage 'package.tgz'
        Invoke-WebRequest -Uri $source -OutFile $archive -TimeoutSec 90
        $integrity = 'sha512-' + [Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes($archive)))
        if ($integrity -cne $pin.integrity) { throw "Browser dependency SHA-512 mismatch for $($pin.name)." }
        $entries = @(& tar.exe -tzf $archive)
        if ($LASTEXITCODE -ne 0 -or !$entries.Count -or ($entries | Where-Object { $_ -notmatch '^package(/|$)' -or $_ -match '(^|/)\.\.(/|$)|[\\:]' })) { throw 'Unexpected browser archive path.' }
        $packageDir = Join-Path $stage ('node_modules/' + $pin.name)
        New-Item -ItemType Directory -Path $packageDir -Force | Out-Null
        & tar.exe -xzf $archive --strip-components=1 -C $packageDir
        if ($LASTEXITCODE -ne 0) { throw "Cannot extract $($pin.name)" }
    }
    $assets = Join-Path $stage 'out/assets'
    New-Item -ItemType Directory -Path $assets | Out-Null
    $compiler = Join-Path $stage 'node_modules/@esbuild/win32-x64/esbuild.exe'
    & $compiler (Join-Path $web 'src/main.tsx') '--bundle' '--minify' '--format=esm' '--platform=browser' '--target=chrome120' '--jsx=automatic' '--define:process.env.NODE_ENV="production"' "--outdir=$assets" '--entry-names=app-[hash]' '--legal-comments=eof'
    if ($LASTEXITCODE -ne 0) { throw 'Native WebView compilation failed.' }
    $js = @(Get-ChildItem -LiteralPath $assets -Filter '*.js')
    $css = @(Get-ChildItem -LiteralPath $assets -Filter '*.css')
    if ($js.Count -ne 1 -or $css.Count -ne 1) { throw 'Expected one JavaScript bundle and one stylesheet.' }
    $entryHtml = [IO.File]::ReadAllText((Join-Path $desktop 'index.html'))
    $old = '<script type="module" src="/src/main.tsx"></script>'
    if (!$entryHtml.Contains($old)) { throw 'Desktop HTML entry has changed. Check the native bundle entry.' }
    $html = $entryHtml.Replace($old, ('<link rel="stylesheet" href="/assets/'+$css[0].Name+'"/><script type="module" src="/assets/'+$js[0].Name+'"></script>'))
    New-Item -ItemType Directory -Path (Join-Path $dist 'assets') -Force | Out-Null
    Copy-Item -LiteralPath $js[0].FullName,$css[0].FullName -Destination (Join-Path $dist 'assets') -Force
    Copy-Item -LiteralPath (Join-Path $stage 'node_modules/html2canvas/LICENSE') -Destination (Join-Path $dist 'html2canvas-LICENSE.txt') -Force
    [IO.File]::WriteAllText((Join-Path $dist 'index.html'),$html,[Text.UTF8Encoding]::new($false))
    Write-Output "Native WebView built from source using esbuild $(& $compiler --version). JS SHA-256 $((Get-FileHash -LiteralPath $js[0].FullName).Hash)."
} finally {
    $temporaryRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\','/')
    if ([IO.Path]::GetDirectoryName($stage) -ne $temporaryRoot -or [IO.Path]::GetFileName($stage) -notmatch '^a2swe-webview-[0-9a-f]{32}$') { throw 'Invalid temporary WebView build directory.' }
    Remove-Item -LiteralPath $stage -Recurse -Force
}
