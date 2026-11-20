import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {digest} from '../../packages/core/src/canonical.ts';
import {projectRevisionLabels} from '../../library/integrations/copilot/project-library.ts';
import {MediaReviewService} from '../../library/integrations/copilot/media-review.ts';

test('archived source editions keep their own digest-bound title after another edition wins the mutable release alias',async()=>{
  const workspace=await mkdtemp(path.join(tmpdir(),'a2swe-revision-titles-'));
  const id='edition-fixture',project=path.join(workspace,'projects',id);
  const service=new MediaReviewService(workspace);
  const oldContent={title:'An architect overview',audience:'Technical leaders'};
  const currentContent={title:'A Tenant Owner’s Production Shift',audience:'Tenant owners'};
  const oldRelease='a'.repeat(64),currentRelease='b'.repeat(64);
  const oldFolder='edition-fixture-2026-01',currentFolder='edition-fixture-2026-02';
  const oldMovie=`renders/${oldFolder}/${oldFolder}-am_michael-kokoro_onnx.mp4`;
  const currentMovie=`renders/${currentFolder}/${currentFolder}-flo_voice-kokoro_onnx.mp4`;
  const archive=`qc/revisions/${oldFolder}/am_michael-kokoro_onnx`;
  async function put(relative:string,data:unknown){const file=path.join(project,relative);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,typeof data==='string'?data:JSON.stringify(data));}
  try{
    await put('canonical/domain-pack.json','{}');
    await put('release/content-ir.json',currentContent);
    await put('release/parity-manifest.json',{releaseDigest:currentRelease,contentDigest:digest(currentContent),outputs:[]});
    await put(`${archive}/content-ir.json`,oldContent);
    await put(`${archive}/parity-manifest.json`,{releaseDigest:oldRelease,contentDigest:digest(oldContent)});
    await put(oldMovie,'initial source movie');await put(currentMovie,'current winner movie');
    await put(`renders/${oldFolder}/revision.json`,{number:1,status:'superseded',source:`qc/revisions/${oldFolder}`,contentDigest:digest(oldContent),outputs:[{
      path:path.posix.basename(oldMovie),role:'video',package:'release',releaseDigest:oldRelease,voice:{profileId:'am_michael',engine:'kokoro_onnx'}
    }]});
    await put(`renders/${currentFolder}/revision.json`,{number:2,status:'current',source:`qc/revisions/${currentFolder}`,contentDigest:digest(currentContent),outputs:[{
      path:path.posix.basename(currentMovie),role:'video',package:'release',releaseDigest:currentRelease,voice:{profileId:'flo_voice',engine:'kokoro_onnx'}
    }]});
    const labels=await projectRevisionLabels(workspace,id);
    assert.equal(labels.get(oldMovie)?.title,'An architect overview · Revision 01 · Original');
    assert.equal(labels.get(currentMovie)?.title,'A Tenant Owner’s Production Shift · Revision 02 · Original');
    assert.ok(labels.get(oldMovie)?.tags?.includes('Technical leaders'));
    assert.ok(!labels.get(oldMovie)?.tags?.includes('Tenant owners'));
    for(const inventory of [(await service.list(id)).items,(await service.projectLibrary(id)).items]){
      assert.equal(inventory.find(item=>item.path===`projects/${id}/${oldMovie}`)?.title,labels.get(oldMovie)?.title);
      assert.equal(inventory.find(item=>item.path===`projects/${id}/${currentMovie}`)?.title,labels.get(currentMovie)?.title);
    }
    await put(`${archive}/content-ir.json`,{...oldContent,title:'Unbound changed title'});
    const stale=await projectRevisionLabels(workspace,id);
    assert.equal(stale.get(oldMovie)?.title,'Revision 01 · Original','unbound archival bytes must not borrow the winning release title');
    assert.equal(stale.get(currentMovie)?.title,labels.get(currentMovie)?.title);
  }finally{await service.close();await rm(workspace,{recursive:true,force:true});}
});
