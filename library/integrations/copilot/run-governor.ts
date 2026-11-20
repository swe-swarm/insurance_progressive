import { opendir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { POINT_INTERVAL_MS } from '../../../packages/core/src/generation-profile.ts';
import type { EffectiveGenerationProfile } from '../../../packages/core/src/generation-profile.ts';
import type { ReleaseGrades } from '../../../packages/core/src/grading.ts';

/**
 * Run governor for one generation session: the session deadline, per-module budgets with forward slack, the 30-second pacing
 * points and their budget, review-round lenses and bonus points. Everything derives from the persisted startedAt/deadlineAt instants,
 * so a restarted bridge recomputes the same burn-down. Points and bonus are pacing signals only: they never change the deadline,
 * module budgets, runbook gates or quality thresholds. The only hard stop is the session deadline.
 */

export const HEARTBEAT_INTERVAL_MS = 15_000;
/** A running state whose heartbeat is older than this is stale (four missed heartbeats). */
export const HEARTBEAT_STALE_MS = 4 * HEARTBEAT_INTERVAL_MS;
/** Grace after the deadline before another process may reclaim a running state that never concluded. */
export const DEADLINE_GRACE_MS = 60_000;
/** States written before heartbeats existed are stale once older than the longest timeout plus grace. */
export const LEGACY_RUNNING_STALE_MS = 60 * 60_000 + DEADLINE_GRACE_MS;

export type ModuleId = 'brand-theme' | 'source-intake' | 'research' | 'authoring' | 'assets' | 'production' | 'qc' | 'review' | 'release-verify' | 'finalize';
export type UnitKind = 'core-command' | 'mcp-tool' | 'connector' | 'skill' | 'plugin' | 'media-review' | 'builtin-tool' | 'bridge-step';

/** Allocation table: shares of the session budget, summing to exactly 100% so module budgets never exceed the deadline. */
export const MODULE_TABLE: ReadonlyArray<{ id: ModuleId; label: string; share: number; owner: 'bridge' | 'agent'; covers: string }> = [
  { id: 'brand-theme', label: 'Brand theme', share: 0.02, owner: 'bridge', covers: 'core brand-theme before the agent starts' },
  { id: 'source-intake', label: 'Source intake', share: 0.06, owner: 'bridge', covers: 'URL intake of GenerationRequest.sources' },
  { id: 'research', label: 'Research and semantic analysis', share: 0.12, owner: 'agent', covers: 'knowledge search, intake, connectors (MCP), semantic-model, account-import, domain-init' },
  { id: 'authoring', label: 'Authoring', share: 0.14, owner: 'agent', covers: 'SWE_AGENT.md, domain pack, ContentIR, canonical-bind, domain-certify, skills' },
  { id: 'assets', label: 'Asset and media producers', share: 0.06, owner: 'agent', covers: 'asset-generate/import/fetch/verify, asset jobs, diffusion, audio-render' },
  { id: 'production', label: 'Production', share: 0.22, owner: 'agent', covers: 'release-produce, revision-produce, revision-promote (Remotion and speech)' },
  { id: 'qc', label: 'QC', share: 0.12, owner: 'agent', covers: 'media-analyze, revisions-analyze, office-render, alignment-rank/apply, review.* tools' },
  { id: 'review', label: 'Review rounds', share: 0.18, owner: 'agent', covers: 'graded review rounds 2..precision with rotating lenses' },
  { id: 'release-verify', label: 'Release verification', share: 0.04, owner: 'agent', covers: 'runbook-project, runbook-verify, release-verify, completion check' },
  { id: 'finalize', label: 'Finalize reserve', share: 0.04, owner: 'bridge', covers: 'wrap-up, state save and lock release before the deadline' }
];

const MODULE_ORDER = new Map(MODULE_TABLE.map((entry, index) => [entry.id, index]));

const CORE_COMMAND_MODULES: Record<string, ModuleId> = {
  'brand-theme': 'assets', 'account-import': 'research', 'semantic-model': 'research', 'domain-init': 'research', 'snapshot': 'research', 'inventory': 'research',
  'workspace-init': 'research', 'capabilities': 'research', 'voice-profiles': 'authoring', 'validate': 'authoring', 'canonical-bind': 'authoring', 'domain-certify': 'authoring',
  'project-init': 'authoring', 'asset-generate': 'assets', 'asset-import': 'assets', 'asset-fetch': 'assets', 'asset-verify': 'assets', 'asset-job-submit': 'assets',
  'asset-job-run': 'assets', 'asset-job-export': 'assets', 'asset-diffusion-submit': 'assets', 'asset-diffusion-collect': 'assets', 'audio-render': 'assets',
  'job-submit': 'production', 'job-status': 'production', 'job-events': 'production', 'release-plan': 'production', 'release-produce': 'production',
  'revision-produce': 'production', 'revision-promote': 'production', 'revisions-organize': 'qc', 'media-analyze': 'qc', 'revisions-analyze': 'qc',
  'office-render': 'qc', 'alignment-rank': 'qc', 'alignment-apply': 'qc', 'qc-index': 'qc', 'runbook-project': 'release-verify', 'runbook-verify': 'release-verify',
  'release-verify': 'release-verify'
};

export interface ModuleLedgerEntry {
  id: ModuleId; label: string; share: number; budgetMs: number; usedMs: number;
  status: 'pending' | 'active' | 'done' | 'skipped'; startedAt?: string; endedAt?: string; overrunMs?: number;
}
export interface UnitEntry { unitId: string; kind: UnitKind; name: string; module: ModuleId; startedAt: string; endedAt?: string; elapsedMs?: number; countdownMs: number; status: 'running' | 'complete' | 'error' }
export interface ReviewFinding { id: string; severity: 'high' | 'medium' | 'low'; status: 'open' | 'resolved'; message: string; formats?: string[] }
export interface ReviewRoundResult {
  round: number; lens: string; lensTitle: string; startedAt: string; endedAt?: string; draft: boolean;
  gatesPassed: boolean; gateMessage: string; reviewRecord: string | null; reviewValid: boolean; reviewIssue?: string;
  formatsReviewed: string[]; findings: ReviewFinding[]; resolved: number; openHighMedium: number;
  grades?: { audio: { score: number | null; grade: string }; tone: { score: number | null; grade: string }; path: string };
  toneFit?: { score: number; rubric?: string };
  passed: boolean; bonus: { review: number; quality: number; grade: number; blocked?: string };
}
export interface RunBudget {
  schemaVersion: '1.0.0';
  timeout: string; timeoutMs: number; startedAt: string; deadlineAt: string; heartbeatAt: string;
  pid: number; bridgeInstanceId: string; sessionId?: string;
  quality: 'full' | 'quick'; precision: number; precisionPreset: string; minReviewRounds: number;
  modules: ModuleLedgerEntry[]; currentModule?: ModuleId; units: UnitEntry[];
  points: { intervalMs: number; budget: number; warningAt: number; warned: boolean; warnedAt?: string; exhausted: boolean; exhaustedAt?: string };
  bonus: { review: number; quality: number; grade: number; total: number; pendingQuality: number };
  review: { rounds: ReviewRoundResult[] };
  concludedAt?: string; conclusion?: string;
}

export interface BurnDown {
  at: string; module: ModuleId | null; moduleLabel: string | null; moduleBudgetMs: number; moduleElapsedMs: number; moduleRemainingMs: number;
  moduleOverrunMs: number; slackMs: number; extraMs: number; sessionElapsedMs: number; sessionRemainingMs: number; deadlineAt: string;
  points: number; pointsBudget: number; pointsWarningAt: number; pointsBudgetExhausted: boolean; pointsWarning: boolean; bonusPoints: number;
  reviewRound: number; precision: number; status: string;
}

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (instant: string | undefined) => (instant ? Date.parse(instant) : Number.NaN);

export function createRunBudget(profile: EffectiveGenerationProfile, options: { now: number; pid: number; bridgeInstanceId: string; sessionId?: string }): RunBudget {
  return {
    schemaVersion: '1.0.0', timeout: profile.timeout, timeoutMs: profile.timeoutMs, startedAt: iso(options.now), deadlineAt: iso(options.now + profile.timeoutMs),
    heartbeatAt: iso(options.now), pid: options.pid, bridgeInstanceId: options.bridgeInstanceId, ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    quality: profile.quality, precision: profile.precision, precisionPreset: profile.precisionPreset, minReviewRounds: profile.minReviewRounds,
    modules: MODULE_TABLE.map((entry) => ({ id: entry.id, label: entry.label, share: entry.share, budgetMs: Math.floor(profile.timeoutMs * entry.share), usedMs: 0, status: 'pending' })),
    units: [],
    points: { intervalMs: POINT_INTERVAL_MS, budget: profile.pointsBudget, warningAt: profile.pointsWarningAt, warned: false, exhausted: false },
    bonus: { review: 0, quality: 0, grade: 0, total: 0, pendingQuality: 0 },
    review: { rounds: [] }
  };
}

function activeElapsed(entry: ModuleLedgerEntry, now: number): number {
  return entry.usedMs + (entry.status === 'active' && entry.startedAt ? Math.max(0, now - ms(entry.startedAt)) : 0);
}

/** Closes the active module and opens `id`. Moving forward marks untouched earlier modules skipped, so their whole budget becomes slack. */
export function enterModule(budget: RunBudget, id: ModuleId, now: number): boolean {
  if (budget.currentModule === id) return false;
  const order = MODULE_ORDER.get(id)!;
  for (const entry of budget.modules) {
    if (entry.status === 'active') {
      entry.usedMs = activeElapsed(entry, now);
      entry.status = 'done';
      entry.endedAt = iso(now);
      entry.overrunMs = Math.max(0, entry.usedMs - entry.budgetMs);
    }
    if (entry.status === 'pending' && MODULE_ORDER.get(entry.id)! < order) { entry.status = 'skipped'; entry.endedAt = iso(now); }
  }
  const target = budget.modules.find((entry) => entry.id === id)!;
  target.status = 'active';
  target.startedAt = iso(now);
  budget.currentModule = id;
  return true;
}

export function points(budget: Pick<RunBudget, 'startedAt'>, now: number): number {
  return Math.max(0, Math.floor((now - ms(budget.startedAt)) / POINT_INTERVAL_MS));
}

export function burnDown(budget: RunBudget, now: number, status = 'running'): BurnDown {
  const current = budget.modules.find((entry) => entry.id === budget.currentModule && entry.status === 'active');
  // Slack is the signed balance of every closed module: early finishes bank time, overruns spend it.
  const slackMs = budget.modules.filter((entry) => entry.status === 'done' || entry.status === 'skipped')
    .reduce((sum, entry) => sum + (entry.budgetMs - entry.usedMs), 0);
  const sessionRemainingMs = Math.max(0, ms(budget.deadlineAt) - now);
  const moduleElapsedMs = current ? activeElapsed(current, now) : 0;
  const rawRemaining = current ? current.budgetMs - moduleElapsedMs : 0;
  const moduleRemainingMs = Math.min(sessionRemainingMs, Math.max(0, rawRemaining));
  const moduleOverrunMs = Math.max(0, -rawRemaining);
  // Extra time is banked slack still available after covering any overrun of the current module, never beyond the deadline.
  const extraMs = Math.max(0, Math.min(sessionRemainingMs - moduleRemainingMs, slackMs - moduleOverrunMs));
  const earned = points(budget, now);
  return {
    at: iso(now), module: current?.id ?? null, moduleLabel: current?.label ?? null, moduleBudgetMs: current?.budgetMs ?? 0, moduleElapsedMs, moduleRemainingMs,
    moduleOverrunMs, slackMs, extraMs, sessionElapsedMs: Math.max(0, now - ms(budget.startedAt)), sessionRemainingMs, deadlineAt: budget.deadlineAt,
    points: earned, pointsBudget: budget.points.budget, pointsWarningAt: budget.points.warningAt,
    pointsBudgetExhausted: earned >= budget.points.budget, pointsWarning: earned >= budget.points.warningAt, bonusPoints: budget.bonus.total,
    reviewRound: budget.review.rounds.length, precision: budget.precision, status
  };
}

export function clock(value: number): string {
  const seconds = Math.max(0, Math.round(value / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s` : `${m}m${String(s).padStart(2, '0')}s`;
}

/** One-line burn-down shown to the agent, in bridge events and in the desktop status. */
export function statusLine(snapshot: BurnDown): string {
  const module = snapshot.module
    ? `module ${snapshot.module} ${clock(snapshot.moduleRemainingMs)} left of ${clock(snapshot.moduleBudgetMs)}${snapshot.moduleOverrunMs ? ` (over by ${clock(snapshot.moduleOverrunMs)}, drawing on slack)` : ''}`
    : 'module none';
  const pointsText = `points ${snapshot.points}/${snapshot.pointsBudget}${snapshot.bonusPoints ? ` (+${snapshot.bonusPoints} bonus)` : ''}`;
  const cue = snapshot.pointsBudgetExhausted ? ' · points budget reached: wrap up and finalize' : snapshot.pointsWarning ? ' · points 80%: start wrapping up' : '';
  const round = snapshot.reviewRound ? ` · review round ${snapshot.reviewRound}/${snapshot.precision}` : '';
  return `[a2swe budget] ${module} · session ${clock(snapshot.sessionRemainingMs)} left · extra ${clock(snapshot.extraMs)} · ${pointsText}${round}${cue}`;
}

export function agentBudgetContext(snapshot: BurnDown): string {
  return `${statusLine(snapshot)}\nUse the remaining and extra time for quality, not speed: finish the current module properly, and only conclude early when the work is verified. The session deadline is the only hard stop.`;
}

export function recordUnitStart(budget: RunBudget, unit: { unitId: string; kind: UnitKind; name: string; module: ModuleId }, now: number): UnitEntry {
  const snapshot = burnDown(budget, now);
  const entry: UnitEntry = { ...unit, startedAt: iso(now), countdownMs: Math.min(snapshot.sessionRemainingMs, snapshot.moduleRemainingMs + snapshot.extraMs), status: 'running' };
  budget.units = [...budget.units.filter((item) => item.unitId !== unit.unitId), entry].slice(-50);
  return entry;
}

export function recordUnitEnd(budget: RunBudget, unitId: string, success: boolean, now: number): UnitEntry | undefined {
  const entry = budget.units.find((item) => item.unitId === unitId && item.status === 'running')
    ?? [...budget.units].reverse().find((item) => item.status === 'running');
  if (!entry) return undefined;
  entry.endedAt = iso(now);
  entry.elapsedMs = Math.max(0, now - ms(entry.startedAt));
  entry.status = success ? 'complete' : 'error';
  return entry;
}

/** Classifies an agent tool call into a pipeline module and unit kind. Connector, skill and plugin units are budgeted under the active module. */
export function classifyTool(toolName: string, toolArgs: unknown, current: ModuleId | undefined): { kind: UnitKind; name: string; module: ModuleId } {
  const name = String(toolName || 'tool');
  const args = (toolArgs && typeof toolArgs === 'object' ? toolArgs : {}) as Record<string, unknown>;
  const fallback: ModuleId = current && MODULE_TABLE.find((entry) => entry.id === current)?.owner === 'agent' ? current : 'research';
  if (/core_command$|core\.command$/.test(name) && typeof args.command === 'string') {
    return { kind: 'core-command', name: `core:${args.command}`, module: CORE_COMMAND_MODULES[args.command] ?? fallback };
  }
  if (/(^|[._-])review[._]/.test(name) || /^review\./.test(name)) return { kind: 'media-review', name, module: current === 'review' ? 'review' : 'qc' };
  if (/knowledge_search|knowledge_catalog|a2swe[._-]intake|web_fetch|fetch/.test(name)) return { kind: 'mcp-tool', name, module: current === 'review' ? 'review' : 'research' };
  if (/skill/i.test(name)) return { kind: 'skill', name, module: fallback };
  if (/plugin/i.test(name)) return { kind: 'plugin', name, module: fallback };
  if (/^a2swe|a2swe[._-]/.test(name)) return { kind: 'mcp-tool', name, module: fallback };
  if (/__|[.]/.test(name)) return { kind: 'connector', name, module: fallback };
  return { kind: 'builtin-tool', name, module: fallback };
}

// ---- review rounds -------------------------------------------------------------------------------------------------------------

export const REVIEW_LENSES = [
  { id: 'source-grounding', title: 'Source accuracy and grounding', focus: 'every claim, number and date in every format traces to a cited evidence span in the domain pack; no unsupported or stale facts; citations identical across formats' },
  { id: 'audience-narrative', title: 'Audience and executive narrative', focus: 'bottom line first, decision and business impact clear, sequencing fits the audience, no feature walkthrough; grade narration tone fit (confident, clear, not salesy) as toneFit 0-100' },
  { id: 'brand-theme', title: 'Brand and theme fidelity', focus: 'every format renders from canonical/render-theme.json: colors, header band, highlight rule, fonts and marks match, with no hand-picked tokens' },
  { id: 'media-technical', title: 'Media and technical QC', focus: 'frames, captions, audio, speech and video spectrograms, flicker, black or frozen frames, loudness, clipping and audio/video sync of the shipped MP4' },
  { id: 'accessibility-readability', title: 'Accessibility and readability', focus: 'contrast, font sizes, line clamps and overflow, alt text, caption legibility, reading order in HTML, PDF, DOCX and PPTX' },
  { id: 'cross-format', title: 'Cross-format consistency', focus: 'all eight formats tell the same story from the same canonical content: titles, claims, numbers, section order and decision agree everywhere' }
] as const;
export const CROSS_CHECK_LENS = { id: 'whole-package-cross-check', title: 'Whole-package cross-check', focus: 'a final pass over the entire package against canonical content-ir.json: re-open every format, confirm earlier findings stay resolved and nothing regressed' } as const;

/** Round 1 is the discarded draft. Rounds 2-7 rotate through the six lenses; rounds beyond that are whole-package cross-checks. */
export function lensForRound(round: number): { id: string; title: string; focus: string } {
  if (round <= 1) return { id: 'draft', title: 'Draft (discarded)', focus: 'initial production; not graded' };
  const index = round - 2;
  return index < REVIEW_LENSES.length ? REVIEW_LENSES[index] : CROSS_CHECK_LENS;
}

export const REVIEW_BONUS_MAX = 20;
export const REVIEW_QUALITY_CAP_PER_ROUND = 10;

/** Review bonus scales linearly from 20 at round 2 to 0 at the cap round; draft precision (cap 2) is a flat 20 at round 2. */
export function reviewBonus(passRound: number, precision: number): number {
  if (passRound < 2 || passRound > precision) return 0;
  if (precision <= 2) return REVIEW_BONUS_MAX;
  return Math.round(REVIEW_BONUS_MAX * (precision - passRound) / (precision - 2));
}

/** +5 when both grades are A, +2 when both are B or better; an F on either blocks every bonus. Ungraded (not measured) earns nothing. */
export function gradeBonus(grades: Pick<ReleaseGrades, 'audio' | 'tone'> | undefined): { bonus: number; blocked?: string } {
  if (!grades) return { bonus: 0 };
  const audio = grades.audio.grade;
  const tone = grades.tone.grade;
  if (audio === 'F' || tone === 'F') return { bonus: 0, blocked: `failing grade (audio ${audio}, tone ${tone})` };
  if (audio === 'A' && tone === 'A') return { bonus: 5 };
  if ((audio === 'A' || audio === 'B') && (tone === 'A' || tone === 'B')) return { bonus: 2 };
  return { bonus: 0 };
}

export interface ReviewRecordInput { round?: unknown; lens?: unknown; formatsReviewed?: unknown; findings?: unknown; toneFit?: unknown }

/** Validates the agent-written qc/review/round-N.json for whole-package coverage. */
export function parseReviewRecord(value: unknown, round: number, lens: string, formats: readonly string[]):
  { valid: boolean; issue?: string; formatsReviewed: string[]; findings: ReviewFinding[]; toneFit?: { score: number; rubric?: string } } {
  if (!value || typeof value !== 'object') return { valid: false, issue: 'review record missing', formatsReviewed: [], findings: [] };
  const record = value as ReviewRecordInput;
  const formatsReviewed = Array.isArray(record.formatsReviewed) ? record.formatsReviewed.filter((item): item is string => typeof item === 'string') : [];
  const findings: ReviewFinding[] = (Array.isArray(record.findings) ? record.findings : []).flatMap((item, index): ReviewFinding[] => {
    if (!item || typeof item !== 'object') return [];
    const finding = item as Record<string, unknown>;
    const severity = finding.severity === 'high' || finding.severity === 'medium' || finding.severity === 'low' ? finding.severity : 'medium';
    return [{ id: typeof finding.id === 'string' ? finding.id.slice(0, 80) : `finding-${index + 1}`, severity, status: finding.status === 'resolved' ? 'resolved' : 'open',
      message: typeof finding.message === 'string' ? finding.message.slice(0, 500) : '', ...(Array.isArray(finding.formats) ? { formats: finding.formats.filter((f): f is string => typeof f === 'string') } : {}) }];
  }).slice(0, 100);
  const toneInput = record.toneFit as { score?: unknown; rubric?: unknown } | undefined;
  const toneFit = toneInput && typeof toneInput.score === 'number' && toneInput.score >= 0 && toneInput.score <= 100
    ? { score: toneInput.score, ...(typeof toneInput.rubric === 'string' ? { rubric: toneInput.rubric } : {}) } : undefined;
  if (record.round !== round) return { valid: false, issue: `review record round ${String(record.round)} does not match ${round}`, formatsReviewed, findings, toneFit };
  if (record.lens !== lens) return { valid: false, issue: `review record lens ${String(record.lens)} does not match ${lens}`, formatsReviewed, findings, toneFit };
  const missing = formats.filter((format) => !formatsReviewed.includes(format));
  if (missing.length) return { valid: false, issue: `whole-package review missing formats: ${missing.join(', ')}`, formatsReviewed, findings, toneFit };
  return { valid: true, formatsReviewed, findings, toneFit };
}

export function reviewPrompt(input: { projectId: string; round: number; precision: number; minRounds: number; formats: readonly string[]; requestPath: string; failure?: string; status: string; previous?: ReviewRoundResult }): string {
  const lens = lensForRound(input.round);
  return [
    `Review round ${input.round} of ${input.precision} for project ${input.projectId}. Lens: ${lens.title} (${lens.id}).`,
    input.status,
    input.round === 2 ? 'Round 1 was the draft: its result is discarded and not graded, even if it passed.' : '',
    input.failure ? `Completion check failure to repair first: ${input.failure}` : '',
    input.previous && input.previous.findings.some((finding) => finding.status === 'open')
      ? `Open findings from round ${input.previous.round}: ${input.previous.findings.filter((finding) => finding.status === 'open').map((finding) => `[${finding.severity}] ${finding.message}`).join(' | ').slice(0, 2000)}` : '',
    `Focus for this lens: ${lens.focus}.`,
    `Analyze the whole output package as one entirety: open all requested formats (${input.formats.join(', ')}) in PROJECT/release, check them against each other and against canonical/content-ir.json, not only project metadata.`,
    'Repair defects at their source, re-render if needed, rerun runbook-project and release-verify, and never lower thresholds or substitute placeholders.',
    `Then write qc/review/round-${input.round}.json in the project as {"round": ${input.round}, "lens": "${lens.id}", "formatsReviewed": [every format you opened], "findings": [{"id", "severity": "high"|"medium"|"low", "status": "open"|"resolved", "message", "formats"}]${lens.id === 'audience-narrative' ? ', "toneFit": {"score": 0-100, "rubric": "why"}' : ''}}.`,
    `Early completion is only accepted from round ${input.minRounds}; rounds continue up to ${input.precision}.`,
    `GenerationRequest: ${input.requestPath}`
  ].filter(Boolean).join('\n');
}

// ---- persisted-state readers (MCP status tool) --------------------------------------------------------------------------------

/** Burn-down of the newest running generation in the workspace, read from .a2swe/project-generation (used by the MCP status tool). */
export async function readActiveBurnDown(workspace: string, now = Date.now()): Promise<{ projectId: string; state: string; burnDown: BurnDown; statusLine: string } | null> {
  const directory = path.join(workspace, '.a2swe', 'project-generation');
  const handle = await opendir(directory).catch(() => undefined);
  if (!handle) return null;
  let best: { projectId: string; state: string; budget: RunBudget; updated: number } | null = null;
  for await (const entry of handle) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const state = await readFile(path.join(directory, entry.name), 'utf8').then((text) => JSON.parse(text) as { projectId?: string; state?: string; budget?: RunBudget; updatedAt?: string }).catch(() => undefined);
    if (!state?.budget || state.state !== 'running' || typeof state.projectId !== 'string') continue;
    const updated = ms(state.updatedAt);
    if (!best || updated > best.updated) best = { projectId: state.projectId, state: state.state, budget: state.budget, updated };
  }
  if (!best) return null;
  const snapshot = burnDown(best.budget, now);
  return { projectId: best.projectId, state: best.state, burnDown: snapshot, statusLine: statusLine(snapshot) };
}
