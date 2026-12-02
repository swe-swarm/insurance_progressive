import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { digest } from '../../packages/core/src/canonical.ts';
import type { ContentIR } from '../../packages/core/src/contracts.ts';
import {
  audienceAuthoringInstructions,
  materializeAudienceViews,
  readProjectAudience,
  resolveAudienceSettings,
  saveProjectAudience
} from '../../packages/core/src/audience-perspective.ts';
import { projectAudience } from '../../library/integrations/copilot/project-audience.ts';
import { ProjectLibraryService } from '../../library/integrations/copilot/project-library.ts';

const content: ContentIR = {
  schemaVersion: '1.0.0',
  contentId: 'company-briefing',
  domainDigest: 'a'.repeat(64),
  title: 'Company transformation',
  audience: 'Executive decision-makers',
  decision: 'Evaluate the documented capability before selecting a pilot.',
  language: 'en',
  summary: 'A company-specific evidence summary.',
  distribution: 'external',
  claims: [
    {
      claimId: 'documented-capability',
      text: 'The source describes a documented capability.',
      evidenceIds: ['evidence-one']
    }
  ],
  citations: [
    {
      evidenceId: 'evidence-one',
      sourceTitle: 'Company source',
      canonicalUrl: 'https://company.example/evidence',
      retrievedAt: '2026-11-19T00:00:00Z'
    }
  ],
  assets: [],
  sections: [
    {
      sectionId: 'pilot',
      title: 'Evaluate pilot readiness',
      body: 'The source describes a documented capability. Pilot benefits remain unmeasured.',
      claimIds: ['documented-capability'],
      assetIds: [],
      speakerNotes: 'Confirm outcomes using project-specific evidence.'
    }
  ],
  voice: { style: 'clear', narration: 'Original source narration.', externalTransfer: false }
};

test('EBC defaults to executives; technical and combined audiences require an explicit request', () => {
  assert.equal(
    resolveAudienceSettings({ brief: 'EBC about technical readiness and tenant ownership' }).profile,
    'executive'
  );
  assert.equal(resolveAudienceSettings({ brief: 'EBC for technical readiness' }).profile, 'executive');
  assert.equal(
    resolveAudienceSettings({ brief: 'An EBC for technical leaders and tenant owners' }).profile,
    'technical-operations'
  );
  assert.equal(resolveAudienceSettings({ audience: 'Tenant administrators', brief: 'EBC' }).profile, 'tenant-owner');
  assert.equal(resolveAudienceSettings({ audience: 'Engineering leaders' }).profile, 'technical-leader');
  assert.equal(resolveAudienceSettings({ brief: 'A day in the life of a claims processing agent' }).profile, 'practitioner');
  assert.equal(resolveAudienceSettings({ audience: 'Claims handlers', brief: 'EBC' }).profile, 'practitioner');
  assert.equal(resolveAudienceSettings({ audience: 'Teachers and students' }).label, 'Teachers and students');
  assert.equal(resolveAudienceSettings({ brief: 'EBC' }).context, 'ebc');
  assert.match(
    audienceAuthoringInstructions(resolveAudienceSettings({ profile: 'technical-operations' })),
    /integration.*tenant prerequisites/i
  );
});

test('audience variants preserve canonical hashes, expose full views and bind project Library cards', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-audience-'));
  const projectId = 'Customers/Company';
  const project = path.join(workspace, 'projects', projectId);
  try {
    await mkdir(path.join(project, 'canonical'), { recursive: true });
    await writeFile(path.join(project, 'canonical', 'domain-pack.json'), '{"company":"Company"}\n');
    const canonicalBytes = `${JSON.stringify(content, null, 2)}\n`;
    await writeFile(path.join(project, 'canonical', 'content-ir.json'), canonicalBytes);
    await writeFile(
      path.join(project, 'canonical', 'generation-request.json'),
      JSON.stringify({ audience: content.audience, brief: 'Company EBC' })
    );
    await writeFile(
      path.join(project, 'canonical', 'render-theme.json'),
      JSON.stringify({
        name: 'Company',
        background: '#ffffff',
        foreground: '#111111',
        accent: '#004488',
        fontFamily: 'Arial, sans-serif'
      })
    );
    const originalDomain = await readFile(path.join(project, 'canonical', 'domain-pack.json'), 'utf8');
    assert.equal((await readProjectAudience(project)).profile, 'executive');
    const executive = await materializeAudienceViews(project, undefined, { projectId });
    const selected = await projectAudience(workspace, projectId, { profile: 'technical-operations', context: 'ebc' });
    assert.equal(selected.settings.profile, 'technical-operations');
    assert.equal(selected.ready, true);
    assert.equal(selected.contentDigest, executive.contentDigest);
    const technicalDirectory = path.join(project, 'release', 'outputs', 'audience', 'technical-operations');
    const card = JSON.parse(await readFile(path.join(technicalDirectory, 'agentcard.json'), 'utf8'));
    assert.deepEqual(card.claims, content.claims);
    assert.deepEqual(card.citations, content.citations);
    assert.equal(card.sections[0].body, content.sections[0].body);
    assert.equal(card.provenance.contentDigest, digest(content));
    assert.equal(card.discovery.tool, 'a2swe.project_cards');
    const validateCard = new Ajv2020().compile(
      JSON.parse(
        await readFile(new URL('../../packages/core/schemas/project-output-card.schema.json', import.meta.url), 'utf8')
      )
    );
    for (const tile of card.cards) {
      assert.equal(validateCard(tile), true, JSON.stringify(validateCard.errors));
      assert.equal(tile.$schema, 'a2swe:///schemas/project-output-card.v1.json');
      assert.equal(tile.projectId, projectId);
      assert.equal(tile.layout.type, 'adaptive-flipcard');
      assert.ok(tile.back.path.startsWith(`projects/${projectId}/release/outputs/audience/technical-operations/`));
    }
    const present = await readFile(path.join(technicalDirectory, 'present.html'), 'utf8');
    const wiki = await readFile(path.join(technicalDirectory, 'wiki.html'), 'utf8');
    for (const document of [present, wiki]) {
      assert.ok(document.includes(content.sections[0].body));
      assert.ok(document.includes(content.claims[0].text));
      assert.ok(document.includes(content.citations[0].canonicalUrl));
      assert.match(document, /Audience perspective.*questions to evaluate/);
    }
    assert.match(present, /Slide controls/);
    assert.match(present, /href="#slide-1"/);
    assert.doesNotMatch(present, /<script/);
    assert.match(present, /background:#ffffff/);
    assert.match(wiki, /Speaker notes/);
    const handoff = JSON.parse(await readFile(path.join(technicalDirectory, 'generation-handoff.json'), 'utf8'));
    assert.equal(handoff.videoScript.canonicalNarration, content.voice.narration);
    assert.match(handoff.videoScript.narrativeGuidance, /tenant owners/);
    assert.equal(await readFile(path.join(project, 'canonical', 'content-ir.json'), 'utf8'), canonicalBytes);
    assert.equal(await readFile(path.join(project, 'canonical', 'domain-pack.json'), 'utf8'), originalDomain);
    const service = new ProjectLibraryService(workspace);
    const library = await service.list(projectId, 'http://localhost/view/grant');
    assert.equal(library.items.length, 10);
    assert.equal(library.items.filter((i) => i.format === 'agentcard').length, 2);
    assert.ok(library.items.every((i) => i.path.startsWith(`projects/${projectId}/`)));
    assert.ok(library.items.some((i) => i.title === 'Present slides · Technical leaders and tenant owners'));
    const wikiItem = library.items.find((i) => i.path.endsWith('/technical-operations/wiki.html'))!;
    const grant = new URL(wikiItem.url).pathname.split('/').at(-2)!;
    assert.equal(
      (await service.resolve(grant, 'present.html')).absolute,
      await realpath(path.join(technicalDirectory, 'present.html'))
    );
    assert.equal((await service.resolve(grant, 'agentcard.json')).mediaType, 'application/json; charset=utf-8');
    await assert.rejects(service.resolve(grant, 'private.json'), /library_file_not_found/);
    await assert.rejects(projectAudience(workspace, '../Company'), /invalid_audience_project/);
    await assert.rejects(projectAudience(workspace, `${projectId}/release/outputs`), /audience_project_not_found/);
    await assert.rejects(projectAudience(workspace, projectId, { profile: 'invalid' }), /invalid_audience_profile/);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('a project can save an audience before content exists without inventing facts', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-audience-draft-'));
  const project = path.join(workspace, 'projects', 'draft');
  try {
    await mkdir(path.join(project, 'canonical'), { recursive: true });
    await writeFile(path.join(project, 'canonical', 'domain-pack.json'), '{}');
    const response = await projectAudience(workspace, 'draft', { profile: 'tenant-owner' });
    assert.equal(response.ready, false);
    assert.deepEqual(response.files, []);
    assert.equal((await readProjectAudience(project)).profile, 'tenant-owner');
    await assert.rejects(saveProjectAudience(project, { label: 'x'.repeat(201) }), /invalid_audience_label/);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
