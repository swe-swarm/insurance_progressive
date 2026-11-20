import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {sha256} from '../../packages/core/src/canonical.ts';
import {ProjectLibraryService} from '../../library/integrations/copilot/project-library.ts';

test('verified Office previews select exactly contiguous receipt pages and ignore stale extras, while rejecting missing middle pages or duplicate numbering',async()=>{
  const workspace=await mkdtemp(path.join(tmpdir(),'a2swe-office-preview-'));
  const id='office-fixture',project=path.join(workspace,'projects',id);
  const service=new ProjectLibraryService(workspace);
  async function put(relative:string,data:unknown){const file=path.join(project,relative);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,typeof data==='string'?data:JSON.stringify(data));}
  const list=async()=>Object.fromEntries((await service.list(id,'http://127.0.0.1/fixture')).items.map(item=>[item.format,item]));
  try{
    await put('canonical/domain-pack.json','{}');
    await put('release/outputs/deck.pptx','current deck');await put('release/outputs/document.docx','current document');
    await put('release/parity-manifest.json',{outputs:[{path:'outputs/deck.pptx',format:'pptx'},{path:'outputs/document.docx',format:'docx'}]});
    await put('qc/native-office/native-render.json',{pptx:{sha256:sha256('current deck'),slides:8},docx:{sha256:sha256('current document'),pages:8}});
    for(let page=1;page<=10;++page){await put(`qc/native-office/slides/Slide${page}.PNG`,`slide ${page}`);await put(`qc/native-office/pages/word-${String(page).padStart(2,'0')}.png`,`word page ${page}`);}
    const initial=await list();
    for(const format of ['pptx','docx']){assert.equal(initial[format].previewType,'image');assert.equal(initial[format].previewPages?.length,8);}
    assert.match(initial.pptx.previewPages![0],/Slide1\.PNG/);assert.match(initial.pptx.previewPages![7],/Slide8\.PNG/);
    assert.match(initial.docx.previewPages![7],/word-08\.png/);
    await rm(path.join(project,'qc/native-office/slides/Slide4.PNG'));
    await rm(path.join(project,'qc/native-office/pages/word-04.png'));
    const missing=await list();
    assert.equal(missing.pptx.previewPages,undefined);assert.equal(missing.docx.previewPages,undefined,'extra pages 9 and 10 cannot fill a missing page 4');
    await put('qc/native-office/slides/Slide4.PNG','slide 4');await put('qc/native-office/slides/Slide04.PNG','ambiguous slide 4');
    await put('qc/native-office/pages/word-04.png','word page 4');await put('qc/native-office/pages/word-4.png','ambiguous word page 4');
    const duplicate=await list();assert.equal(duplicate.pptx.previewPages,undefined);assert.equal(duplicate.docx.previewPages,undefined);
    await rm(path.join(project,'qc/native-office/slides/Slide04.PNG'));await rm(path.join(project,'qc/native-office/pages/word-4.png'));
    await put('release/outputs/deck.pptx','changed deck');await put('release/outputs/document.docx','changed document');
    const changed=await list();assert.equal(changed.pptx.previewPages,undefined);assert.equal(changed.docx.previewPages,undefined,'source document hashes must still match');
  }finally{await rm(workspace,{recursive:true,force:true});}
});
