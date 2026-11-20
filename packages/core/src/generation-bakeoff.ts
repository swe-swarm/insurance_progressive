import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { digest, sha256File, safeRelativePath } from './canonical.ts';
import { validate } from './contracts.ts';
import type { GenerationRequest } from './contracts.ts';
import { listRevisions } from './revisions.ts';
import { voiceProfiles } from './media-remotion.ts';
import type { BakeoffManifest, BakeoffEvidence } from './bakeoff.ts';

export const isVideoBakeoff = (request: Pick<GenerationRequest, 'evaluation' | 'formats'>) =>
  request.evaluation === 'adversarial-bakeoff' && request.formats.includes('remotion');

export function generationBakeoffInstructions(request: GenerationRequest): string {
  if (!isVideoBakeoff(request)) return '';
  return [
    'ADVERSARIAL VIDEO BAKEOFF IS REQUIRED. Produce at least THREE distinct original narrated video treatments within this run deadline: retain the first original as a rejected baseline, then independently author two challengers. This is not three voice variants or Editorial/Studio recompositions of one transcript.',
    'Keep project identity, brand, audience overlay and the source-backed domain facts consistent. For each original change all four dimensions pairwise: substantive transcript, actual story perspective/decision framing, measured delivery energy/pace, and authored visual source plus rendered assets. Use at least 60 words, 24 unique words and three supported sections per treatment. A new title, voice ID, speed intent, asset ID or MP4 container hash is insufficient.',
    'Archive each complete package with revision-produce --defer-visual-variations (core.run options defer-visual-variations:true), preserving earlier packages and their source receipts. Use the selected request voice/speed for the baseline. Challengers may use any validated shared voice profile and 0.5–2.0 speed; author noticeably different measured pacing without changing the fixed pass thresholds.',
    'Write qc/bakeoff-treatments.json as {schemaVersion:"1.0.0",treatments:[{revisionTitle:"ACTUAL_ARCHIVED_TITLE",outputPath:"ORIGINAL_MP4_NAME",perspective:"A substantive description of this story lens",paceIntent:"Optional intent annotation",sourceReceipts:[{sourceId:"ACTUAL_SOURCE_ID",path:"PROJECT_RELATIVE_CAPTURE"}]}]}. Include all three original revisions; use each archive output.package and exact capture hashes. Per-treatment sourceReceipts avoid mixing separately fetched pages with the same source ID. Never substitute mutable canonical files for missing archived inputs.',
    'Run core.run bakeoff and read qc/bakeoff/report.json and report.md. Every selected pair including the rejected baseline must have transcript trigram Jaccard <=0.65, different declared and actual story perspective, >=8% decoded words-per-minute difference plus measured dynamics/activity/spectral difference, and disjoint authored source/rendered-pixel hashes. Intent annotations do not satisfy measured energy. Source/output/speech/media receipt checks must also pass. Repair failed treatments at their source; never lower thresholds, fabricate media analyses or remove inconvenient candidates to pass.',
    'At least two challengers must be eligible. Promote exactly the report recommendedRevision with revision-promote, rerun bakeoff against the promoted archive mapping, and verify release-verify, revisions-analyze, office-render, alignment-rank and runbook gates for that winner. Winning voice/speed may differ from baseline but must match its scored archived package and production metadata. Keep the report visible in project Library. Only then create optional Editorial/Studio derivatives and perform review rounds. The first guided draft cannot complete a bakeoff. If the deadline prevents a valid winner, report the failed gate honestly.'
  ].join('\n\n');
}

type ScoredCandidate = BakeoffEvidence & { eligible: boolean; totalScore: number };
type ScoredReport = {
  decision: string;
  recommendedRevision: string | null;
  manifest: { file: string; sha256: string };
  candidates: ScoredCandidate[];
  pairs: { pass: boolean }[];
};

/** A scoring report never authorizes completion until the exact scored winner is the live release. */
export async function verifyPromotedBakeoff(
  projectDirectory: string
): Promise<{ pass: boolean; message: string; revisionTitle?: string; voiceProfile?: string; speed?: number }> {
  const project = path.resolve(projectDirectory);
  const json = async <T>(filename: string): Promise<T> => JSON.parse(await readFile(filename, 'utf8')) as T;
  try {
    const report = await json<ScoredReport>(path.join(project, 'qc/bakeoff/report.json'));
    if (report.decision !== 'eligible_candidates_available' || !report.recommendedRevision)
      return { pass: false, message: 'bakeoff has no eligible recommended winner' };
    if (
      report.candidates.length < 3 ||
      report.candidates.filter((candidate) => candidate.eligible && !candidate.original).length < 2 ||
      report.pairs.length < 3 ||
      report.pairs.some((pair) => !pair.pass)
    )
      return {
        pass: false,
        message: 'bakeoff requires a retained/rejected baseline and two pairwise-distinct eligible challengers'
      };
    const winner = report.candidates.find((candidate) => candidate.revisionTitle === report.recommendedRevision);
    if (!winner?.eligible || winner.original)
      return { pass: false, message: 'bakeoff recommended winner is not an eligible challenger' };
    if (!safeRelativePath(report.manifest.file))
      return { pass: false, message: 'bakeoff manifest must be inside the project for generation completion' };
    const manifestFile = path.resolve(project, report.manifest.file);
    if ((await sha256File(manifestFile)) !== report.manifest.sha256)
      return { pass: false, message: 'bakeoff treatment manifest changed after scoring; rerun bakeoff' };
    const manifest = await json<BakeoffManifest>(manifestFile);
    const treatment = manifest.treatments.find((item) => item.revisionTitle === winner.revisionTitle);
    const revision = (await listRevisions(project)).find((item) => item.title === winner.revisionTitle);
    const outputs = revision?.outputs.filter((output) => output.role === 'video' && !output.visualRegeneration) ?? [];
    const output = treatment?.outputPath
      ? outputs.find((item) => item.path === treatment.outputPath)
      : outputs.length === 1
        ? outputs[0]
        : undefined;
    if (!revision || revision.status !== 'current' || !output || output.package !== 'release')
      return {
        pass: false,
        message: `promote the exact scored winner ${winner.revisionTitle} before completion, then rerun bakeoff`
      };
    for (const filename of [
      'release/content-ir.json',
      'release/parity-manifest.json',
      'release/outputs/remotion/dist/render.mp4'
    ]) {
      const scored = winner.receipts.find((receipt) => receipt.path === filename);
      if (!scored || (await sha256File(path.join(project, filename))) !== scored.sha256)
        return {
          pass: false,
          message: `winning release changed or was not scored at its promoted path: ${filename}; rerun bakeoff`
        };
    }
    const content = validate('ContentIR', await json(path.join(project, 'release/content-ir.json')));
    const parity = validate('FormatParityManifest', await json(path.join(project, 'release/parity-manifest.json')));
    if (
      parity.releaseDigest !== output.releaseDigest ||
      parity.contentDigest !== digest(content) ||
      (await sha256File(path.join(project, 'release/outputs/remotion/dist/render.mp4'))) !== output.digest
    )
      return { pass: false, message: 'promoted release does not match the scored archive output' };
    const registry = voiceProfiles();
    const id = content.voice.profileId ?? registry.defaultProfileId;
    const profile = registry.profiles.find((profile) => profile.id === id);
    const speed = content.voice.speed ?? profile?.speed;
    const speech = await json<{
      voice: { profileId: string; speed: number };
      voiceProfile: { id: string; speed: number };
    }>(path.join(project, 'release/outputs/remotion/audio/narration-metadata.json'));
    if (
      !profile ||
      typeof speed !== 'number' ||
      !Number.isFinite(speed) ||
      speed < 0.5 ||
      speed > 2 ||
      speech.voice.profileId !== id ||
      speech.voice.speed !== speed ||
      speech.voiceProfile.id !== id ||
      speech.voiceProfile.speed !== speed
    ) {
      return { pass: false, message: 'winning voice/speed is unsupported or differs from scored production metadata' };
    }
    return {
      pass: true,
      message: `bakeoff passed and scored winner ${winner.revisionTitle} is promoted`,
      revisionTitle: winner.revisionTitle,
      voiceProfile: id,
      speed
    };
  } catch (error) {
    return {
      pass: false,
      message: `bakeoff finish evidence missing/invalid: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}
