import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { mkdir, open, readFile, readdir, realpath, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { digest, safeRelativePath, sha256File } from './canonical.ts';
import { readExplicitProjectAudience } from './audience-perspective.ts';
import { containedNarrativePath } from './narrative-paths.ts';
import type { ProjectAudienceSettings } from './audience-types.ts';
import type { NarrativeVariantId } from './bob-narrative.ts';

export const primaryFormats = ['html', 'adaptiveDeck', 'pptx', 'docx', 'pdf', 'png', 'jpeg', 'mp4'] as const;
export interface ArtifactReceipt {
  path: string;
  sha256: string;
  bytes: number;
}
export interface VariantResult {
  id: NarrativeVariantId;
  status: 'pending' | 'failed' | 'ready';
  issue?: string;
  formats: Record<string, ArtifactReceipt>;
  claimIds: string[];
  sourceIds: string[];
  evidenceDigest: string;
  captions?: string;
  contactSheet?: string;
  scenes?: { sceneId: string; startSeconds: number; endSeconds: number }[];
  disclosures?: string[];
  attachments?: ArtifactReceipt[];
}
export interface ReviewAction {
  variantId: NarrativeVariantId;
  reviewer: string;
  scope: string;
  decision: 'approve' | 'reject' | 'promote' | 'annotate';
  notes: string;
  evidenceDigest: string;
}
export interface ReviewDecision extends ReviewAction {
  timestamp: string;
  runId: string;
  decisionId: string;
}
export interface NarrativeReview {
  schemaVersion: '1.0.0';
  runId: string | null;
  status: 'unproduced' | 'partial' | 'ready';
  variants: VariantResult[];
  decisions: ReviewDecision[];
}
const schema = JSON.parse(readFileSync(new URL('../schemas/narrative-release.schema.json', import.meta.url), 'utf8'));
const validator = new Ajv2020({ strict: true, allErrors: true }).addSchema(schema);
export function validateNarrativeRelease(name: string, value: unknown) {
  const check = validator.getSchema(schema.$id + '#/$defs/' + name);
  if (!check || !check(value))
    throw new Error('invalid_narrative_release_contract: ' + name + ' ' + validator.errorsText(check?.errors));
}

export async function jsonFile<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(name, 'utf8')) as T;
}
export async function optionalJson<T>(name: string): Promise<T | undefined> {
  try {
    return await jsonFile<T>(name);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
}
export async function atomicJson(name: string, value: unknown) {
  await mkdir(path.dirname(name), { recursive: true });
  const temp = name + '.' + randomUUID() + '.tmp';
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  await rename(temp, name);
}
export async function containedFile(root: string, relative: string) {
  if (!safeRelativePath(relative)) throw new Error('invalid_narrative_artifact_path: ' + relative);
  const base = await realpath(root),
    full = await realpath(path.join(base, relative)),
    inside = path.relative(base, full);
  if (
    !inside ||
    inside.startsWith('..' + path.sep) ||
    inside === '..' ||
    path.isAbsolute(inside) ||
    !(await stat(full)).isFile()
  )
    throw new Error('narrative_artifact_outside_project');
  return full;
}
export async function receipt(root: string, file: string): Promise<ArtifactReceipt> {
  const relative = path.relative(root, file).split(path.sep).join('/');
  const checked = await containedFile(root, relative);
  return { path: relative, sha256: await sha256File(checked), bytes: (await stat(checked)).size };
}
export function branchPrefix(id: NarrativeVariantId, run: string) {
  return 'release/variants/' + id + '/' + run + '/';
}
async function verifyFormat(file: string, format: string) {
  const handle = await open(file, 'r'),
    header = Buffer.alloc(16);
  try {
    await handle.read(header, 0, header.length, 0);
  } finally {
    await handle.close();
  }
  let valid = false;
  if (format === 'mp4') valid = header.toString('ascii', 4, 8) === 'ftyp';
  if (format === 'pdf') valid = header.toString('ascii', 0, 5) === '%PDF-';
  if (format === 'png') valid = header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (format === 'jpeg') valid = header[0] === 255 && header[1] === 216 && header[2] === 255;
  if (format === 'adaptiveDeck') {
    const doc = await jsonFile<{ slides?: unknown[] }>(file);
    valid = Array.isArray(doc.slides) && doc.slides.length > 0;
  }
  if (format === 'html') valid = /<html\b/i.test(await readFile(file, 'utf8'));
  if (format === 'pptx' || format === 'docx') {
    const zip = await readFile(file);
    valid =
      zip.readUInt32LE(0) === 0x04034b50 &&
      zip.includes(Buffer.from('[Content_Types].xml')) &&
      zip.includes(Buffer.from(format === 'pptx' ? 'ppt/presentation.xml' : 'word/document.xml'));
  }
  if (!valid) throw new Error('narrative_format_invalid: ' + format);
}
async function verifyBranch(root: string, runId: string, row: VariantResult) {
  if (row.status !== 'ready') throw new Error('narrative_variant_incomplete: ' + row.id);
  if (
    primaryFormats.some((format) => !row.formats[format]) ||
    Object.keys(row.formats).length !== primaryFormats.length
  )
    throw new Error('narrative_format_matrix_incomplete');
  const manifest = await jsonFile<VariantResult>(
    await containedFile(root, branchPrefix(row.id, runId) + 'manifest.json')
  );
  if (digest(manifest) !== digest(row)) throw new Error('narrative_branch_manifest_mismatch: ' + row.id);
  for (const item of [...Object.values(row.formats), ...(row.attachments ?? [])]) {
    if (!item.path.startsWith(branchPrefix(row.id, runId))) throw new Error('narrative_branch_path_mismatch');
    const file = await containedFile(root, item.path);
    if (!item.bytes || (await stat(file)).size !== item.bytes || (await sha256File(file)) !== item.sha256)
      throw new Error('narrative_artifact_digest_mismatch: ' + item.path);
  }
  await Promise.all(
    Object.entries(row.formats).map(async ([format, entry]) =>
      verifyFormat(await containedFile(root, entry.path), format)
    )
  );
}
export async function readNarrativeReview(project: string): Promise<NarrativeReview> {
  const index = await optionalJson<NarrativeReview>(path.join(project, 'release', 'variant-parity.json'));
  if (!index) return { schemaVersion: '1.0.0', runId: null, status: 'unproduced', variants: [], decisions: [] };
  validateNarrativeRelease('VariantParityManifest', index);
  if (!index.runId || !/^[a-f0-9]{64}$/.test(index.runId)) throw new Error('invalid_narrative_run_id');
  const directory = path.join(project, 'review', 'decisions', index.runId);
  let files: string[] = [];
  try {
    files = await readdir(directory);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const decisions = await Promise.all(
    files.filter((f) => /^[\w-]+\.json$/.test(f)).map((f) => jsonFile<ReviewDecision>(path.join(directory, f)))
  );
  const snapshot = await optionalJson<{ audiencePerspective?: ProjectAudienceSettings }>(
    path.join(project, 'narrative', 'runs', index.runId, 'inputs.json')
  );
  const staleAudience =
    snapshot &&
    digest((await readExplicitProjectAudience(project)) ?? null) !== digest(snapshot.audiencePerspective ?? null);
  let staleStory = false;
  let storyIssue = 'Authored dialogue changed. Render this treatment to use the current script.';
  try {
    const storyPath = await containedNarrativePath(project, path.join(project,'narrative','authored-story.json'), 'authored_story_outside_project');
    const [currentStory, compiledStory] = await Promise.all([
      optionalJson(storyPath), optionalJson(path.join(project,'narrative','runs',index.runId,'authored-story.json'))
    ]);
    staleStory = digest(currentStory ?? null) !== digest(compiledStory ?? null);
  } catch (error) {
    staleStory = true;
    storyIssue = 'Unable to verify authored dialogue: ' + (error as Error).message;
  }
  const stale = staleAudience || staleStory;
  const variants = stale
    ? index.variants.map((row) =>
        row.id === 'classic'
          ? row
          : {
              ...row,
              status: 'failed' as const,
              issue: staleStory ? storyIssue :
                'Audience perspective changed; regenerate this narrative treatment from the current project overlay.'
            }
      )
    : index.variants;
  return {
    ...index,
    status: stale ? 'partial' : index.status,
    variants,
    decisions: decisions.sort(
      (a, b) => a.timestamp.localeCompare(b.timestamp) || a.decisionId.localeCompare(b.decisionId)
    )
  };
}
export async function verifyNarrativeVariants(project: string, only?: NarrativeVariantId) {
  const review = await readNarrativeReview(project);
  if (!review.runId) throw new Error('narrative_release_missing');
  const ids = review.variants.map((v) => v.id);
  if (
    !ids.includes('classic') ||
    new Set(ids).size !== ids.length ||
    (ids.length !== 1 && !(ids.length === 3 && ids.includes('character') && ids.includes('hybrid')))
  )
    throw new Error('narrative_variant_matrix_mismatch');
  const original = review.variants.find((v) => v.id === 'classic')!;
  const rows = only ? review.variants.filter((v) => v.id === only) : review.variants;
  if (!rows.length) throw new Error('narrative_variant_missing');
  const bound = await jsonFile<{
    content: unknown;
    domain: unknown;
    generationSpec: { narrativeVariants: { enabled: boolean } };
    renderSpec: unknown;
    approval: unknown;
    audiencePerspective?: ProjectAudienceSettings;
  }>(await containedFile(project, 'narrative/runs/' + review.runId + '/inputs.json'));
  if (bound.generationSpec.narrativeVariants.enabled && ids.length !== 3)
    throw new Error('narrative_required_variants_missing');
  const { readGenerationSpec } = await import('./bob-narrative.ts');
  const persisted = await readGenerationSpec(project);
  if (persisted.narrativeVariants.enabled && (ids.length !== 3 || digest(persisted) !== digest(bound.generationSpec)))
    throw new Error('narrative_settings_changed');
  if (
    digest(await jsonFile(path.join(project, 'canonical', 'render-spec.json'))) !== digest(bound.renderSpec) ||
    digest(await jsonFile(path.join(project, 'canonical', 'approval-manifest.json'))) !== digest(bound.approval)
  )
    throw new Error('narrative_production_inputs_stale');
  if (
    digest(await jsonFile(path.join(project, 'canonical', 'content-ir.json'))) !== digest(bound.content) ||
    digest(await jsonFile(path.join(project, 'canonical', 'domain-pack.json'))) !== digest(bound.domain)
  )
    throw new Error('narrative_evidence_snapshot_stale');
  if (
    only !== 'classic' &&
    digest((await readExplicitProjectAudience(project)) ?? null) !== digest(bound.audiencePerspective ?? null)
  )
    throw new Error('narrative_audience_snapshot_stale');
  for (const row of rows) {
    await verifyBranch(project, review.runId, row);
    if (digest(row.claimIds) !== digest(original.claimIds) || digest(row.sourceIds) !== digest(original.sourceIds))
      throw new Error('narrative_evidence_coverage_mismatch: ' + row.id);
  }
  return {
    valid: true,
    runId: review.runId,
    variants: rows.map((row) => row.id),
    artifacts: rows.length * primaryFormats.length
  };
}
export async function decideNarrativeVariant(project: string, action: ReviewAction) {
  const review = await readNarrativeReview(project);
  const row = review.variants.find((item) => item.id === action.variantId);
  if (!review.runId || !row || row.evidenceDigest !== action.evidenceDigest)
    throw new Error('narrative_decision_stale');
  if (
    action.scope !== 'variant' &&
    !row.scenes?.some((s) => s.sceneId === action.scope || 'scene:' + s.sceneId === action.scope)
  )
    throw new Error('unknown_narrative_review_scope');
  if (
    !['approve', 'reject', 'annotate', 'promote'].includes(action.decision) ||
    !action.reviewer?.trim() ||
    !action.scope?.trim() ||
    typeof action.notes !== 'string' ||
    action.notes.length > 16000 ||
    action.reviewer.length > 150 ||
    action.scope.length > 160
  )
    throw new Error('invalid_narrative_decision');
  if (action.decision === 'approve' || action.decision === 'promote') await verifyNarrativeVariants(project, row.id);
  if (action.decision === 'promote') {
    const relevant = review.decisions.filter(
      (d) =>
        d.variantId === row.id && d.evidenceDigest === row.evidenceDigest && ['reject', 'approve'].includes(d.decision)
    );
    const scopes = new Map(relevant.map((d) => [d.scope, d.decision]));
    if (scopes.get('variant') !== 'approve' || [...scopes.values()].some((d) => d === 'reject'))
      throw new Error('editorial_approval_required_before_promotion');
  }
  const decision: ReviewDecision = {
    ...action,
    runId: review.runId,
    timestamp: new Date().toISOString(),
    decisionId: randomUUID()
  };
  validateNarrativeRelease('ReviewDecision', decision);
  await atomicJson(path.join(project, 'review', 'decisions', review.runId, decision.decisionId + '.json'), decision);
  const updated = await readNarrativeReview(project);
  await atomicJson(path.join(project, 'review', 'decisions.json'), updated.decisions);
  if (action.decision === 'promote')
    await atomicJson(path.join(project, 'review', 'promoted.json'), { ...decision, formats: row.formats });
  return decision;
}
const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
export function narrativeReviewHtml(review: Pick<NarrativeReview, 'variants'>, link: (file: string) => string | undefined) {
  const rows = review.variants
    .map(
      (row) =>
        '<article><h2>' +
        esc(row.id) +
        '</h2><p>' +
        esc(row.issue ?? row.status) +
        '</p>' +
        (row.formats.mp4 && link(row.formats.mp4.path)
          ? '<video controls preload="metadata" src="' +
            esc(link(row.formats.mp4.path)!) +
            '">' +
            (row.captions && link(row.captions) ? '<track kind="captions" srclang="en" src="' + esc(link(row.captions)!) + '" default>' : '') +
            '</video>'
          : '') +
        '<ul>' +
        Object.entries(row.formats)
          .map(([kind, f]) => link(f.path) ? '<li><a href="' + esc(link(f.path)!) + '">' + esc(kind) + '</a></li>' : '')
          .join('') +
        '</ul>' +
        '<details><summary>Evidence</summary><p>' +
        esc([...row.claimIds, ...row.sourceIds].join(', ')) +
        '</p></details></article>'
    )
    .join('');
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Narrative review</title><style>body{font:16px system-ui;background:#101318;color:#f1f4f8;margin:3vw}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:2rem}video{width:100%}a{color:#8ccaff}li{margin:.5em 0}</style><h1>Narrative review</h1><main>' +
      rows +
      '</main></html>'
  );
}
export async function writeReviewBundle(project: string) {
  const review = await readNarrativeReview(project);
  await mkdir(path.join(project, 'review'), { recursive: true });
  await writeFile(path.join(project, 'review', 'index.html'), narrativeReviewHtml(review, file => '../' + file));
  return review;
}
