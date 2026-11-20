import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {MediaReviewService} from '../../library/integrations/copilot/media-review.ts';

test('scoped Media/Studio list leads with exact current narrative movies and never recursively walks stale runs, frame caches or sibling projects',async()=>{
  const workspace=await mkdtemp(path.join(tmpdir(),'a2swe-scoped-review-'));
  const id='Customers/A',project=path.join(workspace,'projects',id),run='1'.repeat(64),oldRun='2'.repeat(64);
  const service=new MediaReviewService(workspace);
  async function put(relative:string,content:string){const file=path.join(project,relative);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,content);return file;}
  try{
    await put('canonical/domain-pack.json','{}');
    const variants=[];
    for(const variant of ['classic','character','hybrid']){
      const prefix=`release/variants/${variant}/${run}/`;
      await put(prefix+'mp4/movie.mp4','same-movie-bytes');
      await put(prefix+'captions.vtt',`WEBVTT\n\n00:00:00.000 --> 00:00:03.000\n${variant} caption\n`);
      await put(prefix+'thumbnail.png','thumbnail fixture');
      await put(`release/variants/${variant}/${oldRun}/mp4/movie.mp4`,'old run');
      await put(prefix+'internal-sample.mp4','internal sample');
      variants.push({id:variant,status:'ready',formats:{mp4:{path:prefix+'mp4/movie.mp4',sha256:'a'.repeat(64),bytes:16}},captions:prefix+'captions.vtt',contactSheet:prefix+'thumbnail.png',claimIds:[],sourceIds:[],evidenceDigest:'b'.repeat(64)});
    }
    await put('release/variant-parity.json',JSON.stringify({schemaVersion:'1.0.0',runId:run,status:'ready',variants,decisions:[]}));
    await put('release/outputs/remotion/dist/render.mp4','same-movie-bytes');
    await put('release/outputs/remotion/index.html','<html>Studio source</html>');
    await put('release/parity-manifest.json',JSON.stringify({releaseDigest:'c'.repeat(64),outputs:[{path:'outputs/remotion/dist/render.mp4',format:'remotion'}]}));
    await put('renders/revision-01/revision.json',JSON.stringify({number:1,status:'accepted',outputs:[{path:'edition.mp4',role:'video'}]}));
    await put('renders/revision-01/edition.mp4','marked edition source');
    await put('renders/revision-01/edition.vtt','WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nRevision caption\n');
    await put('media/authored-source.mp4','authored source media');
    await put('renders/legacy-edition/briefing.mp4','legacy finished render');
    await put('release/duplicate-legacy.mp4','legacy finished render');
    for(const relative of ['renders/shot-cache/hash/sample.mp4','renders/character/old/picture/frames/0001.png','renders/classic/old/diagnostic.mp4','.cache/hidden.mp4','assets/characters/pack/frames/0001.png','media/cache/preview.mp4'])await put(relative,'internal fixture');
    await mkdir(path.join(workspace,'projects/Customers/B'),{recursive:true});await writeFile(path.join(workspace,'projects/Customers/B/private.mp4'),'sibling project');
    // The previous implementation invokes this broad walker before it reaches final files.
    (service as any).walkFiles=async()=>{throw new Error('broad_walk_forbidden_in_scoped_list');};
    const list=await service.list(id),videos=list.items.filter(item=>item.kind==='video');
    assert.deepEqual(videos.slice(0,3).map(item=>item.title).sort(),['Character Story','Classic A2SWE','Hybrid']);
    assert.equal(videos.filter(item=>item.tags?.includes('Narrative')).length,3,'distinct variants remain independently visible even when bytes match');
    assert.ok(videos.filter(item=>item.tags?.includes('Narrative')).every(item=>item.path.includes(run)&&item.hasSubtitles));
    assert.ok(videos.some(item=>item.title.includes('Revision 01')&&item.hasSubtitles));
    assert.ok(videos.some(item=>item.path.endsWith('media/authored-source.mp4')));
    assert.ok(videos.some(item=>item.path.endsWith('renders/legacy-edition/briefing.mp4')));
    assert.ok(!videos.some(item=>item.path.endsWith('release/duplicate-legacy.mp4')),'loose authored render history wins over a duplicate release copy');
    assert.equal(videos.length,6);
    assert.ok(list.items.some(item=>item.kind==='studio'&&item.path===`projects/${id}/release/outputs/remotion`));
    assert.ok(list.items.every(item=>item.path.startsWith(`projects/${id}/`)));
    assert.ok(list.items.every(item=>!item.path.includes(oldRun)&&!/cache|frames|internal-sample|diagnostic/.test(item.path)));
  }finally{await service.close();await rm(workspace,{recursive:true,force:true});}
});
