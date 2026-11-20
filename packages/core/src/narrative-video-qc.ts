import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {probeMedia} from './media-analysis.ts';
import {sha256File} from './canonical.ts';
import type {SceneIR,PerformanceIR,DemoClip,CropKeyframe} from './bob-narrative.ts';
import {measureNarrativeCaptionLine,NARRATIVE_CAPTION_FONT_RECEIPT} from './narrative-caption-font.ts';

export interface VideoQcScene {
  sceneId:string;startSeconds:number;endSeconds:number;
  kind:'animated'|'recorded'|'evidence'|'illustrated';
  activeWindows?:{startSeconds:number;endSeconds:number}[];
  holdReason?:string;
  source?:{path:string;sha256:string;inSeconds:number;outSeconds:number;playbackRate:number;cropKeyframes?:CropKeyframe[];sourceFps?:number};
}
interface Interval {startSeconds:number;endSeconds:number;durationSeconds:number}
const context=createCanvas(1,1).getContext('2d');context.font='600 32px Arial';
const round=(n:number)=>Math.round(n*10000)/10000;
function overlap(a:{startSeconds:number;endSeconds:number},b:{startSeconds:number;endSeconds:number}){return Math.max(0,Math.min(a.endSeconds,b.endSeconds)-Math.max(a.startSeconds,b.startSeconds));}
function timestamp(value:string){const match=value.match(/^(\d{2,}):(\d{2}):(\d{2})\.(\d{3})$/);if(!match||Number(match[2])>59||Number(match[3])>59)throw new Error('narrative_caption_invalid_timestamp');return Number(match[1])*3600+Number(match[2])*60+Number(match[3])+Number(match[4])/1000;}
/** Independent timing and actual glyph-width acceptance check for the generated caption region. */
export function validateNarrativeCaptions(vtt:string,durationSeconds:number,options:{layout?:'avatar'|'classic';fontFamily?:string;performances?:Pick<PerformanceIR,'startFrame'|'durationFrames'|'text'>[];fps?:number}={}) {
  const errors:string[]=[],cues:{startSeconds:number;endSeconds:number;text:string;lines:string[];maximumWidthPixels:number}[]=[];
  const classic=options.layout==='classic',safeWidthPixels=classic?1528:1690,maximumLines=classic?3:2;
  context.font=classic?`700 40px ${options.fontFamily??'Arial'}`:'600 32px Arial';
  if(!Number.isFinite(durationSeconds)||durationSeconds<=0)throw new Error('invalid_caption_media_duration');
  if(!/^WEBVTT(?:\s|$)/.test(vtt))errors.push('missing WEBVTT header');
  const blocks=vtt.replaceAll('\r','').split(/\n\s*\n/).slice(1);
  for(const block of blocks){if(!block.trim()||/^(NOTE|STYLE|REGION)(?:\s|$)/.test(block))continue;
    const rows=block.trim().split('\n'),index=rows.findIndex(line=>line.includes('-->'));
    if(index<0){errors.push('caption block has no timed cue');continue;}
    const match=rows[index].match(/^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/);if(!match){errors.push('malformed cue timing');continue;}
    let startSeconds:number,endSeconds:number;try{startSeconds=timestamp(match[1]);endSeconds=timestamp(match[2]);}catch{errors.push('invalid cue timestamp');continue;}
    const text=rows.slice(index+1).join(' ').replace(/<[^>]*>/g,'').trim();
    if(!text)errors.push('empty caption cue');
    if(startSeconds<0||endSeconds<=startSeconds||endSeconds>durationSeconds+.05)errors.push(`cue outside measured video: ${startSeconds}-${endSeconds}`);
    if(cues.length&&startSeconds<cues.at(-1)!.endSeconds-.002)errors.push('caption cues overlap or are not in chronological order');
    // The renderer wraps at 100 characters, in a 1,690 px safe text region. Check actual glyph widths too.
    const lines:string[]=[];let line='';for(const word of text.split(/\s+/)){if(line&&(classic?context.measureText(`${line} ${word}`).width>safeWidthPixels:`${line} ${word}`.length>100)){lines.push(line);line=word;}else line=line?`${line} ${word}`:word;}if(line)lines.push(line);
    const maximumWidthPixels=Math.max(0,...lines.map(line=>classic?context.measureText(line).width:measureNarrativeCaptionLine(line)));
    if(lines.length>maximumLines||maximumWidthPixels>safeWidthPixels)errors.push(`caption exceeds safe region: ${round(maximumWidthPixels)}px / ${lines.length} lines (maximum ${safeWidthPixels}px / ${maximumLines} lines)`);
    cues.push({startSeconds,endSeconds,text,lines,maximumWidthPixels:round(maximumWidthPixels)});
  }
  if(!cues.length)errors.push('no caption cues');
  if(options.performances){const fps=options.fps??30;for(const p of options.performances){const startSeconds=p.startFrame/fps,endSeconds=(p.startFrame+p.durationFrames)/fps;const selected=cues.filter(c=>overlap(c,{startSeconds,endSeconds})>.002);const clean=(s:string)=>s.replace(/\s+/g,' ').replaceAll('-->','→').trim();if(clean(selected.map(c=>c.text).join(' '))!==clean(p.text))errors.push(`caption text coverage mismatch at ${round(startSeconds)}s`);const coverage=selected.reduce((n,c)=>n+overlap(c,{startSeconds,endSeconds}),0);if(Math.abs(coverage-(endSeconds-startSeconds))>.06)errors.push(`caption timed coverage gap at ${round(startSeconds)}s`);}}
  return {passed:errors.length===0,errors,cueCount:cues.length,maximumLineWidthPixels:Math.max(0,...cues.map(c=>c.maximumWidthPixels)),safeWidthPixels,maximumLines,font:classic?context.font:NARRATIVE_CAPTION_FONT_RECEIPT,measuredDurationSeconds:durationSeconds,cues};
}

/** Decode every 0.1 s, masking changing captions, header and progress bar rather than accepting their motion. */
export async function decodeNarrativeStillIntervals(file:string,options:{source?:boolean;startSeconds?:number;durationSeconds?:number;minimumSeconds?:number;cropKeyframes?:CropKeyframe[];sourceFps?:number}={}) {
  for(const key of options.cropKeyframes??[])if(![key.frame,key.x,key.y,key.width,key.height].every(Number.isFinite)||key.x<0||key.y<0||key.width<=0||key.height<=0||key.x+key.width>1.000001||key.y+key.height>1.000001)throw new Error('invalid_motion_source_crop');
  const fps=10,width=640,height=216,frameSize=width*height,minimum=options.minimumSeconds??2;
  const args=['-v','error',...(options.startSeconds!==undefined?['-ss',String(options.startSeconds)]:[]),'-i',file,...(options.durationSeconds!==undefined?['-t',String(options.durationSeconds)]:[]),'-an','-vf',`${options.source?'': 'crop=iw*0.96:ih*0.58:iw*0.02:ih*0.22,'}scale=${width}:${height},fps=${fps},format=gray`,'-f','rawvideo','pipe:1'];
  const process=spawn(globalThis.process.env.FFMPEG_PATH??'ffmpeg',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let buffer=Buffer.alloc(0),previous:Buffer|undefined,count=0,stillStart:number|undefined;const intervals:Interval[]=[];let stderr='';
  const compareFrame=(input:Buffer,index:number)=>{
    const keys=[...(options.cropKeyframes??[])].sort((a,b)=>a.frame-b.frame);if(!keys.length)return input;
    const sourceFrame=((options.startSeconds??0)+index/fps)*(options.sourceFps??fps),left=keys.filter(k=>k.frame<=sourceFrame).at(-1)??keys[0],right=keys.find(k=>k.frame>sourceFrame)??left;
    const t=left.frame===right.frame?0:Math.max(0,Math.min(1,(sourceFrame-left.frame)/(right.frame-left.frame)));
    const crop={x:left.x+(right.x-left.x)*t,y:left.y+(right.y-left.y)*t,width:left.width+(right.width-left.width)*t,height:left.height+(right.height-left.height)*t};
    if(crop.x<0||crop.y<0||crop.width<=0||crop.height<=0||crop.x+crop.width>1.00001||crop.y+crop.height>1.00001)throw new Error('invalid_motion_source_crop');
    const output=Buffer.alloc(frameSize);for(let y=0;y<height;y++){const sourceY=Math.min(height-1,Math.floor((crop.y+y/height*crop.height)*height));for(let x=0;x<width;x++)output[y*width+x]=input[sourceY*width+Math.min(width-1,Math.floor((crop.x+x/width*crop.width)*width))];}return output;
  };
  const finish=(end:number)=>{if(stillStart!==undefined&&end-stillStart>=minimum-.05)intervals.push({startSeconds:round(stillStart),endSeconds:round(end),durationSeconds:round(end-stillStart)});stillStart=undefined;};
  await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{process.kill();reject(new Error('narrative_video_decode_timeout'));},180000);process.stderr.on('data',chunk=>{stderr=(stderr+String(chunk)).slice(-2000);});process.stdout.on('data',(chunk:Buffer)=>{buffer=Buffer.concat([buffer,chunk]);while(buffer.length>=frameSize){const frame=compareFrame(buffer.subarray(0,frameSize),count);buffer=buffer.subarray(frameSize);if(previous){let sum=0,changed=0;for(let i=0;i<frameSize;i++){const delta=Math.abs(frame[i]-previous[i]);sum+=delta;if(delta>=3)changed++;}const motion=sum/frameSize>.015&&changed>=5;if(motion)finish(count/fps);else if(stillStart===undefined)stillStart=(count-1)/fps;}previous=Buffer.from(frame);count++;}});process.once('error',error=>{clearTimeout(timer);reject(error);});process.once('close',code=>{clearTimeout(timer);if(code!==0)reject(new Error('narrative_video_decode_failed: '+stderr));else if(buffer.length||!count)reject(new Error('narrative_video_decode_incomplete'));else{finish(count/fps);resolve();}});});
  return {intervals,decodedFrames:count,samplingFps:fps,mask:options.source?'authorized source with declared crop/pan':'central picture only: crop x2%-98%, y22%-80%; excludes captions/header/progress',motionThreshold:{meanAbsoluteGrayDelta:.015,minimumPixelsChangingByThree:5}};
}

export function avatarVideoQcScenes(scenes:SceneIR[],performances:PerformanceIR[],fps:number,projectRoot:string,demos:DemoClip[]=[]):VideoQcScene[]{
  return scenes.map(scene=>{const clip=demos.find(d=>d.clipId===scene.demoClipRef),speakers=new Set(scene.characterStates.map(c=>c.characterId));const activeWindows=performances.filter(p=>p.sceneId===scene.sceneId&&speakers.has(p.speakerId)).map(p=>({startSeconds:p.startFrame/fps,endSeconds:(p.startFrame+p.durationFrames)/fps}));
    return {sceneId:scene.sceneId,startSeconds:scene.startFrame/fps,endSeconds:(scene.startFrame+scene.durationFrames)/fps,kind:clip?'recorded':!scene.characterStates.length?'evidence':activeWindows.length?'animated':'illustrated',activeWindows,
      ...(!clip&&!activeWindows.length?{holdReason:scene.characterStates.length?'Documented off-screen narration over authored illustration':'Documented authored evidence card'}:{}),
      ...(clip?{source:{path:path.resolve(projectRoot,clip.sourcePath),sha256:clip.sourceSha256,inSeconds:clip.inFrame/clip.sourceFps,outSeconds:clip.outFrame/clip.sourceFps,playbackRate:clip.playbackRate,cropKeyframes:clip.cropKeyframes,sourceFps:clip.sourceFps}}:{})};});
}

export async function analyzeNarrativeVideo(movie:string,captionFile:string,options:{scenes:VideoQcScene[];performances?:PerformanceIR[];fps?:number;layout?:'avatar'|'classic';fontFamily?:string}) {
  const probe=probeMedia(movie),durationSeconds=probe.durationSeconds;
  const captions=validateNarrativeCaptions(await readFile(captionFile,'utf8'),durationSeconds,options),decoded=await decodeNarrativeStillIntervals(movie);
  const errors=[...captions.errors],freezes:{sceneId:string;startSeconds:number;endSeconds:number;durationSeconds:number;disposition:'rejected'|'intentional';reason:string}[]=[];
  let sceneEnd=0;for(const scene of options.scenes){if(!Number.isFinite(scene.startSeconds)||!Number.isFinite(scene.endSeconds)||scene.endSeconds<=scene.startSeconds||Math.abs(scene.startSeconds-sceneEnd)>.15)errors.push('invalid/gapped authored motion classification');if(scene.kind==='animated'&&!scene.activeWindows?.length)errors.push('animated scene has no authored speaking motion windows');sceneEnd=scene.endSeconds;}if(Math.abs(sceneEnd-durationSeconds)>.15)errors.push('motion classification does not cover measured video duration');
  for(const interval of decoded.intervals)for(const scene of options.scenes){const startSeconds=Math.max(interval.startSeconds,scene.startSeconds),endSeconds=Math.min(interval.endSeconds,scene.endSeconds);if(endSeconds-startSeconds<1.95)continue;
    let reason=scene.holdReason??'',unexpected=false;
    if(scene.kind==='animated'){unexpected=(scene.activeWindows??[]).some(window=>overlap(window,{startSeconds,endSeconds})>=1.95);reason=unexpected?'No decoded motion for at least two seconds during an on-screen speaking character':'Documented gap or off-screen narration; no animated speaker expected';}
    else if(scene.kind==='recorded'){
      if(!scene.source)throw new Error('recorded_motion_source_receipt_missing');if(await sha256File(scene.source.path)!==scene.source.sha256)throw new Error('recorded_motion_source_digest_mismatch');
      const playbackEnd=scene.startSeconds+(scene.source.outSeconds-scene.source.inSeconds)/scene.source.playbackRate;
      const movingEnd=Math.min(endSeconds,playbackEnd);
      if(movingEnd-startSeconds>=1.95){const sourceStart=scene.source.inSeconds+(startSeconds-scene.startSeconds)*scene.source.playbackRate,sourceDuration=(movingEnd-startSeconds)*scene.source.playbackRate;const actual=await decodeNarrativeStillIntervals(scene.source.path,{source:true,startSeconds:sourceStart,durationSeconds:sourceDuration,minimumSeconds:.1,cropKeyframes:scene.source.cropKeyframes,sourceFps:scene.source.sourceFps});const coverage=actual.intervals.reduce((n,hold)=>n+hold.durationSeconds,0);unexpected=coverage<sourceDuration-.3;reason=unexpected?'Export is frozen while authorized source frames visibly change':'Verified static pixels in the authorized source recording';}
      else reason='Documented hold after authorized source out-frame (EDL freeze or speech extension)';
    }
    else if(!reason)throw new Error('intentional_video_hold_reason_required');
    freezes.push({sceneId:scene.sceneId,startSeconds,endSeconds,durationSeconds:round(endSeconds-startSeconds),disposition:unexpected?'rejected':'intentional',reason});if(unexpected)errors.push(`unexpected decoded freeze: ${scene.sceneId} ${startSeconds}-${endSeconds}`);
  }
  if(!options.scenes.length)errors.push('no authored scenes for motion classification');
  return {schemaVersion:'1.0.0',passed:errors.length===0,errors,movieSha256:await sha256File(movie),captionSha256:await sha256File(captionFile),durationSeconds,captions,video:{...decoded,maximumUnexpectedStillSeconds:2,classifications:options.scenes,freezes},scope:'Objective caption geometry/timing/text coverage and decoded unexpected stillness; no human editorial or lip-sync approval implied.'};
}
