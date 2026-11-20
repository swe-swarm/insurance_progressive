import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {validateNarrativeCaptions,analyzeNarrativeVideo} from '../../packages/core/src/narrative-video-qc.ts';
import {sha256File} from '../../packages/core/src/canonical.ts';

const vtt='WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nAn original evidence review.\n';
test('caption acceptance rejects out-of-range, overlapping, missing-text and physically overwide cues',()=>{
  const performance={text:'An original evidence review.',startFrame:0,durationFrames:120};
  assert.equal(validateNarrativeCaptions(vtt,4,{performances:[performance],fps:30}).passed,true);
  assert.equal(validateNarrativeCaptions(vtt.replace('04.000','05.000'),4).passed,false);
  assert.equal(validateNarrativeCaptions(vtt+'\n00:00:03.000 --> 00:00:04.000\nOverlap.\n',4).passed,false);
  assert.equal(validateNarrativeCaptions(vtt.replace('evidence review.','review.'),4,{performances:[performance],fps:30}).passed,false);
  assert.equal(validateNarrativeCaptions(vtt.replace('An original evidence review.','W'.repeat(90)),4).passed,false);
  assert.equal(validateNarrativeCaptions(vtt.replace('An original evidence review.','W'.repeat(90)),4,{layout:'classic'}).passed,false);
  assert.equal(validateNarrativeCaptions(vtt.replace('04.000','02.000'),4,{performances:[performance],fps:30}).passed,false);
});
const ffmpeg=process.env.FFMPEG_PATH??'ffmpeg',available=spawnSync(ffmpeg,['-version'],{windowsHide:true,timeout:10000}).status===0;
test('actual decoded freeze gate rejects frozen speaking/recorded shots and accepts motion plus documented source/evidence holds',{skip:!available},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-picture-qc-'));try{
    const still=path.join(root,'still.mp4'),moving=path.join(root,'moving.mp4'),captions=path.join(root,'captions.vtt');await writeFile(captions,vtt);
    for(const [file,filter] of [[still,'color=c=blue:s=640x360:r=30:d=4'],[moving,'testsrc2=s=640x360:r=30:d=4']]){const result=spawnSync(ffmpeg,['-v','error','-f','lavfi','-i',filter,'-c:v','libx264','-threads','1','-pix_fmt','yuv420p',file],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(result.status,0,result.stderr);}
    const animated={sceneId:'speaker',startSeconds:0,endSeconds:4,kind:'animated' as const,activeWindows:[{startSeconds:0,endSeconds:4}]};
    const bad=await analyzeNarrativeVideo(still,captions,{scenes:[animated]});assert.equal(bad.passed,false);assert.ok(bad.errors.some(e=>e.includes('unexpected decoded freeze')));assert.equal(bad.video.decodedFrames,40);
    const good=await analyzeNarrativeVideo(moving,captions,{scenes:[animated]});assert.equal(good.passed,true,good.errors.join(';'));
    const footer=path.join(root,'moving-footer.mp4');const footerEncode=spawnSync(ffmpeg,['-v','error','-i',still,'-f','lavfi','-i','testsrc2=s=640x60:r=30:d=4','-filter_complex','[0:v][1:v]overlay=0:300','-t','4','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',footer],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(footerEncode.status,0,footerEncode.stderr);assert.equal((await analyzeNarrativeVideo(footer,captions,{scenes:[animated]})).passed,false,'moving footer/captions must not conceal frozen central picture');
    assert.equal((await analyzeNarrativeVideo(still,captions,{scenes:[{...animated,kind:'evidence',holdReason:'Documented authored evidence card'}]})).passed,true);
    const recorded={...animated,kind:'recorded' as const,source:{path:moving,sha256:await sha256File(moving),inSeconds:0,outSeconds:4,playbackRate:1}};
    assert.equal((await analyzeNarrativeVideo(still,captions,{scenes:[recorded]})).passed,false);
    const sourceHold=await analyzeNarrativeVideo(still,captions,{scenes:[{...recorded,source:{...recorded.source,path:still,sha256:await sha256File(still)}}]});assert.equal(sourceHold.passed,true);assert.match(sourceHold.video.freezes[0].reason,/Verified static pixels/);
    const halfMoving=path.join(root,'half-moving.mp4');const croppedSource=spawnSync(ffmpeg,['-v','error','-i',moving,'-f','lavfi','-i','color=c=blue:s=320x360:r=30:d=4','-filter_complex','[0:v]crop=320:360:0:0[left];[left][1:v]hstack=inputs=2','-t','4','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',halfMoving],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(croppedSource.status,0,croppedSource.stderr);
    const croppedHold=await analyzeNarrativeVideo(still,captions,{scenes:[{...recorded,source:{...recorded.source,path:halfMoving,sha256:await sha256File(halfMoving),sourceFps:30,cropKeyframes:[{frame:0,x:.5,y:0,width:.5,height:1}]}}]});assert.equal(croppedHold.passed,true,'authorized crop can exclude motion outside the selected source region');
    const edlHold=await analyzeNarrativeVideo(still,captions,{scenes:[{...recorded,source:{...recorded.source,outSeconds:1}}]});assert.equal(edlHold.passed,true);assert.match(edlHold.video.freezes[0].reason,/Documented hold after/);
    await assert.rejects(analyzeNarrativeVideo(still,captions,{scenes:[{...animated,kind:'evidence'}]}),/hold_reason_required/);
  }finally{await rm(root,{recursive:true,force:true});}
});
