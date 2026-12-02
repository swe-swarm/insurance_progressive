import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Audio-quality and narration-tone grades for a project's shipped release, computed only from evidence the pipeline already
 * produces (media-analysis analysis.json, encoded-MP4 QC, the Remotion timeline and canonical narration). Anything the repository
 * cannot measure is reported as "not measured" instead of being estimated. A passing audio grade requires decoded measurements.
 * Grades are advisory: they feed the review bonus but never change gates or thresholds.
 */
export type Letter = 'A' | 'B' | 'C' | 'D' | 'F';
export interface SubScore { score: number | null; weight: number; value: number | string | null; target: string; method: string; status: 'measured' | 'not measured' }
export interface Grade { score: number | null; grade: Letter | 'not measured'; subScores: Record<string, SubScore> }
export interface ReleaseGrades { schemaVersion: '1.0.0'; gradedAt: string; evidence: Record<string, string | null>; audio: Grade; tone: Grade; notMeasured: string[] }

export function letter(score: number): Letter {
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F';
}

/** 100 at or inside `full`, falling linearly to 0 at `zero` (either direction). */
function linear(value: number, full: number, zero: number): number {
  if (full === zero) return value === full ? 100 : 0;
  const share = (value - zero) / (full - zero);
  return Math.round(Math.max(0, Math.min(1, share)) * 100);
}

function band(value: number, min: number, max: number, slack: number): number {
  if (value >= min && value <= max) return 100;
  return value < min ? linear(value, min, min - slack) : linear(value, max, max + slack);
}

const measured = (score: number, weight: number, value: number | string, target: string, method: string): SubScore =>
  ({ score: Math.round(score), weight, value, target, method, status: 'measured' });
const unmeasured = (weight: number, target: string, method: string): SubScore =>
  ({ score: null, weight, value: null, target, method, status: 'not measured' });

function combine(subScores: Record<string, SubScore>): Grade {
  const scored = Object.values(subScores).filter((item) => item.score !== null);
  const weight = scored.reduce((sum, item) => sum + item.weight, 0);
  if (!weight) return { score: null, grade: 'not measured', subScores };
  const score = Math.round(scored.reduce((sum, item) => sum + item.score! * item.weight, 0) / weight);
  return { score, grade: letter(score), subScores };
}

function readJson<T>(file: string): T | null {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : null; } catch { return null; }
}

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9'\s]+/g, ' ').split(/\s+/).filter(Boolean);

type Analysis = {
  input?: { sha256?: string };
  probe?: { durationSeconds?: number; audio?: { sampleRate?: number; channels?: number } | null; video?: { fps?: number } | null };
  audio?: { loudness?: { integratedLufs?: number | null; truePeakDbtp?: number | null }; overall?: { clippedSamples?: number };
    activity?: { noiseFloorDbfs?: number | null; snrDb?: number | null; speechRatio?: number; pauses?: { count?: number; longestSeconds?: number; meanSeconds?: number } } } | null;
  thresholds?: { loudnessTargetLufs?: number; maxTruePeakDbtp?: number };
};

/** Finds the media analysis bound to the shipped MP4 digest, exactly as the media-analysis runbook gate does. */
function releaseAnalysis(project: string, videoDigest: string | undefined): { path: string; report: Analysis } | null {
  const root = path.join(project, 'qc', 'analysis');
  if (!videoDigest || !existsSync(root)) return null;
  for (const revision of readdirSync(root, { withFileTypes: true })) {
    if (!revision.isDirectory()) continue;
    for (const media of readdirSync(path.join(root, revision.name), { withFileTypes: true })) {
      if (!media.isDirectory()) continue;
      const file = path.join(root, revision.name, media.name, 'analysis.json');
      const report = readJson<Analysis>(file);
      if (report?.input?.sha256 === videoDigest) return { path: path.relative(project, file).split(path.sep).join('/'), report };
    }
  }
  return null;
}

export function gradeRelease(projectDirectory: string, options: { narrationWpm?: { min: number; max: number }; toneFit?: { score: number; rubric?: string } | null } = {}): ReleaseGrades {
  const project = path.resolve(projectDirectory);
  const release = path.join(project, 'release');
  const parity = readJson<{ outputs?: { path: string; digest: string }[] }>(path.join(release, 'parity-manifest.json'));
  const videoDigest = parity?.outputs?.find((output) => output.path === 'outputs/remotion/dist/render.mp4')?.digest;
  const analysis = releaseAnalysis(project, videoDigest);
  const mp4Qc = readJson<{ video?: { duration?: string; r_frame_rate?: string }; audio?: { duration?: string; sample_rate?: string; channels?: number } }>(
    path.join(release, 'outputs', 'remotion', 'qc', 'mp4-qc.json'));
  const timeline = readJson<{ fps?: number; durationInFrames?: number; subtitleCues?: { text: string }[] }>(path.join(release, 'outputs', 'remotion', 'timeline.json'));
  const content = readJson<{ voice?: { narration?: string } }>(path.join(release, 'content-ir.json'));
  const audio = analysis?.report.audio ?? null;
  const target = analysis?.report.thresholds?.loudnessTargetLufs ?? -16;
  const peakCeiling = analysis?.report.thresholds?.maxTruePeakDbtp ?? -1;
  const lufs = audio?.loudness?.integratedLufs;
  const peak = audio?.loudness?.truePeakDbtp;
  const clipped = audio?.overall?.clippedSamples;
  const floor = audio?.activity?.noiseFloorDbfs;
  const snr = audio?.activity?.snrDb;
  const probeAudio = analysis?.report.probe?.audio;
  const fps = timeline?.fps ?? analysis?.report.probe?.video?.fps ?? 30;
  const audioDuration = Number(mp4Qc?.audio?.duration);
  const videoDuration = timeline?.durationInFrames && timeline.fps ? timeline.durationInFrames / timeline.fps : Number(mp4Qc?.video?.duration);
  const audioScores: Record<string, SubScore> = {
    loudness: typeof lufs === 'number' ? measured(linear(Math.abs(lufs - target), 1, 6), 25, lufs, `${target} LUFS ±1 LU`, 'ffmpeg ebur128 integrated loudness (media analysis)')
      : unmeasured(25, `${target} LUFS ±1 LU`, 'requires media analysis of the shipped MP4'),
    truePeak: typeof peak === 'number' ? measured(linear(peak, peakCeiling, peakCeiling + 2), 20, peak, `≤ ${peakCeiling} dBTP`, 'ffmpeg ebur128 true peak (media analysis)')
      : unmeasured(20, `≤ ${peakCeiling} dBTP`, 'requires media analysis of the shipped MP4'),
    clipping: typeof clipped === 'number' ? measured(clipped === 0 ? 100 : clipped <= 10 ? 50 : 0, 15, clipped, '0 samples at full scale', 'decoded PCM sample scan (media analysis)')
      : unmeasured(15, '0 samples at full scale', 'requires media analysis of the shipped MP4'),
    noiseFloor: typeof floor === 'number' ? measured(typeof snr === 'number' ? (linear(floor, -60, -40) + linear(snr, 45, 25)) / 2 : linear(floor, -60, -40), 15,
      typeof snr === 'number' ? `${floor} dBFS, SNR ${snr} dB` : `${floor} dBFS`, '≤ -60 dBFS and SNR ≥ 45 dB for full marks', 'pause-level median and speech SNR (media analysis)')
      : unmeasured(15, '≤ -60 dBFS', 'requires media analysis with detectable pauses'),
    format: probeAudio ? measured(probeAudio.sampleRate === 48000 && probeAudio.channels === 2
      && (!mp4Qc?.audio || (Number(mp4Qc.audio.sample_rate) === 48000 && Number(mp4Qc.audio.channels) === 2)) ? 100 : 0, 10,
      `${probeAudio.sampleRate} Hz / ${probeAudio.channels} ch`, '48000 Hz stereo in analysis and MP4 QC', 'ffprobe stream metadata')
      : unmeasured(10, '48000 Hz stereo', 'requires media analysis of the shipped MP4'),
    durationSync: Number.isFinite(audioDuration) && Number.isFinite(videoDuration)
      ? measured(linear(Math.abs(audioDuration - videoDuration), 1 / fps + 3 * 1024 / 48000, 0.5), 15, Math.round(Math.abs(audioDuration - videoDuration) * 1000) / 1000,
        '|audio - video| within one frame plus AAC priming', 'encoded MP4 QC stream durations vs timeline frames')
      : unmeasured(15, 'within one frame', 'requires encoded MP4 QC and timeline'),
    avOffset: unmeasured(0, 'lip-sync offset', 'no per-event audio/visual offset measurement exists in the repository')
  };
  const narration = content?.voice?.narration ?? '';
  const narrationWords = words(narration);
  const spoken = analysis?.report.probe?.durationSeconds ?? (Number.isFinite(audioDuration) ? audioDuration : undefined);
  const wpmTarget = options.narrationWpm ?? { min: 140, max: 170 };
  const pauses = audio?.activity?.pauses;
  const cues = timeline?.subtitleCues ?? [];
  let captionMatch: number | null = null;
  if (cues.length && narrationWords.length) {
    const expected = new Map<string, number>();
    for (const word of narrationWords) expected.set(word, (expected.get(word) ?? 0) + 1);
    const shown = cues.flatMap((cue) => words(cue.text));
    let overlap = 0;
    for (const word of shown) { const left = expected.get(word) ?? 0; if (left > 0) { overlap += 1; expected.set(word, left - 1); } }
    const precision = shown.length ? overlap / shown.length : 0;
    const recall = overlap / narrationWords.length;
    captionMatch = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  }
  const toneFit = options.toneFit && Number.isFinite(options.toneFit.score) ? Math.max(0, Math.min(100, options.toneFit.score)) : null;
  const toneScores: Record<string, SubScore> = {
    pace: spoken && narrationWords.length ? measured(band(narrationWords.length / (spoken / 60), wpmTarget.min, wpmTarget.max, 50), 35,
      Math.round(narrationWords.length / (spoken / 60)), `${wpmTarget.min}-${wpmTarget.max} wpm`, 'canonical narration words / shipped audio duration')
      : unmeasured(35, `${wpmTarget.min}-${wpmTarget.max} wpm`, 'requires narration and media analysis'),
    pauses: pauses && typeof pauses.longestSeconds === 'number' && typeof pauses.meanSeconds === 'number'
      ? measured((linear(pauses.longestSeconds, 2.5, 5) + band(pauses.meanSeconds, 0.3, 1.2, 1)) / 2, 20,
        `${pauses.count ?? 0} pauses, mean ${pauses.meanSeconds} s, longest ${pauses.longestSeconds} s`, 'mean 0.3-1.2 s, longest ≤ 2.5 s', 'RMS activity pauses (media analysis)')
      : unmeasured(20, 'mean 0.3-1.2 s', 'requires media analysis'),
    prosody: unmeasured(0, 'pitch and emphasis variation', 'no pitch or prosody tracker exists in the repository'),
    transcriptMatch: captionMatch !== null ? measured(linear(captionMatch, 0.98, 0.7), 15, Math.round(captionMatch * 1000) / 1000, 'caption/narration word F1 ≥ 0.98',
      'caption alignment against canonical narration (no ASR available)') : unmeasured(15, 'caption/narration word F1 ≥ 0.98', 'requires timeline subtitle cues'),
    toneFit: toneFit !== null ? measured(toneFit, 30, toneFit, 'rubric: confident, clear, not salesy, fits the brief and audience',
      `review-lens rubric grade${options.toneFit?.rubric ? `: ${options.toneFit.rubric.slice(0, 200)}` : ''}`)
      : unmeasured(30, 'rubric grade 0-100', 'requires a toneFit grade in the review round record')
  };
  // Matching stream durations alone says nothing about the sound. Retain the individual measurements.
  const audioGrade = combine(audioScores);
  if (audioGrade.grade !== 'F' && ![lufs, peak, clipped].every(value => typeof value === 'number' && Number.isFinite(value))) {
    audioGrade.score = null;
    audioGrade.grade = 'not measured';
  }
  const toneGrade = combine(toneScores);
  const notMeasured = [...Object.entries(audioScores).map(([name, item]) => [`audio.${name}`, item] as const),
    ...Object.entries(toneScores).map(([name, item]) => [`tone.${name}`, item] as const)].filter(([, item]) => item.status === 'not measured').map(([name]) => name);
  return { schemaVersion: '1.0.0', gradedAt: new Date().toISOString(),
    evidence: { analysis: analysis?.path ?? null, mp4Qc: mp4Qc ? 'release/outputs/remotion/qc/mp4-qc.json' : null, timeline: timeline ? 'release/outputs/remotion/timeline.json' : null },
    audio: audioGrade, tone: toneGrade, notMeasured };
}
