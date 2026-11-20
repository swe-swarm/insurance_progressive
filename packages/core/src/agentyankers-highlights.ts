import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { measurePcm, readWav, RECORDING_DISCLOSURE, reviewAgentYankersEpisode, SAMPLE_RATE, SHOW_NAME, PRODUCER } from './agentyankers-review.ts';
import type { EpisodeReview } from './agentyankers-review.ts';

export const HIGHLIGHT_SCHEMA = 'agentyankers/highlight-plan/v1';
const FPS = 30;
const WIDTH = 1920;
const HEIGHT = 1080;

export interface HighlightClipPlan {
  id: string;
  title: string;
  startSeconds: number;
  endSeconds: number;
  durationInFrames: number;
  bars: number[];
}

export interface HighlightPlan {
  schema: typeof HIGHLIGHT_SCHEMA;
  compositionId: 'AgentYankersHighlight';
  entry: string;
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
  title: string;
  showName: typeof SHOW_NAME;
  producer: typeof PRODUCER;
  disclosure: typeof RECORDING_DISCLOSURE;
  episodeId: string | null;
  marks: EpisodeReview['marks'];
  clips: HighlightClipPlan[];
  render: {
    available: boolean;
    command: string[];
    note: string;
  };
}

export class HighlightReviewError extends Error {
  readonly review: EpisodeReview;
  constructor(review: EpisodeReview) {
    super('agentyankers_review_failed');
    this.name = 'HighlightReviewError';
    this.review = review;
  }
}

export async function buildHighlightPlan(episodeDirectory: string, options: { marksPath?: string; repoRoot?: string } = {}): Promise<HighlightPlan> {
  const root = path.resolve(episodeDirectory);
  const review = await reviewAgentYankersEpisode(root, options);
  if (!review.passed) throw new HighlightReviewError(review);
  const rundown = JSON.parse(await readFile(path.join(root, 'rundown.json'), 'utf8')) as { title?: string; segments?: Array<Record<string, unknown>> };
  const decoded = readWav(await readFile(path.join(root, 'episode.wav')));
  if (decoded.sampleRate !== SAMPLE_RATE) throw new HighlightReviewError(review);
  const measured = measurePcm(decoded.samples, decoded.sampleRate, decoded.channels);
  const clips = (rundown.segments ?? []).flatMap((segment) => {
    if (segment.kind !== 'call_clip') return [];
    const start = roundSeconds(typeof segment.start_seconds === 'number' ? segment.start_seconds : 0);
    const duration = typeof segment.duration_seconds === 'number' ? segment.duration_seconds : 0;
    const end = roundSeconds(Math.min(measured.durationSeconds, start + duration));
    if (!(end > start)) return [];
    const id = typeof segment.source_clip_id === 'string' ? segment.source_clip_id : String(segment.segment_id ?? 'clip');
    const title = typeof segment.title === 'string' ? segment.title : id;
    return [{ id, title, startSeconds: start, endSeconds: end, durationInFrames: Math.max(1, Math.round((end - start) * FPS)), bars: waveformBars(decoded.samples, decoded.sampleRate, start, end) }];
  });
  if (!clips.length) throw new Error('agentyankers_highlight_missing');
  const durationInFrames = clips.reduce((sum, clip) => sum + clip.durationInFrames, 0);
  const repoRoot = options.repoRoot ?? findRepoRoot(root);
  const entry = repoRoot ? path.relative(repoRoot, path.join(repoRoot, 'projects', 'agentyankers', 'remotion', 'src', 'index.tsx')).split(path.sep).join('/') : 'projects/agentyankers/remotion/src/index.tsx';
  const binary = repoRoot ? path.join(repoRoot, 'template', 'node_modules', '.bin', 'remotion') : '';
  const available = Boolean(binary && existsSync(binary));
  const props = 'highlight-plan.json';
  return {
    schema: HIGHLIGHT_SCHEMA,
    compositionId: 'AgentYankersHighlight',
    entry,
    fps: FPS,
    width: WIDTH,
    height: HEIGHT,
    durationInFrames,
    title: typeof rundown.title === 'string' ? rundown.title : SHOW_NAME,
    showName: SHOW_NAME,
    producer: PRODUCER,
    disclosure: RECORDING_DISCLOSURE,
    episodeId: review.episodeId,
    marks: review.marks,
    clips,
    render: {
      available,
      command: available ? [binary, 'render', entry, 'AgentYankersHighlight', 'highlight.mp4', `--props=${props}`] : [],
      note: available
        ? 'Render with the shared template Remotion binary. Do not install a second Remotion runtime.'
        : 'The shared template Remotion install is not present. The plan is ready; install template dependencies before rendering.'
    }
  };
}

export async function writeHighlightPlan(episodeDirectory: string, outDirectory: string, options: { marksPath?: string; repoRoot?: string } = {}): Promise<HighlightPlan> {
  const plan = await buildHighlightPlan(episodeDirectory, options);
  const destination = path.resolve(outDirectory);
  await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, 'highlight-plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
  return plan;
}

function roundSeconds(value: number): number {
  return Number(value.toFixed(3));
}

function waveformBars(samples: Float64Array, sampleRate: number, startSeconds: number, endSeconds: number): number[] {
  const start = Math.max(0, Math.floor(startSeconds * sampleRate));
  const end = Math.min(samples.length, Math.ceil(endSeconds * sampleRate));
  const buckets = 48;
  const span = Math.max(1, end - start);
  const bars: number[] = [];
  let peak = 0;
  const raw: number[] = [];
  for (let bucket = 0; bucket < buckets; bucket += 1) {
    const from = start + Math.floor((bucket * span) / buckets);
    const to = start + Math.floor(((bucket + 1) * span) / buckets);
    let energy = 0;
    const count = Math.max(1, to - from);
    for (let index = from; index < to; index += 1) energy += (samples[index] ?? 0) ** 2;
    const level = Math.sqrt(energy / count);
    raw.push(level);
    peak = Math.max(peak, level);
  }
  for (const level of raw) bars.push(peak > 0 ? Number((level / peak).toFixed(4)) : 0);
  return bars;
}

function findRepoRoot(start: string): string | undefined {
  let directory = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(directory, 'template', 'package.json')) && existsSync(path.join(directory, 'packages', 'core', 'src', 'cli.ts'))) return directory;
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}
