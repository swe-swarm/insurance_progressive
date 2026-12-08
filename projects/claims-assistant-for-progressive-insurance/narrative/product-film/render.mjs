import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, writeFile, copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

// Run from the repository root. The existing narrated candidate is an explicitly pinned audio source only.
const here=path.dirname(fileURLToPath(import.meta.url)), project=path.resolve(here,'..','..');
const out=path.join(project,'review','candidates','claims-screenings','product');
const original=path.join(project,'review','candidates','claims-futures-5004f13b','hybrid');
const scratch=path.resolve('.a2swe','claims-product-film'), ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
const fps=24, offset=2252/30, end=4378/30, frames=Math.round((end-offset)*fps);
const workspace=path.join(here,'workspace.html'), sourceMovie=path.join(original,'hybrid.mp4');
const shotEnds=[3.1,9.1,12.1,18.9,21.8,29.4,42.2,50.9,54.2,66,frames/fps+1];
const chapters=[
  [0,'The original estimate','Maya chose her own shop. Jordan checks the first estimate before authorizing $4,200.'],
  [9.1,'One request, one receipt','A duplicate submission returns the existing receipt. It does not create another appointment.'],
  [21.8,'The shop finds a bracket','A damaged part adds $900. The original decision does not cover the new work.'],
  [29.4,'Compare the two versions','A read-only comparison shows which line changed and reconciles $4,200 with $5,100.'],
  [42.2,'Jordan decides','Jordan checks the shop sheet and records a separate decision against version 02.'],
  [54.2,'Hand off the record','The next representative can trace both receipts, the earlier lookup failure and the customer update.']
].map(([startSeconds,title,summary])=>({startSeconds,title,summary}));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sha=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
function run(args){const r=spawnSync(ffmpeg,args,{encoding:'utf8',windowsHide:true});if(r.status!==0)throw Error(r.stderr||String(r.error))}
async function connect(url){
  const ws=new WebSocket(url);await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});let seq=0;const pending=new Map();
  ws.onmessage=({data})=>{const r=JSON.parse(data);if(pending.has(r.id)){pending.get(r.id)(r);pending.delete(r.id)}};
  return {ws,call:(method,params={})=>new Promise((ok,no)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);no(Error('Browser timeout: '+method))},18000);
    pending.set(id,r=>{clearTimeout(timer);r.error?no(Error(r.error.message)):ok(r.result)});ws.send(JSON.stringify({id,method,params}))})};
}
const timestamp=s=>new Date(Math.round(s*1000)).toISOString().slice(11,23);
const seconds=t=>t.split(':').reduce((n,x)=>n*60+Number(x),0);
await mkdir(scratch,{recursive:true});await mkdir(out,{recursive:true});
const qc=JSON.parse(await readFile(path.join(original,'video-qc.json'),'utf8'));
if(!qc.passed||await sha(sourceMovie)!==qc.movieSha256||qc.movieSha256!=='bd092db1cd9e11a47b78d39e743323e40352035c417d266c5b15d6410a222b09')throw Error('Incorrect narration source');
const profile=await mkdtemp(path.join(scratch,'browser-'));
const chrome=spawn(process.env.A2SWE_BROWSER_EXECUTABLE||path.resolve('template','node_modules','.remotion','chrome-for-testing','win64','chrome-win64','chrome.exe'),
  ['--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'--window-size=1440,900','about:blank'],{stdio:'ignore'});
let page,browser,encoder,done;
try{
  let port,endpoint;
  for(let i=0;i<80&&!port;i++){await sleep(200);try{[port,endpoint]=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/)}catch{}}
  browser=await connect('ws://127.0.0.1:'+port+endpoint);
  const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  page=await connect(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
  const evaluate=async(expression)=>{const r=await page.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
  await page.call('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
  await page.call('Page.navigate',{url:pathToFileURL(workspace).href});
  for(let i=0;!(await evaluate("document.querySelector('#next')!==null"));i++){if(i>60)throw Error('Workspace did not load');await sleep(100)}
  await evaluate(`document.body.style.overflow='hidden';document.getElementById('screen').style.transformOrigin='0 0';document.getElementById('pointer').style.display='block';
    window.setShot=(progress,i,clickNow)=>{
      const ease=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
      const screen=document.getElementById('screen'),pointer=document.getElementById('pointer');
      const focus=[[.27,.47],[.26,.68],[.78,.48],[.62,.63],[.8,.53],[.34,.45],[.44,.56],[.34,.64],[.79,.46],[.75,.6],[.73,.48]][i];
      const amplitude=[.025,.035,.025,.02,.025,.03,.025,.035,.03,.025,.02][i],scale=1+amplitude*Math.sin(Math.PI*progress);
      screen.style.transform='translate('+((1-scale)*1920*focus[0])+'px,'+((1-scale)*1080*focus[1])+'px) scale('+scale+')';
      const r=document.getElementById('next').getBoundingClientRect(),x=r.x+r.width*.55,y=r.y+r.height*.54;
      if(y>1060||y<0)throw Error('Primary control outside the shot: '+y);
      const travel=ease((progress-.62)/.3),intro=ease(progress/.13);
      const coast=Math.sin(Math.PI*progress)*23;
      pointer.style.left=((1-travel)*(focus[0]*1920+coast)+travel*x)+'px';
      pointer.style.top=((1-travel)*(focus[1]*1080+coast*.7)+travel*y)+'px';
      pointer.style.opacity=i===10?.38:.45+.55*Math.max(travel,1-intro);
      return {x,y,step:state.step,receipts:state.receipts.size,appointments:state.appointments};
    };true`);
  const staged=path.join(scratch,'screen-recording.mp4');
  encoder=spawn(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0','-ss',String(offset),'-i',sourceMovie,'-map','0:v','-map','1:a','-t',String(frames/fps),'-c:v','libx264','-preset','fast','-crf','17','-threads','4','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-ar','48000','-ac','2','-movflags','+faststart',staged],{stdio:['pipe','ignore','inherit'],windowsHide:true});
  done=new Promise((ok,no)=>{encoder.once('error',no);encoder.once('exit',c=>c===0?ok():no(Error('FFmpeg exited '+c)))});done.catch(()=>{});encoder.stdin.on('error',()=>{});
  let i=0;
  for(let f=0;f<frames;f++){
    const t=f/fps;
    if(t>=shotEnds[i]){
      const {x,y}=await evaluate(`setShot(1,${i},true)`);
      for(const type of ['mouseMoved','mousePressed','mouseReleased'])await page.call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1});
      i++;console.log('Captured workflow transition:',i);
    }
    const start=i?shotEnds[i-1]:0,p=(t-start)/(shotEnds[i]-start);
    const s=await evaluate(`setShot(${p},${i},false)`);
    if(s.step!==i || (i>=4&&s.appointments!==1) || (i>=8&&s.receipts!==2))throw Error('Unexpected live workspace state: '+JSON.stringify(s));
    const {data}=await page.call('Page.captureScreenshot',{format:'jpeg',quality:91,fromSurface:true,captureBeyondViewport:false});
    if(!encoder.stdin.write(Buffer.from(data,'base64')))await Promise.race([once(encoder.stdin,'drain'),done]);
  }
  encoder.stdin.end();await done;await copyFile(staged,path.join(out,'film.mp4'));
  const blocks=(await readFile(path.join(original,'review','captions.vtt'),'utf8')).trim().split(/\r?\n\r?\n/).slice(1);
  const cues=blocks.map(b=>{const [time,...text]=b.split(/\r?\n/),[a,z]=time.split(' --> ').map(seconds);return {a,z,text:text.join('\n')}}).filter(c=>c.a>=offset-.01&&c.z<=end+.01);
  if(!cues.length)throw Error('No matched captions');
  await writeFile(path.join(out,'captions.vtt'),'WEBVTT\n\n'+cues.map(c=>`${timestamp(c.a-offset)} --> ${timestamp(c.z-offset)}\n${c.text}`).join('\n\n')+'\n');
  const transcript=(await readFile(path.join(original,'speech','transcript.txt'),'utf8')).trim().split(/\r?\n\s*\r?\n/).slice(-5).join('\n\n');
  if(cues.map(c=>c.text).join(' ').replaceAll(/\s+/g,' ')!==transcript.replaceAll(/\s+/g,' '))throw Error('Cut transcript does not match timed dialogue');
  await writeFile(path.join(out,'transcript.txt'),transcript+'\n');await writeFile(path.join(out,'chapters.json'),JSON.stringify(chapters,null,2)+'\n');
  await copyFile(workspace,path.join(out,'workspace.html'));
  await writeFile(path.join(out,'sources.json'),JSON.stringify({picture:'Original interactive Repair desk prototype, captured from full Chrome. Decisions are local to this example; not a deployed insurance system.',workspaceSha256:await sha(workspace),audio:{source:'Claims Futures Hybrid narration',sourceMovieSha256:qc.movieSha256,firstFrame:2252,lastFrameExclusive:4378,sourceFps:30},evidence:'../../../../canonical/domain-pack.json'},null,2)+'\n');
  run(['-loglevel','error','-y','-ss','32','-i',staged,'-frames:v','1','-q:v','2',path.join(out,'poster.jpg')]);
}finally{if(encoder&&encoder.exitCode===null)encoder.kill();if(browser){try{await browser.call('Browser.close')}catch{}browser.ws.close()}page?.ws.close();if(chrome.exitCode===null)chrome.kill()}
