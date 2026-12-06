import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {buildAvatarKit,renderAvatarScene} from '../../packages/core/src/avatar-production.ts';
import {CLAIMS_CHARACTER_PACK,CLAIMS_ART_VERSION,claimsCharacterSvg} from '../../packages/core/src/avatar-claims-art.ts';
import type {SceneIR,PerformanceIR} from '../../packages/core/src/bob-narrative.ts';
import {sha256File} from '../../packages/core/src/canonical.ts';
const ffmpeg=process.env.FFMPEG_PATH??'ffmpeg',available=spawnSync(ffmpeg,['-version'],{windowsHide:true,timeout:10000}).status===0;
const theme={name:'claims-original',background:'#F2F5F7',foreground:'#183349',accent:'#087F8C',fontFamily:'Arial'};
test('opt-in claims artwork has its own source-bound kit and real 1080p picture; the listener keeps their authored pose',{skip:!available,timeout:90000},async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-claims-art-'));try{
    const cast=[{characterId:'rae',name:'Maya',role:'lead',wardrobeLabel:'CLAIMANT'},{characterId:'quinn',name:'Jordan',role:'guide',wardrobeLabel:'ADJUSTER'}];
    const normal=await buildAvatarKit(path.join(root,'normal'),theme,{cast}),kit=await buildAvatarKit(path.join(root,'claims'),theme,{packId:CLAIMS_CHARACTER_PACK,cast});assert.equal(kit.rigVersion,CLAIMS_ART_VERSION);assert.notEqual(kit.inventoryDigest,normal.inventoryDigest);assert.equal(kit.characters[0].role,'Claimant');assert.equal(kit.characters[1].role,'Claims adjuster');
    const scene:SceneIR={schemaVersion:'1.0.0',variantId:'character',sceneId:'claim-question',beatId:'claim-question',startFrame:0,durationFrames:12,shotType:'character',characterStates:[{characterId:'rae',pose:'present',expression:'concerned',wardrobeLabel:'CLAIMANT'},{characterId:'quinn',pose:'listen',expression:'curious',wardrobeLabel:'ADJUSTER'}],props:[],backgroundRef:'briefing-room',demoClipRef:null,evidenceRefs:[],overlayRefs:[],transition:'cut',label:'The photos are in. What happens next?',disclosure:'Original illustrated claims conversation; synthetic data.'};
    const performance:PerformanceIR={schemaVersion:'1.0.0',variantId:'character',utteranceId:'maya-question',sceneId:scene.sceneId,speakerId:'rae',voiceProfileId:'af_sarah',text:'I sent the photos. What happens next?',startFrame:0,durationFrames:12,phonemeTimingRef:null,emotionHint:'curious',pace:1,pitchSemitones:0,gestureCues:[{frame:0,gesture:'point'}],evidenceRefs:[]};
    const options={outputDirectory:path.join(root,'picture'),cacheDirectory:path.join(root,'cache'),fps:6,width:1920,height:1080,mode:'character' as const};const result=await renderAvatarScene(scene,[performance],kit,theme,options);const source=await readFile(result.posterPath.replace(/\.png$/,'.svg'),'utf8');assert.match(source,/data-character="rae" data-pose="point"/);assert.match(source,/data-character="quinn" data-pose="listen"/);assert.match(source,/data-speaker-panel="rae"/);assert.equal((await renderAvatarScene(scene,[performance],kit,theme,options)).cacheHit,true);
    const face=claimsCharacterSvg(kit.characters[0],{headTilt:3});assert.match(face,/rotate\(3 181 185\)/);const metadata=JSON.parse(await readFile(result.metadataPath,'utf8'));assert.equal(metadata.width,1920);assert.equal(metadata.height,1080);assert.equal(await sha256File(result.clipPath),result.sha256);
    const conceptScene={...scene,sceneId:'character-turn-c-report'};
    const studio=await renderAvatarScene(conceptScene,[{...performance,sceneId:conceptScene.sceneId}],kit,theme,{
      ...options,artDirection:'claims-studio-v1',outputDirectory:path.join(root,'studio')
    });
    const picture=await readFile(studio.posterPath.replace(/\.png$/,'.svg'),'utf8');
    assert.match(picture,/MAYA\s+\/\s+DRIVER/);
    assert.doesNotMatch(picture,/data-character=|illustrated|fictional|synthetic data/i);
    assert.equal(JSON.parse(await readFile(studio.metadataPath,'utf8')).disclosure,conceptScene.disclosure);
  }finally{await rm(root,{recursive:true,force:true});}
});
