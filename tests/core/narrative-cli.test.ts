import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {digest,sha256,windowStart} from '../../packages/core/src/canonical.ts';
import {planNarrative, produceNarrativeVariants} from '../../packages/core/src/narrative-workflow.ts';
import {bindCanonicalInputs} from '../../packages/core/src/release.ts';
import {renderFiles} from '../../packages/core/src/adapters.ts';

const cli=fileURLToPath(new URL('../../packages/core/src/cli.ts',import.meta.url));
const run=(...args:string[])=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,timeout:30000});
async function populate(root:string){
  const quote='The supplied source defines the evaluation boundary.';
  const domain={schemaVersion:'1.0.0',domainId:'cli-fixture',kind:'topic',canonicalName:'CLI fixture',asOf:'2026-11-19',windowStart:windowStart('2026-11-19'),timezone:'UTC',state:'ready',
    sources:[{schemaVersion:'1.0.0',sourceId:'source',domainId:'cli-fixture',canonicalUrl:'https://example.com/evidence',publisher:'Fixture',title:'Fixture evidence',publicationDate:null,modifiedDate:null,retrievedAt:'2026-11-19T00:00:00Z',dateEvidence:'',contentHash:sha256(quote),distribution:'public'}],
    evidence:[{evidenceId:'evidence',sourceId:'source',sourceDigest:sha256(quote),locator:'paragraph 1',quote,quoteDigest:sha256(quote)}],claims:[{claimId:'claim',wording:quote,evidenceIds:['evidence'],disposition:'supported'}],knownGaps:[]};
  const content={schemaVersion:'1.0.0',contentId:'cli-content',domainDigest:digest(domain),title:'An evidence-bound CLI fixture',audience:'Technical leaders',decision:'Evaluate before selecting a pilot.',language:'en',distribution:'external',summary:quote,
    claims:[{claimId:'claim',text:quote,evidenceIds:['evidence']}],citations:[{evidenceId:'evidence',sourceTitle:'Fixture evidence',canonicalUrl:'https://example.com/evidence',retrievedAt:'2026-11-19T00:00:00Z'}],assets:[],
    sections:[{sectionId:'scope',title:'Evaluation scope',body:quote,claimIds:['claim'],assetIds:[],speakerNotes:'No additional source claims.'}],voice:{style:'clear',profileId:'am_michael',narration:quote,externalTransfer:false}};
  const render={schemaVersion:'1.0.0',renderId:'cli-render',contentDigest:digest(content),formats:['html','adaptiveDeck','pptx','docx','pdf','png','jpeg','remotion'],theme:{name:'Fixture',background:'#ffffff',foreground:'#111111',accent:'#0055aa',fontFamily:'Arial'},viewport:{width:1920,height:1080},video:{width:1920,height:1080,fps:30,durationSeconds:30,sampleRate:48000}};
  const approval={schemaVersion:'1.0.0',manifestId:'cli-approval',domainDigest:digest(domain),contentDigest:digest(content),reviewedAt:'2026-11-19T00:00:00Z',selectedAssets:[]};
  for(const [name,value]of Object.entries({'domain-pack':domain,'content-ir':content,'render-spec':render,'approval-manifest':approval}))await writeFile(path.join(root,'canonical',name+'.json'),JSON.stringify(value));
}

test('real project-init and narrative CLI contracts keep new defaults ON, explicit Classic OFF and dry runs free of production side effects',async()=>{
  const temporary=await mkdtemp(path.join(tmpdir(),'a2swe-narrative-cli-'));
  try{
    const root=path.join(temporary,'new');
    const initialized=run('project-init','--id','cli-fixture','--name','CLI fixture','--kind','topic','--as-of','2026-11-19','--out',root);
    assert.equal(initialized.status,0,initialized.stderr);
    const settings=JSON.parse(await readFile(path.join(root,'canonical/generation-spec.json'),'utf8'));
    assert.equal(settings.narrativeVariants.enabled,true);assert.equal(settings.narrativeVariants.mode,'all');
    await populate(root);
    for(const command of ['variant-produce','a2swe-bob','character-assets-build']){
      const result=run(command,'--root',root,'--dry-run');assert.equal(result.status,0,result.stderr);
      assert.deepEqual(JSON.parse(result.stdout).scheduled,['classic','character','hybrid']);
    }
    const selected=run('variant-produce','--root',root,'--variant','hybrid','--dry-run');
    assert.equal(selected.status,0,selected.stderr);assert.deepEqual(JSON.parse(selected.stdout).scheduled,['hybrid']);
    const classic=run('variant-produce','--root',root,'--narrative-variants','classic','--dry-run');
    assert.equal(classic.status,0,classic.stderr);assert.deepEqual(JSON.parse(classic.stdout).scheduled,['classic']);
    const planned=run('narrative-plan','--root',root,'--dry-run');assert.equal(planned.status,0,planned.stderr);
    assert.deepEqual(JSON.parse(planned.stdout).plans.map((plan:{variantId:string})=>plan.variantId),['classic','character','hybrid']);
    for(const folder of ['narrative','release','renders','assets/characters'])assert.equal(existsSync(path.join(root,folder)),false,`${folder} was created by a dry run`);
    const missing=run('variants-verify','--root',root);assert.notEqual(missing.status,0);assert.match(missing.stderr,/narrative_release_missing/);
    const invalid=run('variant-produce','--root',root,'--variant','bogus','--dry-run');assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/invalid_narrative_variant/);
    const offRoot=path.join(temporary,'classic');
    const off=run('project-init','--id','classic-fixture','--name','Classic fixture','--kind','topic','--as-of','2026-11-19','--out',offRoot,'--narrative-variants','classic');
    assert.equal(off.status,0,off.stderr);assert.equal(JSON.parse(await readFile(path.join(offRoot,'canonical/generation-spec.json'),'utf8')).narrativeVariants.enabled,false);
  }finally{await rm(temporary,{recursive:true,force:true});}
});

test('Classic-only jobs verify the current approval and styling before reusing a prior release', async () => {
  const project = await mkdtemp(path.join(tmpdir(), 'a2swe-classic-freshness-'));
  try {
    await mkdir(path.join(project, 'canonical'));
    await populate(project);
    const renderPath = path.join(project, 'canonical', 'render-spec.json');
    const render = JSON.parse(await readFile(renderPath, 'utf8'));
    render.formats = ['html'];
    await writeFile(renderPath, JSON.stringify(render));
    const original = await produceNarrativeVariants(project, {mode: 'classic'});
    assert.ok('status' in original && original.status === 'ready');
    const repeated = await produceNarrativeVariants(project, {mode: 'classic'});
    assert.ok('status' in repeated && repeated.status === 'ready');
    render.theme.accent = '#902410';
    await writeFile(renderPath, JSON.stringify(render));
    await assert.rejects(produceNarrativeVariants(project, {mode: 'classic'}), /classic_release_requires_current_revision/);
    assert.equal(existsSync(path.join(project, 'narrative')), false);
  } finally {
    await rm(project, {recursive: true, force: true});
  }
});

test('binding keeps editorial copy off the speech track and production refuses unauthored dialogue', async () => {
  const project = await mkdtemp(path.join(tmpdir(), 'a2swe-transcript-'));
  try {
    const dir = path.join(project, 'canonical');
    await mkdir(dir);
    await populate(project);
    const file = path.join(dir, 'content-ir.json');
    const content = JSON.parse(await readFile(file, 'utf8'));
    const paragraphs = ['Jordan opens the repair packet.', 'She checks the estimate before calling Maya.'];
    content.summary = 'DEMO-A17. No savings, private-tenant or deployment claim is made.';
    content.voice.narration = paragraphs.join('\n\n');
    await writeFile(file, JSON.stringify(content));
    await bindCanonicalInputs(project);
    const bound = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(bound.voice.narration, content.voice.narration);
    const transcript = await readFile(path.join(dir, 'spoken-transcript.txt'), 'utf8');
    assert.equal(transcript, content.voice.narration);
    const spec = JSON.parse(await readFile(path.join(dir, 'render-spec.json'), 'utf8'));
    const files = renderFiles(bound, { ...spec, formats: ['remotion'] });
    const bytes = (suffix: string) => files.find(f => f.path.endsWith(suffix))!.bytes;
    assert.equal(bytes('/transcript.txt').toString(), transcript);
    const manifest = JSON.parse(bytes('/narration-manifest.json').toString());
    assert.equal(manifest.narrationSha256, sha256(transcript));
    assert.deepEqual(manifest.segments, paragraphs.map((text, i) => ({text, sceneId: ['title', 'scope'][i]})));
    const scenes = JSON.parse(bytes('/timeline.json').toString()).scenes;
    assert.deepEqual(scenes.map((s: { narration: string }) => s.narration), paragraphs);
    assert.equal(scenes[0].body, content.summary);
    await assert.rejects(planNarrative(project, {mode: 'all'}), /authored_story_required/);
    for (const line of ['Demo A seventeen.', 'No savings, private tenant or deployment claim is made.']) {
      content.voice.narration = line;
      await writeFile(file, JSON.stringify(content));
      await assert.rejects(bindCanonicalInputs(project), /spoken_transcript_editorial_copy/);
      assert.equal(await readFile(path.join(dir, 'spoken-transcript.txt'), 'utf8'), transcript);
    }
  } finally { await rm(project, { recursive: true, force: true }); }
});

test('CLI GenerationRequest schema accepts the additive settings and rejects undeclared speech secrets',async()=>{
  const temporary=await mkdtemp(path.join(tmpdir(),'a2swe-narrative-contract-cli-'));
  try{
    const file=path.join(temporary,'request.json');
    const request={schemaVersion:'1.0.0',id:'request-fixture',name:'Request fixture',kind:'topic',brief:'Explain the cited evidence.',sources:[],libraryPaths:[],voiceProfile:'am_michael',speed:1,formats:['html'],mode:'auto',narrativeVariants:{enabled:true,mode:'all',tone:'neutral',storyboardStyle:'evidence-board',speech:{provider:'kokoro_onnx',voiceClone:false}}};
    await writeFile(file,JSON.stringify(request));
    const valid=run('validate','--schema','GenerationRequest','--file',file);assert.equal(valid.status,0,valid.stderr);
    await writeFile(file,JSON.stringify({...request,narrativeVariants:{...request.narrativeVariants,speech:{provider:'kokoro_onnx',apiKey:'not-a-real-secret'}}}));
    const invalid=run('validate','--schema','GenerationRequest','--file',file);assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/additional properties|validation|invalid/i);
  }finally{await rm(temporary,{recursive:true,force:true});}
});
