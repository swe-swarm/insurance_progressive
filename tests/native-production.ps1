param([string]$Workspace=(Split-Path $PSScriptRoot -Parent),[Parameter(Mandatory)][string]$Scratch,[string]$Worker,[string]$ManagedPython)
$ErrorActionPreference='Stop'
$Workspace=(Resolve-Path -LiteralPath $Workspace).Path
if(-not $Worker){$Worker=Join-Path $Workspace 'apps/native/A2swe.Production/bin/Release/net10.0-windows/win-x64/A2swe.Production.exe'}
$Worker=(Resolve-Path -LiteralPath $Worker).Path
if(-not $ManagedPython){$ManagedPython=Join-Path $Workspace '.a2swe/speech315/python.exe'}
$ManagedPython=(Resolve-Path -LiteralPath $ManagedPython).Path
$Scratch=[IO.Path]::GetFullPath($Scratch)
if(Test-Path -LiteralPath $Scratch){throw 'Scratch must be a new empty dedicated directory'}
New-Item -ItemType Directory -Path $Scratch | Out-Null
function Assert($condition,$message){if(-not $condition){throw $message}}
function Hash($file){(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
function Canonical($value){
 if($null -eq $value){return 'null'}
 if($value -is [System.Collections.IDictionary]){return '{'+(($value.Keys | Sort-Object -CaseSensitive | ForEach-Object {($_ | ConvertTo-Json -Compress)+':'+(Canonical $value[$_])}) -join ',')+'}'}
 if($value -is [System.Collections.IEnumerable] -and $value -isnot [string]){return '['+(($value | ForEach-Object {Canonical $_}) -join ',')+']'}
 return ConvertTo-Json -InputObject $value -Compress -Depth 100
}
function Digest($value){[Convert]::ToHexStringLower([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes((Canonical $value))))}
function Json($file,$value){[IO.File]::WriteAllText($file,($value | ConvertTo-Json -Depth 100),[Text.UTF8Encoding]::new($false))}
$project=Join-Path $Scratch 'projects/original'
New-Item -ItemType Directory -Path "$project/canonical/assets/own-art" -Force | Out-Null
foreach($relative in @('template/public/fonts/NotoSansSC.ttf','template/public/fonts/LICENSE.md','template/scripts/speech_runtime.py','template/speech-sources.json','library/assets/speech/models.json','library/assets/speech/voice-profiles.json')){$destination=Join-Path $Scratch $relative;New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null;Copy-Item -LiteralPath (Join-Path $Workspace $relative) -Destination $destination}
Copy-Item -Path "$Workspace/tests/fixtures/native-production/canonical/*.json" -Destination "$project/canonical"
Add-Type -AssemblyName System.Drawing
$art="$project/canonical/assets/own-art/asset.png"
$bitmap=[Drawing.Bitmap]::new(640,360);$graphics=[Drawing.Graphics]::FromImage($bitmap);$graphics.Clear([Drawing.Color]::White);$brush=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(0,121,132));$graphics.FillRectangle($brush,40,50,200,220);$graphics.FillRectangle($brush,400,50,200,220);$pen=[Drawing.Pen]::new([Drawing.Color]::Navy,12);$graphics.DrawLine($pen,260,160,380,160);$bitmap.Save($art,[Drawing.Imaging.ImageFormat]::Png);$graphics.Dispose();$bitmap.Dispose();$brush.Dispose();$pen.Dispose()
$assetHash=Hash $art
$bundle=@{assetId='own-art';artifactDigest=$assetHash;provenance=@{method='original native test graphic';rights='Original test author drawing, authorized for fixture production'};files=@(@{path='asset.png';digest=$assetHash;byteSize=(Get-Item $art).Length})}
Json "$project/canonical/assets/own-art/manifest.json" $bundle
$content=Get-Content "$project/canonical/content-ir.json" -Raw | ConvertFrom-Json -AsHashtable
$content.assets=@(@{assetId='own-art';digest=$assetHash;mediaType='image/png';alt='Two original blocks connected by an authored line';role='diagram'})
$content.sections[0].assetIds=@('own-art')
Json "$project/canonical/content-ir.json" $content
$render=Get-Content "$project/canonical/render-spec.json" -Raw | ConvertFrom-Json -AsHashtable;$render.contentDigest=Digest $content;Json "$project/canonical/render-spec.json" $render
$approval=Get-Content "$project/canonical/approval-manifest.json" -Raw | ConvertFrom-Json -AsHashtable;$approval.contentDigest=Digest $content;$approval.selectedAssets=@(@{assetId='own-art';assetDigest=$assetHash;status='approved';reviewerId='fixture-author';basis='Original owned graphic explicitly authorized for native fixture';evidenceDigest=(Digest $bundle)});Json "$project/canonical/approval-manifest.json" $approval
$ffmpeg=(Get-Command ffmpeg).Source;$ffprobe=(Get-Command ffprobe).Source
$oldPath=$env:PATH;$oldPython=$env:A2SWE_PYTHON;$oldFF=$env:FFMPEG_PATH;$oldProbe=$env:FFPROBE_PATH
try {
 $env:PATH="$env:SystemRoot/System32";$env:A2SWE_PYTHON=$ManagedPython;$env:FFMPEG_PATH=$ffmpeg;$env:FFPROBE_PATH=$ffprobe
 Assert (-not (Get-Command node -ErrorAction SilentlyContinue)) 'Node must be masked for the real native fixture'
 $nativeArguments=@('--workspace',('"'+$Scratch+'"'),'--project','original')
 $one=Start-Process -FilePath $Worker -ArgumentList $nativeArguments -WindowStyle Hidden -PassThru -RedirectStandardOutput "$Scratch/concurrent-one.json" -RedirectStandardError "$Scratch/concurrent-one-errors.log"
 $two=Start-Process -FilePath $Worker -ArgumentList $nativeArguments -WindowStyle Hidden -PassThru -RedirectStandardOutput "$Scratch/concurrent-two.json" -RedirectStandardError "$Scratch/concurrent-two-errors.log"
 while(-not $one.HasExited -or -not $two.HasExited){
   foreach($dir in @(Get-ChildItem "$project/qc/native-production" -Directory -ErrorAction SilentlyContinue | Where-Object Name -Match '^[a-f0-9]{20}$')){Assert (Test-Path (Join-Path $dir.FullName 'manifest.json')) 'Partial final package exposed'}
   Start-Sleep -Milliseconds 200
   $one.Refresh();$two.Refresh()
 }
 Assert ($one.ExitCode -eq 0 -and $two.ExitCode -eq 0) "Concurrent production failed: $(Get-Content "$Scratch/concurrent-one-errors.log","$Scratch/concurrent-two-errors.log" -Raw)"
 $first=Get-Content "$Scratch/concurrent-one.json" -Raw | ConvertFrom-Json -AsHashtable
 $second=Get-Content "$Scratch/concurrent-two.json" -Raw | ConvertFrom-Json -AsHashtable
 Assert ($first.runId -eq $second.runId -and $first.outputRoot -eq $second.outputRoot) 'Concurrent callers diverged'
 Assert (($first.cached -and -not $second.cached) -or ($second.cached -and -not $first.cached)) 'Same-run production did not share one atomic result'
 $text=(& $Worker --workspace $Scratch --project original 2> "$Scratch/worker-errors.log") -join "`n";Assert ($LASTEXITCODE -eq 0) "Production failed: $(Get-Content "$Scratch/worker-errors.log" -Raw)"
 $result=$text | ConvertFrom-Json -AsHashtable;Json "$Scratch/result.json" $result
 Assert ($result.primaryFormats.Count -eq 8) 'Expected all eight actual primary formats'
 foreach($file in $result.files){Assert ((Hash (Join-Path $result.outputRoot $file.path)) -eq $file.sha256) "Actual output hash mismatch: $($file.path)"}
 $receipt=Get-Content "$($result.outputRoot)/audio/raw.wav.json" -Raw | ConvertFrom-Json
 Assert ($receipt.actualMisakiCalls.Count -gt 0 -and $receipt.actualInferenceCalls.Count -gt 0) 'Actual Misaki/ONNX inference not proven'
 Assert ($receipt.sessions[0].providers[0] -eq 'CPUExecutionProvider') 'Actual CPU provider receipt absent'
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $deck=[IO.Compression.ZipFile]::OpenRead("$($result.outputRoot)/presentation.pptx")
 try {$relReader=[IO.StreamReader]::new($deck.GetEntry('ppt/slides/_rels/slide1.xml.rels').Open());$rels=[xml]$relReader.ReadToEnd();$relReader.Dispose();$movie=@($rels.Relationships.Relationship | Where-Object Type -Like '*/hyperlink')[0];Assert ($movie.Target -eq 'movie.mp4' -and $movie.TargetMode -eq 'External') 'Portable sibling movie relationship missing';Assert (Test-Path "$($result.outputRoot)/$($movie.Target)") 'Movie relationship does not resolve';Assert (@($deck.Entries | Where-Object FullName -Like 'ppt/media/*').Count -gt 0) 'Approved original asset absent from PPTX';$note=[IO.StreamReader]::new($deck.GetEntry('ppt/notesSlides/notesSlide2.xml').Open());$notes=$note.ReadToEnd();$note.Dispose();Assert ($notes.Contains('type="body"') -and $notes.Contains('Original fictional training scenario') -and $notes.Contains('example.com')) 'Editable source-bound shot notes absent'}finally{$deck.Dispose()}
 $word=[IO.Compression.ZipFile]::OpenRead("$($result.outputRoot)/document.docx");try{Assert (@($word.Entries | Where-Object FullName -Like 'word/media/*').Count -gt 0) 'Approved original asset absent from Word';$reader=[IO.StreamReader]::new($word.GetEntry('word/document.xml').Open());$document=$reader.ReadToEnd();$reader.Dispose();Assert ($document.Contains('Original fictional training scenario') -and $document.Contains('example.com')) 'Editable narrative notes/source citation absent'}finally{$word.Dispose()}
 $rerun=((& $Worker --workspace $Scratch --project original 2> "$Scratch/rerun-errors.log") -join "`n") | ConvertFrom-Json -AsHashtable;Assert ($LASTEXITCODE -eq 0 -and $rerun.cached) 'Equal-input rerun did not verify cache';foreach($f in $result.files){Assert ((Hash (Join-Path $result.outputRoot $f.path)) -eq $f.sha256) 'Rerun changed retained output bytes'}
 $original=[IO.File]::ReadAllBytes($art);[IO.File]::WriteAllBytes($art,[byte[]](1,2,3));& $Worker --workspace $Scratch --project original > "$Scratch/rejected-output.json" 2> "$Scratch/rejected-errors.log";Assert ($LASTEXITCODE -ne 0) 'Mutated approved asset was accepted';[IO.File]::WriteAllBytes($art,$original)
 $approval.selectedAssets[0].status='rejected';Json "$project/canonical/approval-manifest.json" $approval;& $Worker --workspace $Scratch --project original > "$Scratch/unapproved-output.json" 2> "$Scratch/unapproved-errors.log";Assert ($LASTEXITCODE -ne 0) 'Rejected asset was accepted';$approval.selectedAssets[0].status='approved';Json "$project/canonical/approval-manifest.json" $approval
 Json "$Scratch/acceptance.json" @{passed=$true;nodeMasked=$true;actualMisaki=$true;actualOnnx=$true;eightFormats=$true;actualEditableOfficeRelationships=$true;originalAssetEmbedded=$true;cachedBytesUnchanged=$true;mutatedAssetRejected=$true;rejectedAssetRefused=$true;concurrentCallersSharedOneAtomicResult=$true;noPartialFinalPackage=$true;result='result.json';outputRoot=$result.outputRoot}
 Write-Output "Native production acceptance passed: $Scratch/acceptance.json"
} finally {$env:PATH=$oldPath;$env:A2SWE_PYTHON=$oldPython;$env:FFMPEG_PATH=$oldFF;$env:FFPROBE_PATH=$oldProbe}
