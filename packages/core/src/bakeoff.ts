import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { digest, sha256, sha256File, safeRelativePath } from './canonical.ts';
import { validate, validateContentAgainstDomain } from './contracts.ts';
import type { ContentIR } from './contracts.ts';
import { listRevisions } from './revisions.ts';
import { analyzeMedia } from './media-analysis.ts';
import type { MediaAnalysisReport } from './media-analysis.ts';
import { visualStem } from './media-remotion.ts';
import { createReleasePlan } from './release.ts';

export const BAKEOFF_RUBRIC = {
  version: 'a2swe-domain-bakeoff-1',
  categories: { context: 20, story: 20, agent: 20, output: 20, media: 20 },
  minimumTranscriptWords: 60,
  minimumUniqueWords: 24,
  maximumTranscriptTrigramJaccard: 0.65,
  maximumPerspectiveWordJaccard: 0.75,
  maximumStoryTrigramJaccard: 0.85,
  minimumPaceRelativeDifference: 0.08,
  energyAlternatives: { speechRmsDb: 0.75, loudnessRangeLu: 0.5, speechRatio: 0.04, centroidHz: 120 },
  policy:
    'The first original by archived revision sequence is always rejected and retained. Every selected pair, including the original, must differ in all four dimensions. Intent labels do not substitute for measured differences. Missing evidence fails closed. Scores are evidence checks, not human editorial approval.'
} as const;

type Category = keyof typeof BAKEOFF_RUBRIC.categories;
export interface BakeoffTreatment {
  revisionTitle: string;
  outputPath?: string;
  perspective: string;
  paceIntent?: string;
  contextNotes?: string;
  agentNotes?: string;
  sourceReceipts?: { sourceId: string; path: string; sha256?: string }[];
}
export interface BakeoffManifest {
  schemaVersion: '1.0.0';
  treatments: BakeoffTreatment[];
  sourceReceipts?: { sourceId: string; path: string; sha256?: string }[];
}
export interface BakeoffCheck {
  category: Category;
  code: string;
  pass: boolean;
  reason: string;
}
export interface BakeoffEvidence {
  revisionTitle: string;
  original: boolean;
  perspective: string;
  paceIntent?: string;
  contextNotes?: string;
  agentNotes?: string;
  transcript: string;
  story: string;
  checks: BakeoffCheck[];
  visualSourceHashes: string[];
  visualFileHashes: string[];
  audio: {
    wordsPerMinute: number;
    speechWordsPerMinute: number;
    speechRmsDbfs: number;
    loudnessRangeLu: number;
    speechRatio: number;
    centroidHz: number;
  } | null;
  receipts: { path: string; sha256: string; byteSize: number }[];
  sources?: unknown[];
  media?: unknown;
}
interface BakeoffPair {
  a: string;
  b: string;
  pass: boolean;
  dimensions: { transcript: boolean; perspective: boolean; energy: boolean; visuals: boolean };
  transcriptSimilarity: number;
  perspectiveSimilarity: number;
  storySimilarity: number;
  paceRelativeDifference: number | null;
  energyDifferences: { speechRmsDb: number; loudnessRangeLu: number; speechRatio: number; centroidHz: number } | null;
  sharedVisualSources: string[];
  sharedVisualFiles: string[];
  reasons: string[];
}

const words = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKC')
    .match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
const normalized = (text: string) => words(text).join(' ');
const unique = (values: string[]) => [...new Set(values)].sort();
const grams = (text: string, n = 3) => {
  const w = words(text);
  return new Set(w.slice(0, Math.max(0, w.length - n + 1)).map((_, i) => w.slice(i, i + n).join(' ')));
};
function jaccard(a: Set<string>, b: Set<string>): number {
  const union = new Set([...a, ...b]);
  return union.size ? [...a].filter((value) => b.has(value)).length / union.size : 1;
}
const rounded = (value: number) => Math.round(value * 10000) / 10000;
const difference = (a: number, b: number) => Math.abs(a - b);
const escapeCell = (value: unknown) =>
  String(value ?? '')
    .replaceAll('|', '\\|')
    .replace(/[\r\n]+/g, ' ');
async function pixelDigest(bytes: Buffer) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return sha256(Buffer.concat([Buffer.from(`${info.width}x${info.height}x${info.channels}:`), data]));
}

export function compareTreatments(rows: BakeoffEvidence[]) {
  const pairs: BakeoffPair[] = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i],
        b = rows[j];
      const transcriptSimilarity = jaccard(grams(a.transcript), grams(b.transcript));
      const perspectiveSimilarity = jaccard(new Set(words(a.perspective)), new Set(words(b.perspective)));
      const storySimilarity = jaccard(grams(a.story), grams(b.story));
      const transcript =
        words(a.transcript).length >= BAKEOFF_RUBRIC.minimumTranscriptWords &&
        words(b.transcript).length >= BAKEOFF_RUBRIC.minimumTranscriptWords &&
        normalized(a.transcript) !== normalized(b.transcript) &&
        transcriptSimilarity <= BAKEOFF_RUBRIC.maximumTranscriptTrigramJaccard;
      const perspective =
        words(a.perspective).length >= 4 &&
        words(b.perspective).length >= 4 &&
        perspectiveSimilarity < BAKEOFF_RUBRIC.maximumPerspectiveWordJaccard &&
        storySimilarity < BAKEOFF_RUBRIC.maximumStoryTrigramJaccard;
      const paceRelativeDifference =
        a.audio && b.audio
          ? difference(a.audio.wordsPerMinute, b.audio.wordsPerMinute) /
            Math.max(a.audio.wordsPerMinute, b.audio.wordsPerMinute)
          : null;
      const energyDifferences =
        a.audio && b.audio
          ? {
              speechRmsDb: difference(a.audio.speechRmsDbfs, b.audio.speechRmsDbfs),
              loudnessRangeLu: difference(a.audio.loudnessRangeLu, b.audio.loudnessRangeLu),
              speechRatio: difference(a.audio.speechRatio, b.audio.speechRatio),
              centroidHz: difference(a.audio.centroidHz, b.audio.centroidHz)
            }
          : null;
      const energy =
        paceRelativeDifference !== null &&
        Number.isFinite(paceRelativeDifference) &&
        paceRelativeDifference >= BAKEOFF_RUBRIC.minimumPaceRelativeDifference &&
        energyDifferences !== null &&
        Object.entries(BAKEOFF_RUBRIC.energyAlternatives).some(
          ([key, threshold]) => energyDifferences[key as keyof typeof energyDifferences] >= threshold
        );
      const sharedVisualSources = a.visualSourceHashes.filter((hash) => b.visualSourceHashes.includes(hash));
      const sharedVisualFiles = a.visualFileHashes.filter((hash) => b.visualFileHashes.includes(hash));
      const visuals =
        a.visualSourceHashes.length > 0 &&
        b.visualSourceHashes.length > 0 &&
        a.visualFileHashes.length > 0 &&
        b.visualFileHashes.length > 0 &&
        sharedVisualSources.length === 0 &&
        sharedVisualFiles.length === 0;
      const reasons = [
        ...(!transcript
          ? [
              `transcript: insufficient/substantially overlapping text (trigram Jaccard ${rounded(transcriptSimilarity)}; limit ${BAKEOFF_RUBRIC.maximumTranscriptTrigramJaccard})`
            ]
          : []),
        ...(!perspective
          ? [
              `perspective: missing/substantially overlapping declared lens or actual story (word Jaccard ${rounded(perspectiveSimilarity)}; story ${rounded(storySimilarity)})`
            ]
          : []),
        ...(!energy
          ? [
              `energy: requires >=8% measured pace change plus a measured dynamics/activity/spectral difference; pace=${paceRelativeDifference === null ? 'missing' : rounded(paceRelativeDifference)}`
            ]
          : []),
        ...(!visuals
          ? [
              `visuals: missing or shared authored source/render bytes (${sharedVisualSources.length} source, ${sharedVisualFiles.length} raster overlaps); new IDs, container bytes or labels do not count`
            ]
          : [])
      ];
      pairs.push({
        a: a.revisionTitle,
        b: b.revisionTitle,
        pass: transcript && perspective && energy && visuals,
        dimensions: { transcript, perspective, energy, visuals },
        transcriptSimilarity: rounded(transcriptSimilarity),
        perspectiveSimilarity: rounded(perspectiveSimilarity),
        storySimilarity: rounded(storySimilarity),
        paceRelativeDifference: paceRelativeDifference === null ? null : rounded(paceRelativeDifference),
        energyDifferences,
        sharedVisualSources,
        sharedVisualFiles,
        reasons
      });
    }
  const candidates = rows.map((row) => {
    const comparisonFailures = pairs.filter(
      (pair) => !pair.pass && (pair.a === row.revisionTitle || pair.b === row.revisionTitle)
    );
    const reasons = [
      ...(row.original ? ['original_rejected: first original retained for comparison; never eligible'] : []),
      ...row.checks.filter((check) => !check.pass).map((check) => `${check.code}: ${check.reason}`),
      ...comparisonFailures.flatMap((pair) => pair.reasons.map((reason) => `${pair.a} vs ${pair.b}: ${reason}`))
    ];
    const scores = Object.fromEntries(
      Object.entries(BAKEOFF_RUBRIC.categories).map(([category, weight]) => {
        const checks = row.checks.filter((check) => check.category === category);
        return [
          category,
          checks.length ? rounded((weight * checks.filter((check) => check.pass).length) / checks.length) : 0
        ];
      })
    ) as Record<Category, number>;
    return {
      ...row,
      eligible: !row.original && reasons.length === 0,
      scores,
      totalScore: rounded(Object.values(scores).reduce((sum, score) => sum + score, 0)),
      reasons
    };
  });
  const ranked = candidates
    .filter((row) => row.eligible)
    .sort((a, b) => b.totalScore - a.totalScore || a.revisionTitle.localeCompare(b.revisionTitle));
  return {
    pairs,
    candidates,
    recommendedRevision: ranked[0]?.revisionTitle ?? null,
    decision: ranked.length ? 'eligible_candidates_available' : 'no_eligible_candidate'
  };
}

function relative(root: string, file: string) {
  return path.relative(root, file).split(path.sep).join('/');
}
function inside(root: string, filename: string) {
  if (!safeRelativePath(filename)) throw new Error(`unsafe_bakeoff_path: ${filename}`);
  const absolute = path.resolve(root, filename);
  if (path.relative(root, absolute).startsWith('..') || path.isAbsolute(path.relative(root, absolute)))
    throw new Error('unsafe_bakeoff_path');
  return absolute;
}
async function readJson<T>(filename: string): Promise<T> {
  return JSON.parse(await readFile(filename, 'utf8')) as T;
}
function validateManifest(value: BakeoffManifest): BakeoffManifest {
  if (
    value?.schemaVersion !== '1.0.0' ||
    !Array.isArray(value.treatments) ||
    !value.treatments.length ||
    value.treatments.length > 24
  )
    throw new Error('invalid_bakeoff_manifest');
  const ids = new Set();
  const validSourceReceipts = (items: BakeoffManifest['sourceReceipts']) =>
    items === undefined ||
    (Array.isArray(items) &&
      items.every(
        (item) =>
          item &&
          typeof item.sourceId === 'string' &&
          safeRelativePath(item.path) &&
          (item.sha256 === undefined || /^[a-f0-9]{64}$/.test(item.sha256))
      ));
  for (const item of value.treatments) {
    if (
      !item ||
      typeof item.revisionTitle !== 'string' ||
      !safeRelativePath(item.revisionTitle) ||
      item.revisionTitle.includes('/') ||
      item.revisionTitle.includes('\\') ||
      typeof item.perspective !== 'string' ||
      item.perspective.length > 3000 ||
      ids.has(item.revisionTitle)
    )
      throw new Error('invalid_bakeoff_treatment');
    ids.add(item.revisionTitle);
    for (const key of ['paceIntent', 'contextNotes', 'agentNotes'] as const)
      if (item[key] !== undefined && (typeof item[key] !== 'string' || item[key]!.length > 8000))
        throw new Error(`invalid_bakeoff_${key}`);
    if (item.outputPath !== undefined && !safeRelativePath(item.outputPath)) throw new Error('invalid_bakeoff_output');
    if (!validSourceReceipts(item.sourceReceipts)) throw new Error('invalid_bakeoff_source_receipts');
  }
  if (!validSourceReceipts(value.sourceReceipts)) throw new Error('invalid_bakeoff_source_receipts');
  return value;
}

/** Reads archived packages and their actual media/assets. Writes only the bakeoff report directory. */
export async function runBakeoff(
  projectDirectory: string,
  options: { file?: string; out?: string; force?: boolean } = {}
) {
  const project = await realpath(path.resolve(projectDirectory));
  const manifestFile = options.file ? path.resolve(options.file) : path.join(project, 'qc', 'bakeoff-treatments.json');
  const manifest = validateManifest(await readJson<BakeoffManifest>(manifestFile));
  const revisions = await listRevisions(project);
  if (!revisions.length) throw new Error('bakeoff_no_archived_revisions');
  const original = revisions[0];
  for (const treatment of manifest.treatments)
    if (!revisions.some((revision) => revision.title === treatment.revisionTitle))
      throw new Error(`bakeoff_unknown_revision: ${treatment.revisionTitle}`);
  const selected = revisions.filter(
    (revision) =>
      revision.title === original.title || manifest.treatments.some((item) => item.revisionTitle === revision.title)
  );
  const rows: BakeoffEvidence[] = [];
  for (const revision of selected) {
    const treatment = manifest.treatments.find((item) => item.revisionTitle === revision.title);
    const row: BakeoffEvidence = {
      revisionTitle: revision.title,
      original: revision.title === original.title,
      perspective: treatment?.perspective ?? '',
      ...(treatment?.paceIntent ? { paceIntent: treatment.paceIntent } : {}),
      ...(treatment?.contextNotes ? { contextNotes: treatment.contextNotes } : {}),
      ...(treatment?.agentNotes ? { agentNotes: treatment.agentNotes } : {}),
      transcript: '',
      story: '',
      checks: [],
      visualSourceHashes: [],
      visualFileHashes: [],
      audio: null,
      receipts: []
    };
    rows.push(row);
    const check = (category: Category, code: string, pass: boolean, reason: string) =>
      row.checks.push({ category, code, pass, reason });
    const receipt = async (file: string) => {
      const actual = await realpath(file);
      if (path.relative(project, actual).startsWith('..') || path.isAbsolute(path.relative(project, actual)))
        throw new Error(`bakeoff_receipt_outside_project: ${file}`);
      const bytes = await readFile(actual);
      row.receipts.push({ path: relative(project, file), sha256: sha256(bytes), byteSize: bytes.length });
      return bytes;
    };
    const jsonReceipt = async <T>(file: string) => JSON.parse((await receipt(file)).toString('utf8')) as T;
    try {
      await receipt(path.join(project, 'renders', revision.title, 'revision.json'));
      check(
        'story',
        'treatment_declared',
        !!treatment && words(treatment.perspective).length >= 4,
        'A substantive perspective annotation is required; labels alone cannot establish story differences.'
      );
      const videos = revision.outputs.filter((output) => output.role === 'video' && !output.visualRegeneration);
      const output = treatment?.outputPath
        ? videos.find((output) => output.path === treatment.outputPath)
        : videos.length === 1
          ? videos[0]
          : undefined;
      if (!output)
        throw new Error(
          'bakeoff_select_one_original_video: set outputPath when a revision has multiple voice variants'
        );
      const videoFile = inside(path.join(project, 'renders', revision.title), output.path);
      const videoBytes = await receipt(videoFile);
      const actualVideoHash = sha256(videoBytes);
      check(
        'output',
        'archived_video_digest',
        actualVideoHash === output.digest && videoBytes.length === output.byteSize,
        'Archived original MP4 bytes must match revision digest and byte size.'
      );
      if (!output.package) throw new Error('bakeoff_archived_package_missing');
      const packageRoot = inside(project, output.package);
      const content = validate('ContentIR', await jsonReceipt<ContentIR>(path.join(packageRoot, 'content-ir.json')));
      const domain = validate('DomainPack', await jsonReceipt(path.join(packageRoot, 'domain-pack.json')));
      const spec = validate('RenderSpec', await jsonReceipt(path.join(packageRoot, 'render-spec.json')));
      const parity = validate(
        'FormatParityManifest',
        await jsonReceipt(path.join(packageRoot, 'parity-manifest.json'))
      );
      const inventory = validate('AssetInventory', await jsonReceipt(path.join(packageRoot, 'asset-inventory.json')));
      const plan = validate('ReleasePlan', await jsonReceipt(path.join(packageRoot, 'release-plan.json')));
      const approval = validate(
        'ApprovalManifest',
        await jsonReceipt(path.join(packageRoot, 'approval-manifest.json'))
      );
      const contentHash = digest(content);
      row.transcript = content.voice.narration;
      row.story = [
        content.title,
        content.summary,
        content.audience,
        content.decision,
        ...content.sections.flatMap((section) => [section.title, section.body])
      ].join('\n');
      const usedEvidence = new Set(content.claims.flatMap((claim) => claim.evidenceIds));
      const usedSources = domain.sources.filter((source) =>
        domain.evidence.some((span) => span.sourceId === source.sourceId && usedEvidence.has(span.evidenceId))
      );
      row.sources = usedSources.map((source) => ({
        sourceId: source.sourceId,
        url: source.canonicalUrl,
        contentHash: source.contentHash,
        retrievedAt: source.retrievedAt,
        publicationDate: source.publicationDate,
        distribution: source.distribution ?? 'unspecified'
      }));
      let grounded = true;
      try {
        validateContentAgainstDomain(content, domain);
      } catch {
        grounded = false;
      }
      check(
        'context',
        'domain_grounding',
        grounded &&
          content.domainDigest === digest(domain) &&
          domain.state === 'ready' &&
          content.claims.every((claim) =>
            claim.evidenceIds.every((id) => domain.evidence.some((span) => span.evidenceId === id))
          ) &&
          usedSources.length > 0,
        'Packaged ready domain, actual evidence IDs and source receipts must bind to this content.'
      );
      check(
        'context',
        'source_dates_and_citations',
        usedSources.every((source) => Date.parse(source.retrievedAt) <= Date.parse(`${domain.asOf}T23:59:59Z`)) &&
          content.citations.every(
            (citation) =>
              usedEvidence.has(citation.evidenceId) &&
              domain.evidence.some((span) => span.evidenceId === citation.evidenceId)
          ),
        'Source retrievals cannot postdate domain as-of; citations must identify packaged evidence. Undated pages remain explicitly undated.'
      );
      const declaredReceipts = (treatment?.sourceReceipts ?? manifest.sourceReceipts ?? []).filter((item) =>
        usedSources.some((source) => source.sourceId === item.sourceId)
      );
      let sourceReceiptPass = true;
      for (const item of declaredReceipts) {
        const bytes = await receipt(inside(project, item.path));
        const source = usedSources.find((source) => source.sourceId === item.sourceId)!;
        sourceReceiptPass &&= sha256(bytes) === source.contentHash && (!item.sha256 || item.sha256 === sha256(bytes));
      }
      check(
        'context',
        'source_receipt_integrity',
        sourceReceiptPass,
        declaredReceipts.length
          ? `${declaredReceipts.length} local source captures hashed against DomainPack contentHash.`
          : 'No separate source capture files supplied; packaged DomainPack evidence/quotes and source content hashes are retained. Live URL truth is not independently re-fetched.'
      );
      check(
        'story',
        'substantive_transcript',
        words(row.transcript).length >= BAKEOFF_RUBRIC.minimumTranscriptWords &&
          new Set(words(row.transcript)).size >= BAKEOFF_RUBRIC.minimumUniqueWords,
        `${words(row.transcript).length} words; ${new Set(words(row.transcript)).size} unique words. Minimum 60/24.`
      );
      check(
        'story',
        'decision_and_structure',
        words(content.decision).length >= 6 &&
          content.sections.length >= 3 &&
          content.sections.every(
            (section) => section.body.trim() && section.speakerNotes.trim() && section.claimIds.length
          ),
        'Require a specific decision and at least three supported sections with narration notes.'
      );
      check(
        'agent',
        'digest_chain',
        digest(plan) === digest(createReleasePlan(content, spec, approval)) &&
          spec.contentDigest === contentHash &&
          parity.contentDigest === contentHash &&
          plan.contentDigest === contentHash &&
          plan.domainDigest === digest(domain) &&
          parity.renderSpecDigest === digest(spec) &&
          plan.renderSpecDigest === digest(spec) &&
          plan.approvalDigest === digest(approval) &&
          parity.assetInventoryDigest === digest(inventory) &&
          inventory.contentDigest === contentHash &&
          parity.releaseDigest === plan.releaseDigest &&
          output.releaseDigest === plan.releaseDigest,
        'Archived content/domain/render/approval/inventory/plan/parity and selected video release receipts must agree.'
      );
      let outputIntegrity = true;
      const formats = new Set<string>();
      for (const artifact of parity.outputs) {
        const bytes = await receipt(inside(packageRoot, artifact.path));
        outputIntegrity &&=
          artifact.digest === sha256(bytes) &&
          artifact.byteSize === bytes.length &&
          artifact.contentDigest === contentHash;
        formats.add(artifact.format);
      }
      const packagedVideo = await receipt(path.join(packageRoot, 'outputs/remotion/dist/render.mp4'));
      check(
        'output',
        'package_output_receipts',
        outputIntegrity && sha256(packagedVideo) === actualVideoHash,
        'Every archived output is hashed against parity; packaged and archived MP4 must be identical.'
      );
      check(
        'output',
        'requested_formats',
        spec.formats.every((format) => formats.has(format)),
        `Requested formats ${spec.formats.join(', ')} must exist in the archived parity receipts.`
      );
      let visualsValid = true;
      for (const entry of inventory.entries.filter((entry) => entry.role !== 'official_mark')) {
        const bytes = await receipt(inside(packageRoot, entry.path));
        visualsValid &&= sha256(bytes) === entry.digest;
        // Hash decoded pixels as well as retaining encoded file hashes in receipts: re-encoding is not a new authored visual.
        row.visualFileHashes.push(await pixelDigest(bytes));
        if (entry.kind === 'generated_visual') {
          const section = content.sections.find((section) => section.sectionId === entry.sectionId);
          if (!section?.visual) {
            visualsValid = false;
            continue;
          }
          const extension = { mermaid: 'mmd', marp: 'marp.md', excalidraw: 'excalidraw.json' }[section.visual.kind];
          const sourceFile = path.join(
            packageRoot,
            `outputs/remotion/visuals/${visualStem(content, section.sectionId)}.${extension}`
          );
          const sourceBytes = await receipt(sourceFile);
          const sourceText = sourceBytes.toString('utf8').replace(/\r\n/g, '\n').trim();
          visualsValid &&=
            sourceText === section.visual.source.replace(/\r\n/g, '\n').trim() &&
            entry.sourceDigest === digest(section.visual);
          row.visualSourceHashes.push(sha256(Buffer.from(sourceText)));
        } else {
          const input = await receipt(inside(packageRoot, `asset-inputs/${entry.assetId}.png`));
          row.visualSourceHashes.push(await pixelDigest(input));
          visualsValid &&=
            entry.sourceDigest === sha256(input) &&
            content.assets.some((asset) => asset.assetId === entry.assetId && asset.digest === sha256(input));
        }
      }
      row.visualSourceHashes = unique(row.visualSourceHashes);
      row.visualFileHashes = unique(row.visualFileHashes);
      check(
        'agent',
        'authored_visual_receipts',
        visualsValid && row.visualSourceHashes.length > 0 && row.visualFileHashes.length > 0,
        'Non-logo authored visual source bytes and actual rendered assets must exist and bind to the packaged story; IDs are ignored for diversity.'
      );
      const narration = await jsonReceipt<{
        contentDigest: string;
        narrationSha256: string;
        voiceProfile: { id: string };
      }>(path.join(packageRoot, 'outputs/remotion/speech/narration-manifest.json'));
      const speech = await jsonReceipt<{
        contentDigest: string;
        narrationSha256: string;
        audioFile: string;
        audioSha256: string;
        voice: { profileId: string };
        forks: object;
        models: object;
      }>(path.join(packageRoot, 'outputs/remotion/audio/narration-metadata.json'));
      const wav = await receipt(inside(path.join(packageRoot, 'outputs/remotion'), speech.audioFile));
      check(
        'agent',
        'speech_receipts',
        narration.contentDigest === contentHash &&
          speech.contentDigest === contentHash &&
          narration.narrationSha256 === sha256(content.voice.narration) &&
          speech.narrationSha256 === narration.narrationSha256 &&
          speech.audioSha256 === sha256(wav) &&
          speech.voice.profileId === narration.voiceProfile.id &&
          Object.keys(speech.forks ?? {}).length > 0 &&
          Object.keys(speech.models ?? {}).length > 0,
        'Actual narration WAV, transcript/profile and local model/fork provenance must bind to this treatment.'
      );
      const analysisDirectory = path.join(
        project,
        'qc',
        'analysis',
        revision.title,
        path.basename(output.path, path.extname(output.path))
      );
      const analysisFile = path.join(analysisDirectory, 'analysis.json');
      const cached = existsSync(analysisFile) ? await readJson<MediaAnalysisReport>(analysisFile) : null;
      const current =
        cached?.input?.sha256 === actualVideoHash &&
        cached.input.byteSize === videoBytes.length &&
        !!cached.method?.activity &&
        !!cached.method?.loudness &&
        !!cached.video?.temporal &&
        !!cached.video?.spatial;
      const report =
        !options.force && current
          ? cached!
          : await analyzeMedia(videoFile, analysisDirectory, { label: revision.title, scenes: output.scenes });
      await receipt(analysisFile);
      const audio = report.audio;
      if (audio && report.probe.durationSeconds > 0) {
        row.audio = {
          wordsPerMinute: (words(row.transcript).length / report.probe.durationSeconds) * 60,
          speechWordsPerMinute:
            (words(row.transcript).length / (report.probe.durationSeconds * audio.activity.speechRatio)) * 60,
          speechRmsDbfs: audio.activity.speechRmsDbfs ?? NaN,
          loudnessRangeLu: audio.loudness.loudnessRangeLu ?? NaN,
          speechRatio: audio.activity.speechRatio,
          centroidHz: audio.spectrum.speech?.centroidHz ?? NaN
        };
      }
      row.media = {
        analysis: relative(project, analysisFile),
        reusedDigestBoundAnalysis: !options.force && current,
        input: report.input,
        probe: report.probe,
        findings: report.findings,
        method: report.method
      };
      check(
        'media',
        'media_streams',
        !!report.probe.video &&
          !!audio &&
          report.probe.video.width >= 1920 &&
          report.probe.video.height >= 1080 &&
          report.probe.audio?.sampleRate === 48000 &&
          report.probe.audio.channels === 2,
        'Decoded media must contain 1080p video and 48kHz stereo audio.'
      );
      check(
        'media',
        'media_quality',
        !report.findings.some((finding) => finding.severity === 'error') &&
          !!audio &&
          audio.overall.clippedSamples === 0 &&
          typeof audio.loudness.truePeakDbtp === 'number' &&
          audio.loudness.truePeakDbtp <= -1 &&
          typeof audio.loudness.integratedLufs === 'number' &&
          Math.abs(audio.loudness.integratedLufs + 16) <= 4,
        'No media error findings or clipping; true peak <= -1 dBTP and loudness -16 +/-4 LUFS. Warnings retained for review.'
      );
      check(
        'media',
        'measured_energy_and_pace',
        !!row.audio && Object.values(row.audio).every(Number.isFinite),
        'Pace is words per decoded minute; speech pace/dynamics/activity/spectrum are measured, not inferred from voice IDs or intent labels.'
      );
    } catch (error) {
      check('agent', 'evidence_unavailable', false, error instanceof Error ? error.message : String(error));
    }
  }
  const comparison = compareTreatments(rows);
  const manifestHash = await sha256File(manifestFile);
  const producerHash = await sha256File(fileURLToPath(import.meta.url));
  const report = {
    schemaVersion: '1.0.0',
    rubric: BAKEOFF_RUBRIC,
    project: path.basename(project),
    manifest: { file: relative(project, manifestFile), sha256: manifestHash },
    producer: { module: 'packages/core/src/bakeoff.ts', sha256: producerHash },
    evidenceDigest: digest({
      rubric: BAKEOFF_RUBRIC,
      manifestSha256: manifestHash,
      producerSha256: producerHash,
      inputs: rows.map((row) => ({ revision: row.revisionTitle, receipts: row.receipts }))
    }),
    originalRevision: original.title,
    generatedAt: new Date().toISOString(),
    ...comparison
  };
  const out = options.out ? path.resolve(options.out) : path.join(project, 'qc', 'bakeoff');
  // Reports never overwrite or delete an original, archived package or input manifest.
  const outRelative = path.relative(project, out).replaceAll('\\', '/');
  if (
    out === project ||
    /^(renders|release|canonical)(\/|$)/.test(outRelative) ||
    path.resolve(manifestFile) === path.join(out, 'report.json')
  )
    throw new Error('unsafe_bakeoff_report_destination');
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  const lines = [
    '# Domain bakeoff',
    '',
    `Decision: **${report.decision}**. Recommended revision: **${report.recommendedRevision ?? 'none'}**.`,
    '',
    BAKEOFF_RUBRIC.policy,
    '',
    `Evidence digest: \`${report.evidenceDigest}\`. Rubric: \`${BAKEOFF_RUBRIC.version}\`.`,
    '',
    '## Rubric',
    '',
    'Each of context, story, agent receipts, output integrity and media quality carries 20 points. Every evidence check and all four pairwise diversity dimensions must pass; score cannot override a gate.',
    '',
    'Transcript: >=60 words, >=24 unique words, pairwise trigram Jaccard <=0.65. Perspective: substantive declared lens plus a different actual story. Energy: >=8% words-per-minute change plus >=0.75 dB speech RMS, 0.5 LU dynamics, 0.04 activity, or 120 Hz centroid change. Visuals: nonempty disjoint source and rendered authored-asset hashes; shared logos do not count.',
    '',
    '| Revision | Eligible | Context | Story | Agent | Output | Media | Total | WPM | Speech WPM |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.candidates.map(
      (row) =>
        `| ${row.revisionTitle} | ${row.eligible} | ${row.scores.context} | ${row.scores.story} | ${row.scores.agent} | ${row.scores.output} | ${row.scores.media} | ${row.totalScore} | ${row.audio?.wordsPerMinute.toFixed(1) ?? 'missing'} | ${row.audio?.speechWordsPerMinute.toFixed(1) ?? 'missing'} |`
    ),
    '',
    '## Pairwise adversarial checks',
    '',
    '| Pair | Transcript | Perspective | Energy | Authored visuals |',
    '| --- | --- | --- | --- | --- |',
    ...report.pairs.map(
      (pair) =>
        `| ${pair.a} / ${pair.b} | ${pair.dimensions.transcript} | ${pair.dimensions.perspective} | ${pair.dimensions.energy} | ${pair.dimensions.visuals} |`
    ),
    ''
  ];
  for (const row of report.candidates) {
    lines.push(
      `## ${row.revisionTitle}`,
      '',
      `Perspective: ${escapeCell(row.perspective)}. Pace intent: ${escapeCell(row.paceIntent ?? 'unannotated')} (annotation only).`,
      '',
      `Context notes: ${escapeCell(row.contextNotes ?? 'unannotated')}. Agent notes: ${escapeCell(row.agentNotes ?? 'unannotated')} (annotations only).`,
      '',
      ...row.reasons.map((reason) => `- Rejected: ${escapeCell(reason)}`),
      ...row.checks.map(
        (check) => `- ${check.pass ? 'PASS' : 'FAIL'} ${check.category}/${check.code}: ${escapeCell(check.reason)}`
      ),
      '',
      `Actual visual source hashes: ${row.visualSourceHashes.join(', ') || 'missing'}.`,
      `Actual rendered visual hashes: ${row.visualFileHashes.join(', ') || 'missing'}.`,
      ''
    );
  }
  lines.push(
    '## Limits',
    '',
    'These local receipt and media checks do not establish factual truth beyond supplied evidence, human story quality, perceived voice similarity or accessibility in every viewer. Existing analysis is reused only for matching MP4 bytes and current measurement fields; use --force to remeasure. Full source URLs, package/file hashes, measurements and reasons are retained in report.json. No source render or package is modified.',
    ''
  );
  await writeFile(path.join(out, 'report.md'), lines.join('\n'));
  const htmlEscape = (value: unknown) =>
    String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const table = `<table><thead><tr><th>Revision</th><th>Eligible</th><th>Context</th><th>Story</th><th>Agent</th><th>Output</th><th>Media</th><th>Total</th><th>WPM</th></tr></thead><tbody>${report.candidates.map((row) => `<tr><td>${htmlEscape(row.revisionTitle)}</td><td>${row.eligible ? 'Yes' : 'No'}</td>${[row.scores.context, row.scores.story, row.scores.agent, row.scores.output, row.scores.media, row.totalScore].map((score) => `<td>${score}</td>`).join('')}<td>${row.audio?.wordsPerMinute.toFixed(1) ?? 'Missing'}</td></tr>`).join('')}</tbody></table>`;
  const pairTable = `<table><thead><tr><th>Pair</th><th>Transcript</th><th>Perspective</th><th>Energy</th><th>Authored visuals</th></tr></thead><tbody>${report.pairs
    .map(
      (pair) =>
        `<tr><td>${htmlEscape(pair.a)} / ${htmlEscape(pair.b)}</td>${Object.values(pair.dimensions)
          .map((pass) => `<td>${pass ? 'Pass' : 'Fail'}</td>`)
          .join('')}</tr>`
    )
    .join('')}</tbody></table>`;
  const sections = report.candidates
    .map(
      (row) =>
        `<section><h2>${htmlEscape(row.revisionTitle)}</h2><p>${htmlEscape(row.perspective)}</p><p>Pace intent: ${htmlEscape(row.paceIntent ?? 'Unannotated')} (annotation only)</p><ul>${row.reasons.map((reason) => `<li><strong>Rejected:</strong> ${htmlEscape(reason)}</li>`).join('')}${row.checks.map((check) => `<li>${check.pass ? 'Pass' : 'Fail'} ${htmlEscape(check.category + '/' + check.code)}: ${htmlEscape(check.reason)}</li>`).join('')}</ul></section>`
    )
    .join('');
  await writeFile(
    path.join(out, 'report.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Domain bakeoff</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:2rem auto;padding:0 1rem;max-width:80rem;color:#172b3a;background:#fff}h1,h2{line-height:1.2}table{border-collapse:collapse;display:block;overflow:auto;margin:1.5rem 0}th,td{border:1px solid #cbd5df;padding:.65rem;text-align:left}th{background:#e8eff6}section{border-top:1px solid #cbd5df;margin-top:2rem;padding-top:1rem}li{margin:.5rem 0;overflow-wrap:anywhere}code{overflow-wrap:anywhere}</style><main><h1>Domain bakeoff</h1><p><strong>${htmlEscape(report.decision)}</strong>. Recommended revision: <strong>${htmlEscape(report.recommendedRevision ?? 'None')}</strong>.</p><p>${htmlEscape(BAKEOFF_RUBRIC.policy)}</p><p>Five evidence categories carry 20 points each. All checks and pairwise dimensions must pass; a high score cannot override a gate.</p>${table}<h2>Pairwise adversarial checks</h2>${pairTable}${sections}<p>Evidence digest: <code>${report.evidenceDigest}</code></p><p>Read report.json for full source/file receipts and measured differences; report.md contains the complete rubric. These evidence checks do not replace human listening or viewing.</p></main></html>\n`
  );
  return {
    decision: report.decision,
    recommendedRevision: report.recommendedRevision,
    originalRevision: original.title,
    candidates: report.candidates.map((row) => ({
      revisionTitle: row.revisionTitle,
      eligible: row.eligible,
      totalScore: row.totalScore,
      reasons: row.reasons
    })),
    report: path.join(out, 'report.json'),
    markdown: path.join(out, 'report.md'),
    html: path.join(out, 'report.html'),
    evidenceDigest: report.evidenceDigest
  };
}
