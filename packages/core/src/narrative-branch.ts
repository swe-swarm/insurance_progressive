import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderFiles } from './adapters.ts';
import { AVATAR_ADAPTER_VERSION, renderAvatarTimeline } from './avatar-production.ts';
import type { AvatarKit } from './avatar-production.ts';
import type { GenerationSpec, NarrativeCompilation, NarrativeVariantId } from './bob-narrative.ts';
import { assertNarrativeScenesAllowed } from './bob-narrative.ts';
import { digest, sha256File } from './canonical.ts';
import { validateContentAgainstDomain } from './contracts.ts';
import type { ContentIR, RenderSpec, ApprovalManifest, DomainPack } from './contracts.ts';
import { probeMedia } from './media-analysis.ts';
import { branchPrefix, containedFile, jsonFile, optionalJson, primaryFormats, receipt } from './narrative-review.ts';
import type { VariantResult } from './narrative-review.ts';
import { runMedia, scoreNarration } from './narrative-speech.ts';
import { assertSpokenTranscript } from './spoken-transcript.ts';
import { verifyRelease, writeRelease } from './release.ts';
import { packageDetails } from './revisions.ts';
import type { ProjectAudienceSettings } from './audience-types.ts';
import {analyzeNarrativeVideo,avatarVideoQcScenes} from './narrative-video-qc.ts';
import type {VideoQcScene} from './narrative-video-qc.ts';

export interface NarrativeInputs {
  domain: DomainPack;
  content: ContentIR;
  renderSpec: RenderSpec;
  approval: ApprovalManifest;
  generationSpec: GenerationSpec;
  audiencePerspective?: ProjectAudienceSettings;
}
export function blankVariant(id: NarrativeVariantId, input: NarrativeInputs): VariantResult {
  return {
    id,
    status: 'pending',
    formats: {},
    claimIds: input.content.claims.map((c) => c.claimId).sort(),
    sourceIds: input.content.citations.map((c) => c.evidenceId).sort(),
    evidenceDigest: digest({
      domain: input.domain,
      content: input.content,
      distribution: input.content.distribution ?? null
    })
  };
}
async function audioQc(movie: string) {
  const info = probeMedia(movie);
  if (
    info.video?.codec !== 'h264' ||
    info.video.width !== 1920 ||
    info.video.height !== 1080 ||
    info.audio?.codec !== 'aac' ||
    info.audio.sampleRate !== 48000 ||
    info.audio.channels !== 2
  )
    throw new Error('narrative_codec_gate_failed');
  const stderr = runMedia(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    movie,
    '-vn',
    '-af',
    'loudnorm=I=-16:TP=-1:LRA=11:print_format=json',
    '-f',
    'null',
    '-'
  ]);
  const json = stderr.match(/\{\s*"input_i"[\s\S]+?\}/)?.[0];
  if (!json) throw new Error('narrative_audio_measurement_missing');
  const metrics = JSON.parse(json) as { input_i: string; input_tp: string };
  const lufs = Number(metrics.input_i),
    peak = Number(metrics.input_tp);
  if (!Number.isFinite(lufs) || !Number.isFinite(peak) || Math.abs(lufs + 16) > 4 || peak > -1)
    throw new Error('narrative_loudness_gate: ' + lufs + ' LUFS / ' + peak + ' dBTP');
  return { probe: info, integratedLufs: lufs, truePeakDbtp: peak };
}

export async function produceBranch(project: string, run: string, id: NarrativeVariantId) {
  if (!/^[a-f0-9]{64}$/.test(run) || !['classic', 'character', 'hybrid'].includes(id))
    throw new Error('invalid_narrative_branch');
  project = path.resolve(project);
  const snapshot = path.join(project, 'narrative', 'runs', run);
  const inputs = await jsonFile<NarrativeInputs>(path.join(snapshot, 'inputs.json'));
  if (id === 'classic' && inputs.renderSpec.formats.includes('remotion')) assertSpokenTranscript(inputs.content.voice.narration);
  const prefix = branchPrefix(id, run);
  const target = path.join(project, prefix),
    parent = path.dirname(target);
  const cached = await optionalJson<VariantResult>(path.join(target, 'manifest.json'));
  if (cached) {
    for (const f of [...Object.values(cached.formats), ...(cached.attachments ?? [])]) {
      const file = await containedFile(project, f.path);
      if ((await sha256File(file)) !== f.sha256) throw new Error('narrative_cached_file_changed: ' + f.path);
    }
    return cached;
  }
  await mkdir(parent, { recursive: true });
  const stage = path.join(parent, '.build-' + randomUUID());
  await mkdir(stage);
  const renderDir = path.join(project, 'renders', id, run.slice(0, 16));
  await mkdir(renderDir, { recursive: true });
  const row = blankVariant(id, inputs);
  const started = performance.now(),
    cpu = process.cpuUsage();
  const extra: string[] = [];
  async function put(kind: string, source: string, name = path.basename(source)) {
    const relative = kind + '/' + name;
    await mkdir(path.join(stage, kind), { recursive: true });
    await copyFile(source, path.join(stage, relative));
    return relative;
  }
  const localFormats: Record<string, string> = {};
  try {
    let captions: string | undefined, contact: string | undefined;
    let motionScenes:VideoQcScene[]=[],captionPerformances: import('./bob-narrative.ts').PerformanceIR[]|undefined;
    if (id === 'classic') {
      let base = path.join(project, 'release');
      const plan = await optionalJson<{ contentDigest: string; renderSpecDigest: string; approvalDigest: string }>(
        path.join(base, 'release-plan.json')
      );
      const matching =
        plan?.contentDigest === digest(inputs.content) &&
        plan.renderSpecDigest === digest(inputs.renderSpec) &&
        plan.approvalDigest === digest(inputs.approval);
      if (!matching) {
        base = path.join(renderDir, 'package');
        if (!(await optionalJson(path.join(base, 'parity-manifest.json')))) {
          await writeRelease(
            base,
            inputs.content,
            inputs.renderSpec,
            inputs.approval,
            inputs.domain,
            inputs.content.assets.length ? path.join(project, 'canonical', 'assets') : undefined,
            project
          );
        }
      }
      const manifest = await verifyRelease(base);
      for (const f of manifest.outputs) {
        if (f.format === 'remotion' && f.path !== 'outputs/remotion/dist/render.mp4') continue;
        const key = f.format === 'remotion' ? 'mp4' : f.format;
        localFormats[key] = await put(key, path.join(base, f.path));
      }
      const details = await packageDetails(base);
      row.scenes = details.scenes?.map((s) => ({
        sceneId: s.id,
        startSeconds: s.startSeconds,
        endSeconds: s.endSeconds
      }));
      motionScenes=(row.scenes??[]).map(s=>({...s,kind:'evidence',holdReason:'Classic authored presentation slide; static evidence holds are intentional'}));
      if (details.captions) {
        captions = 'captions.vtt';
        await writeFile(path.join(stage, captions), details.captions);
      }
      // An actual decoded Classic frame is a review thumbnail even when none of the sections has a diagram.
      contact = 'thumbnail.png';
      runMedia(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-loglevel',
        'error',
        '-y',
        '-i',
        path.join(stage, localFormats.mp4),
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        path.join(stage, contact)
      ]);
    } else {
      const compiled = await jsonFile<NarrativeCompilation>(path.join(snapshot, 'compilation.json')),
        content = compiled.variants[id];
      if (!content) throw new Error('narrative_adapter_disabled: ' + id);
      validateContentAgainstDomain(content, inputs.domain);
      if (
        digest([content.claims, content.citations, content.distribution ?? null]) !==
        digest([inputs.content.claims, inputs.content.citations, inputs.content.distribution ?? null])
      )
        throw new Error('narrative_claim_or_classification_drift');
      const kit = await jsonFile<AvatarKit>(path.join(snapshot, 'avatar-kit.json'));
      const settings = compiled.generationSpec.narrativeVariants;
      const selected = compiled.scenes.filter((s) => s.variantId === id);
      assertNarrativeScenesAllowed(settings, selected);
      const fps = inputs.renderSpec.video.fps;
      const timed = await scoreNarration(
        project,
        renderDir,
        selected,
        compiled.performances.filter((p) => p.variantId === id),
        fps,
        compiled.speech,
        content.voice,
        {conversation:settings.characterPackId === 'claims-conversation-v1',
          ...(settings.music ? {music:compiled.assets.find(asset=>asset.assetId===settings.music!.assetId),gainDb:settings.music.gainDb,distribution:content.distribution??'internal'} : {})}
      );
      motionScenes=avatarVideoQcScenes(timed.scenes,timed.performances,fps,project,settings.demoClips??[]);
      captionPerformances=timed.performances;
      const picture = await renderAvatarTimeline({
        artDirection: inputs.renderSpec.video.artDirection,
        scenes: timed.scenes,
        performances: timed.performances,
        kit,
        theme: inputs.renderSpec.theme,
        mode: id,
        outputDirectory: path.join(renderDir, 'picture'),
        cacheDirectory: path.join(project, 'renders', 'shot-cache'),
        fps,
        width: 1920,
        height: 1080,
        projectRoot: project,
        distribution: content.distribution,
        demoAssets: settings.demoClips ?? [],
        evidenceCards: inputs.content.claims.map((c) => ({
          claimId: c.claimId,
          text: c.text,
          evidenceIds: c.evidenceIds,
          sourceTitle: inputs.content.citations.find((s) => s.evidenceId === c.evidenceIds[0])?.sourceTitle ?? ''
        }))
      });
      const visuals = await Promise.all(
        content.sections.map(async (section, index) => {
          const shot = picture.scenes.find((s) => s.sceneId === section.sectionId) ?? picture.scenes[index];
          if (!shot) throw new Error('narrative_storyboard_section_unmapped: ' + section.sectionId);
          return {
            sectionId: section.sectionId,
            bytes: await readFile(shot.posterPath),
            alt: 'Storyboard — ' + section.title
          };
        })
      );
      const embeds = await Promise.all(
        content.assets.map(async (a) => {
          const file = await containedFile(project, 'canonical/assets/' + a.assetId + '/asset.png');
          if ((await sha256File(file)) !== a.digest) throw new Error('narrative_asset_changed: ' + a.assetId);
          return { assetId: a.assetId, bytes: await readFile(file), mediaType: 'image/png' as const };
        })
      );
      const spec = {
        ...inputs.renderSpec,
        contentDigest: digest(content),
        formats: inputs.renderSpec.formats.filter((f) => f !== 'remotion')
      };
      for (const f of renderFiles(content, spec, {
        strictAssetEmbeds: true,
        assetEmbeds: embeds,
        visualImages: visuals,
        narrativeAppendix:{
          treatment:id==='character'?'Character Story':'Hybrid',movieHref:`../mp4/${id}.mp4`,disclosures:compiled.narrative?.disclosures,
          scenes:timed.scenes.map((scene,index)=>{
            const demo=settings.demoClips?.find(clip=>clip.clipId===scene.demoClipRef);
            return {sectionId:content.sections[index]?.sectionId??scene.sceneId,sceneId:scene.sceneId,shotType:scene.shotType,startSeconds:scene.startFrame/fps,endSeconds:(scene.startFrame+scene.durationFrames)/fps,
              speakerIds:[...new Set(timed.performances.filter(p=>p.sceneId===scene.sceneId).map(p=>p.speakerId))],evidenceIds:scene.evidenceRefs,disclosure:scene.disclosure,
              ...(demo?{sourceReference:`${demo.sourceUri}; SHA256 ${demo.sourceSha256}; native frames ${demo.inFrame}–${demo.outFrame}; playback ${demo.playbackRate}x`}:{})};
          })
        }
      })) {
        const name = f.format + '/' + path.basename(f.path);
        await mkdir(path.join(stage, f.format), { recursive: true });
        await writeFile(path.join(stage, name), f.bytes);
        localFormats[f.format] = name;
      }
      await mkdir(path.join(stage, 'mp4'));
      localFormats.mp4 = 'mp4/' + id + '.mp4';
      runMedia(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        picture.videoPath,
        '-i',
        timed.audio,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-map_metadata',
        '-1',
        '-movflags',
        '+faststart',
        path.join(stage, localFormats.mp4)
      ]);
      captions = await put('review', picture.captionPath);
      contact = await put('review', picture.scenes[0].contactSheetPath);
      extra.push(
        await put('review', picture.evidencePath),
        await put('review', picture.manifestPath),
        await put('review', path.join(renderDir, 'audio', 'performance-receipt.json'))
      );
      await writeFile(path.join(stage, 'review', 'content-ir.json'), JSON.stringify(content, null, 2));
      extra.push('review/content-ir.json');
      row.scenes = timed.scenes.map((s) => ({
        sceneId: s.sceneId,
        startSeconds: s.startFrame / fps,
        endSeconds: (s.startFrame + s.durationFrames) / fps
      }));
      row.disclosures = compiled.narrative?.disclosures;
    }
    if (primaryFormats.some((f) => !localFormats[f])) throw new Error('narrative_format_matrix_incomplete');
    if (!captions)
      throw new Error('narrative_caption_gate_failed');
    const qc = await audioQc(path.join(stage, localFormats.mp4));
    const pictureQc=await analyzeNarrativeVideo(path.join(stage,localFormats.mp4),path.join(stage,captions),{scenes:motionScenes,performances:captionPerformances,fps:inputs.renderSpec.video.fps,layout:id==='classic'?'classic':'avatar',fontFamily:inputs.renderSpec.theme.fontFamily});
    if(!pictureQc.passed)throw new Error('narrative_video_acceptance_failed: '+pictureQc.errors.join('; '));
    await writeFile(path.join(stage,'video-qc.json'),JSON.stringify(pictureQc,null,2)+'\n');extra.push('video-qc.json');
    const end = row.scenes?.at(-1)?.endSeconds;
    if (!end || Math.abs(qc.probe.durationSeconds - end) > 0.15) throw new Error('narrative_av_timing_mismatch');
    await writeFile(
      path.join(stage, 'qc.json'),
      JSON.stringify(
        {
          adapter: id === 'classic' ? 'remotion' : AVATAR_ADAPTER_VERSION,
          ...qc,
          pictureAcceptance:{passed:pictureQc.passed,report:'video-qc.json',captionCueCount:pictureQc.captions.cueCount,decodedFrames:pictureQc.video.decodedFrames},
          sceneCount: row.scenes?.length,
          captionFile: captions,
          formatCount: 8
        },
        null,
        2
      )
    );
    row.captions = prefix + captions;
    if (contact) row.contactSheet = prefix + contact;
    const seal = async (relative: string) => ({
      ...(await receipt(stage, path.join(stage, relative))),
      path: prefix + relative
    });
    row.attachments = await Promise.all([captions, ...(contact ? [contact] : []), 'qc.json', ...extra].map(seal));
    row.formats = Object.fromEntries(
      await Promise.all(Object.entries(localFormats).map(async ([format, name]) => [format, await seal(name)]))
    );
    row.evidenceDigest = digest({ evidence: row.evidenceDigest, formats: row.formats, attachments: row.attachments });
    row.status = 'ready';
    const measured = process.cpuUsage(cpu);
    await writeFile(
      path.join(renderDir, 'last-attempt.json'),
      JSON.stringify(
        {
          variant: id,
          runId: run,
          elapsedMs: Math.round(performance.now() - started),
          nodeCpuMicroseconds: measured,
          childProcessCpuMeasured: false,
          nodeVersion: process.version,
          totalPrimaryBytes: Object.values(row.formats).reduce((n, f) => n + f.bytes, 0)
        },
        null,
        2
      )
    );
    await writeFile(path.join(stage, 'manifest.json'), JSON.stringify(row, null, 2) + '\n');
    await rename(stage, target);
    return row;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [project, run, id] = process.argv.slice(2);
  produceBranch(project, run, id as NarrativeVariantId)
    .then(() => (process.exitCode = 0))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
