import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { AVATAR_ADAPTER_VERSION, buildAvatarKit, renderAvatarScene } from './avatar-production.ts';
import {
  compileBobNarrative,
  assertNarrativeScenesAllowed,
  readGenerationSpec,
  resolveGenerationSpec,
  writeNarrativeSidecars
} from './bob-narrative.ts';
import type { NarrativeVariantId, NarrativeAsset } from './bob-narrative.ts';
import type { AuthoredStory } from './authored-story.ts';
import { containedNarrativePath } from './narrative-paths.ts';
import { validateBobContract } from './bob-narrative.ts';
import { digest, sha256File } from './canonical.ts';
import { validate, validateContentAgainstDomain } from './contracts.ts';
import { blankVariant } from './narrative-branch.ts';
import type { NarrativeInputs } from './narrative-branch.ts';
import {
  atomicJson,
  branchPrefix,
  jsonFile,
  optionalJson,
  readNarrativeReview,
  writeReviewBundle
} from './narrative-review.ts';
import type { NarrativeReview, VariantResult } from './narrative-review.ts';
import { createReleasePlan, verifyRelease, writeRelease } from './release.ts';
import { readExplicitProjectAudience } from './audience-perspective.ts';
import { assertSpokenTranscript } from './spoken-transcript.ts';
export {
  readNarrativeReview,
  decideNarrativeVariant,
  writeReviewBundle,
  verifyNarrativeVariants
} from './narrative-review.ts';

interface Options {
  variant?: NarrativeVariantId;
  mode?: 'classic' | 'all';
  dryRun?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: { runId: string; variant?: NarrativeVariantId; state: string }) => void;
}
async function loadInputs(project: string, mode?: Options['mode']): Promise<NarrativeInputs> {
  const dir = path.join(project, 'canonical');
  const [d, c, r, a, stored] = await Promise.all(
    ['domain-pack', 'content-ir', 'render-spec', 'approval-manifest']
      .map((key) => jsonFile(path.join(dir, key + '.json')))
      .concat(readGenerationSpec(project))
  );
  const { domain, content } = validateContentAgainstDomain(c, d);
  const renderSpec = validate('RenderSpec', r),
    approval = validate('ApprovalManifest', a);
  createReleasePlan(content, renderSpec, approval);
  const defaults = resolveGenerationSpec(stored as Awaited<ReturnType<typeof readGenerationSpec>>);
  const generationSpec = mode
    ? resolveGenerationSpec({ narrativeVariants: { ...defaults.narrativeVariants, enabled: mode === 'all', mode } })
    : defaults;
  const audiencePerspective = await readExplicitProjectAudience(project);
  return {
    domain,
    content,
    renderSpec,
    approval,
    generationSpec,
    ...(audiencePerspective ? { audiencePerspective } : {})
  };
}
async function authoredStoryPath(project: string) {
  return containedNarrativePath(project, path.join(project, 'narrative', 'authored-story.json'), 'authored_story_outside_project');
}
async function readStoryText(project: string) {
  const file = await authoredStoryPath(project);
  try {
    if ((await stat(file)).size > 512_000) throw new Error('authored_story_exceeds_512000_bytes');
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
async function compilation(project: string, inputs: NarrativeInputs, frozenAssets?: NarrativeAsset[], frozenStory?: string | null, preview = false) {
  const assets = frozenAssets ?? await optionalJson<NarrativeAsset[]>(path.join(project, 'narrative', 'assets.json'));
  const raw = inputs.generationSpec.narrativeVariants.enabled
    ? (frozenStory === undefined ? await readStoryText(project) : frozenStory) : null;
  const missingStory = raw === null && inputs.generationSpec.narrativeVariants.enabled;
  const instruction = 'authored_story_required: author narrative/authored-story.json before producing Character or Hybrid';
  if (missingStory && !preview) throw new Error(instruction);
  const authoredStory = raw === null ? undefined : validateBobContract<AuthoredStory>('AuthoredStory', JSON.parse(raw));
  const compiled = await compileBobNarrative({ ...inputs, assets, authoredStory, projectRoot: project });
  if (missingStory) compiled.warnings.push(instruction);
  return compiled;
}
export async function importAuthoredStory(project: string, value: unknown) {
  const raw = JSON.stringify(value);
  if (!raw || Buffer.byteLength(raw) > 512_000) throw new Error('authored_story_exceeds_512000_bytes');
  const story = validateBobContract('AuthoredStory', value) as AuthoredStory;
  const inputs = await loadInputs(project, 'all');
  await compilation(project, inputs, undefined, raw);
  await atomicJson(await authoredStoryPath(project), story);
  return { path: 'narrative/authored-story.json', digest: digest(story), characterTurns: story.variants.character.length, hybridTurns: story.variants.hybrid.length };
}
export async function planNarrative(project: string, options: Options = {}) {
  const inputs = await loadInputs(project, options.mode),
    compiled = await compilation(project, inputs, undefined, undefined, options.dryRun);
  if (!options.dryRun) await writeNarrativeSidecars(project, compiled);
  return compiled;
}
async function buildKitFromSnapshot(project: string, inputs: NarrativeInputs, compiled: Awaited<ReturnType<typeof compilation>>) {
  const settings = compiled.generationSpec.narrativeVariants;
  if (!settings.enabled) throw new Error('character_adapter_disabled');
  const pack = settings.characterPackId ?? 'a2swe-original-office-v1';
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(pack)) throw new Error('invalid_character_pack');
  return buildAvatarKit(
    path.join(
      project,
      'assets',
      'characters',
      pack,
      digest([inputs.renderSpec.theme, compiled.narrative?.characters]).slice(0, 12)
    ),
    inputs.renderSpec.theme,
    { packId: pack, cast: compiled.narrative?.characters }
  );
}
export async function buildNarrativeKit(project: string, options: Options = {}) {
  const inputs = await loadInputs(project, options.mode);
  return buildKitFromSnapshot(project, inputs, await compilation(project, inputs));
}
export async function renderNarrativeScene(project: string, sceneId: string, options: Options = {}) {
  const inputs = await loadInputs(project, options.mode);
  const compiled = await compilation(project, inputs, undefined, undefined, options.dryRun);
  const scene = compiled.scenes.find((s) => s.sceneId === sceneId);
  if (!scene || scene.variantId === 'classic') throw new Error('unknown_character_scene');
  assertNarrativeScenesAllowed(compiled.generationSpec.narrativeVariants, [scene]);
  if (options.dryRun) return { scene, performances: compiled.performances.filter((p) => p.sceneId === sceneId) };
  const kit = await buildKitFromSnapshot(project, inputs, compiled);
  return renderAvatarScene(
    scene,
    compiled.performances.filter((p) => p.sceneId === sceneId),
    kit,
    inputs.renderSpec.theme,
    {
      mode: scene.variantId,
      artDirection: inputs.renderSpec.video.artDirection,
      outputDirectory: path.join(project, 'renders', 'previews', sceneId),
      cacheDirectory: path.join(project, 'renders', 'shot-cache'),
      fps: inputs.renderSpec.video.fps,
      projectRoot: project,
      demoAssets: inputs.generationSpec.narrativeVariants.demoClips ?? [],
      distribution: inputs.content.distribution,
      evidenceCards: inputs.content.claims.map((c) => ({
        claimId: c.claimId,
        text: c.text,
        evidenceIds: c.evidenceIds,
        sourceTitle: inputs.content.citations.find((s) => s.evidenceId === c.evidenceIds[0])?.sourceTitle ?? ''
      }))
    }
  );
}
async function acquireLock(project: string) {
  const base = path.join(project, 'narrative');
  await mkdir(base, { recursive: true });
  const file = path.join(base, 'production.lock');
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = randomUUID();
    try {
      await writeFile(file, JSON.stringify({ pid: process.pid, token }), { flag: 'wx' });
      return async () => {
        if ((await optionalJson<{ token: string }>(file))?.token === token) await rm(file, { force: true });
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const owner = await optionalJson<{ pid: number }>(file);
      if (!owner) continue;
      try {
        process.kill(owner.pid, 0);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ESRCH') {
          await rename(file, file + '.abandoned-' + token);
          continue;
        }
      }
      throw new Error('narrative_production_already_active');
    }
  }
  throw new Error('narrative_lock_unavailable');
}
function dispatch(project: string, run: string, id: NarrativeVariantId, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./narrative-branch.ts', import.meta.url)), project, run, id],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        signal
      }
    );
    let diagnostic = '';
    child.stderr.on('data', (data) => {
      diagnostic = (diagnostic + data.toString()).slice(-6000);
    });
    child.once('error', reject);
    child.once('close', (code, sig) =>
      code === 0 ? resolve() : reject(new Error(diagnostic.trim() || 'narrative_worker_stopped: ' + (sig ?? code)))
    );
  });
}

export async function produceNarrativeVariants(root: string, options: Options = {}) {
  const project = path.resolve(root),
    inputs = await loadInputs(project, options.mode);
  const enabled = inputs.generationSpec.narrativeVariants.enabled;
  if (!enabled && options.variant && options.variant !== 'classic') throw new Error('character_adapter_disabled');
  const ids: NarrativeVariantId[] = enabled ? ['classic', 'character', 'hybrid'] : ['classic'];
  if (options.dryRun) {
    const scheduled = ids.filter((id) => !options.variant || options.variant === id);
    const seconds = inputs.generationSpec.narrativeVariants.durationTargetSeconds;
    const speech = inputs.generationSpec.narrativeVariants.speech;
    return {
      dryRun: true,
      scheduled,
      sourceDigest: digest(inputs.domain),
      formats: inputs.renderSpec.formats,
      primaryArtifactCount: scheduled.length * inputs.renderSpec.formats.length,
      fps: inputs.renderSpec.video.fps,
      requestedSecondsPerTreatment: seconds,
      estimatedFrames: Math.ceil(seconds * inputs.renderSpec.video.fps) * scheduled.length,
      speechProvider: speech?.provider ?? 'kokoro_onnx',
      speechBudgetUsd: speech?.azureConsent?.costBudgetUsd ?? 0
    };
  }
  if (!enabled) {
    // Old or explicitly Classic projects retain the standard release layout with no narrative sidecars.
    if (inputs.renderSpec.formats.includes('remotion')) assertSpokenTranscript(inputs.content.voice.narration);
    const dir = path.join(project, 'release');
    const p = await optionalJson<{ contentDigest: string }>(path.join(dir, 'parity-manifest.json'));
    if (!p)
      await writeRelease(
        dir,
        inputs.content,
        inputs.renderSpec,
        inputs.approval,
        inputs.domain,
        inputs.content.assets.length ? path.join(project, 'canonical', 'assets') : undefined,
        project
      );
    const verified = await verifyRelease(dir);
    const expected = createReleasePlan(inputs.content, inputs.renderSpec, inputs.approval);
    if (verified.releaseDigest !== expected.releaseDigest) throw new Error('classic_release_requires_current_revision');
    return { status: 'ready' as const, mode: 'classic', outputs: verified.outputs.length };
  }
  const unlock = await acquireLock(project);
  try {
    const assetPath = path.join(project, 'narrative', 'assets.json');
    let assets: NarrativeAsset[] = [];
    let assetIssue: string | undefined;
    try {
      const value = await optionalJson<unknown>(assetPath);
      if (value !== undefined && !Array.isArray(value)) throw new Error('Expected an array of narrative assets');
      assets = value ?? [];
    } catch (error) {
      assetIssue = `Invalid narrative asset manifest: ${(error as Error).message}`;
    }
    let storyText: string | null = null;
    let storyIssue: string | undefined;
    try { storyText = await readStoryText(project); }
    catch (error) { storyIssue = (error as Error).message; }
    const code = await Promise.all(
      [
        'avatar-production.ts',
        'avatar-claims-art.ts',
        ...(inputs.renderSpec.video.artDirection ? ['claims-studio.ts', 'remotion-root.template.txt'] : []),
        'narrative-performance.ts',
        'bob-narrative.ts',
        'authored-story.ts',
        'spoken-transcript.ts',
        'audience-perspective.ts',
        'narrative-branch.ts',
        'narrative-speech.ts',
        'narrative-audio-mix.ts',
        'narrative-video-qc.ts',
        'narrative-caption-font.ts',
        'narrative-paths.ts',
        '../../../template/public/fonts/NotoSansSC.ttf',
        'azure-narrative-speech.ts',
        'adapters.ts',
        'media-remotion.ts'
      ].map((file) => sha256File(fileURLToPath(new URL(file, import.meta.url))))
    );
    const runId = digest({ inputs, story: storyIssue ?? storyText, assets: assetIssue ? {issue: assetIssue, fileDigest: await sha256File(assetPath).catch(() => null)} : assets, code, version: AVATAR_ADAPTER_VERSION });
    const base = path.join(project, 'narrative', 'runs', runId),
      index = path.join(project, 'release', 'variant-parity.json');
    await atomicJson(path.join(base, 'inputs.json'), inputs);
    async function prepareDerivedInputs() {
      options.signal?.throwIfAborted();
      if (assetIssue) throw new Error(assetIssue);
      if (storyIssue) throw new Error(storyIssue);
      const compiled = await compilation(project, inputs, assets, storyText);
      if (storyText !== null) await atomicJson(path.join(base, 'authored-story.json'), JSON.parse(storyText));
      await writeNarrativeSidecars(project, compiled);
      await atomicJson(path.join(base, 'compilation.json'), compiled);
      await atomicJson(path.join(base, 'avatar-kit.json'), await buildKitFromSnapshot(project, inputs, compiled));
    }
    const previous = await optionalJson<NarrativeReview>(path.join(base, 'result.json'));
    const rows = ids.map((id) => previous?.variants.find((row) => row.id === id) ?? blankVariant(id, inputs));
    let writes = Promise.resolve();
    const save = () => {
      const snapshot: NarrativeReview = {
        schemaVersion: '1.0.0',
        runId,
        status: rows.every((row) => row.status === 'ready') ? 'ready' : 'partial',
        variants: structuredClone(rows),
        decisions: []
      };
      writes = writes.then(async () => {
        await atomicJson(path.join(base, 'result.json'), snapshot);
        await atomicJson(index, snapshot);
      });
      return writes;
    };
    await save();
    // The Classic worker only needs the frozen canonical inputs. It can run during character preparation.
    const preparation = options.variant === 'classic' ? undefined : prepareDerivedInputs().then(() => undefined, (error: Error) => error);
    await Promise.all(
      rows.map(async (row, i) => {
        if (options.variant && row.id !== options.variant) return;
        options.onProgress?.({ runId, variant: row.id, state: 'started' });
        try {
          options.signal?.throwIfAborted();
          if (row.id !== 'classic') {
            const error = await preparation;
            if (error) throw error;
          }
          await dispatch(project, runId, row.id, options.signal);
          rows[i] = await jsonFile<VariantResult>(path.join(project, branchPrefix(row.id, runId), 'manifest.json'));
        } catch (e) {
          rows[i] = { ...blankVariant(row.id, inputs), status: 'failed', issue: (e as Error).message };
        }
        options.onProgress?.({ runId, variant: row.id, state: rows[i].status });
        await save();
      })
    );
    await writes;
    await writeReviewBundle(project);
    return readNarrativeReview(project);
  } finally {
    await unlock();
  }
}
