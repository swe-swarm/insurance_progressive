import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Generation run profile: the run timeout, quick-pass output profile, review precision and pacing points budget.
 * A GenerationRequest field wins, then the project default in canonical/generation-defaults.json, then the built-in default.
 * Points are a pacing signal only; nothing here changes gates or quality thresholds.
 */
export const RUN_TIMEOUT_OPTIONS = { '5m': 5 * 60_000, '10m': 10 * 60_000, '15m': 15 * 60_000, '30m': 30 * 60_000, '1h': 60 * 60_000 } as const;
export type RunTimeout = keyof typeof RUN_TIMEOUT_OPTIONS;
export const DEFAULT_RUN_TIMEOUT: RunTimeout = '1h';
export type GenerationQuality = 'full' | 'quick';
export const PRECISION_PRESETS = { draft: 2, standard: 4, high: 6, maximum: 8 } as const;
export type PrecisionPreset = keyof typeof PRECISION_PRESETS;
export const DEFAULT_PRECISION_PRESET: PrecisionPreset = 'standard';
export const MIN_PRECISION = 2;
export const MAX_PRECISION = 8;
/** One time point per 30 s of session time, derived from the session start instant (never a separate counter). */
export const POINT_INTERVAL_MS = 30_000;
/** Default points budget: two points per minute of the timeout, so the default budget is reached exactly at the deadline. */
export const POINTS_PER_TIMEOUT_MINUTE = 2;
/** Early wrap-up warning fires at this share of the points budget. */
export const POINTS_WARNING_SHARE = 0.8;

/** Quick pass: same pipeline and gates, lighter video. Audio synthesis, mastering and encoding are not touched. */
export const QUICK_RENDER_PROFILE = {
  fps: 15,
  fullFps: 30,
  /** Remotion --concurrency for quick renders; full renders keep Remotion's default (half the logical cores). */
  concurrency: '25%',
  /** Encoder preset for quick renders; full renders keep the existing CRF 16 default preset. */
  x264Preset: 'veryfast'
} as const;

export interface ProjectGenerationDefaults {
  timeout?: RunTimeout;
  quality?: GenerationQuality;
  precisionPreset?: PrecisionPreset;
  precision?: number;
  pointsBudget?: number;
  /** Narration pace target in words per minute for the tone grade. */
  narrationWpm?: { min: number; max: number };
}

export interface GenerationProfileInput {
  timeout?: string;
  quality?: string;
  precisionPreset?: string;
  precision?: number;
  pointsBudget?: number;
}

export type ProfileSource = 'request' | 'project' | 'default' | 'derived' | 'quick-cap';

export interface EffectiveGenerationProfile {
  timeout: RunTimeout;
  timeoutMs: number;
  quality: GenerationQuality;
  precisionPreset: PrecisionPreset | 'custom';
  /** Review round cap (round 1 is the discarded draft). */
  precision: number;
  /** Rounds that must complete before a passing round may end the review loop. */
  minReviewRounds: number;
  pointsBudget: number;
  pointsWarningAt: number;
  narrationWpm: { min: number; max: number };
  sources: { timeout: ProfileSource; quality: ProfileSource; precision: ProfileSource; pointsBudget: ProfileSource };
}

const isTimeout = (value: unknown): value is RunTimeout => typeof value === 'string' && Object.hasOwn(RUN_TIMEOUT_OPTIONS, value);
const isQuality = (value: unknown): value is GenerationQuality => value === 'full' || value === 'quick';
const isPreset = (value: unknown): value is PrecisionPreset => typeof value === 'string' && Object.hasOwn(PRECISION_PRESETS, value);
const isPrecision = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= MIN_PRECISION && (value as number) <= MAX_PRECISION;
const isBudget = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 1000;

export function defaultPointsBudget(timeout: RunTimeout): number {
  return Math.round(RUN_TIMEOUT_OPTIONS[timeout] / 60_000) * POINTS_PER_TIMEOUT_MINUTE;
}

/** Early exit needs at least half of the lens rounds covered: draft 2, standard 3, high 4, maximum 5. */
export function minimumReviewRounds(precision: number): number {
  return Math.min(precision, 2 + Math.floor((precision - 2) / 2));
}

export function validateGenerationDefaults(value: unknown): ProjectGenerationDefaults {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_generation_defaults');
  const input = value as Record<string, unknown>;
  const allowed = new Set(['schemaVersion', 'timeout', 'quality', 'precisionPreset', 'precision', 'pointsBudget', 'narrationWpm']);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw new Error(`invalid_generation_defaults: unknown ${key}`);
  if (input.timeout !== undefined && !isTimeout(input.timeout)) throw new Error('invalid_generation_defaults: timeout');
  if (input.quality !== undefined && !isQuality(input.quality)) throw new Error('invalid_generation_defaults: quality');
  if (input.precisionPreset !== undefined && !isPreset(input.precisionPreset)) throw new Error('invalid_generation_defaults: precisionPreset');
  if (input.precision !== undefined && !isPrecision(input.precision)) throw new Error('invalid_generation_defaults: precision');
  if (input.pointsBudget !== undefined && !isBudget(input.pointsBudget)) throw new Error('invalid_generation_defaults: pointsBudget');
  const wpm = input.narrationWpm as { min?: unknown; max?: unknown } | undefined;
  if (wpm !== undefined && !(typeof wpm === 'object' && typeof wpm.min === 'number' && typeof wpm.max === 'number' && wpm.min >= 60 && wpm.max <= 260 && wpm.min < wpm.max)) {
    throw new Error('invalid_generation_defaults: narrationWpm');
  }
  return input as ProjectGenerationDefaults;
}

export function readProjectGenerationDefaults(projectDirectory: string): ProjectGenerationDefaults {
  const file = path.join(path.resolve(projectDirectory), 'canonical', 'generation-defaults.json');
  if (!existsSync(file)) return {};
  return validateGenerationDefaults(JSON.parse(readFileSync(file, 'utf8')));
}

export function resolveGenerationProfile(request: GenerationProfileInput, defaults: ProjectGenerationDefaults = {}): EffectiveGenerationProfile {
  const timeout = isTimeout(request.timeout) ? request.timeout : defaults.timeout ?? DEFAULT_RUN_TIMEOUT;
  const timeoutSource: ProfileSource = isTimeout(request.timeout) ? 'request' : defaults.timeout ? 'project' : 'default';
  const quality = isQuality(request.quality) ? request.quality : defaults.quality ?? 'full';
  const qualitySource: ProfileSource = isQuality(request.quality) ? 'request' : defaults.quality ? 'project' : 'default';
  // A manual precision overrides a preset; request settings override project settings.
  const explicitRequestPrecision = isPrecision(request.precision) || isPreset(request.precisionPreset);
  let precision: number;
  let preset: PrecisionPreset | 'custom';
  let precisionSource: ProfileSource;
  if (isPrecision(request.precision)) { precision = request.precision; preset = 'custom'; precisionSource = 'request'; }
  else if (isPreset(request.precisionPreset)) { precision = PRECISION_PRESETS[request.precisionPreset]; preset = request.precisionPreset; precisionSource = 'request'; }
  else if (defaults.precision !== undefined) { precision = defaults.precision; preset = 'custom'; precisionSource = 'project'; }
  else if (defaults.precisionPreset) { precision = PRECISION_PRESETS[defaults.precisionPreset]; preset = defaults.precisionPreset; precisionSource = 'project'; }
  else { precision = PRECISION_PRESETS[DEFAULT_PRECISION_PRESET]; preset = DEFAULT_PRECISION_PRESET; precisionSource = 'default'; }
  // Quick pass caps precision at standard unless the request explicitly asks for more.
  if (quality === 'quick' && !explicitRequestPrecision && precision > PRECISION_PRESETS.standard) {
    precision = PRECISION_PRESETS.standard; preset = 'standard'; precisionSource = 'quick-cap';
  }
  const pointsBudget = isBudget(request.pointsBudget) ? request.pointsBudget : defaults.pointsBudget ?? defaultPointsBudget(timeout);
  const pointsSource: ProfileSource = isBudget(request.pointsBudget) ? 'request' : defaults.pointsBudget ? 'project' : 'derived';
  return {
    timeout, timeoutMs: RUN_TIMEOUT_OPTIONS[timeout], quality, precisionPreset: preset, precision,
    minReviewRounds: minimumReviewRounds(precision), pointsBudget, pointsWarningAt: Math.max(1, Math.ceil(pointsBudget * POINTS_WARNING_SHARE)),
    narrationWpm: defaults.narrationWpm ?? { min: 140, max: 170 },
    sources: { timeout: timeoutSource, quality: qualitySource, precision: precisionSource, pointsBudget: pointsSource }
  };
}

/** The project's effective output profile, read from the persisted GenerationRequest and project defaults. */
export function projectGenerationProfile(projectDirectory: string): EffectiveGenerationProfile {
  const project = path.resolve(projectDirectory);
  const requestFile = path.join(project, 'canonical', 'generation-request.json');
  const request = existsSync(requestFile) ? JSON.parse(readFileSync(requestFile, 'utf8')) as GenerationProfileInput : {};
  return resolveGenerationProfile(request, readProjectGenerationDefaults(project));
}

/**
 * Applies the output profile to a RenderSpec draft. Full renders keep the spec byte-identical to the pre-profile pipeline
 * (30 fps, no profile key); quick renders record profile=quick and render at 15 fps.
 */
export function applyRenderProfile<Spec extends { video: { fps: number; profile?: GenerationQuality } }>(spec: Spec, quality: GenerationQuality): Spec {
  if (quality === 'quick') return { ...spec, video: { ...spec.video, fps: QUICK_RENDER_PROFILE.fps, profile: 'quick' } };
  if (spec.video.profile !== 'quick') return spec;
  const { profile: _profile, ...video } = spec.video;
  return { ...spec, video: { ...video, fps: QUICK_RENDER_PROFILE.fullFps } as Spec['video'] };
}
