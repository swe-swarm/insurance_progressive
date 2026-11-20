import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {digest,sha256,sha256File,windowStart} from '../../packages/core/src/canonical.ts';
import {writeRelease} from '../../packages/core/src/release.ts';
import {listRevisions,promoteRevision,resolveRevisionPackage} from '../../packages/core/src/revisions.ts';
import type {RenderRevision} from '../../packages/core/src/contracts.ts';

const json=async(file:string)=>JSON.parse(await readFile(file,'utf8'));
const save=async(file:string,value:unknown)=>writeFile(file,JSON.stringify(value,null,2)+'\n');
async function fixture(root:string,index:number){
  const title=`promotion-fixture-2026-${String(index).padStart(2,'0')}`,slug='am_michael-kokoro_onnx',source=`qc/revisions/${title}`,pkg=index===1?'release':`${source}/${slug}`;
  const quote='This original temporary fixture verifies archived package identity.';
  const domain={schemaVersion:'1.0.0',domainId:'promotion-fixture',kind:'topic',canonicalName:'Promotion fixture',asOf:'2026-11-19',windowStart:windowStart('2026-11-19'),timezone:'UTC',state:'ready',sources:[{schemaVersion:'1.0.0',sourceId:'src-fixture',domainId:'promotion-fixture',canonicalUrl:'https://example.com/source',publisher:'Fixture',title:'Original fixture',publicationDate:null,modifiedDate:null,retrievedAt:'2026-11-19T00:00:00Z',dateEvidence:'Synthetic test only',contentHash:sha256(quote),distribution:'public'}],evidence:[{evidenceId:'ev-fixture',sourceId:'src-fixture',sourceDigest:sha256(quote),locator:'paragraph one',quote,quoteDigest:sha256(quote)}],claims:[{claimId:'claim-fixture',wording:quote,evidenceIds:['ev-fixture'],disposition:'supported'}],knownGaps:[]};
  const content={schemaVersion:'1.0.0',contentId:`promotion-${index}`,domainDigest:digest(domain),title:`Original edition ${index}`,audience:'Test reviewers',decision:'Verify package identity before moving it',language:'en',summary:quote,claims:[{claimId:'claim-fixture',text:quote,evidenceIds:['ev-fixture']}],citations:[{evidenceId:'ev-fixture',sourceTitle:'Original fixture',canonicalUrl:'https://example.com/source',retrievedAt:'2026-11-19T00:00:00Z'}],assets:[],sections:[{sectionId:'section-one',title:'Evidence',body:quote,claimIds:['claim-fixture'],assetIds:[],speakerNotes:'Original temporary fixture.'}],voice:{style:'clear',narration:quote,profileId:'am_michael',externalTransfer:false}};
  const render={schemaVersion:'1.0.0',renderId:`render-${index}`,contentDigest:digest(content),formats:['html'],theme:{name:'fixture',background:'#ffffff',foreground:'#111111',accent:'#0066aa',fontFamily:'Arial'},viewport:{width:1920,height:1080},video:{width:1920,height:1080,fps:30,durationSeconds:1,sampleRate:48000}};
  const approval={schemaVersion:'1.0.0',manifestId:`approval-${index}`,domainDigest:digest(domain),contentDigest:digest(content),reviewedAt:'2026-11-19T00:00:00Z',selectedAssets:[]};
  await mkdir(path.join(root,source),{recursive:true});const packageRoot=path.join(root,pkg);await mkdir(path.dirname(packageRoot),{recursive:true});await writeRelease(packageRoot,content,render,approval,domain);
  // Real package files and byte receipts, without an unrelated native video synthesis dependency.
  const movie=Buffer.from(`Unique original archived movie payload ${index}`),media=path.join(packageRoot,'outputs/remotion');await mkdir(path.join(media,'dist'),{recursive:true});await mkdir(path.join(media,'audio'),{recursive:true});await mkdir(path.join(media,'qc'),{recursive:true});
  await writeFile(path.join(media,'dist/render.mp4'),movie);await save(path.join(media,'audio/narration-metadata.json'),{engine:'kokoro_onnx',voice:{profileId:'am_michael'}});await save(path.join(media,'qc/audio-qa.json'),{valid:false});
  const parity=await json(path.join(packageRoot,'parity-manifest.json'));
  const revision:RenderRevision={schemaVersion:'1.0.0',projectId:'promotion-fixture',title,year:2026,number:index,createdAt:`2026-11-19T00:00:0${index}Z`,pipeline:'core-release',status:index===1?'current':'superseded',source,contentDigest:digest(content),outputs:[{path:`${title}.mp4`,role:'video',digest:sha256(movie),byteSize:movie.length,mediaType:'video/mp4',voice:{profileId:'am_michael',engine:'kokoro_onnx'},releaseDigest:parity.releaseDigest,package:pkg}],notes:[]};
  const directory=path.join(root,'renders',title);await mkdir(directory,{recursive:true});await writeFile(path.join(directory,revision.outputs[0].path),movie);await save(path.join(directory,'revision.json'),revision);
  return {revision,movie,archive:`${source}/${slug}`,file:path.join(directory,'revision.json')};
}

test('normal promotion preserves the archived owner metadata when demoting its status and can promote it again',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-promote-'));try{
    const first=await fixture(root,1),second=await fixture(root,2);
    await promoteRevision(root,second.revision.title);
    const archived=await json(first.file);assert.equal(archived.status,'superseded');assert.equal(archived.source,first.revision.source);assert.equal(archived.outputs[0].package,first.archive);
    assert.deepEqual(await readFile(path.join(root,first.archive,'outputs/remotion/dist/render.mp4')),first.movie);
    assert.equal((await json(second.file)).outputs[0].package,'release');
    await promoteRevision(root,first.revision.title);
    assert.equal((await json(first.file)).status,'current');assert.equal((await json(first.file)).outputs[0].package,'release');
    assert.equal((await json(second.file)).outputs[0].package,second.archive);
    assert.deepEqual(await readFile(path.join(root,'release/outputs/remotion/dist/render.mp4')),first.movie);
    await promoteRevision(root,first.revision.title);assert.equal((await json(first.file)).outputs[0].package,'release');
  }finally{await rm(root,{recursive:true,force:true});}
});

test('historical stale release aliases resolve to their own digest-bound archive without rewriting decision-time JSON',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-stale-promote-'));try{
    const first=await fixture(root,1),second=await fixture(root,2);await promoteRevision(root,second.revision.title);
    const stale=await json(first.file);stale.outputs[0].package='release';await save(first.file,stale);const before=await sha256File(first.file);
    const resolved=(await listRevisions(root)).find(r=>r.title===first.revision.title)!;
    assert.equal(resolved.outputs[0].package,first.archive);assert.equal(await resolveRevisionPackage(root,stale,stale.outputs[0]),first.archive);assert.equal(await sha256File(first.file),before);
    assert.equal((await listRevisions(root)).find(r=>r.status==='current')!.title,second.revision.title);
    await promoteRevision(root,first.revision.title);
    assert.equal((await json(path.join(root,'release/content-ir.json'))).title,'Original edition 1');assert.deepEqual(await readFile(path.join(root,'release/outputs/remotion/dist/render.mp4')),first.movie);
    assert.equal((await json(second.file)).outputs[0].package,second.archive);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('stale recovery refuses a tampered archive and never promotes the unrelated current winner as the requested original',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-wrong-promote-'));try{
    const first=await fixture(root,1),second=await fixture(root,2);await promoteRevision(root,second.revision.title);
    const stale=await json(first.file);stale.outputs[0].package='release';await save(first.file,stale);
    await writeFile(path.join(root,first.archive,'outputs/remotion/dist/render.mp4'),second.movie);
    const releaseBefore=await sha256File(path.join(root,'release/parity-manifest.json')),metadataBefore=await sha256File(second.file);
    assert.equal((await listRevisions(root)).length,2,'Unavailable history must not make ordinary listing fail');await assert.rejects(promoteRevision(root,first.revision.title),/revision_package_identity_mismatch/);
    await rm(path.join(root,first.archive,'outputs/remotion/dist/render.mp4'));
    assert.equal((await listRevisions(root)).length,2);await assert.rejects(promoteRevision(root,first.revision.title),/revision_package_identity_mismatch/);
    await writeFile(path.join(root,first.archive,'parity-manifest.json'),'{malformed');assert.equal((await listRevisions(root)).length,2);
    await promoteRevision(root,second.revision.title);
    assert.equal(await sha256File(path.join(root,'release/parity-manifest.json')),releaseBefore);assert.equal(await sha256File(second.file),metadataBefore);assert.deepEqual(await readFile(path.join(root,'release/outputs/remotion/dist/render.mp4')),second.movie);
  }finally{await rm(root,{recursive:true,force:true});}
});
