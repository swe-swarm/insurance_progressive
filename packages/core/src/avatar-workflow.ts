import { mkdir, readFile, realpath, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { digest, sha256File } from './canonical.ts';
import { validate } from './contracts.ts';
import type { RenderTheme } from './contracts.ts';
import { validateBobContract, validateSpeechPermissions } from './bob-narrative.ts';
import type { SceneIR, PerformanceIR, SpeechConfig, CharacterDefinition, NarrativeAsset } from './bob-narrative.ts';
import { buildAvatarKit, renderAvatarTimeline } from './avatar-production.ts';
import type { AvatarDemoAsset, AvatarEvidenceCard } from './avatar-production.ts';
import { scoreNarration, runMedia } from './narrative-speech.ts';
import { avatarVideoQcScenes, analyzeNarrativeVideo } from './narrative-video-qc.ts';
import {NARRATIVE_CAPTION_FONT_FILE,NARRATIVE_CAPTION_FONT_RECEIPT} from './narrative-caption-font.ts';

export interface AvatarJob {
  schemaVersion: '1.0.0';
  jobId: string;
  mode: 'character' | 'hybrid';
  distribution: 'internal' | 'external';
  scenes: SceneIR[];
  performances: PerformanceIR[];
  sources: {
    sourceId: string;
    path: string;
    sha256: string;
    authorization: 'original' | 'user-provided' | 'licensed';
    distribution: 'public' | 'customer' | 'internal';
    sourceUri?: string;
  }[];
  settings: {
    fps: number;
    width: number;
    height: number;
    characterPackId?: string;
    cast?: CharacterDefinition[];
    synthesizeSpeech?: boolean;
    speech?: SpeechConfig;
    pronunciations?: Record<string, string>;
  };
  theme?: RenderTheme;
  demoAssets?: AvatarDemoAsset[];
  evidenceCards?: AvatarEvidenceCard[];
  evidenceBindings?: { evidenceId: string; sourceId: string; claimId: string }[];
  music?: {assetId:string;gainDb?:number};
  assets?: NarrativeAsset[];
}
export async function produceAvatarProject(
  projectRoot: string,
  jobFile: string,
  options: { dryRun?: boolean; signal?: AbortSignal } = {}
) {
  const project = await realpath(projectRoot),
    absoluteJob = await inside(project, jobFile),
    bytes = await readFile(absoluteJob),
    job = JSON.parse(bytes.toString('utf8')) as AvatarJob;
  const schema = JSON.parse(readFileSync(new URL('../schemas/a2swe_avatar.schema.json', import.meta.url), 'utf8'));
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addSchema(schema);
  const check = ajv.getSchema(`${schema.$id}#/$defs/AvatarJob`);
  if (!check?.(job)) throw new Error(`avatar_job_invalid: ${ajv.errorsText(check?.errors)}`);
  const cancelled = () => {
    if (options.signal?.aborted) throw new Error('avatar_job_cancelled');
  };
  cancelled();
  const theme = validate(
    'RenderTheme',
    job.theme ?? JSON.parse(await readFile(path.join(project, 'canonical/render-theme.json'), 'utf8'))
  );
  if (
    !job.scenes.length ||
    job.scenes.some((s) => s.variantId !== job.mode) ||
    new Set(job.scenes.map((s) => s.sceneId)).size !== job.scenes.length
  )
    throw new Error('avatar_job_scene_variant_or_id');
  for (const scene of job.scenes) validateBobContract('SceneIR', scene);
  for (const performance of job.performances) {
    validateBobContract('PerformanceIR', performance);
    if (!job.scenes.some((s) => s.sceneId === performance.sceneId) || performance.variantId !== job.mode)
      throw new Error('avatar_job_performance_reference');
  }
  const receipts = [];
  for (const source of job.sources) {
    const file = await inside(project, source.path);
    if ((await sha256File(file)) !== source.sha256) throw new Error(`avatar_job_source_digest: ${source.sourceId}`);
    if (job.distribution === 'external' && source.distribution === 'internal')
      throw new Error('avatar_job_internal_source_for_external');
    receipts.push({ ...source, resolvedPath: file });
  }
  for (const binding of job.evidenceBindings ?? [])
    if (
      !job.sources.some((s) => s.sourceId === binding.sourceId) ||
      !job.evidenceCards?.some((c) => c.claimId === binding.claimId && c.evidenceIds?.includes(binding.evidenceId))
    )
      throw new Error('avatar_job_evidence_binding');
  const bound = new Set((job.evidenceBindings ?? []).map((b) => b.evidenceId));
  for (const reference of [
    ...job.scenes.flatMap((s) => s.evidenceRefs),
    ...job.performances.flatMap((p) => p.evidenceRefs)
  ])
    if (
      !bound.has(reference) &&
      !job.evidenceCards?.some(
        (c) => c.claimId === reference && (job.evidenceBindings ?? []).some((b) => b.claimId === reference)
      )
    )
      throw new Error(`avatar_job_unauthorized_evidence_reference: ${reference}`);
  for (const demo of job.demoAssets ?? []) {
    if (('approval' in demo && demo.approval === 'rejected') || ('status' in demo && demo.status === 'rejected'))
      throw new Error('avatar_job_rejected_demo');
    const file = await inside(project, demo.sourcePath),
      expected = 'sourceSha256' in demo ? demo.sourceSha256 : demo.sha256;
    if (!receipts.some((r) => r.resolvedPath === file && r.sha256 === expected))
      throw new Error('avatar_job_demo_not_authorized');
  }
  for (const asset of job.assets ?? []) {
    validateBobContract('NarrativeAsset', asset);
    if (asset.kind !== 'music') throw new Error('avatar_job_custom_design_import_not_supported');
    if (asset.path) {
      const file = await inside(project,asset.path);
      if (!asset.sha256 || await sha256File(file) !== asset.sha256) throw new Error('avatar_job_asset_digest');
    }
  }
  const musicAsset = job.music ? job.assets?.find(asset => asset.assetId === job.music!.assetId) : undefined;
  if (job.music) {
    if (!musicAsset || musicAsset.kind !== 'music' || musicAsset.approval !== 'approved' || !['original','licensed'].includes(musicAsset.rights) || !musicAsset.path || !musicAsset.sha256 || (musicAsset.rights === 'licensed' && !musicAsset.sourceUri)) throw new Error('avatar_job_music_requires_approved_original_or_licensed_asset');
    const file = await inside(project,musicAsset.path);
    if (!receipts.some(source => source.resolvedPath === file && source.sha256 === musicAsset.sha256)) throw new Error('avatar_job_music_not_authorized');
    if (job.distribution === 'external' && musicAsset.distribution === 'internal') throw new Error('avatar_job_music_distribution');
    if (job.settings.synthesizeSpeech === false) throw new Error('avatar_job_music_requires_narration');
  }
  for (const performance of job.performances)
    if (performance.phonemeTimingRef)
      performance.phonemeTimingRef = await inside(project, performance.phonemeTimingRef);
  const runtimeModules = ['avatar-workflow.ts','avatar-production.ts','narrative-speech.ts','narrative-audio-mix.ts','narrative-paths.ts','narrative-video-qc.ts','narrative-caption-font.ts',...(job.settings.characterPackId === 'claims-conversation-v1' ? ['avatar-claims-art.ts','narrative-performance.ts'] : []),...(job.settings.speech?.provider === 'azure-speech' ? ['azure-narrative-speech.ts'] : [])];
  const runtimeCode = await Promise.all(runtimeModules.map(async module => ({module:`packages/core/src/${module}`,sha256:await sha256File(fileURLToPath(new URL(module,import.meta.url)))})));
  runtimeCode.push({module:NARRATIVE_CAPTION_FONT_RECEIPT.path,sha256:NARRATIVE_CAPTION_FONT_RECEIPT.sha256});
  const plan = {
    schemaVersion: '1.0.0',
    workflow: 'a2swe-avatar',
    jobId: job.jobId,
    jobDigest: digest(job),
    mode: job.mode,
    sceneCount: job.scenes.length,
    sourceReceipts: receipts.map(({ resolvedPath, ...source }) => source),
    synthesizesSpeech: job.settings.synthesizeSpeech !== false,
    baselineDependency: false,
    runtimeCode,
    runtimeDigest:digest(runtimeCode),
    state: 'review'
  };
  if (options.dryRun) return { ...plan, dryRun: true };
  const runId = `${job.jobId}-${digest(job).slice(0, 12)}-${randomUUID().slice(0, 8)}`,
    outputDirectory = path.join(project, 'renders/avatar', runId);
  await mkdir(path.dirname(outputDirectory), { recursive: true });
  await mkdir(outputDirectory, { recursive: false });
  await writeFile(path.join(outputDirectory, 'avatar-job.json'), JSON.stringify(job, null, 2) + '\n');
  await mkdir(path.join(outputDirectory,'assets/fonts'),{recursive:true});
  await copyFile(NARRATIVE_CAPTION_FONT_FILE,path.join(outputDirectory,'assets/fonts/NotoSansSC.ttf'));
  await copyFile(path.join(path.dirname(NARRATIVE_CAPTION_FONT_FILE),'LICENSE.md'),path.join(outputDirectory,'assets/fonts/LICENSE.md'));
  const kit = await buildAvatarKit(path.join(outputDirectory, 'assets/characters'), theme, {
    packId: job.settings.characterPackId,
    cast: job.settings.cast
  });
  let scenes = job.scenes,
    performances = job.performances,
    audio: string | null = null;
  if (job.settings.synthesizeSpeech !== false) {
    const speech = job.settings.speech ?? { provider: 'kokoro_onnx' as const };
    const cast = job.settings.cast ?? [
      ...new Map(
        job.performances.map((p) => [
          p.speakerId,
          {
            characterId: p.speakerId,
            name: p.speakerId,
            role:
              p.speakerId === 'narrator'
                ? ('narrator' as const)
                : p.speakerId === 'rae'
                  ? ('lead' as const)
                  : ('guide' as const),
            voiceProfileId: p.voiceProfileId,
            wardrobeLabel: p.speakerId,
            designOrigin: 'original' as const,
            designAssetId: null
          }
        ])
      ).values()
    ];
    validateSpeechPermissions(speech, cast);
    cancelled();
    const soundtrack = await scoreNarration(project, outputDirectory, scenes, performances, job.settings.fps, speech, {
      narration: performances.map((p) => p.text).join('\n\n'),
      style: 'Authored Avatar performance',
      pronunciations: job.settings.pronunciations,
      externalTransfer: false
    }, {conversation:job.settings.characterPackId === 'claims-conversation-v1'});
    scenes = soundtrack.scenes;
    performances = soundtrack.performances;
    audio = soundtrack.audio;
  }
  let musicReceipt: unknown;
  if (job.music && musicAsset && audio) {
    const {mixNarrativeMusic} = await import('./narrative-audio-mix.ts');
    const mixed = path.join(outputDirectory,'audio/narration-with-music.wav');
    musicReceipt = await mixNarrativeMusic(audio,musicAsset,mixed,{projectRoot:project,gainDb:job.music.gainDb,distribution:job.distribution});
    audio = mixed;
  }
  cancelled();
  const picture = await renderAvatarTimeline({
    scenes,
    performances,
    kit,
    theme,
    outputDirectory: path.join(outputDirectory, 'picture'),
    cacheDirectory: path.join(project, '.a2swe/avatar-workflow-cache', job.jobId),
    fps: job.settings.fps,
    width: job.settings.width,
    height: job.settings.height,
    mode: job.mode,
    projectRoot: project,
    distribution: job.distribution,
    demoAssets: job.demoAssets,
    evidenceCards: job.evidenceCards,
    signal: options.signal
  });
  const videoPath = path.join(outputDirectory, 'avatar.mp4');
  if (audio)
    runMedia(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      picture.videoPath,
      '-i',
      audio,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-y',
      videoPath
    ]);
  else {
    const { copyFile } = await import('node:fs/promises');
    await copyFile(picture.videoPath, videoPath);
  }
  cancelled();
  const qcScenes = avatarVideoQcScenes(scenes, performances, job.settings.fps, project);
  for (const classification of qcScenes) {
    const scene = scenes.find(s => s.sceneId === classification.sceneId)!;
    const demo = job.demoAssets?.find(d => d.clipId === scene.demoClipRef);
    if (!demo) continue;
    const sourceFps = 'sourceFps' in demo ? demo.sourceFps : demo.fps;
    classification.kind = 'recorded';
    delete classification.holdReason;
    classification.source = {
      path: await inside(project, demo.sourcePath),
      sha256: 'sourceSha256' in demo ? demo.sourceSha256 : demo.sha256,
      inSeconds: demo.inFrame / sourceFps,
      outSeconds: demo.outFrame / sourceFps,
      playbackRate: demo.playbackRate ?? 1,
      cropKeyframes: demo.cropKeyframes,
      sourceFps
    };
  }
  const videoQc = await analyzeNarrativeVideo(videoPath, picture.captionPath, {
    scenes: qcScenes, performances, fps: job.settings.fps, layout: 'avatar'
  });
  await writeFile(path.join(outputDirectory, 'video-acceptance.json'), JSON.stringify(videoQc, null, 2) + '\n');
  if (!videoQc.passed) throw new Error(`avatar_video_acceptance_failed: ${videoQc.errors.join('; ')}`);
  const manifest = {
    ...plan,
    runId,
    outputDirectory,
    audio: audio ? path.relative(outputDirectory, audio).replaceAll('\\', '/') : null,
    video: 'avatar.mp4',
    videoSha256: await sha256File(videoPath),
    captionPath: path.relative(outputDirectory, picture.captionPath).replaceAll('\\', '/'),
    evidencePath: path.relative(outputDirectory, picture.evidencePath).replaceAll('\\', '/'),
    pictureManifest: path.relative(outputDirectory, picture.manifestPath).replaceAll('\\', '/'),
    cacheHits: picture.scenes.filter((s) => s.cacheHit).length,
    videoAcceptance: { path: 'video-acceptance.json', passed: true, sha256: await sha256File(path.join(outputDirectory, 'video-acceptance.json')) },
    captionFont: {...NARRATIVE_CAPTION_FONT_RECEIPT,deliveredPath:'assets/fonts/NotoSansSC.ttf',deliveredLicensePath:'assets/fonts/LICENSE.md'},
    ...(musicReceipt ? {musicReceipt} : {})
  };
  await writeFile(path.join(outputDirectory, 'avatar-release.json'), JSON.stringify(manifest, null, 2) + '\n');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Avatar review: ${escape(job.jobId)}</title><style>body{font:18px Arial;background:#071c33;color:#fff;max-width:1200px;margin:40px auto}video{width:100%}a{color:#8fd8f2}</style><h1>Avatar review · ${escape(job.jobId)}</h1><p>${escape(job.distribution.toUpperCase())} · Authored scenes · independent of Bob and Classic</p><video controls src="avatar.mp4"><track default kind="captions" src="picture/captions.vtt" srclang="en"></video><p><a href="avatar-release.json">Manifest</a> · <a href="picture/source-to-scene.json">Evidence mapping</a> · <a href="avatar-job.json">Editable job</a></p></html>`;
  await writeFile(path.join(outputDirectory, 'index.html'), html);
  return manifest;
}
async function inside(root: string, requested: string): Promise<string> {
  const actual = await realpath(path.resolve(root, requested)),
    relative = path.relative(root, actual);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new Error('avatar_job_path_outside_project');
  return actual;
}
function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
