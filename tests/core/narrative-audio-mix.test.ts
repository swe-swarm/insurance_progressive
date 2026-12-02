import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {applyNarrativePitch,applyNarrativeTempo,mixNarrativeMusic} from '../../packages/core/src/narrative-audio-mix.ts';
import {digest,sha256,sha256File} from '../../packages/core/src/canonical.ts';
import {scoreNarration} from '../../packages/core/src/narrative-speech.ts';
import {voiceProfiles} from '../../packages/core/src/media-remotion.ts';
import type {PerformanceIR,SceneIR,NarrativeAsset} from '../../packages/core/src/bob-narrative.ts';
import {resolveGenerationSpec,writeGenerationSpec} from '../../packages/core/src/bob-narrative.ts';
const executable=process.env.FFMPEG_PATH??'ffmpeg';
const present=spawnSync(executable,['-version'],{encoding:'utf8',windowsHide:true,timeout:10000}).status===0;
function tone(hz:number,seconds:number,amplitude=.2,active=(t:number)=>true){const frames=Math.round(seconds*48000),b=Buffer.alloc(44+frames*4);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(2,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(192000,28);b.writeUInt16LE(4,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*4,40);for(let i=0;i<frames;i++){const value=active(i/48000)?Math.round(32767*amplitude*Math.sin(2*Math.PI*hz*i/48000)):0;b.writeInt16LE(value,44+i*4);b.writeInt16LE(value,46+i*4);}return b;}
function samples(file:string){const r=spawnSync(executable,['-v','error','-i',file,'-ac','1','-ar','48000','-f','f32le','pipe:1'],{windowsHide:true,maxBuffer:8*1024*1024});assert.equal(r.status,0);return new Float32Array(r.stdout.buffer,r.stdout.byteOffset,Math.floor(r.stdout.length/4));}
function frequency(a:Float32Array,start=.2,end=.8){let count=0;for(let i=Math.floor(start*48000)+1;i<Math.floor(end*48000);i++)if(a[i-1]<=0&&a[i]>0)count++;return count/(end-start);}
function component(a:Float32Array,hz:number,start:number,duration=.25){let real=0,imag=0;const begin=Math.round(start*48000),n=Math.round(duration*48000);for(let i=0;i<n;i++){real+=a[begin+i]*Math.cos(2*Math.PI*hz*i/48000);imag-=a[begin+i]*Math.sin(2*Math.PI*hz*i/48000);}return Math.hypot(real,imag)/n;}

test('real tone pitch shift changes frequency while preserving exact duration; zero is byte-identical',{skip:!present},async(t)=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-pitch-'));try{const input=path.join(root,'source.wav');await writeFile(input,tone(440,1));const zero=path.join(root,'zero.wav'),shifted=path.join(root,'shifted.wav');await applyNarrativePitch(input,zero,0);assert.equal(await sha256File(zero),await sha256File(input));const receipt=await applyNarrativePitch(input,shifted,6);const actual=samples(shifted);assert.equal(actual.length,48000);assert.ok(Math.abs(frequency(actual)-440*Math.sqrt(2))<4);t.diagnostic(JSON.stringify({sourceHz:440,measuredShiftedHz:frequency(actual),durationSamples:actual.length,pitchSemitones:6}));assert.equal(receipt.pitchSemitones,6);assert.equal(receipt.durationSeconds,1);assert.equal(receipt.formantPreservation,false);await assert.rejects(applyNarrativePitch(input,shifted,99),/outside_supported_range/);}finally{await rm(root,{recursive:true,force:true});}
});

test('local tempo changes duration while retaining tone frequency; pace one is byte-identical',{skip:!present},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-tempo-'));try{
    const input=path.join(root,'source.wav');await writeFile(input,tone(440,2));
    const zero=path.join(root,'zero.wav');await applyNarrativeTempo(input,zero,1);assert.equal(await sha256File(zero),await sha256File(input));
    for(const pace of [.8,1.25]){const output=path.join(root,`tempo-${pace}.wav`),receipt=await applyNarrativeTempo(input,output,pace);const actual=samples(output);assert.equal(actual.length,Math.round(2/pace*48000));assert.ok(Math.abs(frequency(actual)-440)<4);assert.equal(receipt.pace,pace);assert.equal(receipt.sourceDurationSeconds,2);}
    await assert.rejects(applyNarrativeTempo(input,zero,3),/outside_supported_range/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('approved local original music is measurably ducked under narration and mastered within loudness/peak bounds',{skip:!present},async(t)=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-music-'));try{await mkdir(path.join(root,'assets'));const voice=path.join(root,'voice.wav'),bed=path.join(root,'assets/bed.wav');await writeFile(voice,tone(440,4,.35,t=>t>=.6&&t<1.8));await writeFile(bed,tone(220,4,.4));const asset:NarrativeAsset={assetId:'original-music',kind:'music',path:'assets/bed.wav',sha256:await sha256File(bed),rights:'original',sourceUri:null,approval:'approved',distribution:'public'};const output=path.join(root,'mixed.wav'),receipt=await mixNarrativeMusic(voice,asset,output,{projectRoot:root,gainDb:-18,distribution:'external'});const data=samples(output),during=component(data,220,1),quiet=component(data,220,2.5);t.diagnostic(JSON.stringify({duckingDb:20*Math.log10(during/quiet),...receipt.mastering}));assert.ok(20*Math.log10(during/quiet)<-6,`bed duck ratio ${20*Math.log10(during/quiet)}dB`);assert.equal(data.length,192000);assert.ok(Math.abs(receipt.mastering.integratedLufs+16)<=1.5);assert.ok(receipt.mastering.truePeakDbtp<=-1.5);assert.equal(receipt.musicSha256,asset.sha256);assert.equal(receipt.ducking.sidechain,'narration');await assert.rejects(mixNarrativeMusic(voice,{...asset,approval:'rejected'},output,{projectRoot:root}),/requires_approved/);await assert.rejects(mixNarrativeMusic(voice,{...asset,rights:'licensed',sourceUri:null},output,{projectRoot:root}),/requires_approved/);await assert.rejects(mixNarrativeMusic(voice,{...asset,sha256:sha256('wrong')},output,{projectRoot:root}),/digest_mismatch/);await assert.rejects(mixNarrativeMusic(voice,{...asset,distribution:'internal'},output,{projectRoot:root,distribution:'external'}),/distribution_violation/);}finally{await rm(root,{recursive:true,force:true});}
});

test('PerformanceIR nonzero pitch is applied by scoreNarration; default dry/pitch0 matches the prior PCM path',{skip:!present},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-score-pitch-'));try{
    const scene:SceneIR={schemaVersion:'1.0.0',variantId:'character',sceneId:'scene-one',beatId:'beat-one',startFrame:0,durationFrames:30,shotType:'character',characterStates:[],props:[],backgroundRef:'office',demoClipRef:null,evidenceRefs:[],overlayRefs:[],transition:'cut',label:'Tone fixture',disclosure:'Original tone test, not synthesized speech'};
    const performance:PerformanceIR={schemaVersion:'1.0.0',variantId:'character',utteranceId:'utterance-one',sceneId:scene.sceneId,speakerId:'rae',voiceProfileId:'af_heart',text:'Original tone fixture',startFrame:0,durationFrames:30,phonemeTimingRef:null,emotionHint:'neutral',pace:1,pitchSemitones:0,gestureCues:[],evidenceRefs:[]};
    async function cache(directory:string){const key=digest(['af_heart',1,'rae']),fingerprint=digest(['kokoro_onnx',key,[performance.text],{},voiceProfiles()]);const target=path.join(directory,'speech',fingerprint,'qc/audio/af_heart');await mkdir(target,{recursive:true});await writeFile(path.join(target,'kokoro_onnx.wav'),tone(440,1));await writeFile(path.join(target,'kokoro_onnx.json'),JSON.stringify({audioSha256:await sha256File(path.join(target,'kokoro_onnx.wav')),segments:[{text:performance.text,startSeconds:0,endSeconds:1}]}));return path.join(target,'kokoro_onnx.wav');}
    const dry=path.join(root,'dry'),shift=path.join(root,'shift');const source=await cache(dry);await cache(shift);
    const d=await scoreNarration(root,dry,[scene],[performance],30,{provider:'kokoro_onnx'},{style:'fixture',narration:performance.text,externalTransfer:false});
    const expected=path.join(root,'prior-path.wav');const baseline=spawnSync(executable,['-v','error','-y','-i',source,'-af','atrim=start=0:end=1,asetpts=PTS-STARTPTS,adelay=167:all=1,apad,atrim=end_sample=64000','-ar','48000','-ac','2','-c:a','pcm_s16le',expected],{windowsHide:true});assert.equal(baseline.status,0);assert.deepEqual([...samples(d.audio)],[...samples(expected)]);
    const s=await scoreNarration(root,shift,[scene],[{...performance,pitchSemitones:6}],30,{provider:'kokoro_onnx'},{style:'fixture',narration:performance.text,externalTransfer:false});assert.ok(Math.abs(frequency(samples(s.audio),.35,.85)-440*Math.sqrt(2))<4);const record=JSON.parse(await readFile(path.join(shift,'audio/performance-receipt.json'),'utf8'));assert.equal(record.utterances[0].appliedPitch.pitchSemitones,6);const dryRecord=JSON.parse(await readFile(path.join(dry,'audio/performance-receipt.json'),'utf8'));assert.equal('appliedPitch'in dryRecord.utterances[0],false);assert.equal('musicMix'in dryRecord,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('Azure returned PCM receives the same local tempo and pitch processing with separate transfer receipts',{skip:!present},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-azure-score-')),oldFetch=globalThis.fetch,oldKey=process.env.A2SWE_TEST_NARRATIVE_AUDIO_KEY;
  try{
    const speech={provider:'azure-speech' as const,region:'eastus',credentialRef:'A2SWE_TEST_NARRATIVE_AUDIO_KEY',roleVoices:[{speakerId:'rae',azureVoiceId:'en-US-AvaNeural'}],azureConsent:{approved:true as const,textOnly:true as const,approvedBy:'Original mock test consent',approvedAt:'2026-11-19T00:00:00Z',costBudgetUsd:1},costPerMillionCharactersUsd:1,costRecordingRequired:true as const,voiceClone:false as const};
    await writeGenerationSpec(root,resolveGenerationSpec({narrativeVariants:{enabled:true,speech}}));process.env.A2SWE_TEST_NARRATIVE_AUDIO_KEY='mock-key-no-external-call';let calls=0;
    const stereo=tone(440,2),mono=Buffer.alloc(44+96000*2);stereo.copy(mono,0,0,44);mono.writeUInt32LE(mono.length-8,4);mono.writeUInt16LE(1,22);mono.writeUInt32LE(96000,28);mono.writeUInt16LE(2,32);mono.writeUInt32LE(96000*2,40);for(let i=0;i<96000;i++)mono.writeInt16LE(stereo.readInt16LE(44+i*4),44+i*2);
    globalThis.fetch=async()=>{calls++;return new Response(mono,{status:200});};
    const scene:SceneIR={schemaVersion:'1.0.0',variantId:'character',sceneId:'azure-scene',beatId:'azure-beat',startFrame:0,durationFrames:60,shotType:'character',characterStates:[],props:[],backgroundRef:'office',demoClipRef:null,evidenceRefs:[],overlayRefs:[],transition:'cut',label:'Mock Azure PCM fixture',disclosure:'Mock service only'};
    const performance:PerformanceIR={schemaVersion:'1.0.0',variantId:'character',utteranceId:'azure-utterance',sceneId:scene.sceneId,speakerId:'rae',voiceProfileId:'af_sarah',text:'An original mock tone fixture.',startFrame:0,durationFrames:60,phonemeTimingRef:null,emotionHint:'neutral',pace:1.25,pitchSemitones:6,gestureCues:[],evidenceRefs:[]};
    const directory=path.join(root,'renders/test');
    await assert.rejects(scoreNarration(root,directory,[scene],[performance,{...performance,utteranceId:'second',text:'Meet DEMO-A17.'}],30,speech,{style:'fixture',narration:performance.text,externalTransfer:false}),/spoken_transcript_editorial_copy.*second/);
    assert.equal(calls,0);
    const result=await scoreNarration(root,directory,[scene],[performance],30,speech,{style:'fixture',narration:performance.text,externalTransfer:false});
    assert.equal(await readFile(path.join(directory,'speech/transcript.txt'),'utf8'),performance.text);
    assert.equal(calls,1);assert.equal(result.performances[0].durationFrames,48);assert.ok(Math.abs(frequency(samples(result.audio),.4,1)-440*Math.sqrt(2))<4);
    const receipt=JSON.parse(await readFile(path.join(directory,'audio/performance-receipt.json'),'utf8'));assert.equal(receipt.utterances[0].appliedTempo.pace,1.25);assert.equal(receipt.utterances[0].appliedPitch.pitchSemitones,6);assert.equal(receipt.utterances[0].appliedPitch.durationSeconds,1.6);
    const transfer=JSON.parse(await readFile(path.join(directory,'speech/azure-utterance.wav.receipt.json'),'utf8'));assert.equal(transfer.transfer,'text-only');assert.equal(transfer.durationSeconds,2);
  }finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.A2SWE_TEST_NARRATIVE_AUDIO_KEY;else process.env.A2SWE_TEST_NARRATIVE_AUDIO_KEY=oldKey;await rm(root,{recursive:true,force:true});}
});

test('Windows junction aliases work for audio inputs/outputs while same-file aliases and escaped nonexistent parents are rejected',{skip:!present},async()=>{
  const base=await mkdtemp(path.join(os.tmpdir(),'a2swe-audio-paths-')),root=path.join(base,'project'),alias=path.join(base,'project-alias'),outside=path.join(base,'outside');
  try{
    await mkdir(root);await mkdir(outside);await symlink(root,alias,process.platform==='win32'?'junction':'dir');await symlink(outside,path.join(root,'escape'),process.platform==='win32'?'junction':'dir');
    const voice=path.join(root,'voice.wav'),bed=path.join(root,'bed.wav');await writeFile(voice,tone(440,4,.35,t=>t>=.6&&t<1.8));await writeFile(bed,tone(220,4,.4));
    const asset:NarrativeAsset={assetId:'music',kind:'music',path:'bed.wav',sha256:await sha256File(bed),rights:'original',sourceUri:null,approval:'approved',distribution:'public'};
    const receipt=await mixNarrativeMusic(path.join(alias,'voice.wav'),asset,path.join(alias,'renders/new/mix.wav'),{projectRoot:root,gainDb:-18});assert.ok(receipt.mastering.integratedLufs<-14.5);assert.ok(existsSync(path.join(root,'renders/new/mix.wav')));
    for(const output of [path.join(root,'escape/uncreated/mix.wav'),path.join(root,'../outside/traversal.wav')])await assert.rejects(mixNarrativeMusic(voice,asset,output,{projectRoot:alias}),/outside_project/);
    await assert.rejects(mixNarrativeMusic(voice,asset,path.join(alias,'voice.wav'),{projectRoot:alias}),/input_output_must_differ/);
    const original=await sha256File(voice);await assert.rejects(applyNarrativePitch(voice,path.join(alias,'voice.wav'),2),/input_output_must_differ/);await assert.rejects(applyNarrativeTempo(voice,path.join(alias,'voice.wav'),1.2),/input_output_must_differ/);await applyNarrativePitch(voice,path.join(alias,'voice.wav'),0);assert.equal(await sha256File(voice),original);
    await writeFile(path.join(outside,'bed.wav'),tone(220,4));await assert.rejects(mixNarrativeMusic(voice,{...asset,path:'escape/bed.wav',sha256:await sha256File(path.join(outside,'bed.wav'))},path.join(root,'no.wav'),{projectRoot:root}),/outside_project/);
    assert.equal(existsSync(path.join(outside,'uncreated')),false);assert.equal(existsSync(path.join(outside,'traversal.wav')),false);
  }finally{await rm(base,{recursive:true,force:true});}
});
