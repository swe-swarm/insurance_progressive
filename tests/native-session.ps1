param([Parameter(Mandatory)][string]$Workspace,[Parameter(Mandatory)][string]$HostExecutable,[Parameter(Mandatory)][string]$WorkerExecutable,[string]$ManagedPython=$env:A2SWE_PYTHON)
$ErrorActionPreference='Stop'
$Workspace=(Resolve-Path -LiteralPath $Workspace).Path
$HostExecutable=(Resolve-Path -LiteralPath $HostExecutable).Path
$WorkerExecutable=(Resolve-Path -LiteralPath $WorkerExecutable).Path
$descriptor=Join-Path $Workspace 'connection.json'
$script:rpc=0
$script:hostProcess=$null
function Assert($ok,$message){if(-not $ok){throw $message}}
function StartHost {
 $script:hostProcess=Start-Process -FilePath $HostExecutable -ArgumentList @('--protocol-only','--workspace',('"'+$Workspace+'"'),'--connection-file',('"'+$descriptor+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput "$Workspace/host-out-$($script:rpc).log" -RedirectStandardError "$Workspace/host-errors-$($script:rpc).log"
 $until=[DateTime]::UtcNow.AddSeconds(40)
 do{Start-Sleep -Milliseconds 200;if(Test-Path $descriptor){try{$d=Get-Content $descriptor -Raw | ConvertFrom-Json;if($d.pid -eq $script:hostProcess.Id){break}}catch{}}}while([DateTime]::UtcNow -lt $until)
 Assert ($d.pid -eq $script:hostProcess.Id) 'Private native host did not publish a matching descriptor'
 $script:endpoint=$d.endpoint
 $script:headers=@{Authorization="Bearer $($d.token)"}
 $script:rpc++
 $reply=Invoke-WebRequest -Uri $script:endpoint -Method Post -Headers $script:headers -ContentType application/json -Body (@{jsonrpc='2.0';id=$script:rpc;method='initialize';params=@{protocolVersion=1;clientCapabilities=@{};clientInfo=@{name='native-session-acceptance';version='1'}}}|ConvertTo-Json -Depth 30)
 $script:headers['a2swe-connection-id']=$reply.Headers['a2swe-connection-id'][0]
 Assert (($reply.Content | ConvertFrom-Json).result.protocolVersion -eq 1) 'Actual ACP initialize failed'
}
function Call($method,$arguments){
 $script:rpc++
 $reply=Invoke-RestMethod -Uri $script:endpoint -Method Post -Headers $script:headers -ContentType application/json -Body (@{jsonrpc='2.0';id=$script:rpc;method='_a2swe/call';params=@{method=$method;arguments=$arguments}}|ConvertTo-Json -Depth 50)
 if($reply.error){throw ($reply.error | ConvertTo-Json -Depth 30)}
 return $reply.result
}
function StopHost {
 # This Process instance is returned by this fixture's own Start-Process call.
 # Workers are intentionally excluded from cancellation, including in finally.
 if($script:hostProcess -and -not $script:hostProcess.HasExited){$script:hostProcess.Kill();$script:hostProcess.WaitForExit()}
}
$oldPath=$env:PATH
$oldNative=$env:A2SWE_NATIVE_ONLY
$oldWorker=$env:A2SWE_NATIVE_PRODUCTION_WORKER
$oldPython=$env:A2SWE_PYTHON
$oldFfmpeg=$env:FFMPEG_PATH
$oldFfprobe=$env:FFPROBE_PATH
$ffmpeg=(Get-Command ffmpeg).Source
$ffprobe=(Get-Command ffprobe).Source
try {
 $env:A2SWE_NATIVE_ONLY='1'
 $env:A2SWE_NATIVE_PRODUCTION_WORKER=$WorkerExecutable
 if(-not $ManagedPython){throw 'Pass -ManagedPython pointing to the provisioned Python3.15 interpreter'};$env:A2SWE_PYTHON=(Resolve-Path -LiteralPath $ManagedPython).Path
 $env:FFMPEG_PATH=$ffmpeg
 $env:FFPROBE_PATH=$ffprobe
 $env:PATH="$env:SystemRoot/System32"
 Assert (-not (Get-Command node -ErrorAction SilentlyContinue)) 'Node must be absent from the test host PATH'
 StartHost
 $status=Call 'status' @{}
 Assert ($status.nativeOnly -and $status.capabilities.parallelJobs) 'Native parallel capability absent'
 $chat=Call 'agent.start' @{projectId='chat-only';permissions='deny';new=$true}
 Call 'agent.send' @{prompt='Reply with exactly NATIVE_SESSION_OK_17. Do not use tools.'} | Out-Null
 $until=[DateTime]::UtcNow.AddMinutes(3)
 do{Start-Sleep -Milliseconds 250;$snapshot=Call 'agent.snapshot' @{limit=100}}while($snapshot.sessionState.lastState -eq 'running' -and [DateTime]::UtcNow -lt $until)
 Assert ($snapshot.sessionState.lastState -eq 'idle') "Actual ACP chat failed: $($snapshot | ConvertTo-Json -Depth 20)"
 Assert (($snapshot.transcript.events | Where-Object type -eq 'assistant.message').content -match 'NATIVE_SESSION_OK_17') 'Actual native ACP assistant text absent'
 $snapshot | ConvertTo-Json -Depth 30 | Set-Content "$Workspace/chat-proof.json" -Encoding utf8NoBOM
 $handler=[Net.Http.SocketsHttpHandler]::new();$handler.UseProxy=$false;$client=[Net.Http.HttpClient]::new($handler)
 $streamDeadline=[Threading.CancellationTokenSource]::new(8000)
 try {
   $request=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Get,$script:endpoint)
   foreach($key in $script:headers.Keys){$request.Headers.TryAddWithoutValidation($key,[string]$script:headers[$key]) | Out-Null}
   $response=$client.SendAsync($request,[Net.Http.HttpCompletionOption]::ResponseHeadersRead,$streamDeadline.Token).GetAwaiter().GetResult()
   $reader=[IO.StreamReader]::new($response.Content.ReadAsStream($streamDeadline.Token))
   $events=[Collections.Generic.List[string]]::new()
   do{$line=$reader.ReadLineAsync($streamDeadline.Token).AsTask().GetAwaiter().GetResult();if($line -and $line.StartsWith('data:')){$events.Add($line.Substring(5).Trim());if($line.Contains('"state":"idle"')){break}}}while($null -ne $line)
   Assert (($events -join "`n").Contains('agent.message.delta') -and ($events -join "`n").Contains('NATIVE_SESSION_OK_17')) 'Actual ACP/UI events did not reach the authenticated SSE stream'
   $events | Set-Content "$Workspace/chat-sse-proof.jsonl" -Encoding utf8NoBOM
 } finally {$streamDeadline.Dispose();$client.Dispose()}
 $base=@{name='A factual claim handoff rehearsal';companyName='Progressive Insurance';brief='Author three short distinct sections for a fictional claim handoff: report and named owner; photos and repair estimate; human review and receipt. Use only the three captured public sources. Keep repair/payment alternatives qualified, no invented coverage or savings claims, and no real customer data.';audience='Claims operations owners';sources=@('https://www.progressive.com/claims/auto-process/','https://www.progressive.com/claims/faq/guided-photo/','https://www.progressive.com/claims/faq/repair-estimates/');voiceProfile='am_eric';speed=1;narrativeVariants=@{enabled=$false};mode='auto'}
 Call 'agent.send' @{prompt='Write the integers from1 through200 in order, separated by commas. Do not use tools.'} | Out-Null
 $a=$base.Clone();$a.id='parallel-one';$one=Call 'project.generate' $a
 Assert ($one.chatAttached -eq $false) 'A project generation switched or waited for the existing busy chat'
 $duringChat=Call 'agent.snapshot' @{limit=1}
 Assert ($duringChat.sessionState.currentSessionId -eq $chat.sessionId) 'Generation stole the existing chat session'
 $b=$base.Clone();$b.id='parallel-two';$b.name='A separate evidence and human approval rehearsal';$b.brief+=' Give this second treatment its own evidence-led organization.';$two=Call 'project.generate' $b
 Assert ($one.workerPid -ne $two.workerPid) 'Independent projects did not receive separate worker PIDs'
 $before=@($one.workerPid,$two.workerPid) | Where-Object {Get-Process -Id $_ -ErrorAction SilentlyContinue}
 StopHost
 foreach($pidValue in $before){Assert (Get-Process -Id $pidValue -ErrorAction SilentlyContinue) 'Project worker was killed when its UI host closed'}
 StartHost
 $recoveredOne=Call 'project.generation.status' @{projectId='parallel-one'}
 $recoveredTwo=Call 'project.generation.status' @{projectId='parallel-two'}
 Assert ($recoveredOne.state -in @('running','completed') -and $recoveredTwo.state -in @('running','completed')) 'Native job recovery after host restart failed'
 $until=[DateTime]::UtcNow.AddMinutes(14)
 do{Start-Sleep -Seconds 2;$first=Call 'project.generation.status' @{projectId='parallel-one'};$second=Call 'project.generation.status' @{projectId='parallel-two'};if($first.state -in @('failed','needs-attention','aborted') -or $second.state -in @('failed','needs-attention','aborted')){throw "Actual generation failed: $($first | ConvertTo-Json -Depth 25) $($second | ConvertTo-Json -Depth 25)"}}while(($first.state -ne 'completed' -or $second.state -ne 'completed') -and [DateTime]::UtcNow -lt $until)
 Assert ($first.state -eq 'completed' -and $second.state -eq 'completed') 'Native parallel generation deadline exceeded'
 Assert ($first.completion.outputs.Count -eq 8 -and $second.completion.outputs.Count -eq 8) 'Controller accepted completion without eight outputs'
 @{passed=$true;nodeMasked=$true;actualACPChat=$true;actualAuthenticatedSSE=$true;busyChatPreserved=$true;independentWorkerPids=@($one.workerPid,$two.workerPid);workersSurvivedHostExit=$true;recoveredAfterRestart=$true;first=$first;second=$second} | ConvertTo-Json -Depth 50 | Set-Content "$Workspace/native-session-acceptance.json" -Encoding utf8NoBOM
 Write-Output "Native session acceptance passed: $Workspace/native-session-acceptance.json"
} finally {StopHost;$env:PATH=$oldPath;$env:A2SWE_NATIVE_ONLY=$oldNative;$env:A2SWE_NATIVE_PRODUCTION_WORKER=$oldWorker;$env:A2SWE_PYTHON=$oldPython;$env:FFMPEG_PATH=$oldFfmpeg;$env:FFPROBE_PATH=$oldFfprobe}
