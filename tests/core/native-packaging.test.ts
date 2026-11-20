import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const available =
  spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], {
    windowsHide: true,
    timeout: 15000,
  }).status === 0;

test(
  "NativeBuild authors the real frontend before pinned cargo bundling and clears only its generated npm hook",
  { skip: !available },
  async () => {
    const temporary = await mkdtemp(
      path.join(tmpdir(), "a2swe-native-package-order-"),
    );
    try {
      const result = spawnSync(
        "pwsh",
        [
          "-NoProfile",
          "-Command",
          String.raw`
      $ErrorActionPreference='Stop'
      $RepoRoot=$env:A2SWE_PACKAGING_FIXTURE
      $script:TestScriptRoot=Join-Path $env:A2SWE_PACKAGING_SOURCE 'scripts'
      $script:DesktopDir=Join-Path $RepoRoot 'apps/desktop'
      $script:NativePayloadConfig=Join-Path $RepoRoot 'generated-tauri.json'
      $script:calls=[Collections.Generic.List[object]]::new()
      $errors=$null
      $ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $env:A2SWE_PACKAGING_SOURCE 'scripts/toolbox.ps1'),[ref]$null,[ref]$errors)
      if($errors){throw 'Toolbox parse failed'}
      $definition=$ast.FindAll({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-NativeBuild'},$true)
      Invoke-Expression $definition[0].Extent.Text.Replace('$PSScriptRoot','$script:TestScriptRoot')
      function Write-Log([string]$Level,[string]$Message){}
      function Fail([string]$Message,[int]$Code=1){throw $Message}
      function Initialize-Msvc {return $true}
      function Get-RepoVersion {return '0.5.0'}
      function Get-VersionReport {return [pscustomobject]@{Version='0.5.0'}}
      function Ensure-CargoTauri {$script:calls.Add(@{stage='pinned-cargo-cli'})}
      function Initialize-NativePayload {
        [IO.File]::WriteAllText($script:NativePayloadConfig,'{"bundle":{"resources":{"worker.exe":"./worker.exe"}}}')
      }
      function Invoke-Logged {
        param([string]$FilePath,[string[]]$Arguments,[string]$WorkingDirectory,[int]$FailCode)
        $script:calls.Add(@{stage='command';executable=[IO.Path]::GetFileName($FilePath);arguments=$Arguments})
        if(@($Arguments|Where-Object {$_ -like '*build-native-webview.ps1'}).Count){
          New-Item -ItemType Directory -Force -Path (Join-Path $script:DesktopDir 'dist')|Out-Null
          [IO.File]::WriteAllText((Join-Path $script:DesktopDir 'dist/index.html'),'<html></html>')
        }
      }
      function Invoke-Package {$script:calls.Add(@{stage='normal-package'})}
      Invoke-NativeBuild
      @{calls=@($script:calls.ToArray());config=(Get-Content -LiteralPath $script:NativePayloadConfig -Raw|ConvertFrom-Json)}|ConvertTo-Json -Depth 8 -Compress
    `,
        ],
        {
          cwd: root,
          windowsHide: true,
          encoding: "utf8",
          timeout: 30000,
          env: {
            ...process.env,
            A2SWE_PACKAGING_SOURCE: root,
            A2SWE_PACKAGING_FIXTURE: temporary,
          },
        },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const record = JSON.parse(result.stdout);
      assert.deepEqual(
        record.calls.map((call: { stage: string }) => call.stage),
        ["command", "pinned-cargo-cli", "command", "normal-package"],
      );
      assert.ok(
        record.calls[0].arguments.some((argument: string) =>
          argument.endsWith("build-native-webview.ps1"),
        ),
      );
      assert.equal(record.calls[2].executable, "cargo");
      assert.deepEqual(record.calls[2].arguments.slice(0, 3), [
        "tauri",
        "build",
        "--ci",
      ]);
      assert.equal(record.calls[2].arguments.includes("nsis"), true);
      assert.equal(record.config.build.beforeBuildCommand, null);
      assert.deepEqual(record.config.bundle.resources, {
        "worker.exe": "./worker.exe",
      });
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  },
);

test(
  "toolbox uprev keeps native SDK and production worker aligned without touching the source checkout",
  { skip: !available },
  async () => {
    const temporary = await mkdtemp(
      path.join(tmpdir(), "a2swe-native-version-"),
    );
    try {
      const result = spawnSync(
        "pwsh",
        [
          "-NoProfile",
          "-Command",
          String.raw`
      $ErrorActionPreference='Stop'
      $source=$env:A2SWE_PACKAGING_SOURCE
      $RepoRoot=$env:A2SWE_PACKAGING_FIXTURE
      $errors=$null
      $ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $source 'scripts/toolbox.ps1'),[ref]$null,[ref]$errors)
      if($errors){throw 'Toolbox parse failed'}
      foreach($name in @('Get-VersionSources','Get-VersionReport','Get-NextVersion','Invoke-Uprev')){
        $function=$ast.FindAll({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
        if($function.Count -ne 1){throw 'Version function missing or ambiguous'}
        Invoke-Expression $function[0].Extent.Text
      }
      function Fail([string]$Message,[int]$Code=1){throw $Message}
      function Write-Log([string]$Level,[string]$Message){}
      foreach($group in (Get-VersionSources|Group-Object File)){
        $target=Join-Path $RepoRoot $group.Name
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force|Out-Null
        Copy-Item -LiteralPath (Join-Path $source $group.Name) -Destination $target
      }
      $initial=@(Get-VersionReport)
      $current=@($initial.Version|Sort-Object -Unique)
      if($current.Count -ne 1){throw 'Release source versions disagree'}
      $Version=$null;$Bump='Patch'
      $next=Get-NextVersion $current[0]
      Invoke-Uprev
      $after=@(Get-VersionReport)
      [xml]$client=Get-Content -LiteralPath (Join-Path $RepoRoot 'apps/native/A2swe.Agent.Client/A2swe.Agent.Client.csproj') -Raw
      [xml]$worker=Get-Content -LiteralPath (Join-Path $RepoRoot 'apps/native/A2swe.Production/A2swe.Production.csproj') -Raw
      [ordered]@{expected=$next;versions=@($after.Version|Sort-Object -Unique);client=[string]$client.Project.PropertyGroup.Version;worker=[string]$worker.Project.PropertyGroup.Version}|ConvertTo-Json -Compress
    `,
        ],
        {
          cwd: root,
          windowsHide: true,
          encoding: "utf8",
          timeout: 30000,
          env: {
            ...process.env,
            A2SWE_PACKAGING_SOURCE: root,
            A2SWE_PACKAGING_FIXTURE: temporary,
          },
        },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const record = JSON.parse(result.stdout);
      assert.deepEqual(record.versions, [record.expected]);
      assert.equal(record.client, record.expected);
      assert.equal(record.worker, record.expected);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  },
);
