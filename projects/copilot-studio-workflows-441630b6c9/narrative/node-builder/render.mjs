import {mkdir, readFile, writeFile, copyFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const project=path.resolve(here,'../..'),root=path.resolve(project,'../..');
const scratch=path.join(root,'.a2swe','workflow-node-builder');
const out=path.join(project,'review','candidates','node-builder');
const references=path.join(project,'reference','microsoft-learn');
const transcript=await readFile(path.join(here,'transcript.txt'),'utf8');
const paragraphs=transcript.trim().split(/\r?\n\s*\r?\n/);
const sourceReceipt=JSON.parse(await readFile(path.join(here,'sources.json'),'utf8'));
const sha=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const title='Build the repair decision as an agent flow';
const steps=[
  ['00','Read the documented designer','Trigger → actions → publish/test','Public Microsoft Learn evidence'],
  ['01','Create in a governed solution','Workflows → New workflow → Agent flows','Documented navigation'],
  ['02','Define the trigger contract','requestId · claimId · estimateVersion · amount · operation','When an agent calls the flow'],
  ['03','Read only from approved scope','Lookup source record','Return unknown on failure'],
  ['04','Branch on an exact receipt','Same request + version + amount + operation','Reuse receipt or continue'],
  ['05','Require the human decision','Approval binds every changed field','Comparison cannot approve'],
  ['06','Respond synchronously','Receipt ID · status · changed version · next owner','Asynchronous response off'],
  ['07','Check, test and publish','Save draft → Flow checker → Test → Publish','No publish while errors remain'],
  ['08','Add the flow as a tool','Agent → Tools → Add a tool → Flow','Describe exactly when to call it'],
  ['09','Close the tenant gate','Owners · scope · capacity · stop conditions','Pending until evidence exists'],
];
const connections=[[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,9]];

function run(args,options={}) {
  const child=spawnSync(process.env.FFMPEG_PATH||'ffmpeg',args,{encoding:options.binary?undefined:'utf8',maxBuffer:32*1024*1024,windowsHide:true});
  if(child.status!==0)throw Error(child.stderr||String(child.error));
  return child;
}
function timestamp(seconds){
  const ms=Math.round(seconds*1000);
  return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`;
}
function wrap(text,size=41) {
  const words=text.split(/\s+/),lines=[];let line='';
  for(const word of words){if(line&&`${line} ${word}`.length>size){lines.push(line);line=word}else line+=(line?' ':'')+word}
  if(line)lines.push(line);return lines;
}
function highlightRects(i){
  const boxes=[
    [[970,48,130,48]],
    [[970,48,130,48]],[[970,48,130,48]],[[470,110,420,100]],[[790,260,390,110]],
    [[470,110,420,100]],[[480,260,360,120]],[[970,48,130,48]],[[970,48,130,48]],[[970,48,130,48]]
  ][i]??[];
  return boxes.map(([x,y,w,h])=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="none" stroke="#E04B35" stroke-width="6"/>`).join('');
}

await mkdir(scratch,{recursive:true});await mkdir(out,{recursive:true});
const speechDir=path.join(scratch,'speech');
await rm(speechDir,{recursive:true,force:true});await mkdir(speechDir,{recursive:true});
const speechList=path.join(speechDir,'paragraphs.json'),speechScript=path.join(speechDir,'speak.ps1');
await writeFile(speechList,JSON.stringify(paragraphs));
await writeFile(speechScript,`Add-Type -AssemblyName System.Speech
$items = Get-Content -LiteralPath $args[0] -Raw | ConvertFrom-Json
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
if (@($voice.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -eq 'Microsoft David Desktop' }).Count) { $voice.SelectVoice('Microsoft David Desktop') }
$voice.Rate = -1
for($i=0; $i -lt $items.Count; $i++){
  $voice.SetOutputToWaveFile((Join-Path $args[1] ('paragraph-' + ('{0:D2}' -f ($i+1)) + '.wav')), [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(44100,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono))
  $voice.Speak($items[$i])
}
$voice.Dispose()
`);
const speech=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',speechScript,speechList,speechDir],{encoding:'utf8',windowsHide:true});
if(speech.status!==0)throw Error(speech.stderr||String(speech.error));
const metadata={segments:[]};let start=0;const segmentWavs=[];
for(let i=0;i<paragraphs.length;i++){
  const file=path.join(speechDir,`paragraph-${String(i+1).padStart(2,'0')}.wav`);
  const probe=spawnSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',file],{encoding:'utf8',windowsHide:true});
  if(probe.status!==0)throw Error(probe.stderr);
  const length=Number(probe.stdout.trim())+.35;
  metadata.segments.push({index:i,startSeconds:start,endSeconds:start+length,text:paragraphs[i]});
  segmentWavs.push(file);start+=length;
}
const duration=start,wav=path.join(speechDir,'narration.wav');
const audioFilters=segmentWavs.map((_,i)=>`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=pad_dur=0.35[s${i}]`).join(';')+
  ';'+segmentWavs.map((_,i)=>`[s${i}]`).join('')+`concat=n=${segmentWavs.length}:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11[a]`;
const speechMux=spawnSync(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-y',...segmentWavs.flatMap(file=>['-i',file]),'-filter_complex',audioFilters,'-map','[a]','-c:a','pcm_s16le','-ar','48000','-ac','2',wav],{encoding:'utf8',windowsHide:true});
if(speechMux.status!==0)throw Error(speechMux.stderr||String(speechMux.error));
const screenshot=await readFile(path.join(references,'flow-example.png'));
const screenshot64=screenshot.toString('base64');
const toolbar64=(await readFile(path.join(references,'tools-numbers.png'))).toString('base64');
const addNode64=(await readFile(path.join(references,'icon-add-node-20px.png'))).toString('base64');
const cards=[];
for(let i=0;i<steps.length;i++){
  const [number,heading,detail,note]=steps[i],visible=steps.slice(0,i+1);
  const nodeWidth=232,nodeHeight=116,startX=56,startY=266,gap=18;
  const positions=visible.map((_,n)=>[startX+(n%4)*(nodeWidth+gap),startY+Math.floor(n/4)*(nodeHeight+54)]);
  const paths=connections.slice(0,i).map(([a,b])=>{
    const [ax,ay]=positions[a],[bx,by]=positions[b];
    if(Math.floor(b/4)===Math.floor(a/4))return `<path d="M${ax+nodeWidth} ${ay+nodeHeight/2} H${bx-16}" stroke="#5FA8C6" stroke-width="5" fill="none"/><path d="m${bx-24} ${by+nodeHeight/2-10} 16 10-16 10" fill="#5FA8C6"/>`;
    return `<path d="M${ax+nodeWidth/2} ${ay+nodeHeight} V${by-24} H${bx+nodeWidth/2}" stroke="#5FA8C6" stroke-width="5" fill="none"/><path d="m${bx+nodeWidth/2-10} ${by-32} 10 16 10-16" fill="#5FA8C6"/>`;
  }).join('');
  const boxes=visible.map((s,n)=>{const [x,y]=positions[n],active=n===i;return `<g><rect x="${x}" y="${y}" width="${nodeWidth}" height="${nodeHeight}" rx="16" fill="${active?'#EAF7FC':'#F7FBFD'}" stroke="${active?'#0077B3':'#B9D4DE'}" stroke-width="${active?5:2}"/><text x="${x+18}" y="${y+29}" font-family="Segoe UI" font-size="17" font-weight="700" fill="#0077B3">${s[0]}</text><text x="${x+18}" y="${y+58}" font-family="Segoe UI" font-size="21" font-weight="700" fill="#133B50">${esc(wrap(s[1],21).join(''))}</text><text x="${x+18}" y="${y+91}" font-family="Segoe UI" font-size="15" fill="#52707C">${esc(s[2].slice(0,27))}</text></g>`}).join('');
  const progress=(i+1)/steps.length;
  const bodyLines=wrap(paragraphs[i],77);
  const referenceInset=i===6?`<rect x="1708" y="148" width="132" height="356" rx="12" fill="#fff" stroke="#E04B35" stroke-width="4"/><image href="data:image/png;base64,${toolbar64}" x="1728" y="166" width="92" height="320"/><text x="1720" y="526" font-family="Segoe UI" font-size="13" font-weight="700" fill="#0A5475">VIEW TOOLS</text>`
    :i===7?`<rect x="1670" y="160" width="170" height="110" rx="12" fill="#fff" stroke="#E04B35" stroke-width="4"/><image href="data:image/png;base64,${addNode64}" x="1690" y="178" width="40" height="40"/><text x="1740" y="203" font-family="Segoe UI" font-size="17" font-weight="700" fill="#0A5475">Add node</text><text x="1690" y="247" font-family="Segoe UI" font-size="13" fill="#52707C">Topic: Add a tool</text>`
    :'';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
    <defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#F3F9FC"/><stop offset="1" stop-color="#DCEEF5"/></linearGradient><filter id="shadow"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#16394E" flood-opacity=".18"/></filter><clipPath id="shot"><rect x="1128" y="132" width="740" height="414" rx="14"/></clipPath></defs>
    <rect width="1920" height="1080" fill="url(#bg)"/><rect y="0" width="1920" height="92" fill="#0A3360"/>
    <text x="58" y="55" font-family="Segoe UI" font-size="31" font-weight="650" fill="#fff">COPILOT STUDIO / AGENT FLOW BUILD</text>
    <text x="1862" y="55" text-anchor="end" font-family="Segoe UI" font-size="20" fill="#B9E9FA">Microsoft Learn reference + original step reconstruction</text>
    <rect x="56" y="126" width="1006" height="94" rx="16" fill="#fff" filter="url(#shadow)"/>
    <text x="84" y="164" font-family="Segoe UI" font-size="21" font-weight="700" fill="#0077B3">STEP ${number} · ${esc(heading)}</text>
    <text x="84" y="199" font-family="Segoe UI" font-size="24" font-weight="600" fill="#16394E">${esc(detail)}</text>
    ${paths}${boxes}
    <rect x="1112" y="116" width="772" height="450" rx="20" fill="#fff" stroke="#9EC7D5" stroke-width="2" filter="url(#shadow)"/>
    <image href="data:image/png;base64,${screenshot64}" x="1128" y="132" width="740" height="414" preserveAspectRatio="xMidYMid slice" clip-path="url(#shot)"/>
    <g transform="translate(1128 132) scale(0.5845 0.5845)">${highlightRects(i)}</g>
    ${referenceInset}
    <rect x="1128" y="514" width="740" height="32" fill="#0A3360"/>
    <text x="1146" y="536" font-family="Segoe UI" font-size="15" fill="#fff">Microsoft Learn reference · flow-designer · public documentation screenshot</text>
    <rect x="56" y="624" width="1820" height="292" rx="20" fill="#fff" filter="url(#shadow)"/>
    <text x="86" y="670" font-family="Segoe UI" font-size="18" font-weight="700" fill="#0077B3">NARRATED BUILD NOTE</text>
    ${bodyLines.slice(0,5).map((line,n)=>`<text x="86" y="${719+n*38}" font-family="Segoe UI" font-size="30" font-weight="550" fill="#15384A">${esc(line)}</text>`).join('')}
    <rect x="1112" y="938" width="760" height="58" rx="12" fill="#E5F5FA" stroke="#9EC7D5"/>
    <text x="1140" y="975" font-family="Segoe UI" font-size="22" font-weight="650" fill="#0A5475">Not a tenant screenshot · ${esc(note)}</text>
    <rect x="56" y="938" width="1018" height="16" rx="8" fill="#CADFE7"/><rect x="56" y="938" width="${1018*progress}" height="16" rx="8" fill="#0077B3"/>
    <text x="56" y="990" font-family="Segoe UI" font-size="17" fill="#52707C">Source: Microsoft Learn Agent flows overview · Flow designer · Add a flow as a tool</text>
  </svg>`;
  const file=path.join(scratch,`frame-${String(i+1).padStart(2,'0')}.png`);
  await sharp(Buffer.from(svg)).png().toFile(file);cards.push(file);
}
const list=path.join(scratch,'frames.txt');
let ffconcat='ffconcat version 1.0\n',concatStart=0;
for(let i=0;i<cards.length;i++){
  const end=metadata.segments[i].endSeconds;
  ffconcat+=`file '${cards[i].replaceAll('\\','/').replaceAll("'","''")}'\nduration ${(end-concatStart).toFixed(6)}\n`;concatStart=end;
}
ffconcat+=`file '${cards.at(-1).replaceAll('\\','/')}'\n`;
await writeFile(list,ffconcat);
const captions=metadata.segments.map((segment)=>`${timestamp(segment.startSeconds)} --> ${timestamp(segment.endSeconds)}\n${wrap(segment.text,82).join('\n')}`).join('\n\n');
await writeFile(path.join(out,'captions.vtt'),`WEBVTT\n\n${captions}\n`);
await writeFile(path.join(out,'transcript.txt'),transcript.trim()+'\n');
await writeFile(path.join(out,'chapters.json'),JSON.stringify(metadata.segments.map((s,i)=>({startSeconds:s.startSeconds,title:steps[i][1],summary:steps[i][2]})),null,2)+'\n');
const final=path.join(out,'film.mp4');
run(['-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',list,'-i',wav,'-map','0:v:0','-map','1:a:0','-r','30','-t',String(duration),'-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-ar','48000','-ac','2','-movflags','+faststart',final]);
await copyFile(wav,path.join(out,'soundtrack.wav'));
run(['-hide_banner','-loglevel','error','-y','-ss','2','-i',final,'-frames:v','1','-q:v','2',path.join(out,'poster.jpg')]);
await writeFile(path.join(out,'sources.json'),JSON.stringify({...sourceReceipt,narration:{voice:'Microsoft David Desktop / Windows Speech API',sha256:await sha(wav),durationSeconds:duration,provenance:'Local Windows System.Speech synthesis; Kokoro audio was not substituted after the pinned fork provenance/dependency conflict.'},movieSha256:await sha(final),reference:'https://learn.microsoft.com/en-us/microsoft-copilot-studio/flow-designer'},null,2)+'\n');
await writeFile(path.join(out,'render-receipt.json'),JSON.stringify({schemaVersion:'1.0.0',kind:'node-builder-tutorial',movieSha256:await sha(final),sourceScreenshots:sourceReceipt.screenshots,narrationSha256:await sha(wav),durationSeconds:duration,fps:30,width:1920,height:1080,segments:metadata.segments.length,sourceBoundary:'Instructional reconstruction, not a tenant recording.'},null,2)+'\n');
console.log(JSON.stringify({film:final,durationSeconds:duration,segments:metadata.segments.length,movieSha256:await sha(final)},null,2));
