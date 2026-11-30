import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { digest, sha256, sha256File, windowStart } from '../../packages/core/src/canonical.ts';
import {
  compileBobNarrative,
  assertNarrativeScenesAllowed,
  resolveGenerationSpec,
  readGenerationSpec,
  writeGenerationSpec,
  writeNarrativeSidecars,
  validateBobContract,
  validateSpeechPermissions,
  ORIGINAL_CHARACTER_CAST,
  sceneCacheKey,
  dependentSceneIds
} from '../../packages/core/src/bob-narrative.ts';
import type { BobCompileInput, NarrativeAsset, DemoClip } from '../../packages/core/src/bob-narrative.ts';
import type {AuthoredStory} from '../../packages/core/src/authored-story.ts';

test('authored turns reach video and document treatments with independently validated evidence', async () => {
  const input=fixture();
  const turn={id:'report',title:'A report reaches its owner',kind:'setup' as const,sectionId:'01-report',speakerId:'rae',text:'Has the report reached you?',claimIds:['claim-1'],disclosure:'Fictional demonstration.',pace:0.99};
  input.content.sections[0].sectionId='01-report';
  input.renderSpec.contentDigest=input.approval.contentDigest=digest(input.content);
  const story:AuthoredStory={schemaVersion:'1.0.0',variants:{character:[turn],hybrid:[{...turn,speakerId:'quinn',text:'Review the report with the owner.'}]}};
  const result=await compileBobNarrative({...input,authoredStory:story});
  assert.equal(result.variants.character?.sections[0].title,turn.title);
  assert.equal(result.variants.character?.voice.narration,turn.text);
  assert.equal(result.variants.hybrid?.voice.narration,story.variants.hybrid[0].text);
  assert.deepEqual(result.variants.classic,input.content);
  const performance=result.performances.find(row=>row.variantId==='character')!;
  assert.equal(performance.pace,0.99);
  assert.deepEqual(performance.evidenceRefs,['evidence-1']);
  const changed=structuredClone(story);
  changed.variants.character[0].claimIds=['external-claim'];
  await assert.rejects(compileBobNarrative({...input,authoredStory:changed}),/authored_claim_outside_section/);
  changed.variants.character[0].claimIds=[];
  await assert.rejects(compileBobNarrative({...input,authoredStory:changed}),/authored_claim_coverage_incomplete/);
});

test('rejecting one scene leaves the other treatment independently producible', async () => {
  const input = fixture();
  const plan = await compileBobNarrative(input);
  const blocked = plan.scenes.find((scene) => scene.variantId === 'character')!;
  const generationSpec = structuredClone(plan.generationSpec);
  generationSpec.narrativeVariants.sceneApprovals = [{sceneId: blocked.sceneId, status: 'rejected', reviewer: 'editor'}];
  const reviewed = await compileBobNarrative({...input, generationSpec});
  assert.throws(() => assertNarrativeScenesAllowed(generationSpec.narrativeVariants, [blocked]), /narrative_scene_rejected/);
  const hybrid = reviewed.scenes.filter((scene) => scene.variantId === 'hybrid');
  assert.ok(hybrid.length > 0);
  assert.doesNotThrow(() => assertNarrativeScenesAllowed(generationSpec.narrativeVariants, hybrid));
});

function fixture(): BobCompileInput {
  const quote = 'The supplied evidence describes a bounded example for evaluation.';
  const domain = {
    schemaVersion: '1.0.0',
    domainId: 'bob-fixture',
    kind: 'topic',
    canonicalName: 'Original narrative fixture',
    asOf: '2026-11-19',
    windowStart: windowStart('2026-11-19'),
    timezone: 'UTC',
    state: 'ready',
    sources: [
      {
        schemaVersion: '1.0.0',
        sourceId: 'source-1',
        domainId: 'bob-fixture',
        canonicalUrl: 'https://example.com/evidence',
        publisher: 'Fixture',
        title: 'Evidence fixture',
        publicationDate: '2026-11-18',
        modifiedDate: null,
        retrievedAt: '2026-11-19T00:00:00Z',
        dateEvidence: 'Synthetic fixture',
        contentHash: sha256(quote),
        distribution: 'public'
      }
    ],
    evidence: [
      {
        evidenceId: 'evidence-1',
        sourceId: 'source-1',
        sourceDigest: sha256(quote),
        locator: 'paragraph 1',
        quote,
        quoteDigest: sha256(quote)
      }
    ],
    claims: [{ claimId: 'claim-1', wording: quote, evidenceIds: ['evidence-1'], disposition: 'supported' }],
    knownGaps: []
  };
  const content = {
    schemaVersion: '1.0.0',
    contentId: 'bob-fixture-content',
    domainDigest: digest(domain),
    title: 'A bounded evidence review',
    audience: 'Reviewers',
    decision: 'Evaluate the documented example before deciding the next step',
    language: 'en',
    distribution: 'external',
    summary: 'The supplied evidence frames an evaluation decision.',
    claims: [{ claimId: 'claim-1', text: quote, evidenceIds: ['evidence-1'] }],
    citations: [
      {
        evidenceId: 'evidence-1',
        sourceTitle: 'Evidence fixture',
        canonicalUrl: 'https://example.com/evidence',
        retrievedAt: '2026-11-19T00:00:00Z'
      }
    ],
    assets: [],
    sections: [0, 1, 2].map((i) => ({
      sectionId: `section-${i + 1}`,
      title: `Evidence ${i + 1}`,
      body: quote,
      claimIds: ['claim-1'],
      assetIds: [],
      speakerNotes: 'Read the documented evidence without adding capabilities.'
    })),
    voice: { style: 'clear', narration: quote, profileId: 'am_michael', speed: 1, externalTransfer: false }
  };
  return {
    content,
    domain,
    renderSpec: {
      schemaVersion: '1.0.0',
      renderId: 'bob-fixture-render',
      contentDigest: digest(content),
      formats: ['html', 'adaptiveDeck', 'pptx', 'docx', 'pdf', 'png', 'jpeg', 'remotion'],
      theme: { name: 'fixture', background: '#ffffff', foreground: '#111111', accent: '#0066aa', fontFamily: 'Arial' },
      viewport: { width: 1920, height: 1080 },
      video: { width: 1920, height: 1080, fps: 30, durationSeconds: 30, sampleRate: 48000 }
    },
    approval: {
      schemaVersion: '1.0.0',
      manifestId: 'bob-fixture-approval',
      domainDigest: digest(domain),
      contentDigest: digest(content),
      reviewedAt: '2026-11-19T00:00:00Z',
      selectedAssets: []
    },
    generationSpec: resolveGenerationSpec(undefined, { newProject: true })
  } as unknown as BobCompileInput;
}

test('legacy settings stay off, new projects default on, and disabled compilation leaves Classic exact with no placeholders', async () => {
  assert.equal(resolveGenerationSpec().narrativeVariants.enabled, false);
  assert.equal(resolveGenerationSpec(undefined, { newProject: true }).narrativeVariants.mode, 'all');
  assert.throws(() => resolveGenerationSpec({ narrativeVariants: { enabled: false, mode: 'all' } }), /mode_mismatch/);
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-bob-legacy-'));
  try {
    assert.equal((await readGenerationSpec(root)).narrativeVariants.enabled, false);
    const input = fixture();
    input.generationSpec = resolveGenerationSpec();
    const original = digest(input.content),
      compiled = await compileBobNarrative(input);
    assert.equal(digest(compiled.variants.classic), original);
    assert.equal(compiled.narrative, null);
    assert.deepEqual(await writeNarrativeSidecars(root, compiled), { files: {} });
    assert.equal(existsSync(path.join(root, 'narrative')), false);
    await writeGenerationSpec(root, resolveGenerationSpec(undefined, { newProject: true }));
    assert.equal((await readGenerationSpec(root)).narrativeVariants.enabled, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('original character and integrated hybrid branches retain evidence/confidentiality and deterministic frame arithmetic', async () => {
  const input = fixture(),
    before = digest(input),
    a = await compileBobNarrative(input),
    b = await compileBobNarrative(input);
  assert.equal(digest(input), before);
  assert.equal(digest(a), digest(b));
  assert.deepEqual(
    a.narrative!.claimRefs,
    input.content.claims.map((claim) => claim.claimId)
  );
  assert.deepEqual(
    a.narrative!.sourceRefs.map((source) => source.evidenceId),
    input.content.citations.map((citation) => citation.evidenceId)
  );
  for (const variant of ['classic', 'character', 'hybrid'] as const) {
    assert.deepEqual(a.variants[variant]!.claims, input.content.claims);
    assert.deepEqual(a.variants[variant]!.citations, input.content.citations);
    assert.equal(a.variants[variant]!.distribution, 'external');
    const scenes = a.scenes.filter((scene) => scene.variantId === variant);
    assert.equal(scenes[0].startFrame, 0);
    assert.equal(
      scenes.reduce((n, scene) => n + scene.durationFrames, 0),
      900
    );
    assert.ok(
      scenes.every((scene, i) => !i || scene.startFrame === scenes[i - 1].startFrame + scenes[i - 1].durationFrames)
    );
  }
  assert.deepEqual(
    a.narrative!.characters.map((character) => character.name),
    ['Narrator', 'Rae', 'Quinn']
  );
  assert.ok(
    a.scenes
      .filter((scene) => scene.variantId !== 'classic')
      .every((scene) => scene.demoClipRef === null && scene.shotType !== 'demo')
  );
  assert.match(a.narrative!.disclosures.join(' '), /not product UI/);
  assert.ok(a.scenes.some((scene) => scene.variantId === 'hybrid' && scene.shotType === 'hybrid'));
  assert.ok(a.variantPlans.every((plan) => plan.formatTargets.length === 8));
  assert.notEqual(a.variants.character!.voice.narration, a.variants.hybrid!.voice.narration);
  assert.notDeepEqual(
    a.scenes.filter((scene) => scene.variantId === 'character').map((scene) => scene.shotType),
    a.scenes.filter((scene) => scene.variantId === 'hybrid').map((scene) => scene.shotType)
  );
  assert.ok(
    a.performances.some(
      (performance) =>
        performance.variantId === 'character' &&
        performance.speakerId === 'rae' &&
        performance.text.includes('I want to understand')
    )
  );
  assert.ok(
    a.scenes
      .filter((scene) => scene.variantId === 'hybrid' && scene.shotType === 'evidence')
      .every((scene) => scene.characterStates.length === 0)
  );
  for (const claim of input.content.claims) {
    assert.ok(a.variants.character!.voice.narration.includes(claim.text));
    assert.ok(a.variants.hybrid!.voice.narration.includes(claim.text));
  }
  assert.ok(a.variantPlans.every((plan) => plan.inputDigests.approval === digest(input.approval)));
});

test('rejected or restricted assets, unsupported role voices, and unconsented external speech fail before production', async () => {
  const rejected: NarrativeAsset = {
    assetId: 'sample',
    kind: 'character',
    path: null,
    sha256: null,
    rights: 'original',
    sourceUri: null,
    approval: 'rejected',
    distribution: 'public'
  };
  await assert.rejects(compileBobNarrative({ ...fixture(), assets: [rejected] }), /rejected_narrative_asset/);
  await assert.rejects(
    compileBobNarrative({ ...fixture(), assets: [{ ...rejected, approval: 'review', distribution: 'internal' }] }),
    /distribution_violation/
  );
  await assert.rejects(
    compileBobNarrative({
      ...fixture(),
      assets: [
        { ...rejected, kind: 'logo', approval: 'review', rights: 'official', sourceUri: 'https://example.com/mark' }
      ]
    }),
    /unapproved_narrative_logo/
  );
  assert.throws(
    () =>
      validateSpeechPermissions(
        { provider: 'kokoro_onnx', roleVoices: [{ speakerId: 'rae', voiceProfileId: 'missing' }] },
        ORIGINAL_CHARACTER_CAST
      ),
    /unsupported_role_voice/
  );
  assert.throws(
    () => validateSpeechPermissions({ provider: 'azure-speech' }, ORIGINAL_CHARACTER_CAST),
    /explicit_text_only_consent/
  );
  assert.throws(
    () => validateBobContract('SpeechConfig', { provider: 'kokoro_onnx', apiKey: 'secret' }),
    /invalid_bob_contract/
  );
});

test('shirt-label and asset changes invalidate only dependent scenes and final plans', async () => {
  const input = fixture(),
    compiled = await compileBobNarrative(input),
    plan = compiled.variantPlans.find((plan) => plan.variantId === 'character')!;
  const affected = dependentSceneIds(plan, ['character-rae']);
  assert.deepEqual(
    affected,
    compiled.scenes
      .filter(
        (scene) =>
          scene.variantId === 'character' &&
          (scene.characterStates.some((state) => state.characterId === 'rae') ||
            compiled.performances.some(
              (performance) => performance.sceneId === scene.sceneId && performance.speakerId === 'rae'
            ))
      )
      .map((scene) => scene.sceneId)
  );
  const scene = compiled.scenes.find((scene) => scene.variantId === 'character' && scene.characterStates.length)!;
  const changed = structuredClone(scene);
  changed.characterStates[0].wardrobeLabel = 'Different original label';
  assert.notEqual(
    sceneCacheKey(scene, compiled.performances, [], input.renderSpec.theme),
    sceneCacheKey(changed, compiled.performances, [], input.renderSpec.theme)
  );
  const untouched = compiled.scenes.find((scene) => scene.variantId === 'classic')!;
  assert.equal(
    sceneCacheKey(untouched, compiled.performances, [], input.renderSpec.theme),
    sceneCacheKey(structuredClone(untouched), compiled.performances, [], input.renderSpec.theme)
  );
});

const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
test('supported storyboard and tone presets change derived direction while preserving facts and Classic', async () => {
  const input=fixture(),baseline=await compileBobNarrative(input);
  const changed=structuredClone(input);Object.assign(changed.generationSpec.narrativeVariants,{storyboardStyle:'evidence-board',tone:'warm',speech:{provider:'kokoro_onnx',roleVoices:[{speakerId:'rae',voiceProfileId:'af_sarah',pace:1.2,pitchSemitones:2}]}});
  const result=await compileBobNarrative(changed);
  assert.equal(digest(result.variants.classic),digest(baseline.variants.classic));
  assert.deepEqual(result.variants.character!.claims,input.content.claims);
  assert.notEqual(result.variants.character!.voice.narration,baseline.variants.character!.voice.narration);
  assert.ok(result.scenes.some(scene=>scene.variantId==='character'&&scene.shotType==='evidence'&&scene.characterStates.length===0));
  assert.ok(result.scenes.some(scene=>scene.variantId==='character'&&scene.characterStates.some(state=>state.expression==='pleased')));
  assert.ok(result.performances.filter(p=>p.variantId!=='classic').every(p=>p.emotionHint==='warm'));
  assert.ok(result.performances.some(p=>p.variantId==='character'&&p.speakerId==='rae'&&p.pitchSemitones===2&&p.pace===1.18));
  assert.throws(()=>resolveGenerationSpec({narrativeVariants:{tone:'unsupported' as never}}),/invalid_bob_contract/);
  const unsupported=structuredClone(input);unsupported.generationSpec.narrativeVariants.characterPackId='pretend-import';await assert.rejects(compileBobNarrative(unsupported),/unsupported_character_pack/);
});

test('custom design imports validate scope and type, then reject clearly instead of pretending to render them', async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-design-'));try{
    await mkdir(path.join(root,'assets'));const local=path.join(root,'assets/character.svg');await writeFile(local,'<svg xmlns="http://www.w3.org/2000/svg"/>');
    const asset:NarrativeAsset={assetId:'custom-character',kind:'character',path:'assets/character.svg',sha256:await sha256File(local),rights:'original',sourceUri:null,approval:'approved',distribution:'public'};
    const input=fixture();input.projectRoot=root;input.assets=[asset];input.cast=structuredClone(ORIGINAL_CHARACTER_CAST);input.cast.find(c=>c.characterId==='rae')!.designAssetId=asset.assetId;
    await assert.rejects(compileBobNarrative(input),/unsupported_character_design_import.*validated but not rendered/);
    await assert.rejects(compileBobNarrative({...input,assets:[{...asset,kind:'prop'}]}),/character_design_asset_scope_or_type_mismatch/);
    await assert.rejects(compileBobNarrative({...input,assets:[{...asset,path:'../outside.svg'}]}),/unsafe_narrative_asset_path/);
  }finally{await rm(root,{recursive:true,force:true});}
});

const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { windowsHide: true, encoding: 'utf8', timeout: 10000 }).status === 0;
test(
  'authentic demo source bytes/timestamps are verified and UI event order or invented callouts are rejected',
  { skip: !hasFfmpeg },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-bob-demo-'));
    try {
      await mkdir(path.join(root, 'assets/demo'), { recursive: true });
      const source = path.join(root, 'assets/demo/source.mkv');
      const make = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=blue:s=320x180:r=10:d=2',
          '-c:v',
          'ffv1',
          '-threads',
          '1',
          source
        ],
        { windowsHide: true, encoding: 'utf8', timeout: 30000 }
      );
      assert.equal(make.status, 0, make.stderr);
      const hash = await sha256File(source);
      const asset: NarrativeAsset = {
        assetId: 'demo-asset',
        kind: 'demo',
        path: 'assets/demo/source.mkv',
        sha256: hash,
        rights: 'original',
        sourceUri: 'original-recording',
        approval: 'review',
        distribution: 'public'
      };
      const clip: DemoClip = {
        clipId: 'demo-one',
        assetId: asset.assetId,
        sourcePath: asset.path!,
        sourceSha256: hash,
        sourceUri: 'original-recording',
        sourceFps: 10,
        sourceFrameCount: 20,
        inFrame: 0,
        outFrame: 10,
        playbackRate: 1,
        freezeHoldFrames: 3,
        cropKeyframes: [],
        callouts: [],
        evidenceRefs: ['evidence-1'],
        distribution: 'public',
        approval: 'review',
        authentic: true
      };
      const input = { ...fixture(), projectRoot: root, assets: [asset], demoClips: [clip] };
      const compiled = await compileBobNarrative(input);
      assert.equal(compiled.narrative!.demoTrack.length, 2);
      assert.equal(compiled.narrative!.demoTrack[0].sourceSha256, hash);
      assert.equal(compiled.narrative!.demoTrack[0].durationFrames, 33);
      assert.match(compiled.warnings.join(' '), /Evidence is ambiguous/);
      const placed = await compileBobNarrative({...input, demoClips: [{...clip, sectionId: 'section-1'}]});
      for (const branch of [placed.narrative!.beats, placed.narrative!.variantBeats!.hybrid]) {
        const demo = branch.findIndex(beat => beat.kind === 'demo');
        assert.ok(demo > 0);
        assert.equal(branch[demo - 1].sourceSectionId, 'section-1');
        assert.equal(branch[demo].sourceSectionId, 'section-1');
      }
      assert.deepEqual(placed.warnings, []);
      assert.deepEqual(placed.variants.classic, input.content);
      const uniqueSection = structuredClone(input);
      uniqueSection.content.sections = [uniqueSection.content.sections[0]];
      uniqueSection.renderSpec.contentDigest = uniqueSection.approval.contentDigest = digest(uniqueSection.content);
      const inferred = await compileBobNarrative(uniqueSection);
      assert.equal(inferred.narrative!.beats.find(beat => beat.kind === 'demo')!.sourceSectionId, 'section-1');
      assert.deepEqual(inferred.warnings, []);
      await assert.rejects(compileBobNarrative({...input, demoClips: [{...clip, sectionId: 'unknown'}]}),
        /demo_section_evidence_mismatch/);
      const conflict = await compileBobNarrative({...input, demoClips: [
        {...clip, sectionId: 'section-3', outFrame: 5},
        {...clip, clipId: 'demo-two', sectionId: 'section-1', inFrame: 5}
      ]});
      assert.match(conflict.warnings.join(' '), /section order conflicts with source chronology/);
      assert.deepEqual(conflict.narrative!.demoTrack.filter(row => row.variantId === 'character').map(row => row.inFrame), [0, 5]);
      const turn = {id: 'review', title: 'Review evidence', kind: 'evidence' as const, sectionId: 'section-2',
        speakerId: 'rae', text: input.content.claims[0].text, claimIds: ['claim-1'],
        disclosure: 'Original test footage.', demoClipId: clip.clipId};
      await assert.rejects(compileBobNarrative({...input, demoClips: [{...clip, sectionId: 'section-1'}],
        authoredStory: {schemaVersion: '1.0.0', variants: {character: [turn], hybrid: [turn]}}}),
      /authored_demo_section_evidence_mismatch/);
      await assert.rejects(
        compileBobNarrative({ ...input, demoClips: [{ ...clip, sourceSha256: sha256('wrong') }] }),
        /demo_asset_receipt_mismatch/
      );
      await assert.rejects(
        compileBobNarrative({
          ...input,
          demoClips: [
            { ...clip, inFrame: 10, outFrame: 20 },
            { ...clip, clipId: 'demo-two' }
          ]
        }),
        /cannot_be_reordered/
      );
      await assert.rejects(
        compileBobNarrative({
          ...input,
          demoClips: [
            { ...clip, callouts: [{ frame: 1, text: 'Invented 99 percent improvement', claimRefs: ['claim-1'] }] }
          ]
        }),
        /unsupported_demo_callout/
      );
      const files = await writeNarrativeSidecars(root, compiled);
      assert.equal(Object.keys(files.files).length, 4);
      assert.ok((await readFile(path.join(root, 'narrative/scene-ir.json'), 'utf8')).includes('source'));
      await writeFile(source, 'changed footage');
      await assert.rejects(compileBobNarrative(input), /file_hash_mismatch/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
