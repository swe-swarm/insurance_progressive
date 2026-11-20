import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {discoverProjects} from '../../library/integrations/copilot/helpers.ts';

test('project discovery preserves the requested Progressive transformation title independently of its canonical company and brand',async()=>{
  const workspace=await mkdtemp(path.join(tmpdir(),'a2swe-project-discovery-'));
  const id='progressive-insurance-copilot-transformation';
  const root=path.join(workspace,'projects',id,'canonical');
  try{
    await mkdir(root,{recursive:true});
    const domain=JSON.stringify({schemaVersion:'1.0.0',canonicalName:'Progressive Insurance',kind:'company'});
    const brand=JSON.stringify({brandName:'Progressive Insurance',brandUrl:'https://www.progressive.com/'});
    const request=JSON.stringify({schemaVersion:'1.0.0',id,name:'Progressive Insurance Copilot Transformation',kind:'company',brandUrl:'https://www.progressive.com/'});
    await writeFile(path.join(root,'domain-pack.json'),domain);
    await writeFile(path.join(root,'generation-request.json'),request);
    await writeFile(path.join(root,'render-theme.json'),brand);
    const {projects}=await discoverProjects(workspace);
    assert.equal(projects[0].id,id);
    assert.equal(projects[0].name,'Progressive Insurance Copilot Transformation');
    assert.equal(projects[0].path,`projects/${id}`);
    assert.equal(await readFile(path.join(root,'domain-pack.json'),'utf8'),domain);
    assert.equal(await readFile(path.join(root,'generation-request.json'),'utf8'),request);
    assert.equal(await readFile(path.join(root,'render-theme.json'),'utf8'),brand);
    // Historical projects and unusable display titles retain compatible fallbacks.
    for(const value of [undefined,'   ',42,null]){
      await writeFile(path.join(root,'generation-request.json'),JSON.stringify({name:value}));
      assert.equal((await discoverProjects(workspace)).projects[0].name,'Progressive Insurance');
    }
    await writeFile(path.join(root,'domain-pack.json'),'{}');
    assert.equal((await discoverProjects(workspace)).projects[0].name,id);
  }finally{await rm(workspace,{recursive:true,force:true});}
});
