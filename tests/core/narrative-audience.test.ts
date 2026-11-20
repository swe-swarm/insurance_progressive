import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { digest, sha256, windowStart } from '../../packages/core/src/canonical.ts';
import { renderFiles } from '../../packages/core/src/adapters.ts';
import { resolveGenerationSpec } from '../../packages/core/src/bob-narrative.ts';
import { planNarrative } from '../../packages/core/src/narrative-workflow.ts';
import { readNarrativeReview, verifyNarrativeVariants } from '../../packages/core/src/narrative-review.ts';
import { readExplicitProjectAudience, saveProjectAudience } from '../../packages/core/src/audience-perspective.ts';
import type { BobCompileInput } from '../../packages/core/src/bob-narrative.ts';

function fixture(): BobCompileInput {
  const quote = 'The documented service supports an evidence-based evaluation.';
  const domain = {
    schemaVersion: '1.0.0',
    domainId: 'audience-fixture',
    kind: 'company',
    canonicalName: 'Company fixture',
    asOf: '2026-11-19',
    windowStart: windowStart('2026-11-19'),
    timezone: 'UTC',
    state: 'ready',
    sources: [
      {
        schemaVersion: '1.0.0',
        sourceId: 'company-source',
        domainId: 'audience-fixture',
        canonicalUrl: 'https://company.example/evidence',
        publisher: 'Company',
        title: 'Company evidence',
        publicationDate: '2026-11-18',
        modifiedDate: null,
        retrievedAt: '2026-11-19T00:00:00Z',
        dateEvidence: 'Fixture date',
        contentHash: sha256(quote),
        distribution: 'public'
      }
    ],
    evidence: [
      {
        evidenceId: 'company-evidence',
        sourceId: 'company-source',
        sourceDigest: sha256(quote),
        locator: 'Paragraph 1',
        quote,
        quoteDigest: sha256(quote)
      }
    ],
    claims: [
      { claimId: 'documented-service', wording: quote, evidenceIds: ['company-evidence'], disposition: 'supported' }
    ],
    knownGaps: []
  };
  const content = {
    schemaVersion: '1.0.0',
    contentId: 'audience-fixture-content',
    domainDigest: digest(domain),
    title: 'Company evidence briefing',
    audience: 'Original research audience',
    decision: 'Evaluate the documented service before committing to a pilot.',
    language: 'en',
    distribution: 'external',
    summary: 'Company evidence frames the evaluation.',
    claims: [{ claimId: 'documented-service', text: quote, evidenceIds: ['company-evidence'] }],
    citations: [
      {
        evidenceId: 'company-evidence',
        sourceTitle: 'Company evidence',
        canonicalUrl: 'https://company.example/evidence',
        retrievedAt: '2026-11-19T00:00:00Z'
      }
    ],
    assets: [],
    sections: [
      {
        sectionId: 'evaluation',
        title: 'Evaluate the documented service',
        body: quote,
        claimIds: ['documented-service'],
        assetIds: [],
        speakerNotes: 'Keep source facts separate from proposed outcomes.'
      }
    ],
    voice: { style: 'clear', narration: quote, profileId: 'am_michael', speed: 1, externalTransfer: false }
  };
  return {
    domain,
    content,
    renderSpec: {
      schemaVersion: '1.0.0',
      renderId: 'audience-render',
      contentDigest: digest(content),
      formats: ['html', 'adaptiveDeck', 'pptx', 'docx', 'pdf', 'png', 'jpeg', 'remotion'],
      theme: { name: 'Company', background: '#ffffff', foreground: '#111111', accent: '#0055aa', fontFamily: 'Arial' },
      viewport: { width: 1920, height: 1080 },
      video: { width: 1920, height: 1080, fps: 30, durationSeconds: 30, sampleRate: 48000 }
    },
    approval: {
      schemaVersion: '1.0.0',
      manifestId: 'audience-approval',
      domainDigest: digest(domain),
      contentDigest: digest(content),
      reviewedAt: '2026-11-19T00:00:00Z',
      selectedAssets: []
    },
    generationSpec: resolveGenerationSpec(undefined, { newProject: true })
  } as unknown as BobCompileInput;
}
async function writeInputs(project: string, input: BobCompileInput) {
  await mkdir(path.join(project, 'canonical'), { recursive: true });
  for (const [name, value] of Object.entries({
    'domain-pack': input.domain,
    'content-ir': input.content,
    'render-spec': input.renderSpec,
    'approval-manifest': input.approval,
    'generation-spec': input.generationSpec
  }))
    await writeFile(path.join(project, 'canonical', name + '.json'), JSON.stringify(value, null, 2) + '\n');
}

test('workflow audience overlays adapt real Character/Hybrid scripts and display while preserving canonical evidence and exact Classic adapter bytes', async () => {
  const project = await mkdtemp(path.join(tmpdir(), 'a2swe-narrative-audience-'));
  try {
    const input = fixture();
    await writeInputs(project, input);
    const before = await readFile(path.join(project, 'canonical/content-ir.json'));
    const domainBefore = await readFile(path.join(project, 'canonical/domain-pack.json'));
    assert.equal(await readExplicitProjectAudience(project), undefined);
    const legacy = await planNarrative(project, { dryRun: true });
    assert.equal(legacy.narrative!.audience, input.content.audience);
    await saveProjectAudience(project, { profile: 'executive', context: 'ebc' });
    const executive = await planNarrative(project, { dryRun: true });
    await saveProjectAudience(project, { profile: 'technical-operations', context: 'ebc' });
    const technical = await planNarrative(project, { dryRun: true });
    assert.equal(executive.narrative!.audience, 'C-suite and executive decision-makers');
    assert.equal(technical.narrative!.audience, 'Technical leaders and tenant owners');
    assert.equal(executive.narrative!.evidenceSnapshotDigest, technical.narrative!.evidenceSnapshotDigest);
    assert.equal(executive.narrative!.contentDigest, technical.narrative!.contentDigest);
    assert.notEqual(executive.variants.character!.voice.narration, technical.variants.character!.voice.narration);
    assert.notEqual(executive.variants.hybrid!.voice.narration, technical.variants.hybrid!.voice.narration);
    assert.match(technical.variants.character!.voice.narration, /tenant|architectur|integration/i);
    assert.equal(technical.variants.character!.audience, technical.narrative!.audience);
    for (const compiled of [legacy, executive, technical])
      for (const id of ['classic', 'character', 'hybrid'] as const) {
        assert.deepEqual(compiled.variants[id]!.claims, input.content.claims);
        assert.deepEqual(compiled.variants[id]!.citations, input.content.citations);
      }
    const files = (compiled: typeof technical) =>
      renderFiles(compiled.variants.classic, input.renderSpec).map((file) => ({
        path: file.path,
        bytes: sha256(file.bytes)
      }));
    assert.deepEqual(files(legacy), files(executive));
    assert.deepEqual(files(executive), files(technical));
    assert.notEqual(
      executive.variantPlans.find((plan) => plan.variantId === 'character')!.inputDigests.narrative,
      technical.variantPlans.find((plan) => plan.variantId === 'character')!.inputDigests.narrative
    );
    assert.deepEqual(await readFile(path.join(project, 'canonical/content-ir.json')), before);
    assert.deepEqual(await readFile(path.join(project, 'canonical/domain-pack.json')), domainBefore);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test('changed audience invalidates narrative review readiness and all-variant verification while retaining Classic state', async () => {
  const project = await mkdtemp(path.join(tmpdir(), 'a2swe-narrative-audience-stale-'));
  try {
    const input = fixture();
    await writeInputs(project, input);
    const settings = await saveProjectAudience(project, { profile: 'executive', context: 'ebc' });
    const run = 'a'.repeat(64),
      snapshot = path.join(project, 'narrative', 'runs', run);
    await mkdir(snapshot, { recursive: true });
    await mkdir(path.join(project, 'release'), { recursive: true });
    await writeFile(path.join(snapshot, 'inputs.json'), JSON.stringify({ ...input, audiencePerspective: settings }));
    const variants = ['classic', 'character', 'hybrid'].map((id) => ({
      id,
      status: 'ready',
      formats: {},
      claimIds: ['documented-service'],
      sourceIds: ['company-evidence'],
      evidenceDigest: digest(input.content)
    }));
    await writeFile(
      path.join(project, 'release/variant-parity.json'),
      JSON.stringify({ schemaVersion: '1.0.0', runId: run, status: 'ready', variants, decisions: [] })
    );
    assert.equal((await readNarrativeReview(project)).status, 'ready');
    await saveProjectAudience(project, { profile: 'tenant-owner', context: 'ebc' });
    const stale = await readNarrativeReview(project);
    assert.equal(stale.status, 'partial');
    assert.equal(stale.variants.find((v) => v.id === 'classic')!.status, 'ready');
    assert.match(stale.variants.find((v) => v.id === 'character')!.issue!, /Audience perspective changed/);
    await assert.rejects(verifyNarrativeVariants(project), /narrative_audience_snapshot_stale/);
    // Classic never depends on the overlay: its ordinary format gate remains the reason this structural fixture is incomplete.
    await assert.rejects(verifyNarrativeVariants(project, 'classic'), /narrative_format_matrix_incomplete/);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
