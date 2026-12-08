import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {renderFiles} from '../../../packages/core/src/adapters.ts';
import {digest,sha256} from '../../../packages/core/src/canonical.ts';
import {validateNarrativeCaptions} from '../../../packages/core/src/narrative-video-qc.ts';

const project=fileURLToPath(new URL('../',import.meta.url));
const editions={
  product:{title:'Repair desk: The $900 difference',summary:'Compare two estimates on Jordan’s desk. A receipt can be reused; authority to do additional work cannot.',decision:'Ask a second representative to retrace both decisions from the record.',color:'#215759'},
  human:{title:'The number on the note',summary:'Maya wants a name, not another confirmation number. A phone call carries the story from the first report to the return of her keys.',decision:'Give Maya one person who can explain the change and call her back.',color:'#804f39'},
  repair:{title:'The second signature',summary:'A scrape leads to an inspection. A mounting bracket changes the price. Follow the physical part and the two decisions that go with it.',decision:'Keep the revised estimate, added work and second receipt together.',color:'#525d71'}
};
const chapterClaims={
  product:[['schedule','approvals'],['approvals'],['supplement'],['supplement','runtime-host'],['approvals','multistage'],['approvals']],
  human:[['report'],['agent-identity','rfi'],['schedule'],['approvals'],['supplement'],['supplement','approvals'],['purpose']],
  repair:[['report'],['rfi'],['schedule'],['supplement'],['approvals','supplement'],['purpose']]
};
const json=async f=>JSON.parse(await readFile(f,'utf8'));
function tool(name,args,binary=false){const r=spawnSync(name,args,{encoding:binary?undefined:'utf8',maxBuffer:24*1024*1024,windowsHide:true});if(r.status!==0)throw Error(String(r.stderr||r.error));return r}
const clock=t=>t.split(':').reduce((n,s)=>n*60+Number(s),0);
const selected=process.argv.slice(2);
for(const id of selected.length?selected:Object.keys(editions)){
  if(!Object.hasOwn(editions,id))throw Error('Unknown presentation: '+id);
  const dir=path.join(project,'review','candidates','claims-screenings',id),movie=path.join(dir,'film.mp4'),deck=editions[id];
  const [content,spec,chapters,transcript,vtt]=await Promise.all([json(path.join(project,'canonical','content-ir.json')),json(path.join(project,'canonical','render-spec.json')),json(path.join(dir,'chapters.json')),readFile(path.join(dir,'transcript.txt'),'utf8'),readFile(path.join(dir,'captions.vtt'),'utf8')]);
  const media=JSON.parse(tool('ffprobe',['-v','error','-show_format','-show_streams','-of','json',movie]).stdout),seconds=Number(media.format.duration);
  const video=media.streams.find(s=>s.codec_type==='video'),audio=media.streams.find(s=>s.codec_type==='audio');
  if(!video||video.codec_name!=='h264'||video.width!==1920||video.height!==1080||!audio||audio.codec_name!=='aac'||Number(audio.sample_rate)!==48000||audio.channels!==2)throw Error(id+' media streams do not meet the delivery spec');
  if(!chapters.length||chapters[0].startSeconds!==0||chapters.some((c,i)=>!c.title||!c.summary||!Number.isFinite(c.startSeconds)||c.startSeconds>=seconds||i&&c.startSeconds<=chapters[i-1].startSeconds))throw Error(id+' has invalid chapter boundaries');
  const captions=validateNarrativeCaptions(vtt,seconds);
  if(!captions.passed||/fictional claim|illustrated conversation/i.test(vtt+transcript))throw Error(id+': '+JSON.stringify(captions.errors));
  const blocks=vtt.trim().split(/\r?\n\r?\n/).flatMap(b=>{const [time,...words]=b.split(/\r?\n/);return time.includes(' --> ')?[{t:clock(time.split(' --> ')[0]),line:words.join(' ')}]:[]});
  const slideDir=path.join(dir,'presentation');await mkdir(slideDir,{recursive:true});
  const embeds=[];content.assets=[];content.sections=[];
  Object.assign(content,{contentId:'claims-screening-'+id,title:deck.title,summary:deck.summary,decision:deck.decision});
  content.voice.narration=transcript.trim();
  for(const [i,c] of chapters.entries()){
    const end=chapters[i+1]?.startSeconds??seconds;
    const frame=tool('ffmpeg',['-hide_banner','-loglevel','error','-ss',String(c.startSeconds+Math.min((end-c.startSeconds)*.42,4)),'-i',movie,'-frames:v','1','-vf','scale=1280:720','-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1'],true).stdout;
    const assetId=`frame-${i+1}`,mediaType='image/jpeg';
    content.assets.push({assetId,digest:sha256(frame),mediaType,role:'diagram',alt:`Film still: ${c.title}`});
    embeds.push({assetId,mediaType,bytes:frame});
    const narration=blocks.filter(b=>b.t>=c.startSeconds&&b.t<end).map(b=>b.line).join(' ');
    content.sections.push({sectionId:`beat-${i+1}`,title:c.title,body:c.summary,claimIds:chapterClaims[id][i].map(key=>'claim-'+key),assetIds:[assetId],speakerNotes:`${Math.floor(c.startSeconds/60)}:${String(Math.floor(c.startSeconds%60)).padStart(2,'0')} — ${narration||c.summary}`});
  }
  const usedClaims=new Set(content.sections.flatMap(s=>s.claimIds));content.claims=content.claims.filter(c=>usedClaims.has(c.claimId));
  const usedEvidence=new Set(content.claims.flatMap(c=>c.evidenceIds));content.citations=content.citations.filter(c=>usedEvidence.has(c.evidenceId));
  spec.contentDigest=digest(content);spec.formats=['pptx','pdf','docx','adaptiveDeck'];spec.theme.accent=deck.color;spec.theme.palette.primary=deck.color;
  for(const f of renderFiles(content,spec,{strictAssetEmbeds:true,assetEmbeds:embeds}))await writeFile(path.join(slideDir,path.basename(f.path)),f.bytes);
  tool('ffmpeg',['-v','error','-y','-i',movie,'-map','0:a:0','-c:a','copy','-movflags','+faststart',path.join(dir,'soundtrack.m4a')]);
  const log=tool('ffmpeg',['-hide_banner','-nostats','-i',movie,'-vf','scale=480:-2,freezedetect=n=-55dB:d=2','-af','loudnorm=I=-16:TP=-1:LRA=11:print_format=json','-f','null','-']).stderr;
  const levels=JSON.parse(log.match(/\{\s*"input_i"[\s\S]+?\}/)?.[0]??'null');if(!levels||!Number.isFinite(Number(levels.input_i)))throw Error('No measured soundtrack');
  const qc={movieSha256:sha256(await readFile(movie)),captionSha256:sha256(await readFile(path.join(dir,'captions.vtt'))),durationSeconds:seconds,video:{codec:video.codec_name,width:video.width,height:video.height,fps:video.avg_frame_rate,frames:Number(video.nb_frames)},audio:{codec:audio.codec_name,rate:Number(audio.sample_rate),channels:audio.channels,integratedLufs:Number(levels.input_i),truePeakDbtp:Number(levels.input_tp)},captions:{count:captions.cueCount,passed:captions.passed},freezeStarts:[...log.matchAll(/lavfi\.freezedetect\.freeze_start:\s*([\d.]+)/g)].map(m=>Number(m[1])),chapters:chapters.length};
  await writeFile(path.join(dir,'media-report.json'),JSON.stringify(qc,null,2)+'\n');console.log(id,qc);
}
