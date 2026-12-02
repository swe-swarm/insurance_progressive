import type { ContentIR } from './contracts.ts';

const editorialCopy = [
  /\bdemo[\s-]*[a-z][\s-]*(?:\d+|seventeen)\b/i,
  /\bno savings(?:\s+forecast|\s+(?:are\s+)?promised|[,\s]+(?:private[- ]tenant|deployment claim))/i,
  /\b(?:private[- ]tenant|deployment) claims? (?:is|are) made\b/i,
  /\b(?:we reviewed only (?:its|the) public title|only (?:its|the) public title(?: metadata)? was reviewed)\b/i,
  /\bwe are reviewing a proposal, not promising results\b/i
];

export function assertSpokenTranscript(text: string, location = 'voice.narration'): void {
  if (!text?.trim()) throw new Error(`spoken_transcript_required: author ${location} before generating audio`);
  const copy = text.replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ');
  const match = editorialCopy.map(pattern => copy.match(pattern)).find(Boolean);
  if (match) throw new Error(`spoken_transcript_editorial_copy: ${location}: "${match[0]}"; keep fixture IDs and production disclosures in written notes`);
}

/** One authored paragraph per scene (or per section with a silent title). Free-form scripts retain global captions. */
export function spokenSegments(content: ContentIR): { text: string; sceneId?: string }[] {
  const parts = content.voice.narration.split(/\r?\n[ \t]*\r?\n/).map(part => part.trim()).filter(Boolean);
  const sections = content.sections.map(section => section.sectionId);
  const ids = parts.length === sections.length + 1 ? ['title', ...sections] : parts.length === sections.length ? sections : [];
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  const byCopy = new Map<string, string | undefined>();
  for (const [id, copy] of [['title', content.summary], ...content.sections.map(section => [section.sectionId, section.body])]) {
    const key = normalize(copy);
    byCopy.set(key, byCopy.has(key) ? undefined : id);
  }
  return parts.map((text, i) => {
    const sceneId = ids[i] ?? byCopy.get(normalize(text));
    return sceneId ? { text, sceneId } : { text };
  });
}
