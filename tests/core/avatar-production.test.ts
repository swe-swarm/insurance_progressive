import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import {
  avatarCaptionChunks,
  avatarCaptionCues,
  avatarTextLayout,
  avatarMeasuredPages,
  avatarExpressionForState,
  buildAvatarKit,
  renderAvatarScene,
  renderAvatarTimeline,
  validateAvatarDocument
} from '../../packages/core/src/avatar-production.ts';
import { produceAvatarProject } from '../../packages/core/src/avatar-workflow.ts';
import type { AvatarJob } from '../../packages/core/src/avatar-workflow.ts';
import { sha256File } from '../../packages/core/src/canonical.ts';
import type { SceneIR, PerformanceIR } from '../../packages/core/src/bob-narrative.ts';
import type { RenderTheme } from '../../packages/core/src/contracts.ts';
import { measureNarrativeCaptionLine } from '../../packages/core/src/narrative-caption-font.ts';
import {validateNarrativeCaptions} from '../../packages/core/src/narrative-video-qc.ts';
const theme: RenderTheme = {
  name: 'avatar-test',
  background: '#F4F9FC',
  foreground: '#183A50',
  accent: '#0077B3',
  fontFamily: 'Arial',
  radius: 16
};
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const mediaAvailable = spawnSync(ffmpeg, ['-version'], { windowsHide: true, encoding: 'utf8' }).status === 0;
const scene = (id = 'character-test', variantId: 'character' | 'hybrid' = 'character'): SceneIR => ({
  schemaVersion: '1.0.0',
  variantId,
  sceneId: id,
  beatId: 'beat-test',
  startFrame: 0,
  durationFrames: 6,
  shotType: variantId,
  characterStates: [
    { characterId: 'rae', pose: 'think', expression: 'curious', wardrobeLabel: 'TEAM' },
    { characterId: 'quinn', pose: 'present', expression: 'pleased', wardrobeLabel: 'GUIDE' }
  ],
  props: [],
  backgroundRef: 'briefing-room',
  demoClipRef: null,
  evidenceRefs: ['claim-one'],
  overlayRefs: [],
  transition: 'cut',
  label: 'Prepare a request. Review the evidence. Keep a receipt.',
  disclosure: 'Illustrated scenario — not product UI'
});
const performance = (s: SceneIR): PerformanceIR => ({
  schemaVersion: '1.0.0',
  variantId: s.variantId,
  utteranceId: `${s.sceneId}-utterance`,
  sceneId: s.sceneId,
  speakerId: 'rae',
  voiceProfileId: 'af_sarah',
  text: 'We can prepare the request and review the evidence together.',
  startFrame: s.startFrame,
  durationFrames: s.durationFrames,
  phonemeTimingRef: null,
  emotionHint: 'curious',
  pace: 1,
  pitchSemitones: 0,
  gestureCues: [{ frame: 3, gesture: 'point' }],
  evidenceRefs: ['claim-one']
});

test('shared captions balance long utterances without one-word orphans and preserve complete frame coverage', () => {
  for (const count of [13, 25, 37, 49]) {
    const chunks = avatarCaptionChunks(Array.from({ length: count }, (_, index) => `word${index}`).join(' '));
    assert.ok(chunks.every(chunk => chunk.split(' ').length >= 2 && chunk.split(' ').length <= 12));
    assert.equal(chunks.join(' ').split(' ').length, count);
  }
  const text = 'This is the complete longer sentence with thirteen words including the final to.';
  const chunks = avatarCaptionChunks(text);
  assert.notEqual(chunks.at(-1), 'to.');
  const cues = avatarCaptionCues({ text, startFrame: 90, durationFrames: 300 });
  assert.equal(cues[0].startFrame, 90);
  assert.equal(cues.at(-1)!.endFrame, 390);
  assert.deepEqual(cues.map(cue => cue.text), chunks);
  for (let i = 1; i < cues.length; i++) assert.equal(cues[i].startFrame, cues[i - 1].endFrame);
  assert.deepEqual(avatarCaptionChunks('Yes.'), ['Yes.']);
  const wide=avatarCaptionChunks(Array(12).fill('WWWWWWWWWWWWWWWW').join(' '));
  assert.ok(wide.length>1);
  assert.ok(wide.every(chunk=>chunk.split(' ').length>=2&&chunk.split(' ').length<=12));
  assert.ok(wide.every(chunk=>avatarMeasuredPages(chunk,1690,32,2).length===1));
  assert.throws(()=>avatarCaptionChunks('W'.repeat(200)),/avatar_caption_unbreakable_width/);
});

test('speaking emotion direction maps to a supported face expression', () => {
  assert.equal(avatarExpressionForState('concerned', 'curious'), 'curious');
  assert.equal(avatarExpressionForState('neutral', 'warm'), 'pleased');
  assert.equal(avatarExpressionForState('pleased', 'dry'), 'neutral');
  assert.equal(avatarExpressionForState('concerned', undefined), 'concerned');
});

test('actual Progressive eight-claim opener and long sourced claim retain bounded full text and timed pages', {skip:!mediaAvailable}, async()=>{
 const fixture=JSON.parse(await readFile(new URL('../fixtures/avatar-progressive-evidence.json',import.meta.url),'utf8'));
 const root=await mkdtemp(path.join(os.tmpdir(),'a2swe-avatar-long-evidence-'));
 try {
  const kit=await buildAvatarKit(path.join(root,'kit'),theme);
  const opener={...fixture.opener,durationFrames:14};
  const options={outputDirectory:path.join(root,'opener'),cacheDirectory:path.join(root,'cache'),fps:1,width:640,height:360,mode:'hybrid' as const,ffmpegPath:ffmpeg,evidenceCards:fixture.cards};
  const rendered=await renderAvatarScene(opener,[],kit,theme,options);
  const receipt=JSON.parse(await readFile(path.join(path.dirname(rendered.metadataPath),'text-layout.json'),'utf8'));
  assert.equal(receipt.evidence.kind,'source-index');assert.equal(receipt.evidence.cards.length,8);
  assert.equal(receipt.evidence.pages[0].startFrame,0);assert.equal(receipt.evidence.pages.at(-1).endFrame,14);
  for(const card of fixture.cards){
   const single={...opener,sceneId:card.claimId,shotType:'evidence' as const,characterStates:[],evidenceRefs:card.evidenceIds,durationFrames:20};
   const layout=avatarTextLayout(single,options);
   assert.equal(layout.evidence.cards.length,1);
   assert.equal(layout.evidence.kind,'exact-claim-pages');
   assert.equal(layout.evidence.pages.map(page=>'claimLines' in page?page.claimLines.join(' '):'').join(' '),card.text);
   for(const page of layout.evidence.pages)if('claimLines' in page)assert.ok(page.claimLines.every(line=>measureNarrativeCaptionLine(line,32)<=1660));
   if(card.claimId==='claim-controls') {
    const actual=await renderAvatarScene(single,[],kit,theme,{...options,outputDirectory:path.join(root,'controls')});
    const poster=await readFile(path.join(path.dirname(actual.metadataPath),'poster.svg'),'utf8');
    assert.ok(poster.includes(card.text));assert.ok(poster.includes(card.sourceTitle));
   }
  }
 } finally {await rm(root,{recursive:true,force:true});}
});

test('Character evidence-board renders mapped full-width cards without actors or placeholder UI', {skip: !mediaAvailable}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-avatar-board-'));
  try {
    const kit = await buildAvatarKit(path.join(root, 'kit'), theme);
    const board = scene('character-board'); board.shotType = 'evidence'; board.characterStates = [];
    const result = await renderAvatarScene(board, [performance(board)], kit, theme, {outputDirectory:path.join(root,'out'),cacheDirectory:path.join(root,'cache'),fps:3,width:640,height:360,mode:'character',ffmpegPath:ffmpeg,evidenceCards:[{claimId:'claim-one',text:'The approved evidence stays attached to the decision.',sourceTitle:'Original fixture'}]});
    const poster = await readFile(path.join(root,'out/poster.svg'),'utf8');
    assert.match(poster,/The approved evidence stays attached/);
    assert.match(poster,/width="1765"/);
    assert.doesNotMatch(poster,/ILLUSTRATED WORKFLOW/);
    assert.doesNotMatch(poster,/Platform guide/);
  } finally {await rm(root,{recursive:true,force:true});}
});

test('original kit contains editable rig, consistent cast, poses, expressions, mouths, profiles and explicit asset license', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-avatar-kit-'));
  try {
    const kit = await buildAvatarKit(path.join(root, 'kit'), theme);
    validateAvatarDocument('AvatarKit', kit);
    assert.deepEqual(
      kit.characters.map((c) => c.id),
      ['rae', 'quinn']
    );
    assert.equal(kit.license, 'CC0-1.0');
    for (const character of kit.characters)
      for (const name of ['definition.json', 'front.svg', 'side.svg', 'poses.svg', 'expressions.svg', 'mouths.svg'])
        assert.ok(kit.files.some((f) => f.path === `characters/${character.id}/${name}`));
    assert.notEqual(
      await readFile(path.join(kit.directory, 'characters/rae/front.svg'), 'utf8'),
      await readFile(path.join(kit.directory, 'characters/rae/side.svg'), 'utf8')
    );
    const repeat = await buildAvatarKit(path.join(root, 'repeat'), theme);
    assert.equal(repeat.inventoryDigest, kit.inventoryDigest);
    const rig = JSON.parse(await readFile(path.join(kit.directory, 'rig.json'), 'utf8'));
    assert.equal(rig.constraints.noLimbStretch, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test(
  'actual lossless shot rendering caches verified bytes and invalidates only a changed scene',
  { skip: !mediaAvailable },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-avatar-render-'));
    try {
      const kit = await buildAvatarKit(path.join(root, 'kit'), theme),
        s = scene(),
        p = performance(s);
      const options = {
        outputDirectory: path.join(root, 'out'),
        cacheDirectory: path.join(root, 'cache'),
        fps: 3,
        width: 640,
        height: 360,
        mode: 'character' as const,
        ffmpegPath: ffmpeg
      };
      const first = await renderAvatarScene(s, [p], kit, theme, options);
      assert.equal(first.cacheHit, false);
      const second = await renderAvatarScene(s, [p], kit, theme, {
        ...options,
        outputDirectory: path.join(root, 'repeat')
      });
      assert.equal(second.cacheHit, true);
      assert.equal(first.sha256, second.sha256);
      const retimed = { ...s, startFrame: 90 };
      const shifted = await renderAvatarScene(retimed, [{ ...p, startFrame: 90 }], kit, theme, {
        ...options,
        outputDirectory: path.join(root, 'retimed')
      });
      assert.equal(shifted.cacheHit, true);
      assert.equal(shifted.dependencyDigest, first.dependencyDigest);
      assert.equal(shifted.startFrame, 90);
      const independent = scene('character-independent');
      const originalIndependent = await renderAvatarScene(independent, [performance(independent)], kit, theme, {
        ...options,
        outputDirectory: path.join(root, 'independent')
      });
      const changed = structuredClone(s);
      changed.characterStates[0].wardrobeLabel = 'OPS';
      const revised = await renderAvatarScene(changed, [p], kit, theme, {
        ...options,
        outputDirectory: path.join(root, 'changed')
      });
      assert.notEqual(revised.dependencyDigest, first.dependencyDigest);
      const untouched = await renderAvatarScene(independent, [performance(independent)], kit, theme, {
        ...options,
        outputDirectory: path.join(root, 'untouched')
      });
      assert.equal(untouched.cacheHit, true);
      assert.equal(untouched.sha256, originalIndependent.sha256);
      const frames = JSON.parse(await readFile(path.join(root, 'out/frame-hashes.json'), 'utf8'));
      assert.equal(frames.frameCount, 6);
      assert.notEqual(frames.hashes[0], frames.hashes[5]);
      assert.match(await readFile(path.join(root, 'out/poster.svg'), 'utf8'), /Illustrated scenario/);
      await writeFile(path.join(root, 'out/scene.mkv'), 'tamper');
      await assert.rejects(renderAvatarScene(s, [p], kit, theme, options), /avatar_output_exists/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

test(
  'authentic EDL uses source frame order, normalized pan, playback, explicit freeze and grounded callouts',
  { skip: !mediaAvailable },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-avatar-edl-'));
    try {
      const source = path.join(root, 'original-test-footage.mp4');
      const generated = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=size=160x90:rate=3:duration=2',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-y',
          source
        ],
        { encoding: 'utf8', windowsHide: true }
      );
      assert.equal(generated.status, 0, generated.stderr);
      const kit = await buildAvatarKit(path.join(root, 'kit'), theme, {
        cast: [
          { characterId: 'rae', name: 'Alex', role: 'lead', wardrobeLabel: 'OPERATIONS' },
          { characterId: 'quinn', name: 'Morgan', role: 'guide', wardrobeLabel: 'PLATFORM' }
        ]
      });
      assert.equal(kit.characters[0].name, 'Alex');
      assert.equal(kit.characters[1].wardrobeLabel, 'PLATFORM');
      const s = scene('hybrid-edl', 'hybrid');
      s.demoClipRef = 'test-pattern';
      const demo = {
        clipId: 'test-pattern',
        sourcePath: source,
        sha256: await sha256File(source),
        sourceUri: 'test-fixture:original-pattern',
        sourceKind: 'test-footage' as const,
        inFrame: 0,
        outFrame: 6,
        fps: 3,
        playbackRate: 2,
        freezeHoldFrames: 3,
        cropKeyframes: [
          { frame: 0, x: 0, y: 0, width: 0.5, height: 1 },
          { frame: 5, x: 0.5, y: 0, width: 0.5, height: 1 }
        ],
        callouts: [{ frame: 2, text: 'Review the evidence', claimRefs: ['claim-one'] }]
      };
      const options = {
        outputDirectory: path.join(root, 'out'),
        cacheDirectory: path.join(root, 'cache'),
        fps: 3,
        width: 640,
        height: 360,
        mode: 'hybrid' as const,
        ffmpegPath: ffmpeg,
        demoAssets: [demo],
        evidenceCards: [
          { claimId: 'claim-one', text: 'Review the evidence with the owner.', sourceTitle: 'Original test fixture' }
        ],
        distribution: 'internal' as const
      };
      const result = await renderAvatarScene(s, [performance(s)], kit, theme, options);
      const metadata = JSON.parse(await readFile(result.metadataPath, 'utf8'));
      assert.deepEqual(
        metadata.demo.frameMapping.map((f: { sourceFrame: number }) => f.sourceFrame),
        [0, 2, 4, 5, 5, 5]
      );
      assert.equal(metadata.demo.frameMapping[3].freeze, true);
      assert.equal(metadata.demo.frameMapping[5].extraHoldBeyondEDL, false);
      assert.equal(metadata.demo.frameMapping[2].crop.x, 0.4);
      assert.equal(metadata.demo.frameMapping[1].callout, 'Review the evidence');
      const poster = await readFile(path.join(root, 'out/poster.svg'), 'utf8');
      assert.match(poster, /Test footage/);
      assert.match(poster, /INTERNAL/);
      assert.match(poster, /Alex/);
      assert.match(poster, /Morgan/);
      const rawDemo={assetId:'test-pattern-asset',clipId:demo.clipId,sourcePath:demo.sourcePath,sourceSha256:demo.sha256,sourceUri:demo.sourceUri,sourceFps:demo.fps,sourceFrameCount:6,inFrame:demo.inFrame,outFrame:demo.outFrame,playbackRate:demo.playbackRate,freezeHoldFrames:demo.freezeHoldFrames,cropKeyframes:demo.cropKeyframes,callouts:demo.callouts,evidenceRefs:['claim-one'],distribution:'public' as const,approval:'approved' as const,authentic:true as const,sourceKind:'test-footage' as const};
      const raw=await renderAvatarScene(s,[performance(s)],kit,theme,{...options,outputDirectory:path.join(root,'raw'),demoAssets:[rawDemo]});
      assert.match(await readFile(path.join(path.dirname(raw.metadataPath),'poster.svg'),'utf8'),/Test footage/);
      assert.match(JSON.parse(await readFile(raw.metadataPath,'utf8')).disclosure,/Test footage/);
      await assert.rejects(
        renderAvatarScene(s, [performance(s)], kit, theme, {
          ...options,
          outputDirectory: path.join(root, 'untrusted'),
          demoAssets: [{ ...demo, callouts: [{ frame: 2, text: 'Unverified savings', claimRefs: ['claim-one'] }] }]
        }),
        /avatar_callout_evidence_missing/
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

test(
  'standalone AvatarJob validates sources and produces reviewable output without Bob or Classic',
  { skip: !mediaAvailable },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-avatar-job-'));
    try {
      await writeFile(path.join(root, 'source.txt'), 'Review the evidence with the owner.');
      const s = scene('character-standalone');
      s.evidenceRefs = ['ev-one'];
      const p = performance(s);
      p.evidenceRefs = ['ev-one'];
      const job: AvatarJob = {
        schemaVersion: '1.0.0',
        jobId: 'independent',
        mode: 'character',
        distribution: 'internal',
        theme,
        scenes: [s],
        performances: [p],
        sources: [
          {
            sourceId: 'source-one',
            path: 'source.txt',
            sha256: await sha256File(path.join(root, 'source.txt')),
            authorization: 'original',
            distribution: 'public'
          }
        ],
        settings: { fps: 3, width: 640, height: 360, synthesizeSpeech: false },
        evidenceCards: [
          {
            claimId: 'claim-one',
            text: 'Review the evidence with the owner.',
            sourceTitle: 'Original fixture',
            evidenceIds: ['ev-one']
          }
        ],
        evidenceBindings: [{ evidenceId: 'ev-one', sourceId: 'source-one', claimId: 'claim-one' }]
      };
      await writeFile(path.join(root, 'job.json'), JSON.stringify(job));
      const plan = await produceAvatarProject(root, 'job.json', { dryRun: true });
      assert.equal(plan.baselineDependency, false);
      assert.ok('dryRun' in plan && plan.dryRun === true);
      const result = await produceAvatarProject(root, path.join(root, 'job.json'));
      assert.ok('video' in result);
      assert.ok((await readFile(path.join(result.outputDirectory!, 'avatar.mp4'))).length > 1000);
      assert.equal(result.state, 'review');
      assert.ok('videoAcceptance' in result && result.videoAcceptance.passed);
      const acceptance = JSON.parse(await readFile(path.join(result.outputDirectory!, 'video-acceptance.json'), 'utf8'));
      assert.equal(acceptance.passed, true);
      assert.equal(acceptance.captions.passed, true);
      await writeFile(path.join(root, 'source.txt'), 'tampered');
      await assert.rejects(produceAvatarProject(root, 'job.json', { dryRun: true }), /avatar_job_source_digest/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

test(
  'hybrid footage differs, exports real timed H264 and VTT, and refuses fabricated or rejected demonstrations',
  { skip: !mediaAvailable },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-avatar-hybrid-'));
    try {
      const kit = await buildAvatarKit(path.join(root, 'kit'), theme),
        s = scene('hybrid-test', 'hybrid');
      const options = {
        outputDirectory: path.join(root, 'out'),
        cacheDirectory: path.join(root, 'cache'),
        fps: 3,
        width: 640,
        height: 360,
        mode: 'hybrid' as const,
        ffmpegPath: ffmpeg
      };
      const result = await renderAvatarTimeline({
        ...options,
        scenes: [s],
        performances: [performance(s)],
        kit,
        theme
      });
      assert.ok((await readFile(result.videoPath)).length > 1000);
      const captions=validateNarrativeCaptions(await readFile(result.captionPath,'utf8'),2,{layout:'avatar',performances:[performance(s)],fps:3});
      assert.equal(captions.passed,true,captions.errors.join(';'));
      assert.equal(captions.cues[0].startSeconds,0);
      assert.equal(captions.cues.at(-1)!.endSeconds,2);
      const map = JSON.parse(await readFile(result.evidencePath, 'utf8'));
      assert.deepEqual(map.scenes[0].evidenceRefs, ['claim-one']);
      const character = scene('character-compare');
      const characterRender = await renderAvatarScene(character, [performance(character)], kit, theme, {
        ...options,
        outputDirectory: path.join(root, 'character'),
        mode: 'character'
      });
      assert.notDeepEqual(await readFile(characterRender.posterPath), await readFile(result.scenes[0].posterPath));
      await assert.rejects(
        renderAvatarScene(s, [performance(s)], kit, theme, { ...options, assetStatuses: { [kit.packId]: 'rejected' } }),
        /avatar_rejected_asset/
      );
      const missing = { ...s, demoClipRef: 'fake-demo' };
      await assert.rejects(
        renderAvatarScene(missing, [performance(s)], kit, theme, {
          ...options,
          outputDirectory: path.join(root, 'missing')
        }),
        /avatar_demo_missing/
      );
      await assert.rejects(
        renderAvatarScene({ ...s, durationFrames: 0 }, [performance(s)], kit, theme, options),
        /avatar_invalid_frame_timing/
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
