import {spawnSync} from 'node:child_process';
import {copyFile,mkdir,readFile,realpath,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {digest,sha256File,safeRelativePath} from './canonical.ts';
import {probeMedia} from './media-analysis.ts';
import type {NarrativeAsset} from './bob-narrative.ts';
import {canonicalNarrativePath,containedNarrativePath,narrativePathInside} from './narrative-paths.ts';

export interface NarrativeMusicSettings {assetId:string;gainDb?:number}
const ffmpeg=()=>process.env.FFMPEG_PATH??'ffmpeg';
function media(args:string[]) {const run=spawnSync(ffmpeg(),args,{windowsHide:true,encoding:'utf8',timeout:180000,maxBuffer:8*1024*1024});if(run.error||run.status!==0)throw new Error('narrative_audio_processing_failed: '+(run.error?.message??run.stderr.slice(-1800)));return run.stderr;}
async function wavInfo(file:string) {
  const bytes=await readFile(file);let offset=12,rate=0,alignment=0,data=0;
  if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')return {durationSeconds:probeMedia(file).durationSeconds,sampleRate:48000,frames:null};
  while(offset+8<=bytes.length){const id=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4);if(offset+8+size>bytes.length)throw new Error('narrative_audio_truncated_wav');if(id==='fmt '){rate=bytes.readUInt32LE(offset+12);alignment=bytes.readUInt16LE(offset+20);}if(id==='data')data=size;offset+=8+size+(size%2);}
  if(!rate||!alignment||!data)throw new Error('narrative_audio_invalid_wav');return {durationSeconds:data/alignment/rate,sampleRate:rate,frames:data/alignment};
}
async function measured(file:string) {
  const stderr=media(['-hide_banner','-nostats','-i',file,'-vn','-af','loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json','-f','null','-']);
  const value=stderr.match(/\{\s*"input_i"[\s\S]+?\}/)?.[0];if(!value)throw new Error('narrative_audio_loudness_unavailable');const result=JSON.parse(value);return {integratedLufs:Number(result.input_i),truePeakDbtp:Number(result.input_tp)};
}

/** Local resampling + inverse tempo shift. This does not claim formant preservation or provider acting controls. */
export async function applyNarrativePitch(inputWav:string,outWav:string,pitchSemitones:number,options:{startSeconds?:number;endSeconds?:number}={}) {
  if(!Number.isFinite(pitchSemitones)||Math.abs(pitchSemitones)>6)throw new Error('narrative_pitch_outside_supported_range');
  inputWav=await realpath(inputWav);outWav=await canonicalNarrativePath(outWav);
  const input=await wavInfo(inputWav),start=options.startSeconds??0,end=options.endSeconds??input.durationSeconds;
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>input.durationSeconds+.001)throw new Error('invalid_narrative_pitch_trim');
  await mkdir(path.dirname(outWav),{recursive:true});const sourceSha256=await sha256File(inputWav),durationFrames=Math.round((end-start)*48000);
  const ratio=Math.pow(2,pitchSemitones/12),passthrough=pitchSemitones===0&&start===0&&Math.abs(end-input.durationSeconds)<1e-9;
  if(passthrough){if(path.resolve(inputWav)!==path.resolve(outWav))await copyFile(inputWav,outWav);}
  else {if(path.resolve(inputWav)===path.resolve(outWav))throw new Error('pitch_input_output_must_differ');media(['-hide_banner','-loglevel','error','-y','-i',inputWav,'-vn','-af',`atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,aresample=48000,asetrate=48000*${ratio},aresample=48000,atempo=${1/ratio},apad,atrim=end_sample=${durationFrames}`,'-ar','48000','-ac','2','-c:a','pcm_s16le',outWav]);}
  const output=await wavInfo(outWav);if(Math.abs(output.durationSeconds-(end-start))>1/48000+.000001)throw new Error('narrative_pitch_duration_changed');
  const receipt={schemaVersion:'1.0.0',applied:pitchSemitones!==0,pitchSemitones,pitchRatio:ratio,tempoCompensation:1/ratio,
    method:passthrough?'byte-identical passthrough':'local FFmpeg asetrate/aresample + inverse atempo; exact sample-count trim',formantPreservation:false,
    sourceSha256,sourceStartSeconds:start,sourceEndSeconds:end,durationSeconds:output.durationSeconds,sampleRate:passthrough?input.sampleRate:48000,
    outputSha256:await sha256File(outWav)};
  if(!passthrough)await writeFile(outWav+'.pitch.json',JSON.stringify(receipt,null,2)+'\n');return receipt;
}
export async function applyNarrativeTempo(inputWav:string,outWav:string,pace:number) {
  if(!Number.isFinite(pace)||pace<.5||pace>2)throw new Error('narrative_tempo_outside_supported_range');
  inputWav=await realpath(inputWav);outWav=await canonicalNarrativePath(outWav);
  const input=await wavInfo(inputWav),durationFrames=Math.round(input.durationSeconds/pace*48000);await mkdir(path.dirname(outWav),{recursive:true});
  if(pace===1){if(path.resolve(inputWav)!==path.resolve(outWav))await copyFile(inputWav,outWav);}
  else{if(path.resolve(inputWav)===path.resolve(outWav))throw new Error('tempo_input_output_must_differ');media(['-hide_banner','-loglevel','error','-y','-i',inputWav,'-af',`atempo=${pace},aresample=48000,apad,atrim=end_sample=${durationFrames}`,'-ar','48000','-ac','2','-c:a','pcm_s16le',outWav]);}
  const output=await wavInfo(outWav);if(Math.abs(output.durationSeconds-durationFrames/48000)>1/48000+.000001)throw new Error('narrative_tempo_duration_mismatch');
  const receipt={schemaVersion:'1.0.0',applied:pace!==1,pace,method:pace===1?'byte-identical passthrough':'local FFmpeg atempo; not a cloud provider acting control',sourceSha256:await sha256File(inputWav),sourceDurationSeconds:input.durationSeconds,durationSeconds:output.durationSeconds,outputSha256:await sha256File(outWav)};
  if(pace!==1)await writeFile(outWav+'.tempo.json',JSON.stringify(receipt,null,2)+'\n');return receipt;
}

/** An opted-in approved original/licensed local bed; narration is the side-chain signal. */
export async function mixNarrativeMusic(narrationWav:string,musicAsset:NarrativeAsset,outWav:string,options:{projectRoot:string;gainDb?:number;distribution?:'internal'|'external'} ) {
  if(musicAsset.kind!=='music'||musicAsset.approval!=='approved'||!['original','licensed'].includes(musicAsset.rights)
    ||musicAsset.rights==='licensed'&&!musicAsset.sourceUri||!musicAsset.path||!musicAsset.sha256||!safeRelativePath(musicAsset.path))throw new Error('narrative_music_requires_approved_original_or_licensed_asset');
  if(options.distribution==='external'&&musicAsset.distribution==='internal')throw new Error('narrative_music_distribution_violation');
  const gainDb=options.gainDb??-24;if(!Number.isFinite(gainDb)||gainDb<-60||gainDb>-6)throw new Error('narrative_music_gain_out_of_range');
  const root=await realpath(options.projectRoot),music=await realpath(path.join(root,musicAsset.path)),relative=path.relative(root,music);
  if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('narrative_music_outside_project');
  if(await sha256File(music)!==musicAsset.sha256)throw new Error('narrative_music_digest_mismatch');
  const output=await containedNarrativePath(root,outWav,'narrative_music_output_outside_project');outWav=output;
  narrationWav=await realpath(narrationWav);if(!narrativePathInside(root,narrationWav))throw new Error('narrative_narration_outside_project');
  const receiptPath=await containedNarrativePath(root,outWav+'.mix.json','narrative_music_output_link_outside_project');
  if(narrationWav===output||music===output)throw new Error('narrative_mix_input_output_must_differ');
  const info=await wavInfo(narrationWav),durationSeconds=info.durationSeconds;const voiceProbe=probeMedia(narrationWav),musicProbe=probeMedia(music);if(!voiceProbe.audio||!musicProbe.audio)throw new Error('narrative_mix_audio_stream_missing');
  await mkdir(path.dirname(outWav),{recursive:true});const outputParent=await realpath(path.dirname(outWav));if(path.relative(root,outputParent).startsWith('..')||path.isAbsolute(path.relative(root,outputParent)))throw new Error('narrative_music_output_link_outside_project');
  const filter=`[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[voice][side];[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${gainDb}dB,atrim=duration=${durationSeconds},asetpts=PTS-STARTPTS,afade=t=in:d=0.1,afade=t=out:st=${Math.max(0,durationSeconds-.2)}:d=0.2[bed];[bed][side]sidechaincompress=threshold=0.015625:ratio=8:attack=15:release=250:makeup=1[ducked];[voice][ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,loudnorm=I=-16:TP=-2:LRA=11,aresample=48000,apad,atrim=end_sample=${Math.round(durationSeconds*48000)}[out]`;
  media(['-hide_banner','-loglevel','error','-y','-i',narrationWav,'-stream_loop','-1','-i',music,'-filter_complex',filter,'-map','[out]','-ar','48000','-ac','2','-c:a','pcm_s16le','-map_metadata','-1',outWav]);
  let loudness=await measured(outWav);
  const measuredGainCorrectionsDb:number[]=[];
  for(let pass=0;pass<3&&Number.isFinite(loudness.integratedLufs)&&(Math.abs(loudness.integratedLufs+16)>.35||loudness.truePeakDbtp>-1.5);pass++){
    const gain=-16-loudness.integratedLufs,temporary=await containedNarrativePath(root,outWav+`.master-${pass}.wav`,'narrative_music_output_link_outside_project');
    media(['-hide_banner','-loglevel','error','-y','-i',outWav,'-af',`volume=${gain}dB,aresample=192000,alimiter=limit=0.7943282347:level=false:latency=true,aresample=48000,apad,atrim=end_sample=${Math.round(durationSeconds*48000)}`,'-ar','48000','-ac','2','-c:a','pcm_s16le',temporary]);
    await copyFile(temporary,outWav);await rm(temporary);measuredGainCorrectionsDb.push(gain);loudness=await measured(outWav);
  }
  const outputInfo=await wavInfo(outWav);
  if(!Number.isFinite(loudness.integratedLufs)||!Number.isFinite(loudness.truePeakDbtp)||Math.abs(loudness.integratedLufs+16)>1.5||loudness.truePeakDbtp>-1.5||Math.abs(outputInfo.durationSeconds-durationSeconds)>1/48000+.000001)throw new Error('narrative_music_mix_quality_failed: '+JSON.stringify({loudness,durationSeconds:outputInfo.durationSeconds,expectedDurationSeconds:durationSeconds}));
  const receipt={schemaVersion:'1.0.0',applied:true,method:'local FFmpeg stereo sidechaincompress + narration-first amix + loudnorm',musicAssetId:musicAsset.assetId,rights:musicAsset.rights,sourceUri:musicAsset.sourceUri,approval:musicAsset.approval,
    musicSha256:musicAsset.sha256,narrationSha256:await sha256File(narrationWav),gainDb,looped:true,
    ducking:{sidechain:'narration',threshold:.015625,ratio:8,attackMilliseconds:15,releaseMilliseconds:250},
    mastering:{targetLufs:-16,truePeakCeilingDbtp:-2,measuredGainCorrectionsDb,...loudness},durationSeconds,sampleRate:48000,channels:2,outputSha256:await sha256File(outWav),configDigest:digest({musicAssetId:musicAsset.assetId,musicSha256:musicAsset.sha256,gainDb,filter})};
  await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n');return receipt;
}
