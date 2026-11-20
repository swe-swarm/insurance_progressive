[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Package,
 [Parameter(Mandatory)][string]$OutDirectory,
 [string]$ConnectionDescriptor,
 [switch]$StartDedicatedHost,
 [string]$Workspace,
 [switch]$MaskNode,
 [ValidateRange(15,180)][int]$ConnectTimeoutSeconds=90
)
$ErrorActionPreference='Stop'
function Resolve-NativeCopilotExecutable {
 $candidates=@()
 if($env:A2SWE_COPILOT_EXE){$candidates+= $env:A2SWE_COPILOT_EXE}
 if(-not $env:A2SWE_COPILOT_EXE){
  if($env:LOCALAPPDATA){$candidates+=Join-Path $env:LOCALAPPDATA 'Microsoft/WinGet/Links/copilot.exe'}
  $command=Get-Command copilot.exe -CommandType Application -ErrorAction SilentlyContinue|Select-Object -First 1
  if($command){$candidates+=$command.Source}
 }
 foreach($candidate in $candidates){
  if(-not [IO.Path]::IsPathFullyQualified($candidate)-or -not(Test-Path -LiteralPath $candidate -PathType Leaf)-or [IO.Path]::GetExtension($candidate) -ine '.exe'){continue}
  $file=(Resolve-Path -LiteralPath $candidate).ProviderPath
  $stream=[IO.File]::OpenRead($file)
  try{if($stream.ReadByte() -ne 0x4d -or $stream.ReadByte() -ne 0x5a){continue}}finally{$stream.Dispose()}
  return $file
 }
 throw 'The dedicated host smoke requires an installed native Copilot CLI (WinGet copilot.exe or explicit absolute A2SWE_COPILOT_EXE); Node wrappers are not accepted.'
}
# Resolve the user's installed native binary before isolating LOCALAPPDATA or masking PATH.
$nativeCopilot=if($StartDedicatedHost){Resolve-NativeCopilotExecutable}else{$null}
$archive=(Resolve-Path -LiteralPath $Package).ProviderPath
$destination=[IO.Path]::GetFullPath($OutDirectory)
[IO.Directory]::CreateDirectory($destination)|Out-Null
$testRoot=Join-Path $destination ('offline-consumer-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($testRoot)|Out-Null
$feed=Join-Path $testRoot 'feed';$cache=Join-Path $testRoot 'packages'
[IO.Directory]::CreateDirectory($feed)|Out-Null
Copy-Item -LiteralPath $archive -Destination (Join-Path $feed ([IO.Path]::GetFileName($archive)))
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($archive)
try{$entry=$zip.GetEntry('tools/release-manifest.json');if(-not $entry){throw 'Native package release manifest missing.'};$reader=[IO.StreamReader]::new($entry.Open());try{$release=$reader.ReadToEnd()|ConvertFrom-Json}finally{$reader.Dispose()}}finally{$zip.Dispose()}
if($release.packageId -ne 'A2swe.Agent.Client' -or $release.targetFramework -ne 'net10.0'){throw 'Unexpected native client contract.'}
$version=[Security.SecurityElement]::Escape([string]$release.version)
$csproj=@'
<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors><NuGetAudit>false</NuGetAudit></PropertyGroup><ItemGroup><PackageReference Include="A2swe.Agent.Client" Version="@VERSION@" /></ItemGroup><Target Name="RecordSdkPaths" AfterTargets="Build"><WriteLinesToFile File="$(MSBuildProjectDirectory)/sdk-paths.txt" Lines="$(A2sweDesktopExecutable);$(A2sweReleaseManifest);$(A2sweSchemaDirectory);$(A2sweProductionExecutable)" Overwrite="true" /></Target></Project>
'@
[IO.File]::WriteAllText((Join-Path $testRoot 'Consumer.csproj'),$csproj.Replace('@VERSION@',$version),[Text.UTF8Encoding]::new($false))
$source=@'
using A2swe.Agent.Client;
using System.Text.Json;
if (args.Length == 0) { Console.WriteLine(JsonSerializer.Serialize(new {clientLoaded = typeof(AgentClient).Assembly.GetName().Version!.ToString(), nodeRequired = false})); return; }
using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(int.Parse(args[1], System.Globalization.CultureInfo.InvariantCulture)));
var clock = System.Diagnostics.Stopwatch.StartNew();
await using var client = await AgentClient.ConnectAsync(args[0], timeout.Token);
var connectMilliseconds = clock.ElapsedMilliseconds;
var projects = await client.CallUiAsync("projects", new {}, timeout.Token);
var tools = await client.ListToolsAsync(timeout.Token);
if (!projects.TryGetProperty("projects", out var list) || list.ValueKind != JsonValueKind.Array) throw new InvalidDataException("Project protocol contract mismatch.");
if (!tools.TryGetProperty("tools", out var catalog) || catalog.ValueKind != JsonValueKind.Array) throw new InvalidDataException("Tool protocol contract mismatch.");
Console.WriteLine(JsonSerializer.Serialize(new {connected = true, projectCount = list.GetArrayLength(), toolCount = catalog.GetArrayLength(), connectMilliseconds, totalMilliseconds = clock.ElapsedMilliseconds, protocol = "authenticated local ACP/JSON-RPC"}));
'@
[IO.File]::WriteAllText((Join-Path $testRoot 'Program.cs'),$source,[Text.UTF8Encoding]::new($false))
$config='<configuration><packageSources><clear/><add key="local-offline" value="'+[Security.SecurityElement]::Escape($feed)+'" /></packageSources></configuration>'
$configPath=Join-Path $testRoot 'NuGet.Config';[IO.File]::WriteAllText($configPath,$config,[Text.UTF8Encoding]::new($false))
$dotnet=(Get-Command dotnet -ErrorAction Stop).Source
$project=Join-Path $testRoot 'Consumer.csproj'
& $dotnet restore $project --configfile $configPath --packages $cache --nologo '-p:NuGetAudit=false'
if($LASTEXITCODE -ne 0){throw 'Offline local-source restore failed.'}
$previousCache=$env:NUGET_PACKAGES
$ownedHost=$null
$connectionResult=$null
try{
 $env:NUGET_PACKAGES=$cache
 & $dotnet build $project --no-restore --nologo
 if($LASTEXITCODE -ne 0){throw 'Native package consumer compilation failed.'}
 $paths=@(Get-Content -LiteralPath (Join-Path $testRoot 'sdk-paths.txt'))
 if($paths.Count -ne 4 -or -not(Test-Path -LiteralPath $paths[0])-or -not(Test-Path -LiteralPath $paths[1])-or -not(Test-Path -LiteralPath $paths[3])-or -not(Test-Path -LiteralPath (Join-Path $paths[2] 'contracts.schema.json'))){throw 'Packaged SDK properties failed consumer resolution.'}
 $desktop=[IO.Path]::GetFullPath($paths[0])
 if(-not $desktop.StartsWith([IO.Path]::GetFullPath($cache),[StringComparison]::OrdinalIgnoreCase)){throw 'Consumer desktop path is outside its isolated package cache.'}
 if((Get-FileHash -LiteralPath $desktop -Algorithm SHA256).Hash.ToLowerInvariant() -ne $release.desktop.sha256){throw 'Restored native desktop bytes differ from release manifest.'}
 foreach($schema in $release.schemas){
  $schemaPath=Join-Path $paths[2] $schema.name
  if($schema.name -ne [IO.Path]::GetFileName([string]$schema.name) -or -not(Test-Path -LiteralPath $schemaPath) -or (Get-FileHash -LiteralPath $schemaPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $schema.sha256){throw 'Restored schema bytes differ from release manifest.'}
 }
 foreach($file in $release.nativePayload){
  $payloadPath=Join-Path (Split-Path -Parent $desktop) $file.name
  if($file.name -ne [IO.Path]::GetFileName([string]$file.name) -or -not(Test-Path -LiteralPath $payloadPath) -or (Get-FileHash -LiteralPath $payloadPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256){throw 'Restored production payload bytes differ from release manifest.'}
 }
 $consumer=Join-Path $testRoot 'bin/Debug/net10.0/Consumer.dll'
 & $dotnet $consumer
 if($LASTEXITCODE -ne 0){throw 'Restored client assembly could not be loaded.'}
 if($StartDedicatedHost){
  if(-not $Workspace){throw 'A dedicated protocol smoke requires an explicitly selected workspace.'}
  $workspacePath=(Resolve-Path -LiteralPath $Workspace).ProviderPath
  $ConnectionDescriptor=Join-Path $testRoot 'private-connection.json'
  $start=[Diagnostics.ProcessStartInfo]::new($desktop)
  $start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.WindowStyle=[Diagnostics.ProcessWindowStyle]::Hidden
  foreach($argument in @('--protocol-only','--workspace',$workspacePath,'--connection-file',$ConnectionDescriptor)){$start.ArgumentList.Add($argument)}
  $start.Environment['LOCALAPPDATA']=Join-Path $testRoot 'isolated-user-state'
  $start.Environment['A2SWE_COPILOT_EXE']=$nativeCopilot
  if($MaskNode){$start.Environment['Path']="$env:SystemRoot\System32;$env:SystemRoot";$start.Environment['A2SWE_NODE']=Join-Path $testRoot 'intentionally-unavailable-node.exe'}
  $ownedHost=[Diagnostics.Process]::Start($start)
  $deadline=[DateTime]::UtcNow.AddSeconds(30)
  while(-not(Test-Path -LiteralPath $ConnectionDescriptor)-and [DateTime]::UtcNow -lt $deadline -and -not $ownedHost.HasExited){Start-Sleep -Milliseconds 100}
  if(-not(Test-Path -LiteralPath $ConnectionDescriptor)){throw 'Dedicated native protocol descriptor was not created.'}
 }
 if($ConnectionDescriptor){
  # Descriptor/token is never echoed; only aggregate read-only protocol results are printed.
  $protocolLines=& $dotnet $consumer ([IO.Path]::GetFullPath($ConnectionDescriptor)) ([string]$ConnectTimeoutSeconds)
  if($LASTEXITCODE -ne 0){throw 'Restore-then-connect native consumer check failed.'}
  $protocolLines|ForEach-Object{Write-Output $_}
  $connectionResult=($protocolLines|Select-Object -Last 1)|ConvertFrom-Json
  if($connectionResult.connected -ne $true){throw 'Native consumer did not report a successful protocol connection.'}
 }
 $result=[ordered]@{packageId=$release.packageId;version=$release.version;offlineRestore=$true;clientCompiled=$true;clientLoaded=$true;desktopSha256=$release.desktop.sha256;sourceRevision=$release.sourceRevision;connected=[bool]$ConnectionDescriptor;dedicatedHost=[bool]$StartDedicatedHost;nodeMasked=[bool]$MaskNode;nativeCopilotSha256=if($nativeCopilot){(Get-FileHash -LiteralPath $nativeCopilot -Algorithm SHA256).Hash.ToLowerInvariant()}else{$null};protocol=$connectionResult}
 [IO.File]::WriteAllText((Join-Path $testRoot 'result.json'),($result|ConvertTo-Json)+"`n",[Text.UTF8Encoding]::new($false))
 $result|ConvertTo-Json
}finally{
 if($ownedHost -and -not $ownedHost.HasExited){$ownedHost.Kill($true);$ownedHost.WaitForExit()}
 $env:NUGET_PACKAGES=$previousCache
}
