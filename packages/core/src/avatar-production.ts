import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {measureNarrativeCaptionLine, renderNarrativeCaptionOverlay, renderNarrativeTextOverlay, NARRATIVE_CAPTION_FONT_RECEIPT} from './narrative-caption-font.ts';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { digest, sha256, sha256File } from './canonical.ts';
import {CLAIMS_CHARACTER_PACK,CLAIMS_ART_VERSION,claimsCharacterSvg,claimsCharacterSideSvg,claimsActorPanels} from './avatar-claims-art.ts';
import type { RenderTheme } from './contracts.ts';
import { CLAIMS_STUDIO, claimsStudioFrame } from './claims-studio.ts';
import type { SceneIR, PerformanceIR, DemoClip } from './bob-narrative.ts';

export const AVATAR_ADAPTER_VERSION = 'a2swe-avatar-1.0.0';
export const AVATAR_PACK_ID = 'rae-quinn-original-v1';
type Pose = 'neutral' | 'present' | 'think' | 'point' | 'listen';
type Expression = 'neutral' | 'curious' | 'concerned' | 'pleased';
type Mouth = 'rest' | 'closed' | 'a' | 'e' | 'o' | 'wide';
interface MouthCue {
  startFrame: number;
  endFrame: number;
  shape: Mouth;
}
type MouthTimings = Map<string, { file: string; sha256: string; cues: MouthCue[] }>;
export interface AvatarCharacter {
  id: 'rae' | 'quinn';
  name: string;
  role: string;
  skin: string;
  hair: string;
  costume: string;
  accent: string;
  glasses: boolean;
  wardrobeLabel: string;
}
export interface AvatarKit {
  schemaVersion: '1.0.0';
  packId: string;
  directory: string;
  rigVersion: string;
  characters: AvatarCharacter[];
  files: { path: string; sha256: string }[];
  inventoryDigest: string;
  license: 'CC0-1.0';
}
interface LocalDemoAsset {
  clipId: string;
  sourcePath: string;
  sha256: string;
  sourceUri: string;
  inFrame: number;
  outFrame: number;
  fps: number;
  playbackRate?: number;
  status?: 'approved' | 'pending' | 'rejected';
  freezeHoldFrames?: number;
  cropKeyframes?: DemoClip['cropKeyframes'];
  callouts?: DemoClip['callouts'];
  sourceKind?: 'recorded-demo' | 'test-footage';
}
export type AvatarDemoAsset = LocalDemoAsset | DemoClip;
export interface AvatarEvidenceCard {
  claimId: string;
  text: string;
  sourceTitle: string;
  evidenceIds?: string[];
}
export interface AvatarSceneRender {
  sceneId: string;
  startFrame: number;
  durationFrames: number;
  posterPath: string;
  clipPath: string;
  metadataPath: string;
  contactSheetPath: string;
  dependencyDigest: string;
  cacheHit: boolean;
  sha256: string;
}
export interface AvatarRenderOptions {
  artDirection?: typeof CLAIMS_STUDIO;
  outputDirectory: string;
  cacheDirectory: string;
  fps: number;
  width?: number;
  height?: number;
  mode: 'character' | 'hybrid';
  demoAssets?: AvatarDemoAsset[];
  evidenceCards?: AvatarEvidenceCard[];
  ffmpegPath?: string;
  preserveFrames?: boolean;
  assetStatuses?: Record<string, 'pending' | 'approved' | 'rejected'>;
  projectRoot?: string;
  distribution?: 'internal' | 'external';
  signal?: AbortSignal;
}
export interface AvatarTimelineInput extends AvatarRenderOptions {
  scenes: SceneIR[];
  performances: PerformanceIR[];
  kit: AvatarKit;
  theme: RenderTheme;
}

const esc = (x: unknown) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
const json = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const safe = (x: string) => {
  if (!/^[a-z0-9][a-z0-9_-]{0,119}$/i.test(x)) throw new Error(`avatar_unsafe_id: ${x}`);
  return x;
};
const mouthOrder: Mouth[] = ['closed', 'a', 'e', 'o', 'wide', 'rest'];
const avatarSchema = JSON.parse(readFileSync(new URL('../schemas/a2swe_avatar.schema.json', import.meta.url), 'utf8'));
const avatarValidator = new Ajv2020({ allErrors: true, strict: true });
avatarValidator.addSchema(avatarSchema);
export function validateAvatarDocument(
  kind: 'AvatarKit' | 'AvatarSceneManifest' | 'AvatarTimelineManifest',
  value: unknown
): void {
  const validate = avatarValidator.getSchema(`${avatarSchema.$id}#/$defs/${kind}`);
  if (!validate?.(value))
    throw new Error(`avatar_invalid_contract: ${kind}: ${avatarValidator.errorsText(validate?.errors)}`);
}
const characters: AvatarCharacter[] = [
  {
    id: 'rae',
    name: 'Rae',
    role: 'Team lead',
    skin: '#B87550',
    hair: '#263446',
    costume: '#0077B3',
    accent: '#8FD8F2',
    glasses: true,
    wardrobeLabel: 'TEAM'
  },
  {
    id: 'quinn',
    name: 'Quinn',
    role: 'Platform guide',
    skin: '#E6B795',
    hair: '#46334B',
    costume: '#66479B',
    accent: '#D9C9F4',
    glasses: false,
    wardrobeLabel: 'GUIDE'
  }
];
function wrapped(text: string, width: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/),
    lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && `${line} ${word}`.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) throw new Error('avatar_text_overflow: shorten the scene label or evidence card');
  return lines;
}
function textBlock(
  text: string,
  x: number,
  y: number,
  width: number,
  fontSize: number,
  color: string,
  maxLines = 4,
  weight = 500
): string {
  return `<text x="${x}" y="${y}" fill="${color}" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="${weight}">${wrapped(
    text,
    width,
    maxLines
  )
    .map((line, i) => `<tspan x="${x}" dy="${i ? fontSize * 1.3 : 0}">${esc(line)}</tspan>`)
    .join('')}</text>`;
}

/** All drawings are original normalized cutout geometry. No third-party character or product UI is used. */
export function avatarCharacterSvg(
  character: AvatarCharacter,
  state: { pose?: Pose; expression?: Expression; wardrobeLabel?: string; mouth?: Mouth; blink?: boolean;artStyle?:'claims';headTilt?:number;armBeat?:number;speaking?:boolean },
  transform = ''
): string {
  if(state.artStyle==='claims')return claimsCharacterSvg(character,state,transform);
  const pose = state.pose ?? 'neutral',
    expression = state.expression ?? 'neutral',
    mouth = state.mouth ?? 'rest';
  const right =
    pose === 'point'
      ? 'M250 235 Q296 217 335 174'
      : pose === 'present'
        ? 'M250 235 Q295 274 328 232'
        : pose === 'think'
          ? 'M250 235 Q290 220 222 165'
          : 'M250 235 Q286 298 268 355';
  const hand =
    pose === 'point' ? [335, 174] : pose === 'present' ? [328, 232] : pose === 'think' ? [222, 165] : [268, 355];
  const brow =
    expression === 'concerned'
      ? '<path d="M144 99l23 8M195 107l23-8"/>'
      : expression === 'curious'
        ? '<path d="M143 100l24-6M195 101h23"/>'
        : '<path d="M144 100h23M195 100h23"/>';
  const mouthSvg =
    mouth === 'rest'
      ? `<path d="M164 151 Q181 ${expression === 'pleased' ? 166 : 155} 198 151" fill="none" stroke="#4A2630" stroke-width="4"/>`
      : mouth === 'closed'
        ? '<path d="M166 154h30" stroke="#4A2630" stroke-width="5"/>'
        : `<ellipse cx="181" cy="154" rx="${mouth === 'wide' ? 22 : mouth === 'e' ? 20 : mouth === 'o' ? 10 : 16}" ry="${mouth === 'e' ? 7 : mouth === 'wide' ? 11 : 17}" fill="#452632"/><path d="M168 146h25" stroke="#FFFFFF" stroke-width="4"/>`;
  return `<g transform="${transform}"><ellipse cx="183" cy="602" rx="121" ry="18" fill="#071C33" opacity=".12"/>
    <path d="M143 405v165M217 405v165" stroke="#25364A" stroke-width="42" stroke-linecap="round"/><path d="M142 579h-33M217 579h34" stroke="#142337" stroke-width="25" stroke-linecap="round"/>
    <path d="M112 236 Q79 293 96 357" fill="none" stroke="${character.costume}" stroke-width="35" stroke-linecap="round"/><circle cx="96" cy="365" r="20" fill="${character.skin}"/>
    <path d="${right}" fill="none" stroke="${character.costume}" stroke-width="35" stroke-linecap="round"/><circle cx="${hand[0]}" cy="${hand[1]}" r="20" fill="${character.skin}"/>
    <rect x="105" y="208" width="150" height="222" rx="44" fill="${character.costume}"/><path d="M180 221v196" stroke="${character.accent}" stroke-width="5"/><rect x="119" y="280" width="124" height="34" rx="8" fill="#FFFFFF" opacity=".94"/>
    ${textBlock(state.wardrobeLabel ?? character.wardrobeLabel, 181, 304, 16, 16, '#123147', 1, 700).replace('<text ', '<text text-anchor="middle" ')}
    <rect x="160" y="174" width="41" height="50" rx="16" fill="${character.skin}"/><ellipse cx="181" cy="123" rx="66" ry="76" fill="${character.skin}"/>
    <path d="M115 124 Q95 33 178 33 Q255 28 248 127 L230 95 Q176 83 139 99L132 133Z" fill="${character.hair}"/>
    <g stroke="${character.hair}" stroke-width="4" fill="none">${brow}</g>
    ${state.blink ? '<path d="M149 120h15M199 120h15" stroke="#192B3C" stroke-width="4"/>' : '<circle cx="157" cy="120" r="5" fill="#192B3C"/><circle cx="206" cy="120" r="5" fill="#192B3C"/>'}
    ${character.glasses ? '<g fill="none" stroke="#193143" stroke-width="4"><rect x="136" y="105" width="41" height="30" rx="10"/><rect x="185" y="105" width="41" height="30" rx="10"/><path d="M177 116h8"/></g>' : ''}${mouthSvg}</g>`;
}
function svgRoot(body: string, width = 1920, height = 1080) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 1920 1080">${body}</svg>`;
}
function sideProfile(character: AvatarCharacter): string {
  return `<g transform="translate(690 70) scale(1.4)"><ellipse cx="190" cy="605" rx="110" ry="17" fill="#071C33" opacity=".12"/><path d="M173 412v160M207 412v160" stroke="#25364A" stroke-width="35" stroke-linecap="round"/><path d="M171 583h42M207 583h39" stroke="#142337" stroke-width="22" stroke-linecap="round"/><rect x="137" y="208" width="100" height="225" rx="38" fill="${character.costume}"/><path d="M181 237q43 76 22 130" stroke="${character.costume}" stroke-width="34" fill="none" stroke-linecap="round"/><circle cx="202" cy="370" r="19" fill="${character.skin}"/><rect x="171" y="173" width="36" height="48" rx="12" fill="${character.skin}"/><path d="M135 111q-3-75 64-72q58 4 50 82l14 21-25 7q-3 45-44 48q-49-3-59-86Z" fill="${character.skin}"/><path d="M135 132q-31-91 53-99q70-1 63 74q-31-4-53-23q-17 29-50 44Z" fill="${character.hair}"/><circle cx="225" cy="121" r="5" fill="#192B3C"/><path d="M231 160h15" stroke="#4A2630" stroke-width="4"/>${character.glasses ? '<path d="M210 108h31v27h-31Z" fill="none" stroke="#193143" stroke-width="4"/>' : ''}</g>`;
}
const background = (theme: RenderTheme) =>
  `<rect width="1920" height="1080" fill="${theme.background}"/><rect x="0" y="0" width="1920" height="120" fill="${theme.palette?.header ?? '#073D68'}"/><path d="M0 935H1920" stroke="${theme.palette?.line ?? '#C8DCEC'}" stroke-width="3"/><circle cx="1700" cy="260" r="240" fill="${theme.accent}" opacity=".045"/>`;

export async function buildAvatarKit(
  outputRoot: string,
  theme: RenderTheme,
  options: {
    packId?: string;
    characters?: AvatarCharacter[];
    cast?: { characterId: string; name: string; role: string; wardrobeLabel: string }[];
  } = {}
): Promise<AvatarKit> {
  const directory = path.resolve(outputRoot),
    packId = safe(options.packId ?? AVATAR_PACK_ID),
    cast = clone(options.characters ?? characters);
  const claimsStyle=packId===CLAIMS_CHARACTER_PACK;
  if(claimsStyle)for(const character of cast){if(character.id==='rae')Object.assign(character,{skin:'#B87858',hair:'#253746',costume:'#087F8C',accent:'#B2E3DA',glasses:false});else Object.assign(character,{skin:'#E2B89D',hair:'#493F58',costume:'#393C70',accent:'#B9B6DF',glasses:true});}
  if (
    cast.length !== 2 ||
    new Set(cast.map((c) => c.id)).size !== 2 ||
    cast.some((c) => !['rae', 'quinn'].includes(c.id))
  )
    throw new Error('avatar_cast_invalid');
  for (const character of cast) {
    const settings = options.cast?.find((c) => c.characterId === character.id);
    if (settings) {
      character.name = settings.name;
      character.wardrobeLabel = settings.wardrobeLabel;
      character.role =
        settings.role === 'lead' ? 'Team lead' : settings.role === 'guide' ? 'Platform guide' : settings.role;
    }
    if(claimsStyle)character.role=character.id==='rae'?'Claimant':'Claims adjuster';
  }
  const drawCharacter=(character:AvatarCharacter,state:Parameters<typeof avatarCharacterSvg>[1]={},transform='')=>avatarCharacterSvg(character,{...state,...(claimsStyle?{artStyle:'claims' as const}:{})},transform);
  await mkdir(directory, { recursive: true });
  const files: { path: string; sha256: string }[] = [];
  const put = async (file: string, data: string | Buffer) => {
    await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
    await writeFile(path.join(directory, file), data);
    files.push({ path: file, sha256: sha256(data) });
  };
  const rig = {
    schemaVersion: '1.0.0',
    rigVersion: claimsStyle?CLAIMS_ART_VERSION:AVATAR_ADAPTER_VERSION,
    normalizedCanvas: [360, 640],
    anchors: {
      head: [181, 123],
      neck: [181, 208],
      shoulderLeft: [112, 236],
      shoulderRight: [250, 235],
      hipLeft: [143, 405],
      hipRight: [217, 405],
      feet: [181, 590]
    },
    constraints: {
      preserveCharacterGeometry: true,
      shoulderRotationDegrees: [-75, 75],
      elbowBendDegrees: [0, 145],
      armMaximumReach: 175,
      noLimbStretch: true,
      noFaceWarp: true
    },
    poses: ['neutral', 'present', 'think', 'point', 'listen'],
    expressions: ['neutral', 'curious', 'concerned', 'pleased'],
    mouthShapes: mouthOrder,
    mouthTiming:
      'Procedural utterance envelope unless an explicit timed mouth cue file is supplied; never represented as forced phoneme alignment.'
  };
  await put('rig.json', json(rig));
  for (const c of cast) {
    await put(`characters/${c.id}/definition.json`, json(c));
    await put(`characters/${c.id}/front.svg`, svgRoot(drawCharacter(c, {}, 'translate(650 90) scale(1.4)')));
    await put(`characters/${c.id}/side.svg`, svgRoot(claimsStyle?claimsCharacterSideSvg(c):sideProfile(c)));
    await put(
      `characters/${c.id}/poses.svg`,
      svgRoot(
        ['neutral', 'present', 'think', 'point', 'listen']
          .map(
            (pose, i) =>
              drawCharacter(c, { pose: pose as Pose }, `translate(${i * 370} 190) scale(.9)`) +
              textBlock(pose, i * 370 + 110, 850, 20, 28, '#153C5C')
          )
          .join('')
      )
    );
    await put(
      `characters/${c.id}/expressions.svg`,
      svgRoot(
        ['neutral', 'curious', 'concerned', 'pleased']
          .map(
            (expression, i) =>
              drawCharacter(c, { expression: expression as Expression }, `translate(${i * 465 + 10} 180)`) +
              textBlock(expression, i * 465 + 110, 850, 20, 28, '#153C5C')
          )
          .join('')
      )
    );
    await put(
      `characters/${c.id}/mouths.svg`,
      svgRoot(
        mouthOrder
          .map(
            (mouth, i) =>
              drawCharacter(c, { mouth }, `translate(${i * 316} 220) scale(.8)`) +
              textBlock(mouth, i * 316 + 100, 850, 12, 28, '#153C5C')
          )
          .join('')
      )
    );
  }
  await put(
    'props.svg',
    svgRoot(
      '<g fill="#EAF6FC" stroke="#0077B3" stroke-width="6"><rect x="100" y="200" width="400" height="300" rx="30"/><path d="M150 280h300M150 350h220M150 420h260"/><circle cx="850" cy="350" r="150"/><path d="M850 260v100l70 60"/><path d="M1300 200l170 60v160q-40 100-170 150q-130-50-170-150V260Z"/></g>'
    )
  );
  await put('backgrounds/briefing-room.svg', svgRoot(background(theme)));
  await put(
    'palette-lighting.json',
    json({
      theme,
      lighting: 'Soft flat illustration, fixed top-left highlight, no photographic realism.',
      source: 'Original authored vector geometry and theme values; not Microsoft or Progressive artwork.'
    })
  );
  await put(
    'character-bible.md',
    claimsStyle?`# ${cast.map(character=>character.name).join(' & ')} — original claims conversation\n\n${cast[0].name} is the claimant and ${cast[1].name} is the accountable human adjuster. This is original editorial character art with plain role badges, not a real spokesperson or brand uniform. Speaker gestures never mirror onto the listener. Restrained nods and asynchronous blinks support authored dialogue beats. Preserve silhouettes, skin, wardrobe and facial anchors across frames. Speech mouth shapes are illustrative unless a measured timing source is explicitly supplied.\n`:'# Rae & Quinn — original office cast\n\nRae is the inquisitive team lead; Quinn is the practical platform guide. Their clothing labels identify roles, not brands. Preserve face, body, skin, hair and wardrobe geometry across shots. Expressions change eyebrows, eyes and mouth only. Arm poses use fixed shoulder/elbow/hand paths within the documented reach. Side views are editable stylized profiles, not anatomical claims.\n\nNo third-party likenesses, trademarks, proprietary Bob, Clippy or CAT assets are included.\n'
  );
  await put(
    'LICENSE.txt',
    'CC0-1.0 — Original Rae and Quinn procedural character geometry, rig, pose/expression/mouth sheets, props and backgrounds authored for a2swe. No third-party artwork is included. Source evidence, brand names and authentic demonstration footage keep their own separate provenance and are not covered by this asset license.\nhttps://creativecommons.org/publicdomain/zero/1.0/\n'
  );
  await put(
    'attribution.json',
    json({
      schemaVersion: '1.0.0',
      packId,
      origin: 'Original procedural artwork authored in a2swe',
      license: 'CC0-1.0',
      likenessSource: null,
      copiedAssets: [],
      review: 'generated_asset_evaluation_candidate',
      sourceDocumentsIncluded: false
    })
  );
  await put(
    'storyboard-template.json',
    json({
      schemaVersion: '1.0.0',
      cast: cast.map((c) => c.id),
      beats: ['setup', 'friction', 'intervention', 'outcome'].map((beat, i) => ({
        beatId: beat,
        shot: i === 2 ? 'hybrid' : 'character',
        pose: ['neutral', 'think', 'point', 'present'][i],
        evidenceRefs: [],
        disclosure: 'Illustrated scenario — not product UI'
      })),
      instruction:
        'Populate only from validated SceneIR/PerformanceIR. Real source footage keeps its hash, original URI and frame mapping.'
    })
  );
  const contact = await sharp(
    Buffer.from(
      svgRoot(
        background(theme) +
          cast
            .map(
              (c, i) =>
                drawCharacter(
                  c,
                  { pose: i ? 'present' : 'think', expression: i ? 'pleased' : 'curious' },
                  `translate(${350 + i * 700} 180) scale(1.15)`
                ) + textBlock(`${c.name} · ${c.role}`, 440 + i * 700, 990, 28, 35, theme.foreground, 1, 700)
            )
            .join('')
      )
    )
  )
    .png()
    .toBuffer();
  await put('contact-sheet.png', contact);
  const kit: AvatarKit = {
    schemaVersion: '1.0.0',
    packId,
    directory,
    rigVersion: claimsStyle?CLAIMS_ART_VERSION:AVATAR_ADAPTER_VERSION,
    characters: cast,
    files,
    inventoryDigest: digest(files),
    license: 'CC0-1.0'
  };
  validateAvatarDocument('AvatarKit', kit);
  await writeFile(path.join(directory, 'inventory.json'), json(kit));
  return kit;
}

function validateTiming(scene: SceneIR, performances: PerformanceIR[], fps: number) {
  safe(scene.sceneId);
  if (
    !Number.isInteger(fps) ||
    fps < 1 ||
    fps > 60 ||
    !Number.isInteger(scene.startFrame) ||
    scene.startFrame < 0 ||
    !Number.isInteger(scene.durationFrames) ||
    scene.durationFrames < 1
  )
    throw new Error('avatar_invalid_frame_timing');
  if (!['character', 'hybrid', 'evidence', 'demo'].includes(scene.shotType))
    throw new Error('avatar_invalid_shot_type');
  for (const p of performances)
    if (
      p.sceneId !== scene.sceneId ||
      !Number.isInteger(p.startFrame) ||
      p.startFrame < scene.startFrame ||
      !Number.isInteger(p.durationFrames) ||
      p.durationFrames < 1 ||
      p.startFrame + p.durationFrames > scene.startFrame + scene.durationFrames
    )
      throw new Error('avatar_utterance_outside_scene');
  for (const state of scene.characterStates)
    if (
      !characters.some((c) => c.id === state.characterId) ||
      !['neutral', 'present', 'think', 'point', 'listen'].includes(state.pose) ||
      !['neutral', 'curious', 'concerned', 'pleased'].includes(state.expression) ||
      state.wardrobeLabel.length > 16
    )
      throw new Error('avatar_character_state_invalid');
}
async function verifyKit(kit: AvatarKit, scene: SceneIR): Promise<{ path: string; sha256: string }[]> {
  const relevant = kit.files.filter(
    (f) =>
      f.path === 'rig.json' ||
      f.path === 'props.svg' ||
      f.path.startsWith('backgrounds/') ||
      scene.characterStates.some((c) => f.path === `characters/${c.characterId}/definition.json`)
  );
  for (const f of relevant)
    if ((await sha256File(path.join(kit.directory, f.path))) !== f.sha256)
      throw new Error(`avatar_kit_tampered: ${f.path}`);
  return relevant;
}
async function copyVerified(directory: string, outputDirectory: string, files: { path: string; sha256: string }[]) {
  await mkdir(outputDirectory, { recursive: true });
  for (const f of files) {
    const source = path.join(directory, f.path),
      destination = path.join(outputDirectory, f.path);
    if ((await sha256File(source)) !== f.sha256) throw new Error(`avatar_cache_tampered: ${f.path}`);
    if (path.resolve(source) === path.resolve(destination)) continue;
    await mkdir(path.dirname(destination), { recursive: true });
    if (existsSync(destination)) {
      if ((await sha256File(destination)) !== f.sha256) throw new Error(`avatar_output_exists: ${destination}`);
    } else await cp(source, destination, { errorOnExist: true, force: false });
  }
}
function vttTime(frame: number, fps: number): string {
  const ms = Math.round((frame * 1000) / fps);
  return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}
const captionChunkCache = new Map<string,string[]>();
function captionGroupFits(text:string):boolean {
  try {return wrapped(text,100,2).every(line=>measureNarrativeCaptionLine(line)<=1690);}
  catch {return false;}
}
/** Balanced, width-checked groups shared by picture and VTT; a thirteenth word is not orphaned. */
export function avatarCaptionChunks(text: string, maximumWords = 12): string[] {
  if (!Number.isInteger(maximumWords) || maximumWords < 2) throw new Error('avatar_caption_chunk_limit');
  const cacheKey = maximumWords+'\0'+text;
  const cached = captionChunkCache.get(cacheKey);
  if(cached)return [...cached];
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const count = Math.ceil(words.length / maximumWords);
  const base = Math.floor(words.length / count), remainder = words.length % count;
  let offset = 0;
  const balanced = Array.from({ length: count }, (_, index) => {
    const size = base + (index < remainder ? 1 : 0);
    const chunk = words.slice(offset, offset + size).join(' ');
    offset += size;
    return chunk;
  });
  const fit = (chunk:string):string[] => {
    if(captionGroupFits(chunk))return [chunk];
    const group=chunk.split(/\s+/);
    if(group.length<4)throw new Error('avatar_caption_unbreakable_width');
    const middle=Math.ceil(group.length/2);
    return [...fit(group.slice(0,middle).join(' ')),...fit(group.slice(middle).join(' '))];
  };
  const result=balanced.flatMap(fit);
  if(captionChunkCache.size>=2048)captionChunkCache.delete(captionChunkCache.keys().next().value!);
  captionChunkCache.set(cacheKey,result);
  return [...result];
}
export function avatarCaptionCues(performance: Pick<PerformanceIR, 'text' | 'startFrame' | 'durationFrames'>): { text: string; startFrame: number; endFrame: number }[] {
  const chunks = avatarCaptionChunks(performance.text);
  const totalWords = chunks.reduce((total, chunk) => total + chunk.split(/\s+/).length, 0);
  if (performance.durationFrames < chunks.length) throw new Error('avatar_caption_timing_too_short');
  let offset = 0;
  return chunks.map((text, index) => {
    const startFrame = performance.startFrame + Math.floor(offset / totalWords * performance.durationFrames);
    offset += text.split(/\s+/).length;
    const endFrame = index === chunks.length - 1 ? performance.startFrame + performance.durationFrames : performance.startFrame + Math.floor(offset / totalWords * performance.durationFrames);
    return { text, startFrame, endFrame };
  });
}
function cuesFor(performances: PerformanceIR[], fps: number, origin = 0): string {
  return 'WEBVTT\n\n' + performances.flatMap(performance => avatarCaptionCues(performance).map(cue => `${vttTime(cue.startFrame - origin, fps)} --> ${vttTime(cue.endFrame - origin, fps)}\n${cue.text.replaceAll('-->', '→')}\n`)).join('\n');
}

async function loadMouthTimings(performances: PerformanceIR[]): Promise<MouthTimings> {
  const timings: MouthTimings = new Map();
  for (const performance of performances) {
    if (!performance.phonemeTimingRef) continue;
    const file = path.resolve(performance.phonemeTimingRef),
      bytes = await readFile(file),
      document = JSON.parse(bytes.toString('utf8'));
    if (document.schemaVersion !== '1.0.0' || document.timing !== 'utterance-relative' || !Array.isArray(document.cues))
      throw new Error('avatar_mouth_timing_contract');
    let previousEnd = 0;
    for (const cue of document.cues) {
      if (
        !Number.isInteger(cue.startFrame) ||
        !Number.isInteger(cue.endFrame) ||
        cue.startFrame < previousEnd ||
        cue.endFrame <= cue.startFrame ||
        cue.endFrame > performance.durationFrames ||
        !mouthOrder.includes(cue.shape)
      )
        throw new Error('avatar_mouth_timing_range');
      previousEnd = cue.endFrame;
    }
    timings.set(performance.utteranceId, { file, sha256: sha256(bytes), cues: document.cues });
  }
  return timings;
}

export function avatarExpressionForState(expression: Expression, emotion?: PerformanceIR['emotionHint']): Expression {
  return emotion === 'curious' ? 'curious' : emotion === 'warm' ? 'pleased' : emotion === 'neutral' || emotion === 'dry' ? 'neutral' : expression;
}

/** Measured lines retain every word; fields paginate rather than clip or shrink factual text. */
export function avatarMeasuredPages(text: string, width: number, fontSize: number, maximumLines: number, weight = 600): string[][] {
  const lines: string[] = []; let line = '';
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    if (measureNarrativeCaptionLine(word, fontSize, weight) > width) throw new Error('avatar_text_unbreakable_width');
    if (line && measureNarrativeCaptionLine(`${line} ${word}`, fontSize, weight) > width) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return Array.from({length: Math.max(1, Math.ceil(lines.length / maximumLines))}, (_, i) => lines.slice(i * maximumLines, (i + 1) * maximumLines));
}
function measuredSvg(lines: string[], fullText: string, x: number, baseline: number, width: number, fontSize: number, color: string, maximumLines: number, weight = 600): string {
  const image = renderNarrativeTextOverlay(lines, {width, fontSize, color, maximumLines, weight});
  return `<g aria-label="${esc(fullText)}"><title>${esc(fullText)}</title><image x="${x}" y="${baseline-image.baselineOffset}" width="${image.width}" height="${image.height}" href="${image.dataUri}"/></g>`;
}
function measuredField(text: string, x: number, baseline: number, width: number, fontSize: number, color: string, maximumLines: number, frame: number, duration: number, weight = 600): string {
  const pages = avatarMeasuredPages(text,width,fontSize,maximumLines,weight);
  return measuredSvg(pages[Math.min(pages.length-1,Math.floor(frame/duration*pages.length))],text,x,baseline,width,fontSize,color,maximumLines,weight);
}
function evidenceLayout(scene: SceneIR, options: AvatarRenderOptions) {
  const cards=(options.evidenceCards??[]).filter(card=>evidenceCardMatches(card,scene));
  const fullWidth=scene.characterStates.length===0, width=fullWidth?1660:1030;
  // Setup/payoff links the complete source index; dedicated evidence shots display exact factual sentences.
  const index=cards.length>0&&scene.shotType!=='evidence';
  if(index) {
    const titles=[...new Set(cards.map(card=>card.sourceTitle || 'See source notes'))];
    const text=titles.join('\n');
    const lines=titles.flatMap(title=>avatarMeasuredPages(title,width,28,100).flat());
    const pages=Array.from({length:Math.ceil(lines.length/10)},(_,i)=>({lines:lines.slice(i*10,(i+1)*10),claimIds:cards.map(card=>card.claimId),text}));
    return {kind:'source-index' as const,width,fullWidth,cards,pages};
  }
  const pages=cards.flatMap(card=>{
    const claim=avatarMeasuredPages(card.text,width,32,7),source=avatarMeasuredPages(card.sourceTitle || 'See source notes',width,20,3);
    return Array.from({length:Math.max(claim.length,source.length)},(_,i)=>({claimId:card.claimId,claimLines:claim[Math.min(i,claim.length-1)],sourceLines:source[Math.min(i,source.length-1)],text:card.text,sourceTitle:card.sourceTitle,evidenceIds:card.evidenceIds??[]}));
  });
  return {kind:'exact-claim-pages' as const,width,fullWidth,cards,pages};
}
function computeAvatarTextLayout(scene: SceneIR, options: AvatarRenderOptions) {
  const evidence=evidenceLayout(scene,options);
  const pageWeights=evidence.pages.map(page=>Math.max(1,('claimLines' in page?page.claimLines:page.lines).join(' ').split(/\s+/).length));
  const total=pageWeights.reduce((a,b)=>a+b,0);let prior=0;
  return {font:NARRATIVE_CAPTION_FONT_RECEIPT,caption:{size:32,weight:600,safeWidth:1690,maximumLines:2},label:{text:scene.label,pages:avatarMeasuredPages(scene.label,1760,40,2,700)},disclosure:{text:scene.disclosure,pages:avatarMeasuredPages(scene.disclosure??'Illustrated scenario — not product UI',scene.characterStates.length?1030:1660,17,1,700)},evidence:{...evidence,pages:evidence.pages.map((page,index)=>{const startFrame=Math.floor(prior/total*scene.durationFrames);prior+=pageWeights[index];return {...page,startFrame,endFrame:index===pageWeights.length-1?scene.durationFrames:Math.floor(prior/total*scene.durationFrames)};}),readingRateLimitWordsPerMinute:300,minimumReadingSeconds:evidence.kind==='exact-claim-pages'?evidence.cards.reduce((n,c)=>n+c.text.trim().split(/\s+/).length,0)/5:0}};
}
const textLayoutCache=new Map<string,ReturnType<typeof computeAvatarTextLayout>>();
export function avatarTextLayout(scene: SceneIR, options: AvatarRenderOptions) {
 const key=digest({label:scene.label,disclosure:scene.disclosure,durationFrames:scene.durationFrames,shotType:scene.shotType,evidenceRefs:scene.evidenceRefs,characters:scene.characterStates.length,cards:options.evidenceCards??[],font:NARRATIVE_CAPTION_FONT_RECEIPT.sha256});
 const cached=textLayoutCache.get(key);if(cached)return cached;
 const result=computeAvatarTextLayout(scene,options);textLayoutCache.set(key,result);
 if(textLayoutCache.size>256)textLayoutCache.delete(textLayoutCache.keys().next().value!);
 return result;
}

function frameSvg(
  scene: SceneIR,
  performances: PerformanceIR[],
  kit: AvatarKit,
  theme: RenderTheme,
  options: AvatarRenderOptions,
  frame: number,
  demoPng?: Buffer,
  mouthTimings: MouthTimings = new Map()
): string {
  const globalFrame = scene.startFrame + frame,
    active = performances.find((p) => globalFrame >= p.startFrame && globalFrame < p.startFrame + p.durationFrames),
    hybrid = options.mode === 'hybrid',
    fullDemo = !!demoPng && (!hybrid||kit.packId===CLAIMS_CHARACTER_PACK);
  const claimsStyle=kit.packId===CLAIMS_CHARACTER_PACK;
  if(options.artDirection===CLAIMS_STUDIO && !demoPng){
    const cue=active && avatarCaptionCues(active).find(item=>globalFrame>=item.startFrame&&globalFrame<item.endFrame);
    return claimsStudioFrame({film:scene.variantId==='hybrid'?'hybrid':'character',id:scene.sceneId,
      seconds:frame/options.fps,duration:scene.durationFrames/options.fps,speaker:performances[0]?.speakerId,
      caption:cue?renderNarrativeCaptionOverlay(cue.text).lines.join('\n'):'',internal:options.distribution==='internal',width:options.width,height:options.height});
  }
  const evidenceBoard = scene.shotType === 'evidence' && !demoPng;
  const cardsOnly = evidenceBoard && scene.characterStates.length === 0;
  const ink = theme.foreground,
    blue = theme.accent,
    panel = theme.palette?.paper ?? '#FFFFFF';
  const disclosure = demoPng
    ? normalizedDemos(options).find((d) => d.clipId === scene.demoClipRef)?.sourceKind === 'test-footage'
      ? 'Test footage — original generated pattern'
      : 'Authentic source footage — see timestamp mapping'
    : (scene.disclosure ?? 'Illustrated scenario — not product UI');
  let body =
    background(theme) +
    textBlock(
      hybrid
        ? 'HYBRID · EVIDENCE INTO ACTION'
        : `CHARACTER STORY · ${kit.characters.map((c) => c.name.toUpperCase()).join(' & ')}`,
      78,
      76,
      80,
      32,
      '#FFFFFF',
      1,
      700
    );
  if (options.distribution === 'internal') body += textBlock('INTERNAL', 1640, 74, 15, 25, '#FFFFFF', 1, 700);
  body += measuredField(scene.label,78,183,1760,40,ink,2,frame,scene.durationFrames,700);
  if(claimsStyle&&!hybrid&&!fullDemo&&!evidenceBoard)body+=claimsActorPanels(active?.speakerId,blue);
  const states = scene.characterStates.slice(0, 2);
  states.forEach((state, i) => {
    const definition = kit.characters.find((c) => c.id === state.characterId)!;
    const talking = active?.speakerId === state.characterId,
      relative = active ? globalFrame - active.startFrame : 0;
    const cue = talking?active?.gestureCues.filter((c) => c.frame <= relative).at(-1):undefined;
    const pose =
      cue?.gesture === 'rest' ? 'neutral' : cue?.gesture === 'nod' ? state.pose : (cue?.gesture ?? state.pose);
    const timedMouth = active ? mouthTimings.get(active.utteranceId) : undefined;
    const localMouth = !talking
      ? 'rest'
      : timedMouth
        ? (timedMouth.cues.find((c) => relative >= c.startFrame && relative < c.endFrame)?.shape ?? 'rest')
        : mouthOrder[Math.floor(relative / Math.max(2, Math.round(options.fps / 8))) % mouthOrder.length];
    const scale = fullDemo ? claimsStyle?.28:.34 : hybrid ? 0.78 : claimsStyle?.93:.88,
      left = fullDemo ? 15 + i * 1760 : hybrid ? 50 + i * 275 : claimsStyle?350+i*850:300 + i * 820;
    // Keep the sole baseline fixed. Speech animation belongs to the face/rig,
    // not a vertical translation of the entire character and its contact shadow.
    const bob = 0;
    const seconds = relative / options.fps;
    const beats = claimsStyle && talking ? Math.sin(seconds * 3.2) * Math.sin(seconds * 1.1) : 0;
    body += avatarCharacterSvg(
      definition,
      {
        pose: claimsStyle && !talking && pose === 'present' ? 'listen' : pose as Pose,
        expression: avatarExpressionForState(state.expression, talking ? active?.emotionHint : undefined),
        wardrobeLabel: state.wardrobeLabel,
        mouth: localMouth,
        blink: (frame+i*61) % 137 < 3,
        ...(claimsStyle?{artStyle:'claims' as const,speaking:talking,armBeat:beats*12,headTilt:cue?.gesture==='nod'&&relative-cue.frame<options.fps*.7?Math.sin((relative-cue.frame)/options.fps/.7*Math.PI*2)*3:!talking&&active&&relative<options.fps*.8?Math.sin(relative/options.fps/.8*Math.PI)*1.5:beats*3}:{})
      },
      `translate(${left} ${fullDemo ? 705 : hybrid ? 365 : 250 + bob}) scale(${scale})`
    );
    if (!fullDemo)
      body += textBlock(
        `${definition.name} · ${definition.role}`,
        left + 80 * scale,
        hybrid ? 885 : 832,
        32,
        hybrid ? 23 : 25,
        ink,
        1,
        700
      );
  });
  if ((hybrid&&!fullDemo) || evidenceBoard) {
    body += `<rect x="${cardsOnly ? 80 : 695}" y="270" width="${cardsOnly ? 1765 : 1150}" height="610" rx="32" fill="${panel}" stroke="${theme.palette?.line ?? '#CBDCE9'}" stroke-width="3"/>`;
    if (demoPng)
      body += `<image x="720" y="295" width="1100" height="505" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${demoPng.toString('base64')}"/>`;
    else {
      const layout = avatarTextLayout(scene,options).evidence,cards=layout.cards;
      body += textBlock(
        cards.length ? layout.kind==='source-index'?'SOURCES FOR THIS SCENE':'SUPPORTED EVIDENCE' : 'ILLUSTRATED WORKFLOW',
        cardsOnly ? 125 : 740,
        330,
        48,
        25,
        blue,
        1,
        700
      );
      if (cards.length) {
        const schedule=avatarTextLayout(scene,options).evidence.pages;
        const pageIndex=Math.max(0,schedule.findIndex(page=>frame>=page.startFrame&&frame<page.endFrame));
        const x=cardsOnly?130:745;
        const page=layout.pages[pageIndex];
        if('lines' in page)body+=measuredSvg(page.lines,page.text,x,385,layout.width,28,ink,10);
        else body+=measuredSvg(page.claimLines,page.text,x,405,layout.width,32,ink,7)+measuredSvg(page.sourceLines,`${page.claimId} · ${page.sourceTitle}`,x,735,layout.width,20,theme.palette?.muted??'#536B7C',3);
        body+=measuredSvg([`${pageIndex+1} / ${layout.pages.length} · ${cards.length} supported claim${cards.length===1?'':'s'}`],'Evidence page counter',x,820,layout.width,18,blue,1);
      }
      else
        body +=
          '<g fill="none" stroke="#0077B3" stroke-width="6"><rect x="775" y="440" width="235" height="170" rx="25"/><path d="M1025 525h85m-20-20 20 20-20 20"/><rect x="1130" y="440" width="235" height="170" rx="25"/><path d="M1385 525h85m-20-20 20 20-20 20"/><rect x="1490" y="440" width="235" height="170" rx="25"/></g>' +
          textBlock('Prepare', 825, 540, 16, 29, ink, 1, 700) +
          textBlock('Review', 1185, 540, 16, 29, ink, 1, 700) +
          textBlock('Receipt', 1540, 540, 16, 29, ink, 1, 700);
    }
    body += measuredField(disclosure,cardsOnly?130:745,855,cardsOnly?1660:1030,17,blue,1,frame,scene.durationFrames,700);
  } else if (fullDemo)
    body +=
      `<rect x="180" y="255" width="1560" height="625" rx="24" fill="${panel}" stroke="${theme.palette?.line ?? '#CBDCE9'}" stroke-width="3"/><image x="195" y="268" width="1530" height="595" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${demoPng!.toString('base64')}"/>` +
      textBlock(disclosure, 190, 918, 100, 22, blue, 1, 700);
  else body += measuredField(disclosure,78,1033,1760,21,ink,1,frame,scene.durationFrames);
  if (!hybrid && scene.evidenceRefs.length) {
    const titles=[...new Set(avatarTextLayout(scene,options).evidence.cards.map(card=>card.sourceTitle).filter(Boolean))];
    body += measuredField(titles.length ? `Sources: ${titles.join(' · ')}` : 'See source notes',78,1058,1760,15,ink,1,frame,scene.durationFrames);
  }
  const caption = active?.text ? avatarCaptionCues(active).find(cue => globalFrame >= cue.startFrame && globalFrame < cue.endFrame)?.text ?? '' : '';
  if (caption)
    body +=
      `<rect x="80" y="${hybrid || fullDemo || evidenceBoard ? 938 : 875}" width="1760" height="120" rx="20" fill="#071C33" opacity=".96"/>` +
      `<g aria-label="${esc(caption)}"><title>${esc(caption)}</title><image x="115" y="${(hybrid||fullDemo||evidenceBoard?985:922)-32}" width="1690" height="${renderNarrativeCaptionOverlay(caption).height}" href="${renderNarrativeCaptionOverlay(caption).dataUri}"/></g>`;
  body += `<rect x="0" y="1070" width="${(1920 * (frame + 1)) / scene.durationFrames}" height="10" fill="${blue}"/>`;
  return svgRoot(body, options.width ?? 1920, options.height ?? 1080);
}

function evidenceCardMatches(card: AvatarEvidenceCard, scene: SceneIR): boolean {
  return (
    scene.evidenceRefs.includes(card.claimId) || (card.evidenceIds ?? []).some((id) => scene.evidenceRefs.includes(id))
  );
}
function normalizedDemos(options: AvatarRenderOptions): LocalDemoAsset[] {
  return (options.demoAssets ?? []).map((input) => {
    const demo: LocalDemoAsset =
      'sourceSha256' in input
        ? {
            clipId: input.clipId,
            sourcePath: input.sourcePath,
            sha256: input.sourceSha256,
            sourceUri: input.sourceUri,
            inFrame: input.inFrame,
            outFrame: input.outFrame,
            fps: input.sourceFps,
            playbackRate: input.playbackRate,
            status: input.approval === 'review' ? 'pending' : input.approval,
            freezeHoldFrames: input.freezeHoldFrames,
            cropKeyframes: input.cropKeyframes,
            callouts: input.callouts,
            sourceKind: input.sourceKind ?? 'recorded-demo'
          }
        : clone(input);
    if (!path.isAbsolute(demo.sourcePath) && !options.projectRoot)
      throw new Error('avatar_demo_relative_source_requires_project_root');
    demo.sourcePath = path.resolve(options.projectRoot ?? '.', demo.sourcePath);
    return demo;
  });
}
function cropAt(demo: LocalDemoAsset, sourceFrame: number): { x: number; y: number; width: number; height: number } {
  const keys = [...(demo.cropKeyframes ?? [])].sort((a, b) => a.frame - b.frame);
  if (!keys.length) return { x: 0, y: 0, width: 1, height: 1 };
  const left = keys.filter((k) => k.frame <= sourceFrame).at(-1) ?? keys[0],
    right = keys.find((k) => k.frame > sourceFrame) ?? left;
  const t =
    right.frame === left.frame ? 0 : Math.min(1, Math.max(0, (sourceFrame - left.frame) / (right.frame - left.frame)));
  return {
    x: left.x + (right.x - left.x) * t,
    y: left.y + (right.y - left.y) * t,
    width: left.width + (right.width - left.width) * t,
    height: left.height + (right.height - left.height) * t
  };
}
interface DemoFrame {
  file: string;
  sourceFrame: number;
  crop: { x: number; y: number; width: number; height: number };
  freeze: boolean;
  extraHold: boolean;
  callout: string | null;
}
async function demoFrames(
  scene: SceneIR,
  options: AvatarRenderOptions,
  directory: string
): Promise<DemoFrame[] | null> {
  if (!scene.demoClipRef) return null;
  const demo = normalizedDemos(options).find((d) => d.clipId === scene.demoClipRef);
  if (!demo) throw new Error('avatar_demo_missing');
  if (demo.status === 'rejected') throw new Error('avatar_rejected_demo');
  if ((await sha256File(demo.sourcePath)) !== demo.sha256) throw new Error('avatar_demo_digest_mismatch');
  if (
    !Number.isInteger(demo.inFrame) ||
    !Number.isInteger(demo.outFrame) ||
    demo.inFrame < 0 ||
    demo.outFrame <= demo.inFrame ||
    demo.fps <= 0 ||
    (demo.playbackRate ?? 1) <= 0
  )
    throw new Error('avatar_demo_timing_invalid');
  for (const crop of demo.cropKeyframes ?? [])
    if (
      crop.frame < demo.inFrame ||
      crop.frame >= demo.outFrame ||
      crop.x < 0 ||
      crop.y < 0 ||
      crop.width <= 0 ||
      crop.height <= 0 ||
      crop.x + crop.width > 1.000001 ||
      crop.y + crop.height > 1.000001
    )
      throw new Error('avatar_demo_crop_invalid');
  for (const callout of demo.callouts ?? [])
    if (
      callout.frame < demo.inFrame ||
      callout.frame >= demo.outFrame ||
      !callout.claimRefs.length ||
      !callout.claimRefs.some((id) =>
        options.evidenceCards?.some(
          (c) =>
            c.claimId === id &&
            c.text.toLowerCase().replace(/\s+/g, ' ').includes(callout.text.toLowerCase().replace(/\s+/g, ' '))
        )
      )
    )
      throw new Error('avatar_callout_evidence_missing');
  const output = path.join(directory, 'demo');
  await mkdir(output, { recursive: true });
  const ffmpeg = options.ffmpegPath ?? process.env.FFMPEG_PATH ?? 'ffmpeg';
  const run = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(demo.inFrame / demo.fps),
      '-i',
      demo.sourcePath,
      '-t',
      String((demo.outFrame - demo.inFrame) / demo.fps),
      '-vf',
      `fps=${demo.fps}`,
      '-start_number',
      '0',
      '-y',
      path.join(output, '%06d.png')
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 10 * 60 * 1000 }
  );
  if (run.error || run.status !== 0)
    throw new Error(`avatar_demo_decode_failed: ${run.error?.message ?? run.stderr.slice(-1000)}`);
  const playbackFrames = Math.ceil(
    ((demo.outFrame - demo.inFrame) / demo.fps / (demo.playbackRate ?? 1)) * options.fps
  );
  return Array.from({ length: scene.durationFrames }, (_, frame) => {
    const sourceFrame = Math.min(
      demo.outFrame - 1,
      demo.inFrame + Math.floor((frame / options.fps) * demo.fps * (demo.playbackRate ?? 1))
    );
    const callout =
      (demo.callouts ?? []).filter((c) => c.frame <= sourceFrame && sourceFrame - c.frame < demo.fps * 3).at(-1)
        ?.text ?? null;
    return {
      file: path.join(output, `${String(sourceFrame - demo.inFrame).padStart(6, '0')}.png`),
      sourceFrame,
      crop: cropAt(demo, sourceFrame),
      freeze: frame >= playbackFrames,
      extraHold: frame >= playbackFrames + (demo.freezeHoldFrames ?? 0),
      callout
    };
  });
}
async function processDemoFrame(frame: DemoFrame): Promise<Buffer> {
  const bytes = await readFile(frame.file),
    metadata = await sharp(bytes).metadata();
  if (!metadata.width || !metadata.height) throw new Error('avatar_demo_frame_invalid');
  const left = Math.round(frame.crop.x * metadata.width),
    top = Math.round(frame.crop.y * metadata.height),
    width = Math.min(metadata.width - left, Math.max(1, Math.round(frame.crop.width * metadata.width))),
    height = Math.min(metadata.height - top, Math.max(1, Math.round(frame.crop.height * metadata.height)));
  let image = sharp(bytes)
    .extract({ left, top, width, height })
    .resize(1100, 505, { fit: 'contain', background: '#071C33' });
  if (frame.callout) {
    const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="505"><rect x="20" y="365" width="1060" height="120" rx="12" fill="#FFFFFF" opacity=".96"/>${textBlock(frame.callout, 45, 408, 66, 27, '#143A54', 2, 700)}</svg>`;
    image = image.composite([{ input: Buffer.from(overlay), left: 0, top: 0 }]);
  }
  return image.png().toBuffer();
}

export async function renderAvatarScene(
  scene: SceneIR,
  performances: PerformanceIR[],
  kit: AvatarKit,
  theme: RenderTheme,
  options: AvatarRenderOptions
): Promise<AvatarSceneRender> {
  validateTiming(scene, performances, options.fps);
  const textLayout=avatarTextLayout(scene,options);
  if(scene.shotType==='evidence'&&textLayout.evidence.minimumReadingSeconds>scene.durationFrames/options.fps+.05)
    throw new Error(`avatar_evidence_reading_budget: ${scene.sceneId} needs at least ${Math.ceil(textLayout.evidence.minimumReadingSeconds*options.fps)} frames for exact claim text`);
  if (
    scene.shotType === 'evidence' &&
    !scene.demoClipRef &&
    !(options.evidenceCards ?? []).some((c) => evidenceCardMatches(c, scene))
  )
    throw new Error('avatar_evidence_cards_missing');
  for (const used of [
    kit.packId,
    scene.backgroundRef,
    ...scene.props,
    ...(scene.demoClipRef ? [scene.demoClipRef] : [])
  ])
    if (options.assetStatuses?.[used] === 'rejected') throw new Error(`avatar_rejected_asset: ${used}`);
  const relevantFiles = await verifyKit(kit, scene),
    engineSha256 = await sha256File(fileURLToPath(import.meta.url)),
    mouthTimings = await loadMouthTimings(performances);
  const demos = normalizedDemos(options).filter((d) => d.clipId === scene.demoClipRef);
  for (const demo of demos)
    if ((await sha256File(demo.sourcePath)) !== demo.sha256) throw new Error('avatar_demo_digest_mismatch');
  const localScene = { ...scene, startFrame: 0 },
    localPerformances = performances.map((p) => ({
      ...p,
      startFrame: p.startFrame - scene.startFrame,
      phonemeTimingRef: p.phonemeTimingRef ? (mouthTimings.get(p.utteranceId)?.sha256 ?? null) : null
    }));
  const dependencyDigest = digest({
    adapter: AVATAR_ADAPTER_VERSION,
    engineSha256,
    ...(options.artDirection===CLAIMS_STUDIO?{artDirection:CLAIMS_STUDIO,studioSha256:await sha256File(fileURLToPath(new URL('./claims-studio.ts',import.meta.url)))}:{}),
    ...(kit.packId===CLAIMS_CHARACTER_PACK?{artEngineSha256:await sha256File(fileURLToPath(new URL('./avatar-claims-art.ts',import.meta.url)))}:{}),
    textEngineSha256: sha256(readFileSync(new URL('./narrative-caption-font.ts',import.meta.url))),
    bundledTextFont: NARRATIVE_CAPTION_FONT_RECEIPT,
    scene: localScene,
    performances: localPerformances,
    mouthTimings: [...mouthTimings].map(([utteranceId, entry]) => ({
      utteranceId,
      sha256: entry.sha256,
      cues: entry.cues
    })),
    rigVersion: kit.rigVersion,
    characters: kit.characters.filter((c) => scene.characterStates.some((s) => s.characterId === c.id)),
    relevantFiles,
    theme,
    fps: options.fps,
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    mode: options.mode,
    distribution: options.distribution ?? 'external',
    demoAssets: demos.map(({ sourcePath, ...d }) => d),
    evidenceCards: options.evidenceCards?.filter((c) => evidenceCardMatches(c, scene)) ?? [],
    sharp: sharp.versions
  });
  const cache = path.join(
      path.resolve(options.cacheDirectory),
      `${safe(scene.sceneId)}-${dependencyDigest.slice(0, 20)}`
    ),
    manifestFile = path.join(cache, 'scene-manifest.json');
  const outputDirectory = path.resolve(options.outputDirectory);
  const result = (cacheHit: boolean, clipSha256: string): AvatarSceneRender => ({
    sceneId: scene.sceneId,
    startFrame: scene.startFrame,
    durationFrames: scene.durationFrames,
    posterPath: path.join(outputDirectory, 'poster.png'),
    clipPath: path.join(outputDirectory, 'scene.mkv'),
    metadataPath: path.join(outputDirectory, 'scene-manifest.json'),
    contactSheetPath: path.join(outputDirectory, 'contact-sheet.png'),
    dependencyDigest,
    cacheHit,
    sha256: clipSha256
  });
  if (existsSync(manifestFile)) {
    const cached = JSON.parse(await readFile(manifestFile, 'utf8'));
    if (cached.dependencyDigest !== dependencyDigest) throw new Error('avatar_cache_key_mismatch');
    const files = [...cached.files, { path: 'scene-manifest.json', sha256: await sha256File(manifestFile) }];
    await copyVerified(cache, outputDirectory, files);
    return result(true, cached.files.find((f: { path: string }) => f.path === 'scene.mkv').sha256);
  }
  await mkdir(cache, { recursive: true });
  const demo = await demoFrames(scene, options, cache),
    ffmpeg = options.ffmpegPath ?? process.env.FFMPEG_PATH ?? 'ffmpeg';
  const encoder = spawn(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+bitexact',
      '-f',
      'image2pipe',
      '-framerate',
      String(options.fps),
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'ffv1',
      '-level',
      '3',
      '-threads',
      '1',
      '-flags:v',
      '+bitexact',
      '-pix_fmt',
      'yuv444p',
      '-map_metadata',
      '-1',
      '-y',
      path.join(cache, 'scene.mkv')
    ],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }
  );
  let stderr = '';
  encoder.stderr.on('data', (data) => {
    stderr = (stderr + data).slice(-4000);
  });
  encoder.stdin.on('error', () => {});
  const completion = new Promise<void>((resolve, reject) => {
    encoder.once('error', reject);
    encoder.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`avatar_encoder_failed: ${stderr}`))));
  });
  completion.catch(() => {});
  const samples = new Map<number, Buffer>(),
    sampleFrames = new Set([0, Math.floor(scene.durationFrames / 2), scene.durationFrames - 1]);
  const frameHashes: string[] = [];
  try {
    for (let frame = 0; frame < scene.durationFrames; frame++) {
      if (options.signal?.aborted) throw new Error('avatar_job_cancelled');
      const demoPng = demo ? await processDemoFrame(demo[frame]) : undefined;
      const svg = frameSvg(scene, performances, kit, theme, options, frame, demoPng, mouthTimings),
        png = await sharp(Buffer.from(svg)).png({ compressionLevel: 3 }).toBuffer();
      frameHashes.push(sha256(png));
      if (sampleFrames.has(frame)) samples.set(frame, png);
      if (options.preserveFrames) {
        await mkdir(path.join(cache, 'frames'), { recursive: true });
        await writeFile(path.join(cache, 'frames', `${String(frame).padStart(6, '0')}.png`), png);
      }
      if (!encoder.stdin.write(png)) await Promise.race([once(encoder.stdin, 'drain'), completion]);
    }
    encoder.stdin.end();
    await completion;
  } catch (error) {
    encoder.kill();
    await completion.catch(() => {});
    throw error;
  }
  const poster = samples.get(Math.floor(scene.durationFrames / 2)) ?? samples.get(0)!;
  await writeFile(path.join(cache, 'poster.png'), poster);
  await writeFile(
    path.join(cache, 'poster.svg'),
    frameSvg(
      scene,
      performances,
      kit,
      theme,
      options,
      Math.floor(scene.durationFrames / 2),
      demo ? await processDemoFrame(demo[Math.floor(scene.durationFrames / 2)]) : undefined,
      mouthTimings
    )
  );
  const thumbnails = await Promise.all(
    [...samples.values()].map((png) => sharp(png).resize(640, 360).png().toBuffer())
  );
  const contact = await sharp({
    create: { width: 640 * thumbnails.length, height: 360, channels: 3, background: '#FFFFFF' }
  })
    .composite(thumbnails.map((input, i) => ({ input, left: i * 640, top: 0 })))
    .png()
    .toBuffer();
  await writeFile(path.join(cache, 'contact-sheet.png'), contact);
  await writeFile(path.join(cache, 'captions.vtt'), cuesFor(performances, options.fps, scene.startFrame));
  await writeFile(
    path.join(cache, 'frame-hashes.json'),
    json({ hashes: frameHashes, frameCount: frameHashes.length, preserved: options.preserveFrames === true })
  );
  const studio=options.artDirection===CLAIMS_STUDIO&&!demo;
  await writeFile(path.join(cache,'text-layout.json'),json(studio
    ? {artDirection:CLAIMS_STUDIO,shot:scene.sceneId,speaker:performances[0]?.speakerId,captionTiming:'captions.vtt',editorialNotes:scene.disclosure}
    : avatarTextLayout(scene,options)));
  const fileNames = ['scene.mkv', 'poster.png', 'poster.svg', 'contact-sheet.png', 'captions.vtt', 'frame-hashes.json', 'text-layout.json'];
  const files = await Promise.all(
    fileNames.map(async (file) => ({ path: file, sha256: await sha256File(path.join(cache, file)) }))
  );
  const mapping = {
    schemaVersion: '1.0.0',
    adapterVersion: AVATAR_ADAPTER_VERSION,
    dependencyDigest,
    sceneId: scene.sceneId,
    startFrame: 0,
    durationFrames: scene.durationFrames,
    fps: options.fps,
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    mode: options.mode,
    distribution: options.distribution ?? 'external',
    evidenceRefs: scene.evidenceRefs,
    characterStates: scene.characterStates,
    mouthTiming: studio ? 'Off-camera voice performance; no face or mouth is rendered.' : mouthTimings.size
      ? `Explicit utterance-relative mouth cues, source hashes ${[...mouthTimings.values()].map((t) => t.sha256).join(', ')}; no additional phoneme-alignment claim.`
      : 'Procedural utterance envelope; no forced phoneme alignment asserted.',
    captionTiming: 'Uniform word groups within measured utterance boundaries; no word-level alignment asserted.',
    disclosure: demo
      ? demos[0].sourceKind === 'test-footage'
        ? 'Test footage — original generated pattern'
        : 'Authentic source footage; mapping retained'
      : (scene.disclosure ?? 'Illustrated scenario — not product UI'),
    demo: demo
      ? {
          ...demos[0],
          sourcePath: path.basename(demos[0].sourcePath),
          frameMapping: demo.map((d, outputFrame) => ({
            outputFrame,
            outputTimeSeconds: outputFrame / options.fps,
            sourceFrame: d.sourceFrame,
            sourceTimeSeconds: d.sourceFrame / demos[0].fps,
            crop: d.crop,
            freeze: d.freeze,
            extraHoldBeyondEDL: d.extraHold,
            callout: d.callout
          }))
        }
      : null,
    files
  };
  validateAvatarDocument('AvatarSceneManifest', mapping);
  await writeFile(manifestFile, json(mapping));
  await copyVerified(cache, outputDirectory, [
    ...files,
    { path: 'scene-manifest.json', sha256: await sha256File(manifestFile) }
  ]);
  return result(false, files.find((f) => f.path === 'scene.mkv')!.sha256);
}

export async function renderAvatarTimeline(
  input: AvatarTimelineInput
): Promise<{
  scenes: AvatarSceneRender[];
  videoPath: string;
  captionPath: string;
  evidencePath: string;
  manifestPath: string;
}> {
  const scenes = input.scenes.filter((s) => s.variantId === input.mode).sort((a, b) => a.startFrame - b.startFrame);
  if (!scenes.length) throw new Error('avatar_no_scenes');
  const origin = scenes[0].startFrame;
  for (let i = 1; i < scenes.length; i++)
    if (scenes[i].startFrame !== scenes[i - 1].startFrame + scenes[i - 1].durationFrames)
      throw new Error('avatar_timeline_gap_or_overlap');
  const outputDirectory = path.resolve(input.outputDirectory);
  await mkdir(outputDirectory, { recursive: true });
  const rendered: AvatarSceneRender[] = [];
  for (const scene of scenes)
    rendered.push(
      await renderAvatarScene(
        scene,
        input.performances.filter((p) => p.sceneId === scene.sceneId),
        input.kit,
        input.theme,
        { ...input, outputDirectory: path.join(outputDirectory, 'scenes', safe(scene.sceneId)) }
      )
    );
  const concatFile = path.join(outputDirectory, 'concat.txt');
  await writeFile(
    concatFile,
    rendered.map((s) => `file '${s.clipPath.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`).join('\n') + '\n'
  );
  const videoPath = path.join(outputDirectory, 'silent.mp4'),
    ffmpeg = input.ffmpegPath ?? process.env.FFMPEG_PATH ?? 'ffmpeg';
  const encode = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+bitexact',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatFile,
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '16',
      '-threads',
      '1',
      '-flags:v',
      '+bitexact',
      '-pix_fmt',
      'yuv420p',
      '-map_metadata',
      '-1',
      '-movflags',
      '+faststart',
      '-y',
      videoPath
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 30 * 60 * 1000 }
  );
  if (encode.error || encode.status !== 0)
    throw new Error(`avatar_timeline_encode_failed: ${encode.error?.message ?? encode.stderr.slice(-2000)}`);
  const performances = input.performances.filter((p) => scenes.some((s) => s.sceneId === p.sceneId));
  const captionPath = path.join(outputDirectory, 'captions.vtt');
  await writeFile(captionPath, cuesFor(performances, input.fps, origin));
  const evidencePath = path.join(outputDirectory, 'source-to-scene.json');
  await writeFile(
    evidencePath,
    json({
      schemaVersion: '1.0.0',
      sourceFrameOrigin: origin,
      scenes: scenes.map((s) => ({
        sceneId: s.sceneId,
        startFrame: s.startFrame - origin,
        durationFrames: s.durationFrames,
        evidenceRefs: s.evidenceRefs,
        demoClipRef: s.demoClipRef,
        disclosure: s.disclosure
        ,textLayout: input.artDirection===CLAIMS_STUDIO && !s.demoClipRef ? {artDirection:CLAIMS_STUDIO,shot:s.sceneId,disclosurePlacement:'editorial notes'} : avatarTextLayout(s,input)
      })),
      performances: performances.map((p) => ({
        utteranceId: p.utteranceId,
        sceneId: p.sceneId,
        speakerId: p.speakerId,
        voiceProfileId: p.voiceProfileId,
        startFrame: p.startFrame - origin,
        durationFrames: p.durationFrames,
        evidenceRefs: p.evidenceRefs
      }))
    })
  );
  const manifestPath = path.join(outputDirectory, 'avatar-timeline.json');
  const timelineManifest = {
    schemaVersion: '1.0.0',
    adapterVersion: AVATAR_ADAPTER_VERSION,
    mode: input.mode,
    distribution: input.distribution ?? 'external',
    fps: input.fps,
    width: input.width ?? 1920,
    height: input.height ?? 1080,
    durationFrames: scenes.at(-1)!.startFrame + scenes.at(-1)!.durationFrames - origin,
    audio: 'Silent picture track; mux role takes before distribution.',
    scenes: rendered.map((s) => ({
      ...s,
      posterPath: path.relative(outputDirectory, s.posterPath).replaceAll('\\', '/'),
      clipPath: path.relative(outputDirectory, s.clipPath).replaceAll('\\', '/'),
      metadataPath: path.relative(outputDirectory, s.metadataPath).replaceAll('\\', '/'),
      contactSheetPath: path.relative(outputDirectory, s.contactSheetPath).replaceAll('\\', '/')
    })),
    files: await Promise.all(
      [videoPath, captionPath, evidencePath].map(async (file) => ({
        path: path.basename(file),
        sha256: await sha256File(file)
      }))
    )
  };
  validateAvatarDocument('AvatarTimelineManifest', timelineManifest);
  await writeFile(manifestPath, json(timelineManifest));
  return { scenes: rendered, videoPath, captionPath, evidencePath, manifestPath };
}

/** Standalone authored Avatar jobs do not require Bob compilation or a Classic release. */
export async function produceAvatarProject(
  projectRoot: string,
  jobFile: string,
  options: { dryRun?: boolean; signal?: AbortSignal } = {}
) {
  return (await import('./avatar-workflow.ts')).produceAvatarProject(projectRoot, jobFile, options);
}
