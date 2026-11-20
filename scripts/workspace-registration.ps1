# Pure registration helper. Importing this file performs no installation or writes.
function Register-A2sweWorkspace {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [string]$RegistrationPath,
        [string]$NodePath
    )
    $root = (Resolve-Path -LiteralPath $RepoRoot -ErrorAction Stop).ProviderPath
    $required = @('package.json', 'packages/core/bin/a2swe.mjs', 'packages/core/schemas/contracts.schema.json',
        'library/integrations/copilot/desktop.ts', 'library/integrations/copilot/package.json',
        'apps/desktop/src-tauri/tauri.conf.json', 'scripts/toolbox.ps1')
    foreach ($relative in $required) {
        if (-not (Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)) {
            throw "Not an a2swe framework workspace: missing $relative"
        }
    }
    $package = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
    if ($package.name -ne 'a2swe') { throw 'Workspace package.json must identify the a2swe framework.' }
    $record = [ordered]@{ schemaVersion = '1.0.0'; workspace = $root }
    if ($NodePath) {
        $node = (Resolve-Path -LiteralPath $NodePath -ErrorAction Stop).ProviderPath
        if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { throw 'NodePath must identify an executable file.' }
        $version = (& $node --version).Trim()
        if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v26\.\d+\.\d+$') {
            throw 'Workspace registration requires Node 26 (major version 26).'
        }
        $record['nodePath'] = $node
    }
    if (-not $RegistrationPath) {
        if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is unavailable; provide RegistrationPath explicitly.' }
        $RegistrationPath = Join-Path $env:LOCALAPPDATA 'a2swe/workspace.json'
    }
    $target = [IO.Path]::GetFullPath($RegistrationPath)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
    $temporary = "$target.$([guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::WriteAllText($temporary, ($record | ConvertTo-Json -Depth 4) + "`n", [Text.UTF8Encoding]::new($false))
        Move-Item -LiteralPath $temporary -Destination $target -Force
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
    [pscustomobject]@{ workspace = $root; registrationPath = $target; nodePath = $record['nodePath'] }
}
