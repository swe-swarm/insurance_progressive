import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {conversationalSpeechWindow,energyMouthCues,conversationalGapFrames} from '../../packages/core/src/narrative-performance.ts';

test('conversation turn gaps follow authored punctuation without changing words',()=>{
  assert.equal(conversationalGapFrames('What happens next?',30),8);assert.equal(conversationalGapFrames('I will review it.',30),7);assert.equal(conversationalGapFrames('First,',30),5);
});
const available=spawnSync(process.env.FFMPEG_PATH??'ffmpeg',['-version'],{windowsHide:true,timeout:10000}).status===0;
test('real decoded voice activity preserves voiced interior and safety margins; mouth rests follow actual silence',{skip:!available},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-conversation-'));try{
    const frames=4*48000,b=Buffer.alloc(44+frames*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*2,40);for(let i=48000;i<3*48000;i++)b.writeInt16LE(Math.round(8000*Math.sin(i/48000*440*Math.PI*2)),44+i*2);
    const file=path.join(root,'voice.wav');await writeFile(file,b);const window=await conversationalSpeechWindow(file,0,4);assert.ok(Math.abs(window.startSeconds-.92)<.02);assert.ok(Math.abs(window.endSeconds-3.1)<.02);assert.ok(window.startSeconds<1&&window.endSeconds>3);
    const count=Math.ceil((window.endSeconds-window.startSeconds)*30),mouth=energyMouthCues(window.samples,window.sampleRate,window.startSeconds,count,30);
    assert.equal(mouth.forcedPhonemeAlignment,false);assert.equal(mouth.cues[0].shape,'rest');assert.equal(mouth.cues.at(-1)!.shape,'rest');assert.ok(mouth.cues.some(c=>c.shape==='wide'));assert.equal(mouth.cues[0].startFrame,0);assert.equal(mouth.cues.at(-1)!.endFrame,count);for(let i=1;i<mouth.cues.length;i++)assert.equal(mouth.cues[i].startFrame,mouth.cues[i-1].endFrame);
  }finally{await rm(root,{recursive:true,force:true});}
});
