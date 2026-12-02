import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest, sha256 } from './canonical.ts';
import type { ContentIR, RenderTheme } from './contracts.ts';
import { createProjectOutputCard, projectCardSchema } from './project-output-card.ts';
import { audienceProfiles, audienceLabels } from './audience-types.ts';
import type { AudienceProfile, ProjectAudienceSettings } from './audience-types.ts';
export { audienceProfiles, audienceLabels } from './audience-types.ts';
export type { AudienceProfile, ProjectAudienceSettings } from './audience-types.ts';
type AudienceInput = {
  audience?: string;
  brief?: string;
  profile?: AudienceProfile;
  label?: string;
  context?: 'ebc' | 'general';
};
const profiles: Record<
  AudienceProfile,
  { decision: string; questions: string[]; implications: string[]; narration: string }
> = {
  executive: {
    decision:
      'Decide the business outcome, accountable sponsor, investment boundary and evidence needed before committing.',
    questions: [
      'Which measurable business outcome justifies a decision now?',
      'Who owns the outcome, risk acceptance and next investment gate?',
      'What evidence would change the recommendation?'
    ],
    implications: [
      'Evaluate value, exposure and time to outcome against the cited facts.',
      'Separate a reversible pilot decision from a wider investment commitment.'
    ],
    narration:
      'Lead with the decision and business outcome. Explain strategic implications, material risks and the next executive action before implementation detail.'
  },
  'technical-leader': {
    decision:
      'Decide architectural fit, integration boundaries, technical validation and the engineering owner of the next gate.',
    questions: [
      'What architecture and integration assumptions need validation?',
      'Which dependencies, failure modes and security boundaries affect adoption?',
      'What evidence and acceptance criteria will demonstrate technical fit?'
    ],
    implications: [
      'Assess interoperability, reliability and operational dependencies using the cited facts.',
      'Identify technical unknowns before selecting an implementation path.'
    ],
    narration:
      'Lead with architectural fit and the engineering decision. Explain integration boundaries, dependencies, validation criteria and failure modes with source-backed detail.'
  },
  'tenant-owner': {
    decision:
      'Decide tenant readiness, accountable administrators, access boundaries and the rollout or rollback gate.',
    questions: [
      'Which tenant prerequisites, permissions and policies must be checked?',
      'Who owns rollout, monitoring, support and rollback?',
      'What licensing, data handling and governance questions remain unresolved?'
    ],
    implications: [
      'Check administrative readiness and policy constraints against the cited sources.',
      'Define a controlled rollout and a measurable operational acceptance gate.'
    ],
    narration:
      'Lead with tenant readiness and the administrative decision. Explain prerequisites, permissions, policies, deployment ownership and operational checks; treat unverified configuration details as questions.'
  },
  'technical-operations': {
    decision:
      'Agree architectural fit and tenant readiness, name engineering and administration owners, and define a shared validation gate.',
    questions: [
      'How do integration and security boundaries map to tenant permissions and policies?',
      'Which engineering and tenant administration owners must validate prerequisites?',
      'What technical acceptance, monitoring and rollback criteria govern rollout?'
    ],
    implications: [
      'Evaluate architecture and tenant governance together using the cited facts.',
      'Resolve handoffs between technical leadership and tenant administration before expanding rollout.'
    ],
    narration:
      'Address technical leaders and tenant owners together. Connect architecture, integration and security boundaries to tenant prerequisites, policy, rollout, monitoring and rollback; preserve the evidence and flag unknowns.'
  },
  practitioner: {
    decision: 'Identify the next task, who can act, and when a colleague must review or take over.',
    questions: [
      'What is waiting for me at the start of the shift?',
      'What can the assistant prepare, and what decision stays with me?',
      'What does the next person need from my handoff?'
    ],
    implications: [
      'Connect each cited capability to a specific task and its inputs.',
      'Show the human decision and what changes for the next person in the workflow.'
    ],
    narration: 'Follow one person through a working day. Start with a concrete task, introduce each tool when it helps, and show the human decision and handoff. Frame illustrative workflows as proposals, not customer deployments.'
  },
  general: {
    decision: 'Establish the relevant outcome, understand the evidence and agree the next informed action.',
    questions: [
      'What does the evidence establish?',
      'Which limitations or unknowns affect the next action?',
      'Who should answer the remaining questions?'
    ],
    implications: [
      'Explain the relevance of each cited fact in accessible language.',
      'Keep open questions distinct from established facts.'
    ],
    narration:
      'Explain the topic in accessible language, connect evidence to the requested outcome, and clearly separate facts, interpretations and open questions.'
  }
};

/** An EBC is an executive briefing context. A technical audience must be explicitly requested. */
export function resolveAudienceSettings(input: AudienceInput = {}): ProjectAudienceSettings {
  const brief = input.brief ?? '';
  const context = input.context ?? (/\bEBC\b|executive briefing/i.test(brief) ? 'ebc' : 'general');
  const explicitlyFor = brief.match(/(?:\bfor|\baudience\s*[:=])\s+([^.!?\n]{1,180})/i)?.[1] ?? '';
  const practitioner = /\b(?:front[- ]?line|practitioners?|claims?\s+(?:(?:processing|handling)\s+)?(?:agents?|handlers?|representatives?|adjusters?))\b/i;
  const inferredAudience =
    practitioner.test(explicitlyFor) || /\b(?:owners?|admins?|administrators?|leaders?|leadership|teams?|executives?|c-suite|board|architects?|engineers?|developers?|teachers?|students?|users?|customers?|audience)\b/i.test(
      explicitlyFor
    )
      ? explicitlyFor
      : context !== 'ebc' && /\bday[- ]in[- ]the[- ]life\b/i.test(brief) ? brief.match(practitioner)?.[0] ?? '' : '';
  const audience = (input.audience ?? input.label ?? inferredAudience).trim();
  const technical =
    input.audience || input.label
      ? /technical|engineering|architect/i.test(audience)
      : /\b(?:technical|engineering)\s+(?:leaders?|leadership|teams?|audience|decision-makers)\b|\barchitects?\b/i.test(
          audience
        );
  const tenant = /tenant\s*(?:owner|admin)|administrators?/i.test(audience);
  const profile =
    input.profile ??
    (technical && tenant
      ? 'technical-operations'
      : tenant
        ? 'tenant-owner'
        : technical
          ? 'technical-leader'
          : !audience || /executive|c-suite|board|leadership/i.test(audience)
            ? 'executive'
            : practitioner.test(audience) ? 'practitioner' : 'general');
  if (!audienceProfiles.includes(profile)) throw new Error('invalid_audience_profile');
  if (!['ebc', 'general'].includes(context)) throw new Error('invalid_audience_context');
  const label = input.label ?? (input.profile ? audienceLabels[profile] : audience || audienceLabels[profile]);
  if (!label.trim() || label.length > 200 || /[\x00-\x1f]/.test(label)) throw new Error('invalid_audience_label');
  return { schemaVersion: '1.0.0', profile, label: label.trim(), context };
}

async function optionalJson(file: string): Promise<any | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function readProjectAudience(
  projectDirectory: string,
  fallbackContent?: ContentIR
): Promise<ProjectAudienceSettings> {
  const overlay = await readExplicitProjectAudience(projectDirectory);
  if (overlay) return overlay;
  const request = await optionalJson(path.join(projectDirectory, 'canonical', 'generation-request.json'));
  if (request) return resolveAudienceSettings(request);
  const content = (await optionalJson(path.join(projectDirectory, 'canonical', 'content-ir.json'))) ?? fallbackContent;
  return resolveAudienceSettings({ audience: content?.audience, brief: content?.title });
}

/** Only authored overlays participate in narrative snapshots. Missing legacy overlays stay absent. */
export async function readExplicitProjectAudience(
  projectDirectory: string
): Promise<ProjectAudienceSettings | undefined> {
  const overlay = await optionalJson(path.join(projectDirectory, 'agent', 'audience-perspective.json'));
  return overlay === undefined ? undefined : resolveAudienceSettings(overlay);
}

export function audiencePerspectiveLens(settings: ProjectAudienceSettings) {
  return structuredClone(profiles[resolveAudienceSettings(settings).profile]);
}

async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

export async function saveProjectAudience(projectDirectory: string, input: AudienceInput) {
  const settings = resolveAudienceSettings(input);
  await writeJson(path.join(projectDirectory, 'agent', 'audience-perspective.json'), settings);
  return settings;
}

export function audienceAuthoringInstructions(settings: ProjectAudienceSettings): string {
  const lens = profiles[settings.profile];
  return `Target audience: ${settings.label}. Context: ${settings.context === 'ebc' ? 'Executive briefing context (EBC)' : 'General project'}. ${lens.narration} Decision focus: ${lens.decision} Keep research and canonical claim wording/evidence unchanged across audiences. Store perspective in agent/audience-perspective.json; use the overlay for narrative, questions and implications, never as a source of facts. EBC uses Present slides, humans use the wiki and agents use agent cards. Read release/outputs/audience/${settings.profile}/generation-handoff.json when adapting future video scripts, narration or presentations.`;
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const list = (items: string[]) => `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`;
const bodyHtml = (value: string) =>
  value
    .split(/\n\s*\n/)
    .map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
function htmlDocument(title: string, body: string, slide = false, theme?: RenderTheme) {
  const color = (value: unknown, fallback: string) =>
    typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) ? value : fallback;
  const font = (value: unknown) =>
    typeof value === 'string' && /^[a-z\d ,'"-]{1,250}$/i.test(value) ? value : 'system-ui';
  const brand = theme
    ? `body{background:${color(theme.background, '#111827')};color:${color(theme.foreground, '#f3f4f6')};font-family:${font(theme.fontFamily)}}h1,h2,h3{font-family:${font(theme.headingFont ?? theme.fontFamily)}}a{color:${color(theme.accent, '#93c5fd')}}nav{background:${color(theme.background, '#111827')}}.lens{background:${color(theme.palette?.soft, theme.background)}}`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
body{margin:0;background:#111827;color:#f3f4f6;font:18px/1.55 system-ui}main{max-width:1100px;margin:auto;padding:48px}a{color:#93c5fd}h1{font-size:2.4em;line-height:1.15}h2{line-height:1.25}article{padding:28px 0;border-bottom:1px solid #475569}.lens{background:#1e293b;padding:24px;border-radius:12px}.meta{color:inherit;opacity:.8;font-size:.85em}nav{display:flex;gap:20px;align-items:center;position:sticky;top:0;padding:15px;background:#111827;flex-wrap:wrap}li{margin:8px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere}${slide ? '.slide{min-height:75vh;scroll-margin-top:70px;padding:30px 0;border-bottom:1px solid #475569}.slide footer{display:flex;gap:24px;margin:32px 0}' : ''}${brand}@media print{body{background:white;color:black}main{padding:0}nav,.slide footer{display:none}.slide{break-after:page}.lens{background:#f1f5f9}.meta,a{color:#334155}}</style></head><body><main>${body}</main></body></html>`;
}

/** Derived views contain the complete shared content. Lens prompts are explicitly separate from cited facts. */
export async function materializeAudienceViews(
  projectDirectory: string,
  settingsInput?: ProjectAudienceSettings,
  options: { content?: ContentIR; outputRoot?: string; projectId?: string; theme?: RenderTheme } = {}
) {
  const settings = settingsInput
    ? resolveAudienceSettings(settingsInput)
    : await readProjectAudience(projectDirectory, options.content);
  const content: ContentIR =
    options.content ??
    (await optionalJson(path.join(projectDirectory, 'canonical', 'content-ir.json'))) ??
    (await optionalJson(path.join(projectDirectory, 'release', 'content-ir.json')));
  if (!content?.sections?.length || !content.claims?.length || !content.citations?.length)
    throw new Error('audience_content_not_ready');
  const contentDigest = digest(content);
  const domainDigest = content.domainDigest;
  const lens = profiles[settings.profile];
  const theme: RenderTheme | undefined =
    options.theme ??
    (await optionalJson(path.join(projectDirectory, 'canonical', 'render-theme.json'))) ??
    (await optionalJson(path.join(projectDirectory, 'canonical', 'render-spec.json')))?.theme;
  const claimById = new Map(content.claims.map((claim) => [claim.claimId, claim]));
  const sections = content.sections.map((section) => ({
    ...section,
    claims: section.claimIds.map((id) => claimById.get(id)).filter(Boolean),
    perspective: {
      decisionFocus: lens.decision,
      questions: lens.questions.map((q) => `${section.title}: ${q}`),
      implications: lens.implications
    }
  }));
  const provenance = {
    contentId: content.contentId,
    contentDigest,
    domainDigest,
    canonicalFacts: 'canonical/content-ir.json',
    claimPolicy:
      'Claim wording, evidence IDs, sources and canonical content are unchanged. Perspective prompts are not new factual claims.'
  };
  const citations = `<h2>Evidence and sources</h2><ol>${content.citations
    .map((c) => {
      let url: URL | undefined;
      try {
        url = new URL(c.canonicalUrl);
      } catch {
        /* Render malformed URLs as text. */
      }
      const title = escape(c.sourceTitle);
      const link =
        url && ['https:', 'http:'].includes(url.protocol) ? `<a href="${escape(c.canonicalUrl)}">${title}</a>` : title;
      return `<li id="${escape(c.evidenceId)}">${link} · ${escape(c.evidenceId)} · retrieved ${escape(c.retrievedAt)}</li>`;
    })
    .join('')}</ol>`;
  const heading = `<p class="meta">${escape(settings.context === 'ebc' ? 'Executive briefing context' : 'Project perspective')} · ${escape(settings.label)} · ${escape(content.distribution ?? 'unspecified distribution')}</p><h1>${escape(content.title)}</h1>`;
  const factSection = (s: (typeof sections)[number]) =>
    `<h2>${escape(s.title)}</h2>${bodyHtml(s.body)}<h3>Canonical claims</h3><ul>${s.claims.map((c) => `<li>${escape(c!.text)} <span class="meta">[${escape(c!.evidenceIds.join(', '))}]</span></li>`).join('')}</ul>`;
  const perspectiveSection = (s: (typeof sections)[number]) =>
    `<aside class="lens"><h3>Audience perspective · questions to evaluate</h3>${list(s.perspective.questions)}<h3>Implications to assess</h3>${list(s.perspective.implications)}</aside>`;
  // Native Library previews intentionally disallow scripts. Anchor controls work in that sandbox and offline.
  const slides = [
    `${heading}${bodyHtml(content.summary)}<h2>Source decision</h2>${bodyHtml(content.decision)}<aside class="lens"><h2>Audience decision focus</h2>${bodyHtml(lens.decision)}</aside>`,
    ...sections.map(
      (s) =>
        `${factSection(s)}${perspectiveSection(s)}<details><summary>Speaker notes</summary>${bodyHtml(s.speakerNotes)}</details>`
    ),
    `${citations}<p class="meta">Content digest: ${contentDigest}<br>Domain digest: ${escape(domainDigest)}</p>`
  ];
  const present = htmlDocument(
    `${content.title} — Present`,
    `<nav aria-label="Slide controls"><a href="#slide-0">Overview</a>${sections.map((s, i) => `<a href="#slide-${i + 1}">${escape(s.title)}</a>`).join('')}<a href="#slide-${slides.length - 1}">Sources</a></nav>${slides.map((slide, i) => `<section class="slide" id="slide-${i}">${slide}<footer><span>Slide ${i + 1} / ${slides.length}</span>${i ? `<a href="#slide-${i - 1}">Previous</a>` : ''}${i < slides.length - 1 ? `<a href="#slide-${i + 1}">Next</a>` : ''}</footer></section>`).join('')}`,
    true,
    theme
  );
  const wiki = htmlDocument(
    `${content.title} — Wiki`,
    `${heading}<nav><a href="present.html">Present slides</a><a href="agentcard.json">Agent card</a><a href="wiki.md">Markdown</a></nav>${bodyHtml(content.summary)}<h2>Source decision</h2>${bodyHtml(content.decision)}<aside class="lens"><h2>Audience decision focus</h2>${bodyHtml(lens.decision)}<p>These questions and implications guide interpretation; they are not new source claims.</p></aside><h2>Contents</h2>${list(sections.map((s) => s.title))}${sections.map((s) => `<article id="${escape(s.sectionId)}">${factSection(s)}${perspectiveSection(s)}<h3>Speaker notes</h3>${bodyHtml(s.speakerNotes)}</article>`).join('')}${citations}<p class="meta">Content digest: ${contentDigest}<br>Domain digest: ${escape(domainDigest)}</p>`,
    false,
    theme
  );
  const markdown = [
    `# ${content.title}`,
    `Audience: ${settings.label} (${settings.context})`,
    content.summary,
    `## Source decision\n\n${content.decision}`,
    `## Audience decision focus (interpretation)\n\n${lens.decision}`,
    ...sections.map(
      (s) =>
        `## ${s.title}\n\n${s.body}\n\n### Canonical claims\n\n${s.claims.map((c) => `- ${c!.text} [${c!.evidenceIds.join(', ')}]`).join('\n')}\n\n### Audience questions (to evaluate)\n\n${s.perspective.questions.map((q) => `- ${q}`).join('\n')}\n\n### Implications to assess\n\n${lens.implications.map((i) => `- ${i}`).join('\n')}\n\n### Speaker notes\n\n${s.speakerNotes}`
    ),
    '## Evidence and sources',
    ...content.citations.map(
      (c) => `- ${c.evidenceId}: ${c.sourceTitle} — ${c.canonicalUrl} (retrieved ${c.retrievedAt})`
    ),
    `Content digest: ${contentDigest}`,
    `Domain digest: ${domainDigest}`
  ].join('\n\n');
  const handoff = {
    schemaVersion: '1.0.0',
    audience: settings,
    provenance,
    authoringInstructions: audienceAuthoringInstructions(settings),
    decision: { canonical: content.decision, perspective: lens.decision },
    title: content.title,
    summary: content.summary,
    videoScript: {
      narrativeGuidance: lens.narration,
      canonicalNarration: content.voice.narration,
      scenes: sections.map((s) => ({
        sectionId: s.sectionId,
        title: s.title,
        sourceNarration: s.body,
        speakerNotes: s.speakerNotes,
        claimIds: s.claimIds,
        perspective: s.perspective
      }))
    },
    presentation: { view: 'present.html', slideOrder: sections.map((s) => s.sectionId) },
    citations: content.citations
  };
  const outputDirectory = path.join(
    options.outputRoot ?? path.join(projectDirectory, 'release', 'outputs'),
    'audience',
    settings.profile
  );
  await mkdir(outputDirectory, { recursive: true });
  const projectSegments = path.resolve(projectDirectory).split(path.sep);
  const projectIndex = projectSegments.lastIndexOf('projects');
  const projectId =
    options.projectId ??
    (projectIndex >= 0
      ? projectSegments.slice(projectIndex + 1).join('/')
      : path.basename(path.resolve(projectDirectory)));
  const modifiedAt = new Date().toISOString();
  const documents = [
    {
      name: 'present.html',
      bytes: present,
      format: 'html',
      mediaType: 'text/html',
      title: `${content.title} — Present · ${settings.label}`
    },
    {
      name: 'wiki.html',
      bytes: wiki,
      format: 'html',
      mediaType: 'text/html',
      title: `${content.title} — Human wiki · ${settings.label}`
    },
    {
      name: 'wiki.md',
      bytes: markdown,
      format: 'markdown',
      mediaType: 'text/markdown',
      title: `${content.title} — Wiki source`
    }
  ];
  const cards = documents.map((d) =>
    createProjectOutputCard({
      projectId,
      path: `projects/${projectId}/release/outputs/audience/${settings.profile}/${d.name}`,
      title: d.title,
      format: d.format,
      mediaType: d.mediaType,
      byteSize: Buffer.byteLength(d.bytes),
      modifiedAt,
      detail: `${settings.label} · facts ${contentDigest.slice(0, 12)}`
    })
  );
  const agentcard = {
    schemaVersion: '1.0.0',
    type: 'AudiencePerspectiveAgentCard',
    audience: settings,
    provenance,
    discovery: { tool: 'a2swe.project_cards', projectId, outputCardSchema: projectCardSchema },
    cards,
    title: content.title,
    summary: content.summary,
    canonicalDecision: content.decision,
    perspective: { decisionFocus: lens.decision, questions: lens.questions, implications: lens.implications },
    claims: content.claims,
    citations: content.citations,
    sections,
    handoff: 'generation-handoff.json'
  };
  for (const document of documents) await writeFile(path.join(outputDirectory, document.name), document.bytes);
  await writeJson(path.join(outputDirectory, 'agentcard.json'), agentcard);
  await writeJson(path.join(outputDirectory, 'generation-handoff.json'), handoff);
  const files = [...documents.map((d) => d.name), 'agentcard.json', 'generation-handoff.json'];
  await writeJson(path.join(outputDirectory, 'manifest.json'), {
    schemaVersion: '1.0.0',
    audience: settings,
    provenance,
    files: await Promise.all(
      files.map(async (name) => ({ name, digest: sha256(await readFile(path.join(outputDirectory, name))) }))
    )
  });
  return {
    settings,
    contentDigest,
    domainDigest,
    outputDirectory,
    files,
    handoffPath: path.join(outputDirectory, 'generation-handoff.json')
  };
}
