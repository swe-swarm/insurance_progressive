import type { ContentIR } from './contracts.ts';
import type { CharacterDefinition, NarrativeBeat, PerformanceIR } from './bob-narrative.ts';
import { assertSpokenTranscript } from './spoken-transcript.ts';

export interface AuthoredTurn {
  id: string;
  title: string;
  kind: Exclude<NarrativeBeat['kind'], 'demo'>;
  sectionId: string;
  speakerId: string;
  text: string;
  claimIds: string[];
  disclosure: string;
  emotionHint?: PerformanceIR['emotionHint'];
  pace?: number;
  demoClipId?: string;
}
export type IllustratedTreatment = 'character' | 'hybrid';
export interface AuthoredStory {
  schemaVersion: '1.0.0';
  variants: Record<IllustratedTreatment, AuthoredTurn[]>;
}

/** Dialogue can frame a claim in a fictional scene. Displayed facts and sources always come from ContentIR. */
export function bindAuthoredTurns(turns: AuthoredTurn[], content: ContentIR, cast: CharacterDefinition[], variant: IllustratedTreatment) {
  const seen = new Set<string>();
  const covered = new Set<string>();
  const sections = new Map(content.sections.map(section => [section.sectionId, section]));
  const claims = new Map(content.claims.map(claim => [claim.claimId, claim]));
  const characters = cast.filter(character => character.role !== 'narrator').map(character => character.characterId);
  const beats = turns.map((turn): NarrativeBeat => {
    assertSpokenTranscript(turn.text, `${variant}/${turn.id}`);
    if (seen.has(turn.id)) throw new Error(`duplicate_authored_turn: ${variant}/${turn.id}`);
    seen.add(turn.id);
    const section = sections.get(turn.sectionId);
    if (!section) throw new Error(`unknown_authored_section: ${turn.sectionId}`);
    if (!cast.some(character => character.characterId === turn.speakerId)) throw new Error(`unknown_authored_speaker: ${turn.speakerId}`);
    const evidence = new Set<string>();
    for (const id of turn.claimIds) {
      const claim = claims.get(id);
      if (!claim || !section.claimIds.includes(id)) throw new Error(`authored_claim_outside_section: ${turn.id}/${id}`);
      claim.evidenceIds.forEach(ref => evidence.add(ref));
      covered.add(id);
    }
    return {
      beatId: 'turn-' + turn.id, kind: turn.kind, text: turn.text, speakerId: turn.speakerId,
      claimRefs: turn.claimIds.slice(), evidenceRefs: [...evidence].sort(), characterIds: characters,
      sourceSectionId: turn.sectionId, disclosure: turn.disclosure
    };
  });
  const missing = [...claims.keys()].filter(id => !covered.has(id));
  if (missing.length) throw new Error(`authored_claim_coverage_incomplete: ${variant}: ${missing.join(', ')}`);
  return beats;
}
