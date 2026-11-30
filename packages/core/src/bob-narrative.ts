import { readFileSync, existsSync } from 'node:fs';
import { readFile, writeFile, mkdir, rename, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { digest, sha256, sha256File, safeRelativePath } from './canonical.ts';
import { validate, validateContentAgainstDomain } from './contracts.ts';
import type { ContentIR, RenderSpec, ApprovalManifest, DomainPack } from './contracts.ts';
import { voiceProfiles } from './media-remotion.ts';
import { probeMedia } from './media-analysis.ts';
import type { ProjectAudienceSettings } from './audience-types.ts';
import { audiencePerspectiveLens, resolveAudienceSettings } from './audience-perspective.ts';
import { bindAuthoredTurns } from './authored-story.ts';
import type { AuthoredStory, AuthoredTurn } from './authored-story.ts';

export type NarrativeVariantId = 'classic' | 'character' | 'hybrid';
export interface CharacterDefinition {
  characterId: string;
  name: string;
  role: 'narrator' | 'lead' | 'guide';
  voiceProfileId: string;
  wardrobeLabel: string;
  designOrigin: 'original' | 'licensed';
  designAssetId: string | null;
}
export interface NarrativeAsset {
  assetId: string;
  kind: 'character' | 'prop' | 'background' | 'demo' | 'logo' | 'music';
  path: string | null;
  sha256: string | null;
  rights: 'original' | 'licensed' | 'official';
  sourceUri: string | null;
  approval: 'review' | 'approved' | 'rejected';
  distribution: 'public' | 'customer' | 'internal';
}
export interface SpeechConfig {
  provider: 'kokoro_onnx' | 'kokoro' | 'azure-speech';
  roleVoices?: { speakerId: string; voiceProfileId?: string; azureVoiceId?: string; pace?:number; pitchSemitones?:number }[];
  azureConsent?: { approved: true; textOnly: true; approvedBy: string; approvedAt: string; costBudgetUsd: number };
  credentialRef?: string | null;
  costRecordingRequired?: true;
  voiceClone?: false;
  region?: string;
  costPerMillionCharactersUsd?: number;
}
export interface CropKeyframe {
  frame: number;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface DemoCallout {
  frame: number;
  text: string;
  claimRefs: string[];
}
export interface DemoClip {
  clipId: string;
  sectionId?: string;
  assetId: string;
  sourcePath: string;
  sourceSha256: string;
  sourceUri: string;
  sourceFps: number;
  sourceFrameCount: number;
  inFrame: number;
  outFrame: number;
  playbackRate: number;
  freezeHoldFrames: number;
  cropKeyframes: CropKeyframe[];
  callouts: DemoCallout[];
  evidenceRefs: string[];
  distribution: 'public' | 'customer' | 'internal';
  approval: 'review' | 'approved' | 'rejected';
  authentic: true;
  sourceKind?: 'recorded-demo' | 'test-footage';
}
export interface NarrativeVariantSettings {
  enabled: boolean;
  mode: 'all' | 'classic';
  stylePreset: 'deadpan-corporate';
  reviewRequired: boolean;
  demoPolicy: 'authentic-only';
  durationTargetSeconds: number;
  characterPackId: string | null;
  tone?: 'deadpan-corporate'|'dry'|'warm'|'curious'|'neutral';
  cast?: CharacterDefinition[];
  storyboardStyle?: 'cutout-office' | 'evidence-board';
  speech?: SpeechConfig;
  music?: {assetId:string;gainDb?:number};
  demoClips?: DemoClip[];
  sceneApprovals?: { sceneId: string; status: 'review' | 'approved' | 'rejected'; reviewer?: string }[];
}
export interface GenerationSpec {
  schemaVersion: '1.0.0';
  narrativeVariants: NarrativeVariantSettings;
}
export interface NarrativeBeat {
  beatId: string;
  kind: 'setup' | 'friction' | 'intervention' | 'evidence' | 'outcome' | 'demo';
  text: string;
  speakerId: string;
  claimRefs: string[];
  evidenceRefs: string[];
  characterIds: string[];
  sourceSectionId: string | null;
  disclosure: string | null;
}
export interface CharacterState {
  characterId: string;
  pose: 'neutral' | 'present' | 'think' | 'point' | 'listen';
  expression: 'neutral' | 'curious' | 'concerned' | 'pleased';
  wardrobeLabel: string;
}
export interface SceneIR {
  schemaVersion: '1.0.0';
  variantId: NarrativeVariantId;
  sceneId: string;
  beatId: string;
  startFrame: number;
  durationFrames: number;
  shotType: 'character' | 'demo' | 'evidence' | 'hybrid';
  characterStates: CharacterState[];
  props: string[];
  backgroundRef: string;
  demoClipRef: string | null;
  evidenceRefs: string[];
  overlayRefs: string[];
  transition: 'cut' | 'fade';
  label: string;
  disclosure: string | null;
}
export interface PerformanceIR {
  schemaVersion: '1.0.0';
  variantId: NarrativeVariantId;
  utteranceId: string;
  sceneId: string;
  speakerId: string;
  voiceProfileId: string;
  text: string;
  startFrame: number;
  durationFrames: number;
  phonemeTimingRef: string | null;
  emotionHint: 'neutral' | 'curious' | 'dry' | 'warm';
  pace: number;
  pitchSemitones: number;
  gestureCues: { frame: number; gesture: 'present' | 'point' | 'nod' | 'rest' }[];
  evidenceRefs: string[];
}
export interface DemoTrackEntry {
  variantId: NarrativeVariantId;
  sceneId: string;
  clipId: string;
  sourcePath: string;
  sourceSha256: string;
  sourceUri: string;
  sourceFps: number;
  inFrame: number;
  outFrame: number;
  playbackRate: number;
  freezeHoldFrames: number;
  outputStartFrame: number;
  durationFrames: number;
  cropKeyframes: CropKeyframe[];
  callouts: DemoCallout[];
  evidenceRefs: string[];
}
export interface NarrativeIR {
  schemaVersion: '1.0.0';
  contentDigest: string;
  evidenceSnapshotDigest: string;
  audience: string;
  storyArc: { setup: string; friction: string; intervention: string; outcome: string };
  claimRefs: string[];
  characters: CharacterDefinition[];
  beats: NarrativeBeat[];
  variantBeats?: { character: NarrativeBeat[]; hybrid: NarrativeBeat[] };
  tone: string;
  sourceRefs: { evidenceId: string; sourceTitle: string; url: string; retrievedAt: string }[];
  demoTrack: DemoTrackEntry[];
  disclosures: string[];
  assetRefs: string[];
}
export interface PlanDependency {
  id: string;
  dependsOn: string[];
  digest: string;
}
export interface VariantPlan {
  schemaVersion: '1.0.0';
  variantId: NarrativeVariantId;
  inputDigests: {
    content: string;
    renderSpec: string;
    approval: string;
    generationSpec: string;
    narrative: string | null;
  };
  sceneOrder: string[];
  formatTargets: RenderSpec['formats'];
  adapterVersion: string;
  dependencyGraph: PlanDependency[];
  status: 'planned' | 'review';
}
export interface NarrativeCompilation {
  generationSpec: GenerationSpec;
  narrative: NarrativeIR | null;
  scenes: SceneIR[];
  performances: PerformanceIR[];
  variantPlans: VariantPlan[];
  variants: { classic: ContentIR; character?: ContentIR; hybrid?: ContentIR };
  assets: NarrativeAsset[];
  speech: SpeechConfig;
  warnings: string[];
}
export interface BobCompileInput {
  authoredStory?: AuthoredStory;
  content: ContentIR;
  renderSpec: RenderSpec;
  approval: ApprovalManifest;
  generationSpec: GenerationSpec;
  domain?: DomainPack;
  cast?: CharacterDefinition[];
  assets?: NarrativeAsset[];
  demoClips?: DemoClip[];
  speech?: SpeechConfig;
  projectRoot?: string;
  audiencePerspective?: ProjectAudienceSettings;
}

const schema = JSON.parse(readFileSync(new URL('../schemas/a2swe_bob.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: true });
ajv.addSchema(schema);
export function validateBobContract<T>(name: string, value: T): T {
  const checker = ajv.getSchema(`${schema.$id}#/$defs/${name}`);
  if (!checker || !checker(value)) throw new Error(`invalid_bob_contract: ${name}: ${ajv.errorsText(checker?.errors)}`);
  return value;
}
const unique = (values: string[]) => [...new Set(values)].sort();
const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 85) || 'item';
const countWords = (value: string) => (value.match(/\S+/g) ?? []).length;
const clone = <T>(value: T): T => structuredClone(value);
export const ORIGINAL_CHARACTER_CAST: CharacterDefinition[] = [
  {
    characterId: 'narrator',
    name: 'Narrator',
    role: 'narrator',
    voiceProfileId: 'af_heart',
    wardrobeLabel: 'Narrator',
    designOrigin: 'original',
    designAssetId: null
  },
  {
    characterId: 'rae',
    name: 'Rae',
    role: 'lead',
    voiceProfileId: 'af_sarah',
    wardrobeLabel: 'Team',
    designOrigin: 'original',
    designAssetId: null
  },
  {
    characterId: 'quinn',
    name: 'Quinn',
    role: 'guide',
    voiceProfileId: 'am_eric',
    wardrobeLabel: 'Guide',
    designOrigin: 'original',
    designAssetId: null
  }
];

export function resolveGenerationSpec(
  input?: { schemaVersion?: '1.0.0'; narrativeVariants?: Partial<NarrativeVariantSettings> },
  options: { newProject?: boolean; durationTargetSeconds?: number } = {}
): GenerationSpec {
  if (input?.schemaVersion !== undefined && input.schemaVersion !== '1.0.0')
    throw new Error('unsupported_generation_spec_version');
  const supplied = input?.narrativeVariants;
  if (supplied !== undefined) validateBobContract('NarrativeVariantInput', supplied);
  const mode =
    supplied?.mode ??
    (supplied?.enabled === undefined ? (options.newProject ? 'all' : 'classic') : supplied.enabled ? 'all' : 'classic');
  const enabled = supplied?.enabled ?? mode === 'all';
  if (enabled !== (mode === 'all')) throw new Error('narrative_variants_enabled_mode_mismatch');
  const settings: NarrativeVariantSettings = {
    enabled,
    mode,
    stylePreset: 'deadpan-corporate',
    reviewRequired: true,
    demoPolicy: 'authentic-only',
    durationTargetSeconds: options.durationTargetSeconds ?? 30,
    characterPackId: 'a2swe-original-office-v1',
    ...clone(supplied ?? {})
  };
  return validateBobContract('GenerationSpec', { schemaVersion: '1.0.0', narrativeVariants: settings });
}
export async function readGenerationSpec(
  projectDirectory: string,
  options: { newProject?: boolean; durationTargetSeconds?: number } = {}
): Promise<GenerationSpec> {
  const file = path.join(path.resolve(projectDirectory), 'canonical/generation-spec.json');
  if (!existsSync(file)) return resolveGenerationSpec(undefined, options);
  return resolveGenerationSpec(JSON.parse(await readFile(file, 'utf8')), options);
}
async function atomicJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
  await rename(temporary, file);
  return { file, sha256: await sha256File(file) };
}
export async function writeGenerationSpec(projectDirectory: string, spec: GenerationSpec) {
  validateBobContract('GenerationSpec', spec);
  return atomicJson(path.join(path.resolve(projectDirectory), 'canonical/generation-spec.json'), spec);
}

export function validateSpeechPermissions(speech: SpeechConfig, cast: CharacterDefinition[]) {
  validateBobContract('SpeechConfig', speech);
  const roles = new Set(cast.map((character) => character.characterId));
  const profiles = new Set(voiceProfiles().profiles.map((profile) => profile.id));
  const seen = new Set<string>();
  for (const voice of speech.roleVoices ?? []) {
    if (!roles.has(voice.speakerId) || seen.has(voice.speakerId))
      throw new Error(`invalid_role_voice: ${voice.speakerId}`);
    seen.add(voice.speakerId);
    if (speech.provider === 'azure-speech') {
      if (!voice.azureVoiceId || !/^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9:-]+Neural$/.test(voice.azureVoiceId))
        throw new Error('azure_stock_voice_required');
    } else if (!voice.voiceProfileId || !profiles.has(voice.voiceProfileId) || voice.azureVoiceId)
      throw new Error('unsupported_role_voice_profile');
  }
  if (speech.provider === 'azure-speech') {
    const consent = speech.azureConsent;
    if (
      !consent?.approved ||
      consent.textOnly !== true ||
      !consent.approvedBy.trim() ||
      !Number.isFinite(Date.parse(consent.approvedAt)) ||
      speech.costRecordingRequired !== true ||
      speech.voiceClone !== false ||
      !speech.credentialRef ||
      !speech.region ||
      !Number.isFinite(speech.costPerMillionCharactersUsd) ||
      speech.costPerMillionCharactersUsd! <= 0
    )
      throw new Error('azure_speech_requires_explicit_text_only_consent_secret_reference_and_cost_recording');
    if (cast.some((character) => !(speech.roleVoices ?? []).some((role) => role.speakerId === character.characterId)))
      throw new Error('azure_role_voice_mapping_incomplete');
  }
  return speech;
}
export function validateNarrativeAssets(assets: NarrativeAsset[], approval: ApprovalManifest, content: ContentIR) {
  const ids = new Set<string>();
  for (const asset of assets) {
    validateBobContract('NarrativeAsset', asset);
    if (ids.has(asset.assetId)) throw new Error(`duplicate_narrative_asset: ${asset.assetId}`);
    ids.add(asset.assetId);
    if (
      asset.approval === 'rejected' ||
      approval.selectedAssets.some((record) => record.assetId === asset.assetId && record.status === 'rejected')
    )
      throw new Error(`rejected_narrative_asset: ${asset.assetId}`);
    if (content.distribution === 'external' && asset.distribution === 'internal')
      throw new Error(`narrative_asset_distribution_violation: ${asset.assetId}`);
    if (asset.rights !== 'original' && !asset.sourceUri)
      throw new Error(`narrative_asset_rights_evidence_missing: ${asset.assetId}`);
    if (asset.kind === 'logo' && (asset.rights !== 'official' || asset.approval !== 'approved'))
      throw new Error(`unapproved_narrative_logo: ${asset.assetId}`);
    if (asset.path !== null && !safeRelativePath(asset.path))
      throw new Error(`unsafe_narrative_asset_path: ${asset.assetId}`);
  }
  // Tightening applies only to the new branches; Classic compilation exits before this check.
  if (
    approval.selectedAssets.some(
      (record) => record.status === 'rejected' && content.assets.some((asset) => asset.assetId === record.assetId)
    )
  )
    throw new Error('rejected_canonical_asset_blocks_narrative_branches');
  return assets;
}
export async function verifyNarrativeAssetFiles(assets: NarrativeAsset[], projectRoot?: string) {
  for (const asset of assets.filter((asset) => asset.path !== null)) {
    if (!projectRoot || !asset.sha256) throw new Error(`narrative_asset_file_receipt_missing: ${asset.assetId}`);
    const root = await realpath(projectRoot),
      file = await realpath(path.join(root, asset.path!)),
      relative = path.relative(root, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('narrative_asset_file_outside_project');
    if ((await sha256File(file)) !== asset.sha256)
      throw new Error(`narrative_asset_file_hash_mismatch: ${asset.assetId}`);
  }
  return assets;
}
export async function verifyDemoClips(
  clips: DemoClip[],
  content: ContentIR,
  assets: NarrativeAsset[],
  projectRoot?: string
) {
  const seen = new Set<string>(),
    lastFrames = new Map<string, number>();
  const evidence = new Set(content.citations.map((citation) => citation.evidenceId)),
    claims = new Set(content.claims.map((claim) => claim.claimId));
  for (const clip of clips) {
    validateBobContract('DemoClip', clip);
    if (seen.has(clip.clipId)) throw new Error('duplicate_demo_clip');
    seen.add(clip.clipId);
    if (clip.approval === 'rejected') throw new Error(`rejected_demo_clip: ${clip.clipId}`);
    if (content.distribution === 'external' && clip.distribution === 'internal')
      throw new Error('demo_distribution_violation');
    if (clip.inFrame >= clip.outFrame || clip.outFrame > clip.sourceFrameCount)
      throw new Error('invalid_demo_source_frame_range');
    if (clip.inFrame < (lastFrames.get(clip.sourceSha256) ?? 0)) throw new Error('demo_ui_events_cannot_be_reordered');
    lastFrames.set(clip.sourceSha256, clip.outFrame);
    if (!clip.evidenceRefs.length || clip.evidenceRefs.some((id) => !evidence.has(id)))
      throw new Error('unsupported_demo_evidence');
    if (clip.sectionId) {
      const section = content.sections.find(section => section.sectionId === clip.sectionId);
      const sectionEvidence = content.claims.filter(claim => section?.claimIds.includes(claim.claimId))
        .flatMap(claim => claim.evidenceIds);
      if (!section || !clip.evidenceRefs.some(id => sectionEvidence.includes(id)) ||
        clip.callouts.some(callout => callout.claimRefs.some(id => !section.claimIds.includes(id))))
        throw new Error(`demo_section_evidence_mismatch: ${clip.clipId}`);
    }
    if (
      clip.callouts.some(
        (callout) =>
          callout.frame < clip.inFrame ||
          callout.frame >= clip.outFrame ||
          !callout.claimRefs.length ||
          callout.claimRefs.some((id) => !claims.has(id)) ||
          !content.claims.some(
            (claim) =>
              callout.claimRefs.includes(claim.claimId) &&
              claim.evidenceIds.every((id) => clip.evidenceRefs.includes(id)) &&
              claim.text
                .toLowerCase()
                .replace(/\s+/g, ' ')
                .includes(callout.text.toLowerCase().replace(/\s+/g, ' ').trim())
          )
      )
    )
      throw new Error('unsupported_demo_callout_or_timestamp');
    if (
      clip.cropKeyframes.some(
        (crop) =>
          crop.frame < clip.inFrame ||
          crop.frame >= clip.outFrame ||
          crop.x + crop.width > 1.000001 ||
          crop.y + crop.height > 1.000001
      )
    )
      throw new Error('invalid_demo_crop');
    const asset = assets.find((asset) => asset.assetId === clip.assetId);
    if (
      !asset ||
      asset.kind !== 'demo' ||
      asset.sha256 !== clip.sourceSha256 ||
      asset.path !== clip.sourcePath ||
      asset.approval === 'rejected'
    )
      throw new Error('demo_asset_receipt_mismatch');
    if (!projectRoot || !safeRelativePath(clip.sourcePath))
      throw new Error('authentic_demo_requires_local_source_root');
    const root = await realpath(projectRoot),
      source = await realpath(path.join(root, clip.sourcePath));
    const relative = path.relative(root, source);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('demo_source_outside_project');
    if ((await sha256File(source)) !== clip.sourceSha256) throw new Error('demo_source_hash_mismatch');
    const probe = probeMedia(source);
    if (
      !probe.video ||
      Math.abs(probe.video.fps - clip.sourceFps) > 0.02 ||
      Math.abs((probe.video.frames ?? Math.round(probe.durationSeconds * clip.sourceFps)) - clip.sourceFrameCount) > 2
    )
      throw new Error('demo_source_timing_mismatch');
  }
  return clips;
}

export function sceneCacheKey(
  scene: SceneIR,
  performances: PerformanceIR[],
  assets: NarrativeAsset[],
  theme: RenderSpec['theme'],
  rigVersion = 'a2swe-original-cutout-1'
) {
  const relevantCharacters = new Set(scene.characterStates.map((state) => state.characterId));
  return digest({
    scene,
    performances: performances.filter((item) => item.sceneId === scene.sceneId),
    assets: assets.filter(
      (asset) =>
        scene.props.includes(asset.assetId) ||
        scene.backgroundRef === asset.assetId ||
        scene.demoClipRef === asset.assetId ||
        relevantCharacters.has(asset.assetId)
    ),
    theme,
    rigVersion
  });
}
export function dependentSceneIds(plan: VariantPlan, changedIds: string[]) {
  const dirty = new Set(changedIds);
  let added = true;
  while (added) {
    added = false;
    for (const node of plan.dependencyGraph)
      if (!dirty.has(node.id) && node.dependsOn.some((id) => dirty.has(id))) {
        dirty.add(node.id);
        added = true;
      }
  }
  return plan.sceneOrder.filter((id) => dirty.has(id));
}

function allocateFrames(beats: NarrativeBeat[], fps: number, target: number, demos: Map<string, DemoClip>) {
  const total = Math.round(target * fps);
  const fixed = beats.map((beat) => {
    const clip = demos.get(beat.beatId);
    return clip
      ? Math.round(((clip.outFrame - clip.inFrame) / clip.sourceFps / clip.playbackRate) * fps) + clip.freezeHoldFrames
      : 0;
  });
  const flexible = beats.map((beat, i) => (fixed[i] ? 0 : Math.max(1, countWords(beat.text))));
  // An all-footage edit has no flexible frames to trim or pad. Preserve the authored source cuts.
  if (fixed.length && fixed.every(frames => frames > 0)) return fixed;
  const available = total - fixed.reduce((a, b) => a + b, 0),
    minimum = flexible.filter(Boolean).length;
  if (available < minimum) throw new Error('narrative_duration_too_short_for_authentic_demo_and_story');
  const weight = flexible.reduce((a, b) => a + b, 0);
  const durations = fixed.map((n, i) => n || 1 + Math.floor(((available - minimum) * flexible[i]) / weight));
  let delta = total - durations.reduce((a, b) => a + b, 0);
  const last = flexible.findLastIndex((n) => n > 0);
  if (last >= 0) durations[last] += delta;
  if (durations.some((n) => n <= 0)) throw new Error('invalid_narrative_frame_allocation');
  return durations;
}

function demoSectionId(clip: DemoClip, content: ContentIR): string | null {
  if (clip.sectionId) return clip.sectionId;
  const claims = unique(clip.callouts.flatMap(callout => callout.claimRefs));
  const candidates = content.sections.filter(section => claims.length
    ? claims.every(id => section.claimIds.includes(id))
    : content.claims.some(claim => section.claimIds.includes(claim.claimId) &&
      claim.evidenceIds.some(id => clip.evidenceRefs.includes(id))));
  return candidates.length === 1 ? candidates[0].sectionId : null;
}

function placeDemoBeats(beats: NarrativeBeat[], demos: Map<string, DemoClip>, warnings: Set<string>) {
  const groups = new Map<string, NarrativeBeat[]>();
  for (const beat of beats.filter(beat => beat.kind === 'demo')) {
    const clip = demos.get(beat.beatId)!;
    const group = groups.get(clip.sourceSha256) ?? [];
    group.push(beat);
    groups.set(clip.sourceSha256, group);
  }
  for (const group of groups.values()) {
    const anchors = group.map(beat => beats.findLastIndex(item =>
      item.kind !== 'demo' && item.sourceSectionId !== null && item.sourceSectionId === beat.sourceSectionId));
    // Keep source event order rather than silently moving a later cut ahead of an earlier one.
    if (anchors.some((anchor, index) => anchor < 0 || (index > 0 && anchor < anchors[index - 1]))) {
      warnings.add(`Demo placement needs editorial review: ${group.map(beat => demos.get(beat.beatId)!.clipId).join(', ')}. Evidence is ambiguous or section order conflicts with source chronology.`);
      continue;
    }
    for (const beat of group) {
      beats.splice(beats.indexOf(beat), 1);
      const anchor = beats.findLastIndex(item => item.sourceSectionId === beat.sourceSectionId);
      beats.splice(anchor + 1, 0, beat);
    }
  }
}

export function assertNarrativeScenesAllowed(settings: GenerationSpec['narrativeVariants'], scenes: Pick<SceneIR, 'sceneId'>[]) {
  const selected = new Set(scenes.map((scene) => scene.sceneId));
  const rejected = settings.sceneApprovals?.find((approval) => approval.status === 'rejected' && selected.has(approval.sceneId));
  if (rejected) throw new Error('narrative_scene_rejected: ' + rejected.sceneId);
}

export async function compileBobNarrative(input: BobCompileInput): Promise<NarrativeCompilation> {
  const content = validate('ContentIR', input.content),
    spec = validate('RenderSpec', input.renderSpec),
    approval = validate('ApprovalManifest', input.approval);
  if (input.domain) validateContentAgainstDomain(content, input.domain);
  const contentDigest = digest(content);
  if (
    spec.contentDigest !== contentDigest ||
    approval.contentDigest !== contentDigest ||
    approval.domainDigest !== content.domainDigest
  )
    throw new Error('narrative_input_digest_mismatch');
  const generationSpec = resolveGenerationSpec(input.generationSpec),
    settings = generationSpec.narrativeVariants;
  const baseDigests = {
    content: contentDigest,
    renderSpec: digest(spec),
    approval: digest(approval),
    generationSpec: digest(generationSpec),
    narrative: null as string | null
  };
  const classicPlan: VariantPlan = {
    schemaVersion: '1.0.0',
    variantId: 'classic',
    inputDigests: baseDigests,
    sceneOrder: [],
    formatTargets: clone(spec.formats),
    adapterVersion: 'a2swe-classic-pass-through-1',
    dependencyGraph: [],
    status: 'planned'
  };
  if (!settings.enabled)
    return {
      generationSpec,
      narrative: null,
      scenes: [],
      performances: [],
      variantPlans: [classicPlan],
      variants: { classic: clone(content) },
      assets: [],
      speech: { provider: 'kokoro_onnx' },
      warnings: []
    };
  if(settings.characterPackId && !['a2swe-original-office-v1', 'claims-conversation-v1'].includes(settings.characterPackId))
    throw new Error('unsupported_character_pack: ' + settings.characterPackId);
  const assets = validateNarrativeAssets(clone(input.assets ?? []), approval, content);
  if(settings.music){const music=assets.find(asset=>asset.assetId===settings.music!.assetId);if(!music||music.kind!=='music'||music.approval!=='approved'||!['original','licensed'].includes(music.rights)||!music.path||!music.sha256)throw new Error('narrative_music_requires_approved_original_or_licensed_asset');}
  await verifyNarrativeAssetFiles(assets, input.projectRoot);
  const cast = clone(input.cast ?? settings.cast ?? ORIGINAL_CHARACTER_CAST);
  if (!cast.length || new Set(cast.map((character) => character.characterId)).size !== cast.length)
    throw new Error('invalid_narrative_cast');
  for (const character of cast) {
    validateBobContract('CharacterDefinition', character);
    if (!voiceProfiles().profiles.some((profile) => profile.id === character.voiceProfileId))
      throw new Error('unsupported_character_voice');
    if(!['narrator','rae','quinn'].includes(character.characterId))throw new Error('unsupported_character_rig_id: original editable narrator/Rae/Quinn roles are supported');
    if(character.designAssetId){const design=assets.find(asset=>asset.assetId===character.designAssetId);if(!design||design.kind!=='character')throw new Error('character_design_asset_scope_or_type_mismatch');throw new Error('unsupported_character_design_import: supplied asset was validated but not rendered; edit the original Rae/Quinn procedural rig, name or wardrobe instead');}
    if (
      character.designOrigin === 'licensed' &&
      (!character.designAssetId ||
        !assets.some((asset) => asset.assetId === character.designAssetId && asset.rights === 'licensed'))
    )
      throw new Error('licensed_character_asset_missing');
  }
  const narrator = cast.find((character) => character.role === 'narrator'),
    lead = cast.find((character) => character.role === 'lead'),
    guide = cast.find((character) => character.role === 'guide');
  if (!narrator || !lead || !guide) throw new Error('narrative_cast_requires_narrator_lead_guide');
  const speech = validateSpeechPermissions(clone(input.speech ?? settings.speech ?? { provider: 'kokoro_onnx' }), cast);
  const clips = await verifyDemoClips(
    clone(input.demoClips ?? settings.demoClips ?? []),
    content,
    assets,
    input.projectRoot
  );
  const claimRefs = content.claims.map((claim) => claim.claimId),
    allEvidence = unique(content.claims.flatMap((claim) => claim.evidenceIds));
  const evidenceFor = (ids: string[]) =>
    unique(content.claims.filter((claim) => ids.includes(claim.claimId)).flatMap((claim) => claim.evidenceIds));
  const overlay = input.audiencePerspective ? resolveAudienceSettings(input.audiencePerspective) : undefined;
  const lens = overlay ? audiencePerspectiveLens(overlay) : undefined;
  const audience = overlay?.label ?? content.audience;
  const question = lens?.questions[0] ?? `Which documented points matter to ${audience.toLowerCase()}?`;
  const tonePreset=settings.tone==='deadpan-corporate'?'dry':settings.tone;
  const factsFor = (ids: string[]) =>
    content.claims
      .filter((claim) => ids.includes(claim.claimId))
      .map((claim) => claim.text)
      .join(' ');
  let storyArc = {
    setup: `An illustrated conversation for ${audience}. ${lead.name} has a question.`,
    friction: tonePreset==='warm'?`Let us explore this together. ${question}`:tonePreset==='curious'?`I have a question: ${question}`:tonePreset==='neutral'?`Question for review: ${question}`:`Before we decide, let me ask: ${question}`,
    intervention: factsFor(content.sections[0].claimIds),
    outcome: `Then here is the proposal to evaluate: ${content.decision}`
  };
  let beats: NarrativeBeat[] = [
    {
      beatId: 'story-setup',
      kind: 'setup',
      text: storyArc.setup,
      speakerId: narrator.characterId,
      claimRefs,
      evidenceRefs: allEvidence,
      characterIds: [lead.characterId],
      sourceSectionId: null,
      disclosure: 'Original illustrated scenario; not a claim of observed customer behavior.'
    },
    {
      beatId: 'story-friction',
      kind: 'friction',
      text: storyArc.friction,
      speakerId: lead.characterId,
      claimRefs: [],
      evidenceRefs: [],
      characterIds: [lead.characterId, guide.characterId],
      sourceSectionId: null,
      disclosure: 'Fictional dialogue used to frame the decision.'
    },
    ...content.sections.map((section, i): NarrativeBeat => ({
      beatId: `story-${String(i + 1).padStart(2, '0')}-${slug(section.sectionId)}`,
      kind: i === 0 ? 'intervention' : 'evidence',
      text: `${i % 2 ? 'Here is the documented point.' : 'I want to understand this first.'} ${factsFor(section.claimIds)} ${i % 2 ? 'Let us connect that to our decision.' : 'What should we check next?'}`,
      speakerId: i % 2 ? guide.characterId : lead.characterId,
      claimRefs: clone(section.claimIds),
      evidenceRefs: evidenceFor(section.claimIds),
      characterIds: [lead.characterId, guide.characterId],
      sourceSectionId: section.sectionId,
      disclosure: 'Original role dialogue; factual sentences retain the exact supported claim wording.'
    })),
    {
      beatId: 'story-outcome',
      kind: 'outcome',
      text: storyArc.outcome,
      speakerId: guide.characterId,
      claimRefs,
      evidenceRefs: allEvidence,
      characterIds: [lead.characterId, guide.characterId],
      sourceSectionId: null,
      disclosure: 'Proposed decision, not a claim of achieved results.'
    }
  ];
  const demos = new Map<string, DemoClip>();
  const placementWarnings = new Set<string>();
  for (const [index, clip] of clips.entries()) {
    const beatId = `story-demo-${index + 1}`;
    demos.set(beatId, clip);
    beats.splice(beats.length - 1, 0, {
      beatId,
      kind: 'demo',
      text:
        clip.sourceKind === 'test-footage'
          ? 'Original test footage. This is not product UI.'
          : 'Authentic source demonstration; callouts are linked to supplied evidence.',
      speakerId: narrator.characterId,
      claimRefs: unique(clip.callouts.flatMap((callout) => callout.claimRefs)),
      evidenceRefs: clip.evidenceRefs,
      characterIds: [],
      sourceSectionId: demoSectionId(clip, content),
      disclosure:
        clip.sourceKind === 'test-footage'
          ? 'Original test footage — not product UI; source frames and timing retained.'
          : 'Authentic recorded footage; playback changes and source timestamps are recorded.'
    });
  }
  const uncovered = content.claims.filter((claim) => !beats.some((beat) => beat.text.includes(claim.text)));
  for (const claim of uncovered)
    beats.splice(beats.length - 1, 0, {
      beatId: `story-extra-${slug(claim.claimId)}`,
      kind: 'evidence',
      text: `One more documented point. ${claim.text}`,
      speakerId: guide.characterId,
      claimRefs: [claim.claimId],
      evidenceRefs: clone(claim.evidenceIds),
      characterIds: [lead.characterId, guide.characterId],
      sourceSectionId: null,
      disclosure: 'Original dialogue; factual sentence retained verbatim.'
    });
  let hybridBeats: NarrativeBeat[] = [
    {
      beatId: 'hybrid-decision-opener',
      kind: 'setup',
      text: `Decision under review: ${content.decision} First, let us examine the evidence.`,
      speakerId: lead.characterId,
      claimRefs,
      evidenceRefs: allEvidence,
      characterIds: [lead.characterId],
      sourceSectionId: null,
      disclosure: 'Original illustrated setup; the decision is proposed, not an achieved result.'
    }
  ];
  const cards = content.claims.map((claim, i): NarrativeBeat => ({
    beatId: `hybrid-card-${String(i + 1).padStart(2, '0')}-${slug(claim.claimId)}`,
    kind: 'evidence',
    text: `Evidence ${i + 1}. ${claim.text}`,
    speakerId: narrator.characterId,
    claimRefs: [claim.claimId],
    evidenceRefs: clone(claim.evidenceIds),
    characterIds: [],
    sourceSectionId: content.sections.find((section) => section.claimIds.includes(claim.claimId))?.sectionId ?? null,
    disclosure: null
  }));
  hybridBeats.push(...cards.slice(0, 1));
  for (const [index, clip] of clips.entries()) {
    const beatId = `hybrid-demo-${index + 1}`;
    demos.set(beatId, clip);
    hybridBeats.push({
      beatId,
      kind: 'demo',
      text:
        clip.sourceKind === 'test-footage'
          ? 'Now, the original test sequence. No product UI is shown.'
          : 'Now, the recorded demonstration. Its source sequence remains in order.',
      speakerId: guide.characterId,
      claimRefs: unique(clip.callouts.flatMap((callout) => callout.claimRefs)),
      evidenceRefs: clone(clip.evidenceRefs),
      characterIds: [],
      sourceSectionId: demoSectionId(clip, content),
      disclosure:
        clip.sourceKind === 'test-footage'
          ? 'Original test footage — not product UI; source frames and timing retained.'
          : 'Authentic recorded footage; source order, retiming and holds retained.'
    });
  }
  hybridBeats.push(...cards.slice(1), {
    beatId: 'hybrid-cast-payoff',
    kind: 'outcome',
    text: `The evidence is on the table. ${lens ? `A question for this audience: ${lens.implications[0]}` : `For ${audience}, what would justify the next step?`} We are reviewing a proposal, not promising results.`,
    speakerId: guide.characterId,
    claimRefs,
    evidenceRefs: allEvidence,
    characterIds: [lead.characterId, guide.characterId],
    sourceSectionId: null,
    disclosure: 'Original fictional payoff and audience questions; no additional factual claims.'
  });
  const directions = new Map<string, AuthoredTurn>();
  if (input.authoredStory !== undefined) {
    const story = validateBobContract('AuthoredStory', input.authoredStory);
    const explicitClips = Object.values(story.variants).some(turns => turns.some(turn => turn.demoClipId));
    const usedClips = new Set<string>();
    const authored = (id: 'character' | 'hybrid', defaults: NarrativeBeat[]) => {
      const turns = story.variants[id];
      const branch = bindAuthoredTurns(turns, content, cast, id);
      const branchClips = new Set<string>();
      const lastFrame = new Map<string, number>();
      turns.forEach((turn, index) => {
        const beat = branch[index];
        directions.set(id + '-' + beat.beatId, turn);
        if (!turn.demoClipId) return;
        const clip = clips.find(item => item.clipId === turn.demoClipId);
        if (!clip || branchClips.has(clip.clipId)) throw new Error('unknown_or_duplicate_authored_clip: ' + turn.demoClipId);
        const section = content.sections.find(section => section.sectionId === turn.sectionId)!;
        const sectionEvidence = evidenceFor(section.claimIds);
        if ((clip.sectionId && clip.sectionId !== turn.sectionId) ||
          !clip.evidenceRefs.some(id => sectionEvidence.includes(id)) ||
          clip.callouts.some(callout => callout.claimRefs.some(id => !section.claimIds.includes(id))))
          throw new Error('authored_demo_section_evidence_mismatch: ' + clip.clipId);
        if (clip.inFrame < (lastFrame.get(clip.sourceSha256) ?? 0)) throw new Error('authored_demo_order_changed: ' + clip.clipId);
        lastFrame.set(clip.sourceSha256, clip.outFrame);
        branchClips.add(clip.clipId);
        usedClips.add(clip.clipId);
        demos.set(id + '-' + beat.beatId, clip);
        beat.evidenceRefs = unique([...beat.evidenceRefs, ...clip.evidenceRefs]);
      });
      if (!explicitClips) {
        branch.splice(Math.max(0, branch.length - 1), 0, ...defaults.filter(beat => beat.kind === 'demo'));
        placeDemoBeats(branch, demos, placementWarnings);
      }
      return branch;
    };
    beats = authored('character', beats);
    hybridBeats = authored('hybrid', hybridBeats);
    if (explicitClips && usedClips.size !== clips.length) throw new Error('authored_story_has_unassigned_demo_clips');
    const storyText = (kind: NarrativeBeat['kind'], position: number) =>
      (beats.find(beat => beat.kind === kind) ?? beats[position]).text;
    storyArc = {
      setup: storyText('setup', 0), friction: storyText('friction', 0),
      intervention: storyText('intervention', 0), outcome: storyText('outcome', beats.length - 1)
    };
  } else {
    placeDemoBeats(beats, demos, placementWarnings);
    placeDemoBeats(hybridBeats, demos, placementWarnings);
  }
  const scenes: SceneIR[] = [],
    performances: PerformanceIR[] = [],
    demoTrack: DemoTrackEntry[] = [];
  const fps = spec.video.fps;
  const compileBranch = (variantId: NarrativeVariantId, branchBeats: NarrativeBeat[]) => {
    const selectedDemos = new Map<string, DemoClip>();
    if (variantId !== 'classic') for (const beat of branchBeats) {
      const clip = demos.get(variantId + '-' + beat.beatId) ?? demos.get(beat.beatId);
      if (clip) selectedDemos.set(beat.beatId, clip);
    }
    const durations = allocateFrames(
      branchBeats,
      fps,
      settings.durationTargetSeconds,
      selectedDemos
    );
    let startFrame = 0;
    for (const [index, beat] of branchBeats.entries()) {
      const sceneId = `${variantId}-${beat.beatId}`,
        direction = directions.get(sceneId),
        clip = selectedDemos.get(beat.beatId),
        durationFrames = durations[index];
      const boardShot=variantId==='character'&&settings.storyboardStyle==='evidence-board'&&['intervention','evidence'].includes(beat.kind);
      const scene: SceneIR = {
        schemaVersion: '1.0.0',
        variantId,
        sceneId,
        beatId: beat.beatId,
        startFrame,
        durationFrames,
        shotType: clip
          ? 'demo'
          : boardShot || variantId === 'classic' || (variantId === 'hybrid' && beat.kind === 'evidence')
            ? 'evidence'
            : variantId === 'hybrid'
              ? 'hybrid'
              : 'character',
        characterStates:
          boardShot || variantId === 'classic'
            ? []
            : cast
                .filter(
                  (character) => beat.characterIds.includes(character.characterId) && character.role !== 'narrator'
                )
                .map((character) => ({
                  characterId: character.characterId,
                  pose: beat.kind === 'friction' ? 'think' : character.role === 'guide' ? 'present' : 'listen',
                  expression: tonePreset==='warm'?'pleased':tonePreset==='curious'?'curious':tonePreset==='neutral'||tonePreset==='dry'?'neutral':beat.kind === 'friction' ? 'curious' : beat.kind === 'outcome' ? 'pleased' : 'neutral',
                  wardrobeLabel: character.wardrobeLabel
                })),
        props: unique([
          ...(clip ? [clip.assetId] : []),
          ...cast
            .filter((character) => beat.characterIds.includes(character.characterId) && character.designAssetId)
            .map((character) => character.designAssetId!)
        ]),
        backgroundRef:
          boardShot || variantId === 'classic' || (variantId === 'hybrid' && beat.kind === 'evidence')
            ? 'classic-evidence-card'
            : 'original-office',
        demoClipRef: clip?.clipId ?? null,
        evidenceRefs: clone(beat.evidenceRefs),
        overlayRefs: clone(beat.claimRefs),
        transition: index ? 'cut' : 'fade',
        label: direction?.title ?? (beat.sourceSectionId
          ? content.sections.find((section) => section.sectionId === beat.sourceSectionId)!.title
          : beat.kind),
        disclosure: clip
          ? beat.disclosure
          : variantId === 'classic'
            ? null
            : (beat.disclosure ?? (!clips.length ? 'Illustrated scenario — not product UI' : null))
      };
      scenes.push(validateBobContract('SceneIR', scene));
      const character = cast.find((character) => character.characterId === beat.speakerId)!;
      const role = speech.roleVoices?.find((role) => role.speakerId === character.characterId);
      const voiceProfileId =
        variantId === 'classic'
          ? (content.voice.profileId ?? voiceProfiles().defaultProfileId)
          : (role?.voiceProfileId ?? character.voiceProfileId);
      const basePace = role?.pace ?? voiceProfiles().profiles.find((profile) => profile.id === voiceProfileId)?.speed ?? 1;
      const pace =
        variantId === 'classic'
          ? (content.voice.speed ?? 1)
          : Math.max(
              0.5,
              Math.min(
                2,
                Number(
                  (basePace * (variantId === 'hybrid' ? 0.94 : character.role === 'guide' ? 1.03 : 0.98)).toFixed(2)
                )
              )
            );
      performances.push(
        validateBobContract('PerformanceIR', {
          schemaVersion: '1.0.0',
          variantId,
          utteranceId: `${sceneId}-utterance`,
          sceneId,
          speakerId: beat.speakerId,
          voiceProfileId,
          text: beat.text,
          startFrame,
          durationFrames,
          phonemeTimingRef: null,
          emotionHint: direction?.emotionHint ?? (variantId!=='classic'&&tonePreset?tonePreset:beat.kind === 'friction' ? 'curious' : beat.kind === 'outcome' ? 'warm' : 'dry'),
          pace: direction?.pace ?? pace,
          pitchSemitones: variantId==='classic'?0:(role?.pitchSemitones??0),
          gestureCues: [{ frame: 0, gesture: beat.kind === 'friction' ? 'rest' : 'present' }],
          evidenceRefs: clone(beat.evidenceRefs)
        } as PerformanceIR)
      );
      if (clip)
        demoTrack.push({
          variantId,
          sceneId,
          clipId: clip.clipId,
          sourcePath: clip.sourcePath,
          sourceSha256: clip.sourceSha256,
          sourceUri: clip.sourceUri,
          sourceFps: clip.sourceFps,
          inFrame: clip.inFrame,
          outFrame: clip.outFrame,
          playbackRate: clip.playbackRate,
          freezeHoldFrames: clip.freezeHoldFrames,
          outputStartFrame: startFrame,
          durationFrames,
          cropKeyframes: clone(clip.cropKeyframes),
          callouts: clone(clip.callouts),
          evidenceRefs: clone(clip.evidenceRefs)
        });
      startFrame += durationFrames;
    }
  };
  const classicBeats = content.voice.narration
    .split(/\r?\n\s*\r?\n/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text, i): NarrativeBeat => {
      const section = content.sections.find(
        (section) => section.body.replace(/\s+/g, ' ').trim() === text.replace(/\s+/g, ' ').trim()
      );
      return {
        beatId: `source-${String(i + 1).padStart(2, '0')}-${slug(section?.sectionId ?? 'narration')}`,
        kind: 'evidence',
        text,
        speakerId: narrator.characterId,
        claimRefs: section?.claimIds ?? claimRefs,
        evidenceRefs: section ? evidenceFor(section.claimIds) : allEvidence,
        characterIds: [],
        sourceSectionId: section?.sectionId ?? null,
        disclosure: null
      };
    });
  compileBranch('classic', classicBeats);
  compileBranch('character', beats);
  compileBranch('hybrid', hybridBeats);
  const narrative: NarrativeIR = validateBobContract('NarrativeIR', {
    schemaVersion: '1.0.0',
    contentDigest,
    evidenceSnapshotDigest: digest({
      domainDigest: content.domainDigest,
      claims: content.claims,
      citations: content.citations,
      distribution: content.distribution ?? null
    }),
    audience,
    storyArc,
    claimRefs,
    characters: cast,
    beats,
    variantBeats: { character: beats, hybrid: hybridBeats },
    tone: settings.tone ?? 'Restrained, curious, original workplace dialogue. No promised outcomes.',
    sourceRefs: content.citations.map((citation) => ({
      evidenceId: citation.evidenceId,
      sourceTitle: citation.sourceTitle,
      url: citation.canonicalUrl,
      retrievedAt: citation.retrievedAt
    })),
    demoTrack,
    disclosures: unique(
      [...beats, ...hybridBeats]
        .map((beat) => beat.disclosure)
        .filter((text): text is string => !!text)
        .concat(clips.length ? [] : ['No authentic demo supplied. Illustrated scenario — not product UI.'])
    ),
    assetRefs: assets.map((asset) => asset.assetId)
  });
  const variantPlans: VariantPlan[] = (['classic', 'character', 'hybrid'] as const).map((variantId) => {
    const branch = scenes.filter((scene) => scene.variantId === variantId);
    const dependencies: PlanDependency[] = [
      { id: 'evidence-snapshot', dependsOn: [], digest: narrative.evidenceSnapshotDigest },
      { id: 'theme', dependsOn: [], digest: digest(spec.theme) },
      ...cast.map((character) => ({
        id: `character-${character.characterId}`,
        dependsOn: [],
        digest: digest(character)
      })),
      ...assets.map((asset) => ({ id: `asset-${asset.assetId}`, dependsOn: [], digest: digest(asset) }))
    ];
    for (const scene of branch)
      dependencies.push({
        id: scene.sceneId,
        dependsOn: unique([
          'evidence-snapshot',
          'theme',
          ...scene.characterStates.map((state) => `character-${state.characterId}`),
          ...performances
            .filter((performance) => performance.sceneId === scene.sceneId)
            .map((performance) => `character-${performance.speakerId}`),
          ...assets.filter((asset) => scene.props.includes(asset.assetId)).map((asset) => `asset-${asset.assetId}`)
        ]),
        digest: sceneCacheKey(scene, performances, assets, spec.theme)
      });
    return validateBobContract('VariantPlan', {
      schemaVersion: '1.0.0',
      variantId,
      inputDigests: { ...baseDigests, narrative: variantId === 'classic' ? null : digest(narrative) },
      sceneOrder: branch.map((scene) => scene.sceneId),
      formatTargets: clone(spec.formats),
      adapterVersion: variantId === 'classic' ? 'a2swe-classic-pass-through-1' : `a2swe-original-${variantId}-1`,
      dependencyGraph: dependencies,
      status: settings.reviewRequired ? 'review' : 'planned'
    });
  });
  const compiled: NarrativeCompilation = {
    generationSpec,
    narrative,
    scenes,
    performances,
    variantPlans,
    variants: { classic: clone(content) },
    assets,
    speech,
    warnings: clips.length
      ? [...placementWarnings]
      : ['Authentic demo footage absent; all new scenes use clearly labeled illustrated framing.']
  };
  compiled.variants.character = adaptContentForVariant(content, compiled, 'character');
  compiled.variants.hybrid = adaptContentForVariant(content, compiled, 'hybrid');
  return compiled;
}

export function adaptContentForVariant(
  content: ContentIR,
  compiled: NarrativeCompilation,
  variantId: NarrativeVariantId
): ContentIR {
  if (variantId === 'classic') return clone(content);
  if (!compiled.narrative || !compiled.generationSpec.narrativeVariants.enabled)
    throw new Error('narrative_variant_disabled');
  const source = clone(content),
    narrative = compiled.narrative;
  const branchBeats = narrative.variantBeats?.[variantId] ?? narrative.beats;
  const sections = branchBeats.map((beat, index) => {
    const original = content.sections.find((section) => section.sectionId === beat.sourceSectionId);
    const authoredLabel = beat.beatId.startsWith('turn-')
      ? compiled.scenes.find(scene => scene.variantId === variantId && scene.beatId === beat.beatId)?.label
      : undefined;
    const title = authoredLabel ??
      original?.title ??
      (
        {
          setup: 'The illustrated situation',
          friction: 'The question',
          outcome: 'The proposed decision',
          demo: 'Authentic source demonstration'
        } as Record<string, string>
      )[beat.kind] ??
      'Evidence';
    const body = beat.disclosure ? `${beat.text}\n\n${beat.disclosure}` : beat.text;
    return {
      ...(original ?? { sectionId: `narrative-${index + 1}`, claimIds: [], assetIds: [], speakerNotes: '' }),
      sectionId: `${variantId}-${slug(beat.beatId)}`,
      title,
      body,
      claimIds: clone(beat.claimRefs.length ? beat.claimRefs : narrative.claimRefs),
      assetIds: clone(original?.assetIds ?? []),
      speakerNotes:
        `${variantId === 'hybrid' ? 'Hybrid evidence card with original character framing' : 'Original character story'}; speaker ${beat.speakerId}. ${original?.speakerNotes ?? ''} ${beat.disclosure ?? ''} ${!beat.claimRefs.length ? 'Claim links identify decision context only; this beat is explicitly fictional framing, not a factual assertion.' : ''} ${compiled.generationSpec.narrativeVariants.tone?`Tone direction: ${compiled.generationSpec.narrativeVariants.tone}; dialogue and facial direction, not an unsupported provider acting control.`:''}`.trim()
    };
  });
  const adapted = {
    ...source,
    audience: narrative.audience,
    contentId: `${slug(content.contentId).slice(0, 60)}-${variantId}`,
    title: `${content.title.slice(0, 135)} — ${variantId === 'character' ? 'Character Story' : 'Hybrid'}`,
    sections,
    voice: { ...source.voice, narration: branchBeats.map((beat) => beat.text).join('\n\n') }
  };
  // Claims, citations, assets, audience, confidentiality and brand inputs are inherited verbatim.
  return validate('ContentIR', adapted);
}
export async function writeNarrativeSidecars(
  projectDirectory: string,
  compiled: NarrativeCompilation
): Promise<{ files: Record<string, string> }> {
  if (!compiled.narrative) return { files: {} };
  const documents: Record<string, unknown> = {
    'narrative-ir.json': compiled.narrative,
    'scene-ir.json': {
      schemaVersion: '1.0.0',
      contentDigest: compiled.narrative.contentDigest,
      scenes: compiled.scenes
    },
    'performance-ir.json': {
      schemaVersion: '1.0.0',
      contentDigest: compiled.narrative.contentDigest,
      performances: compiled.performances
    },
    'variant-plan.json': {
      schemaVersion: '1.0.0',
      contentDigest: compiled.narrative.contentDigest,
      plans: compiled.variantPlans
    }
  };
  const contracts = ['NarrativeIR', 'SceneDocument', 'PerformanceDocument', 'VariantPlanDocument'];
  const files: Record<string, string> = {};
  for (const [index, [name, value]] of Object.entries(documents).entries()) {
    validateBobContract(contracts[index], value);
    const result = await atomicJson(path.join(path.resolve(projectDirectory), 'narrative', name), value);
    files[`narrative/${name}`] = result.sha256;
  }
  return { files };
}
