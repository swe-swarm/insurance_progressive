[CmdletBinding()]
param(
 [string]$RepoRoot=(Resolve-Path (Join-Path $PSScriptRoot '..')).ProviderPath,
 [Parameter(Mandatory)][string]$DesktopExe,
 [Parameter(Mandatory)][string]$OutDirectory,
 [string]$SourceRevision,
 [string]$CompanionManifest,
 [string]$NativePayloadDirectory,
 [ValidateSet('Release','Debug')][string]$Configuration='Release'
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $RepoRoot).ProviderPath
$desktop=(Resolve-Path -LiteralPath $DesktopExe).ProviderPath
$package=Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version=[string]$package.version
if(-not $NativePayloadDirectory){$NativePayloadDirectory=Join-Path $root 'apps/native/A2swe.Production/bin/Release/net10.0-windows/win-x64/publish'}
$nativeDirectory=(Resolve-Path -LiteralPath $NativePayloadDirectory).ProviderPath
if(-not(Test-Path -LiteralPath (Join-Path $nativeDirectory 'A2swe.Production.exe'))){throw 'Published native production worker is required for release package parity.'}
if((Get-Item -LiteralPath (Join-Path $nativeDirectory 'A2swe.Production.exe')).VersionInfo.ProductVersion -notmatch ('^'+[regex]::Escape($version)+'(?:\.\d+)?(?:\+.*)?$')){throw 'Native production worker version differs from the framework.'}
if(@(Get-ChildItem -LiteralPath $nativeDirectory -Directory | Where-Object {Get-ChildItem -LiteralPath $_.FullName -Recurse -File}).Count){throw 'Unexpected nested publish dependencies require an explicit package layout.'}
$nativeFiles=@(Get-ChildItem -LiteralPath $nativeDirectory -File | Where-Object {$_.Extension -ne '.pdb'} | Sort-Object Name)
if($nativeFiles.Name -contains 'a2swe.exe'){throw 'Native production payload cannot replace the desktop package executable.'}
$project=Join-Path $root 'apps/native/A2swe.Agent.Client/A2swe.Agent.Client.csproj'
[xml]$projectXml=Get-Content -LiteralPath $project -Raw
if([string]$projectXml.Project.PropertyGroup.Version -ne $version -or [string]$projectXml.Project.PropertyGroup.PackageId -ne 'A2swe.Agent.Client'){throw 'Native SDK package identity/version differs from the framework.'}
$desktopVersion=(Get-Item -LiteralPath $desktop).VersionInfo.ProductVersion
if($desktopVersion -notmatch ('^'+[regex]::Escape($version)+'(?:\.\d+)?(?:\+.*)?$')){throw 'Desktop payload version differs from the framework.'}
if(-not $SourceRevision){
 if(Test-Path -LiteralPath (Join-Path $root '.git')){
  $SourceRevision=(& git -C $root rev-parse HEAD).Trim()
  if(& git -C $root status --porcelain --untracked-files=normal){$SourceRevision+='-working-tree'}
 }
 elseif(Test-Path -LiteralPath (Join-Path $root 'SOURCE_MANIFEST.json')){$SourceRevision=(Get-Content -LiteralPath (Join-Path $root 'SOURCE_MANIFEST.json') -Raw | ConvertFrom-Json).revision}
 else{$SourceRevision='source-distribution'}
}
$destination=[IO.Path]::GetFullPath($OutDirectory)
[IO.Directory]::CreateDirectory($destination)|Out-Null
$staging=Join-Path $destination ('staging-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($staging)|Out-Null
$offlineFeed=Join-Path $staging 'empty-restore-source';[IO.Directory]::CreateDirectory($offlineFeed)|Out-Null
# Framework-only client has no external PackageReference; no implicit feed/model provisioning.
& dotnet build $project -c $Configuration --nologo '-p:NuGetAudit=false' ("-p:RestoreSources=$offlineFeed")
if($LASTEXITCODE -ne 0){throw 'Native client build failed.'}
$assembly=Join-Path (Split-Path -Parent $project) "bin/$Configuration/net10.0/A2swe.Agent.Client.dll"
$documentation=[IO.Path]::ChangeExtension($assembly,'.xml')
if(-not(Test-Path -LiteralPath $assembly)-or -not(Test-Path -LiteralPath $documentation)){throw 'Actual native client assembly/XML documentation is missing.'}
$assemblyVersion=[Reflection.AssemblyName]::GetAssemblyName($assembly).Version.ToString()
if($assemblyVersion -ne "$version.0"){throw 'Native client assembly version differs from the package.'}
function Hash-ReleaseFile([string]$Path){[ordered]@{name=[IO.Path]::GetFileName($Path);bytes=(Get-Item -LiteralPath $Path).Length;sha256=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}}
$companion=if($CompanionManifest){Get-Content -LiteralPath $CompanionManifest -Raw | ConvertFrom-Json}else{$null}
foreach($artifact in @($companion)){
 if($artifact -and ($artifact.kind -notin @('release-exe','nsis-setup','msix') -or $artifact.name -ne [IO.Path]::GetFileName([string]$artifact.name) -or $artifact.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $artifact.bytes -le 0)){throw 'Companion artifact metadata must contain a supported kind, basename, size and SHA256 only.'}
}
$companion=@($companion | Where-Object {$_} | ForEach-Object {[ordered]@{kind=[string]$_.kind;name=[string]$_.name;bytes=[long]$_.bytes;sha256=([string]$_.sha256).ToLowerInvariant()}})
$schemas=@(Get-ChildItem -LiteralPath (Join-Path $root 'packages/core/schemas') -File -Filter '*.json' | Sort-Object Name | ForEach-Object {Hash-ReleaseFile $_.FullName})
$nativePayload=@($nativeFiles | ForEach-Object {Hash-ReleaseFile $_.FullName})
$manifest=[ordered]@{schemaVersion='1.0.0';packageId='A2swe.Agent.Client';version=$version;sourceRevision=$SourceRevision;createdUtc=[DateTimeOffset]::UtcNow.ToString('o');targetFramework='net10.0';runtime='win-x64';transport='authenticated local native protocol';client=Hash-ReleaseFile $assembly;clientDocumentation=Hash-ReleaseFile $documentation;desktop=Hash-ReleaseFile $desktop;nativePayload=$nativePayload;schemas=$schemas;desktopProductVersion=$desktopVersion;nodeRequiredForClient=$false;restoreHasSideEffects=$false;nugetSignature='not-configured';companions=$companion}
$manifestPath=Join-Path $staging 'release-manifest.json'
[IO.File]::WriteAllText($manifestPath,($manifest | ConvertTo-Json -Depth 10)+"`n",[Text.UTF8Encoding]::new($false))
$values=@{VERSION=$version;REVISION=$SourceRevision;CLIENT_DLL=$assembly;CLIENT_XML=$documentation;DESKTOP_EXE=$desktop;MANIFEST=$manifestPath;PROPS=(Join-Path $PSScriptRoot 'packaging/A2swe.Agent.Client.props');README=(Join-Path $PSScriptRoot 'packaging/NUGET-README.md');NOTICES=(Join-Path $root 'THIRD_PARTY_NOTICES.md');SCHEMAS=(Join-Path $root 'packages/core/schemas')}
$template=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'packaging/A2swe.Agent.Client.nuspec') -Raw
foreach($key in $values.Keys){$template=$template.Replace("@$key@",[Security.SecurityElement]::Escape([string]$values[$key]))}
$schemaFiles=@(Get-ChildItem -LiteralPath $values.SCHEMAS -File -Filter '*.json' | ForEach-Object {'<file src="'+[Security.SecurityElement]::Escape($_.FullName)+'" target="schemas/'+$_.Name+'" />'}) -join "`n    "
$template=$template.Replace('@SCHEMA_FILES@',$schemaFiles)
$payloadFiles=@($nativeFiles | ForEach-Object {'<file src="'+[Security.SecurityElement]::Escape($_.FullName)+'" target="tools/win-x64/'+$_.Name+'" />'}) -join "`n    "
$template=$template.Replace('@NATIVE_PAYLOAD_FILES@',$payloadFiles)
$nuspec=Join-Path $staging 'A2swe.Agent.Client.nuspec'
[IO.File]::WriteAllText($nuspec,$template,[Text.UTF8Encoding]::new($false))
& dotnet pack $project --no-build --no-restore -c $Configuration --nologo '-p:NuGetAudit=false' ("-p:NuspecFile=$nuspec") --output $destination
if($LASTEXITCODE -ne 0){throw 'Native NuGet package generation failed.'}
$archive=Join-Path $destination "A2swe.Agent.Client.$version.nupkg"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($archive)
try{
 $expectedFiles=@(@{Name='lib/net10.0/A2swe.Agent.Client.dll';Hash=$manifest.client.sha256},@{Name='lib/net10.0/A2swe.Agent.Client.xml';Hash=$manifest.clientDocumentation.sha256},@{Name='tools/win-x64/a2swe.exe';Hash=$manifest.desktop.sha256})
 $expectedFiles+=@($schemas | ForEach-Object {@{Name=('schemas/'+$_.name);Hash=$_.sha256}})
 $expectedFiles+=@($nativePayload | ForEach-Object {@{Name=('tools/win-x64/'+$_.name);Hash=$_.sha256}})
 foreach($expected in $expectedFiles){
  $entry=$zip.GetEntry($expected.Name);if(-not $entry){throw ('NuGet payload missing '+$expected.Name)}
  $stream=$entry.Open();$algorithm=[Security.Cryptography.SHA256]::Create()
  try{$actual=[BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$algorithm.Dispose()}
  if($actual -ne $expected.Hash){throw ('NuGet payload bytes differ: '+$expected.Name)}
 }
 if(-not $zip.GetEntry('build/A2swe.Agent.Client.props') -or -not $zip.GetEntry('schemas/contracts.schema.json')){throw 'NuGet SDK properties/contracts are missing.'}
}finally{$zip.Dispose()}
Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $destination "A2swe.Agent.Client.$version.release-manifest.json") -Force
$digest=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$archive.sha256","$digest  $([IO.Path]::GetFileName($archive))`n",[Text.UTF8Encoding]::new($false))
[pscustomobject]@{package=$archive;version=$version;sha256=$digest;bytes=(Get-Item -LiteralPath $archive).Length;clientSha256=$manifest.client.sha256;desktopSha256=$manifest.desktop.sha256;sourceRevision=$SourceRevision}|ConvertTo-Json
