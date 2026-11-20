import {spawnSync} from 'node:child_process';
import {sha256File} from './canonical.ts';

/** Measured PCM amplitude, not ASR or forced phoneme alignment. No text or voiced interior is rewritten. */
export async function conversationalSpeechWindow(wav:string,startSeconds:number,endSeconds:number){
  const sampleRate=24000,result=spawnSync(process.env.FFMPEG_PATH??'ffmpeg',['-v','error','-ss',String(startSeconds),'-t',String(endSeconds-startSeconds),'-i',wav,'-vn','-ac','1','-ar',String(sampleRate),'-f','f32le','pipe:1'],{windowsHide:true,maxBuffer:48*1024*1024,timeout:30000});
  if(result.error||result.status!==0||!result.stdout.length||result.stdout.length%4)throw new Error('conversation_audio_decode_failed');
  const samples=new Float32Array(result.stdout.length/4);for(let i=0;i<samples.length;i++)samples[i]=result.stdout.readFloatLE(i*4);
  const block=Math.round(sampleRate*.01),levels:number[]=[];for(let start=0;start<samples.length;start+=block){let square=0;const end=Math.min(samples.length,start+block);for(let i=start;i<end;i++){if(!Number.isFinite(samples[i]))throw new Error('conversation_non_finite_audio');square+=samples[i]*samples[i];}levels.push(Math.sqrt(square/Math.max(1,end-start)));}
  const threshold=Math.pow(10,-48/20),first=levels.findIndex(level=>level>threshold),last=levels.findLastIndex(level=>level>threshold);if(first<0)throw new Error('conversation_speech_activity_missing');
  const trimStart=Math.max(0,first*.01-.08),trimEnd=Math.min(samples.length/sampleRate,(last+1)*.01+.1);
  return {samples,sampleRate,startSeconds:startSeconds+trimStart,endSeconds:startSeconds+trimEnd,trimStartSeconds:trimStart,trimEndSeconds:Math.max(0,endSeconds-startSeconds-trimEnd),thresholdDbfs:-48,safetyLeadSeconds:.08,safetyTailSeconds:.1,sourceSha256:await sha256File(wav)};
}
export function energyMouthCues(samples:Float32Array,sampleRate:number,offsetSeconds:number,durationFrames:number,fps:number){
  const rms:number[]=[];for(let frame=0;frame<durationFrames;frame++){const start=Math.max(0,Math.floor((offsetSeconds+frame/fps)*sampleRate)),end=Math.min(samples.length,Math.ceil((offsetSeconds+(frame+1)/fps)*sampleRate));let square=0;for(let i=start;i<end;i++)square+=samples[i]*samples[i];rms.push(Math.sqrt(square/Math.max(1,end-start)));}
  const voiced=rms.filter(level=>level>Math.pow(10,-48/20)).sort((a,b)=>a-b);if(!voiced.length)throw new Error('conversation_mouth_activity_missing');const medium=voiced[Math.floor(voiced.length*.45)],loud=voiced[Math.floor(voiced.length*.82)];
  const cues:{startFrame:number;endFrame:number;shape:'rest'|'closed'|'a'|'wide'}[]=[];for(let frame=0;frame<durationFrames;frame++){const value=rms[frame],shape=value<Math.pow(10,-48/20)?'rest':value<medium*.55?'closed':value>=loud?'wide':'a';const prior=cues.at(-1);if(prior?.shape===shape)prior.endFrame=frame+1;else cues.push({startFrame:frame,endFrame:frame+1,shape});}
  return {schemaVersion:'1.0.0',timing:'utterance-relative',method:'decoded_audio_energy_envelope',forcedPhonemeAlignment:false,fps,durationFrames,sourceOffsetSeconds:offsetSeconds,thresholdDbfs:-48,cues};
}
export function conversationalGapFrames(text:string,fps:number){return Math.max(1,Math.round(fps*(/[?？]["'”’)]?$/.test(text.trim())?.28:/[,;:]["'”’)]?$/.test(text.trim())?.16:.22)));}
