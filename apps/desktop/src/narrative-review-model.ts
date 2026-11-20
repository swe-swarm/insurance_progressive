export const narrativeVariantIds = ["classic", "character", "hybrid"] as const;
export type NarrativeVariantId = (typeof narrativeVariantIds)[number];
export interface NarrativeReviewFile {
  path: string;
  sha256: string;
  bytes: number;
  url?: string;
}
export interface NarrativeReviewVariant {
  id: NarrativeVariantId;
  status: "pending" | "failed" | "ready";
  issue?: string;
  formats: Record<string, NarrativeReviewFile>;
  captions?: string;
  captionText?: string;
  captionUrl?: string;
  contactSheet?: string;
  contactSheetUrl?: string;
  claimIds: string[];
  sourceIds: string[];
  evidenceDigest: string;
  scenes?: Array<{ sceneId: string; startSeconds: number; endSeconds: number }>;
  claims?: Array<{ claimId: string; text: string; evidenceIds: string[] }>;
  sources?: Array<{ sourceId: string; title: string; canonicalUrl: string }>;
}
export interface NarrativeReviewDecision {
  variantId: NarrativeVariantId;
  reviewer: string;
  scope: string;
  decision: string;
  notes: string;
  evidenceDigest: string;
  timestamp?: string;
}
export interface NarrativeReviewData {
  projectId: string;
  runId: string | null;
  status: "unproduced" | "partial" | "ready";
  variants: NarrativeReviewVariant[];
  decisions: NarrativeReviewDecision[];
  production?: {
    projectId: string;
    state: "running" | "ready" | "failed" | "partial";
    variant?: string;
    startedAt: string;
    message: string;
    error?: string;
  };
}
export function narrativeActionMatches(
  token: { projectId: string; epoch: number },
  projectId: string,
  epoch: number,
) {
  return token.projectId === projectId && token.epoch === epoch;
}
export interface CaptionCue {
  start: number;
  end: number;
  text: string;
}
const seconds = (value: string) =>
  value
    .split(":")
    .reduce((sum, part) => sum * 60 + Number(part.replace(",", ".")), 0);
export function parseNarrativeCaptions(source: string): CaptionCue[] {
  return source
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .flatMap((block) => {
      const lines = block.split("\n");
      const index = lines.findIndex((line) => /\d+:\d.*-->/.test(line));
      if (index < 0) return [];
      const match = lines[index].match(/([\d:. ,]+)\s*-->\s*([\d:.,]+)/);
      if (!match) return [];
      const start = seconds(match[1].trim()),
        end = seconds(match[2]);
      return Number.isFinite(start) && end > start
        ? [
            {
              start,
              end,
              text: lines
                .slice(index + 1)
                .join("\n")
                .replace(/<[^>]+>/g, ""),
            },
          ]
        : [];
    });
}
export function captionAt(cues: CaptionCue[], playhead: number) {
  return cues
    .filter((cue) => cue.start <= playhead && playhead < cue.end)
    .map((cue) => cue.text)
    .join("\n");
}
export function narrativeDecisionScope(
  decision: string,
  annotationScope: string,
) {
  return decision === "annotate"
    ? annotationScope.trim() || "variant"
    : "variant";
}
export function isNarrativeVariantApproved(
  decisions: NarrativeReviewDecision[],
  id: NarrativeVariantId,
  evidenceDigest: string | undefined,
) {
  const relevant = decisions.filter(
    (item) =>
      item.variantId === id &&
      item.evidenceDigest === evidenceDigest &&
      ["approve", "reject"].includes(item.decision),
  );
  const scopes = new Map(relevant.map((item) => [item.scope, item.decision]));
  return (
    scopes.get("variant") === "approve" &&
    ![...scopes.values()].includes("reject")
  );
}
export function seekNarrativePlayers(
  players: Array<{ currentTime: number; duration: number }>,
  playhead: number,
) {
  for (const player of players)
    if (Number.isFinite(player.duration))
      player.currentTime = Math.max(0, Math.min(playhead, player.duration));
}
export function advanceNarrativePlayhead(
  current: number,
  elapsedSeconds: number,
  rate: number,
  duration: number,
) {
  const playhead = Math.min(
    duration,
    Math.max(0, current + Math.max(0, elapsedSeconds) * rate),
  );
  return { playhead, ended: playhead >= duration };
}
