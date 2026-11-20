import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, cp } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import sharp from 'sharp';
import { compareTreatments, runBakeoff } from '../../packages/core/src/bakeoff.ts';
import type { BakeoffEvidence } from '../../packages/core/src/bakeoff.ts';
import { digest, sha256, windowStart } from '../../packages/core/src/canonical.ts';
import { createReleasePlan } from '../../packages/core/src/release.ts';
import {
  isVideoBakeoff,
  generationBakeoffInstructions,
  verifyPromotedBakeoff
} from '../../packages/core/src/generation-bakeoff.ts';
import { validate } from '../../packages/core/src/contracts.ts';

const texts = [
  'Architecture connects platform systems through a controlled boundary. Engineers map identity storage telemetry scheduling retries permissions ownership limits dependencies interfaces queues policies security auditing rollback recovery observability capacity reliability deployment provisioning integration monitoring isolation operations authentication authorization routing transport orchestration topology availability consistency durability failover tenancy execution diagnostics configuration enforcement validation. Each component carries an explicit responsibility before traffic crosses into another service. Teams trace the approved data path and explain how the design handles a denied request. The resulting blueprint shows which controls protect customers during normal operation and unexpected failure.',
  'The tenant owner opens an incident during a busy production shift. A customer queue stalls while the on-call lead checks events. Support staff triage reports, pause automation, review alerts, investigate symptoms, contact responders, and restore the workflow. Minutes matter. The supervisor assigns a named person to every outstanding action. A containment decision prevents further changes until the affected records have been examined. When the service resumes, the team compares the new outcome against its promised recovery target and writes a precise handover for the next shift. This story follows a practical response under pressure.',
  'An investment committee meets to decide whether the next funding round should expand the pilot. Finance asks about unit economics. Business sponsors weigh benefit realization against training effort and long-term support costs. The proposed operating model explains incentives, accountability, procurement, adoption, budgeting, portfolio governance, sponsorship, value capture, opportunity costs, staffing, approvals, and milestones. Rather than treating a demonstration as proof, participants request a measured business case and a credible route to sustained value. Their deliberation ends with conditional funding tied to customer outcomes, independent evaluation, and a future checkpoint that can stop further spending.'
];
const perspectives = [
  'An engineering architecture walkthrough explaining system boundaries and reliability controls',
  'A tenant owner responding to a production incident under time pressure',
  'An investment committee debating business outcomes funding and operating accountability'
];
const categories = ['context', 'story', 'agent', 'output', 'media'] as const;
function evidence(index: number, original = index === 0): BakeoffEvidence {
  return {
    revisionTitle: `fixture-${index}`,
    original,
    perspective: perspectives[index],
    transcript: texts[index],
    story: texts[index],
    visualSourceHashes: [sha256('authored-source-' + index)],
    visualFileHashes: [sha256('rendered-pixels-' + index)],
    audio: {
      wordsPerMinute: [140, 190, 110][index],
      speechWordsPerMinute: [165, 210, 125][index],
      speechRmsDbfs: -18 + index * 1.2,
      loudnessRangeLu: 2 + index,
      speechRatio: 0.7 + index * 0.07,
      centroidHz: 800 + index * 200
    },
    checks: categories.map((category) => ({
      category,
      code: category + '-fixture',
      pass: true,
      reason: 'Synthetic evidence fixture'
    })),
    receipts: []
  };
}

test('first original is always rejected at a perfect score and retained', () => {
  const baseline = evidence(0);
  const result = compareTreatments([baseline]);
  assert.equal(result.candidates[0].totalScore, 100);
  assert.equal(result.candidates[0].eligible, false);
  assert.match(result.candidates[0].reasons.join(' '), /original_rejected/);
  assert.equal(result.recommendedRevision, null);
  assert.equal(result.candidates[0].transcript, baseline.transcript);
});

test('renamed IDs, voice/intent labels and reordered or minimally changed content do not create diversity', () => {
  const baseline = evidence(0),
    duplicate = {
      ...evidence(0, false),
      revisionTitle: 'renamed',
      perspective: perspectives[1],
      paceIntent: 'very energetic'
    };
  const result = compareTreatments([baseline, duplicate]);
  assert.equal(result.candidates[1].eligible, false);
  assert.equal(result.pairs[0].dimensions.transcript, false);
  assert.equal(result.pairs[0].dimensions.energy, false);
  assert.equal(result.pairs[0].dimensions.visuals, false);
  const cosmetic = {
    ...duplicate,
    transcript: baseline.transcript + ' A different ending.',
    story: baseline.story + ' A different ending.'
  };
  assert.equal(compareTreatments([baseline, cosmetic]).pairs[0].dimensions.transcript, false);
});

test('all selected pairs must independently differ in transcript, perspective, energy and authored visuals', () => {
  const rows = [evidence(0), evidence(1), evidence(2)];
  const distinct = compareTreatments(rows);
  assert.equal(distinct.pairs.length, 3);
  assert.ok(distinct.pairs.every((pair) => pair.pass));
  assert.deepEqual(
    distinct.candidates.map((row) => row.eligible),
    [false, true, true]
  );
  assert.equal(distinct.recommendedRevision, 'fixture-1');
  const sharedVisual = compareTreatments([
    rows[0],
    rows[1],
    { ...rows[2], visualFileHashes: rows[1].visualFileHashes }
  ]);
  assert.equal(
    sharedVisual.pairs.find((pair) => pair.a === 'fixture-1' && pair.b === 'fixture-2')!.dimensions.visuals,
    false
  );
  assert.deepEqual(
    sharedVisual.candidates.map((row) => row.eligible),
    [false, false, false]
  );
  const intentOnly = compareTreatments([rows[0], { ...rows[1], audio: rows[0].audio, paceIntent: 'faster' }]);
  assert.equal(intentOnly.pairs[0].dimensions.energy, false);
});

test('missing metrics, unsupported short scripts and failed receipt checks fail closed', () => {
  const bad = {
    ...evidence(1),
    audio: null,
    transcript: 'A short label is not a substantive transcript.',
    checks: [
      ...evidence(1).checks,
      { category: 'agent' as const, code: 'tampered', pass: false, reason: 'hash mismatch' }
    ]
  };
  const result = compareTreatments([evidence(0), bad]);
  assert.equal(result.candidates[1].eligible, false);
  assert.match(result.candidates[1].reasons.join(' '), /hash mismatch/);
  assert.equal(result.pairs[0].dimensions.energy, false);
  assert.equal(result.pairs[0].dimensions.transcript, false);
});

async function write(root: string, relative: string, bytes: string | Buffer) {
  const target = path.join(root, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
async function archivedFixture(project: string, index: number, duplicateOf?: number) {
  const number = index + 1,
    title = `bakeoff-fixture-2026-${String(number).padStart(2, '0')}`;
  const recipe = duplicateOf ?? index;
  const sourceText = 'Synthetic fixture evidence supports this local test only.';
  const domain = {
    schemaVersion: '1.0.0',
    domainId: 'bakeoff-fixture',
    kind: 'topic',
    canonicalName: 'Bakeoff fixture',
    asOf: '2026-11-19',
    windowStart: windowStart('2026-11-19'),
    timezone: 'UTC',
    state: 'ready',
    sources: [
      {
        schemaVersion: '1.0.0',
        sourceId: 'source-1',
        domainId: 'bakeoff-fixture',
        canonicalUrl: 'https://example.com/source',
        publisher: 'Fixture',
        title: 'Fixture source',
        publicationDate: '2026-11-18',
        modifiedDate: null,
        retrievedAt: '2026-11-19T00:00:00Z',
        dateEvidence: 'Synthetic fixture',
        contentHash: sha256(sourceText),
        distribution: 'public'
      }
    ],
    evidence: [
      {
        evidenceId: 'evidence-1',
        sourceId: 'source-1',
        sourceDigest: sha256(sourceText),
        locator: 'paragraph 1',
        quote: sourceText,
        quoteDigest: sha256(sourceText)
      }
    ],
    claims: [{ claimId: 'claim-1', wording: sourceText, evidenceIds: ['evidence-1'], disposition: 'supported' }],
    knownGaps: []
  };
  const visual = {
    kind: 'mermaid',
    source: `flowchart LR\n  A[${['Architecture', 'Incident', 'Investment'][recipe]}] --> B[${['Control', 'Recovery', 'Value'][recipe]}]`,
    caption: 'Synthetic fixture diagram'
  };
  const content = {
    schemaVersion: '1.0.0',
    contentId: 'bakeoff-fixture-content',
    domainDigest: digest(domain),
    title: perspectives[recipe],
    audience: 'Reviewers',
    decision: 'Approve this synthetic fixture only after the evidence checks pass',
    language: 'en',
    summary: texts[recipe].slice(0, 100),
    claims: [{ claimId: 'claim-1', text: sourceText, evidenceIds: ['evidence-1'] }],
    citations: [
      {
        evidenceId: 'evidence-1',
        sourceTitle: 'Fixture source',
        canonicalUrl: 'https://example.com/source',
        retrievedAt: '2026-11-19T00:00:00Z'
      }
    ],
    assets: [],
    sections: [0, 1, 2].map((i) => ({
      sectionId: `section-${i}`,
      title: `${perspectives[recipe]} ${i}`,
      body: texts[recipe],
      claimIds: ['claim-1'],
      assetIds: [],
      speakerNotes: 'Explain the synthetic fixture.',
      ...(i === 0 ? { visual } : {})
    })),
    voice: {
      style: 'clear',
      narration: texts[recipe],
      profileId: recipe === 1 ? 'flo_voice' : 'am_michael',
      speed: recipe === 1 ? 1.08 : 1,
      externalTransfer: false
    }
  };
  const spec = {
    schemaVersion: '1.0.0',
    renderId: 'fixture',
    contentDigest: digest(content),
    formats: ['html', 'remotion'],
    theme: { name: 'fixture', background: '#ffffff', foreground: '#111111', accent: '#0066aa', fontFamily: 'Arial' },
    viewport: { width: 1920, height: 1080 },
    video: { width: 1920, height: 1080, fps: 30, durationSeconds: 60, sampleRate: 48000 }
  };
  const approval = {
    schemaVersion: '1.0.0',
    manifestId: 'fixture',
    domainDigest: digest(domain),
    contentDigest: digest(content),
    reviewedAt: '2026-11-19T00:00:00Z',
    selectedAssets: []
  };
  const plan = createReleasePlan(content, spec, approval);
  const pkg = `qc/revisions/${title}/am_michael-kokoro_onnx`;
  const videoPath = `${title}.mp4`,
    video = Buffer.from('synthetic-media-cache-fixture-' + recipe);
  const raster = await sharp({
    create: { width: 100, height: 60, channels: 4, background: ['#ff0000', '#00ff00', '#0000ff'][recipe] }
  })
    .png()
    .toBuffer();
  const assetPath = 'outputs/remotion/visuals/01-section-0.png';
  const inventory = {
    schemaVersion: '1.0.0',
    contentDigest: digest(content),
    entries: [
      {
        assetId: 'section-0',
        kind: 'generated_visual',
        role: 'diagram',
        sectionId: 'section-0',
        path: assetPath,
        digest: sha256(raster),
        sourceDigest: digest(visual)
      }
    ]
  };
  const manifest = {
    contentDigest: digest(content),
    narrationSha256: sha256(content.voice.narration),
    voiceProfile: { id: content.voice.profileId, speed: content.voice.speed }
  };
  const wav = Buffer.from('synthetic-wav-' + recipe);
  const speech = {
    ...manifest,
    audioFile: 'public/audio.wav',
    audioSha256: sha256(wav),
    voice: { profileId: content.voice.profileId, speed: content.voice.speed },
    forks: { kokoro: 'synthetic' },
    models: { weights: 'synthetic' }
  };
  const artifacts = [
    ['outputs/index.html', Buffer.from(`<p>${texts[recipe]}</p>`), 'html'],
    ['outputs/remotion/dist/render.mp4', video, 'remotion'],
    ['outputs/remotion/visuals/01-section-0.mmd', Buffer.from(visual.source), 'remotion'],
    [assetPath, raster, 'remotion'],
    ['outputs/remotion/speech/narration-manifest.json', Buffer.from(json(manifest)), 'remotion'],
    ['outputs/remotion/audio/narration-metadata.json', Buffer.from(json(speech)), 'remotion'],
    ['outputs/remotion/public/audio.wav', wav, 'remotion']
  ] as const;
  const parity = {
    schemaVersion: '1.0.0',
    contentDigest: digest(content),
    renderSpecDigest: digest(spec),
    releaseDigest: plan.releaseDigest,
    assetInventoryDigest: digest(inventory),
    outputs: artifacts.map(([p, bytes, format]) => ({
      format,
      path: p,
      digest: sha256(bytes),
      mediaType: p.endsWith('.mp4') ? 'video/mp4' : 'text/plain',
      byteSize: bytes.length,
      contentDigest: digest(content),
      adapter: 'synthetic-fixture'
    }))
  };
  for (const [p, bytes] of artifacts) await write(project, `${pkg}/${p}`, bytes);
  for (const [name, data] of Object.entries({
    'content-ir.json': content,
    'domain-pack.json': domain,
    'render-spec.json': spec,
    'approval-manifest.json': approval,
    'release-plan.json': plan,
    'asset-inventory.json': inventory,
    'parity-manifest.json': parity
  }))
    await write(project, `${pkg}/${name}`, json(data));
  const revision = {
    schemaVersion: '1.0.0',
    projectId: 'bakeoff-fixture',
    title,
    year: 2026,
    number,
    createdAt: `2026-11-19T00:00:0${index}Z`,
    pipeline: 'core-release',
    status: 'superseded',
    source: pkg,
    contentDigest: digest(content),
    outputs: [
      {
        path: videoPath,
        role: 'video',
        digest: sha256(video),
        byteSize: video.length,
        mediaType: 'video/mp4',
        releaseDigest: plan.releaseDigest,
        package: pkg
      }
    ],
    notes: []
  };
  await write(project, `renders/${title}/${videoPath}`, video);
  await write(project, `renders/${title}/revision.json`, json(revision));
  // Test-only digest-bound media cache: exercises receipt loading without claiming this fixture is decoded speech/video.
  const analysis = {
    schemaVersion: '1.0.0',
    input: { file: videoPath, sha256: sha256(video), byteSize: video.length },
    probe: {
      durationSeconds: [40, 28, 55][recipe],
      video: { width: 1920, height: 1080 },
      audio: { sampleRate: 48000, channels: 2 }
    },
    audio: {
      overall: { clippedSamples: 0 },
      loudness: { integratedLufs: -16, truePeakDbtp: -1.5, loudnessRangeLu: 2 + recipe },
      activity: { speechRmsDbfs: -18 + recipe * 1.2, speechRatio: 0.7 + recipe * 0.07 },
      spectrum: { speech: { centroidHz: 800 + recipe * 200 } }
    },
    video: { temporal: { sampleFps: 30 }, spatial: { sampleFps: 2 } },
    method: { activity: 'test fixture', loudness: 'test fixture' },
    findings: []
  };
  await write(project, `qc/analysis/${title}/${title}/analysis.json`, json(analysis));
  await write(project, 'sources/source-1.txt', sourceText);
  return { title, pkg, videoPath };
}

test('archived packages produce reproducible scored receipts, reject original and detect same assets despite new IDs', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-bakeoff-'));
  try {
    const versions = await Promise.all([0, 1, 2].map((i) => archivedFixture(root, i)));
    const treatments = versions.map((v, i) => ({
      revisionTitle: v.title,
      perspective: perspectives[i],
      paceIntent: ['measured', 'urgent', 'consultative'][i]
    }));
    await write(
      root,
      'qc/bakeoff-treatments.json',
      json({
        schemaVersion: '1.0.0',
        treatments,
        sourceReceipts: [{ sourceId: 'source-1', path: 'sources/source-1.txt' }]
      })
    );
    const baselineBytes = await readFile(path.join(root, 'renders', versions[0].title, versions[0].videoPath));
    const first = await runBakeoff(root);
    assert.deepEqual(
      first.candidates.map((row) => row.eligible),
      [false, true, true],
      JSON.stringify(first.candidates, null, 2)
    );
    const second = await runBakeoff(root);
    assert.equal(first.evidenceDigest, second.evidenceDigest);
    assert.deepEqual(
      await readFile(path.join(root, 'renders', versions[0].title, versions[0].videoPath)),
      baselineBytes
    );
    const md = await readFile(first.markdown, 'utf8');
    assert.match(md, /first original by archived revision sequence is always rejected/);
    assert.match(md, /Pairwise adversarial/);
    await archivedFixture(root, 2, 1);
    const duplicate = await runBakeoff(root);
    assert.equal(duplicate.recommendedRevision, null);
    assert.match(duplicate.candidates[2].reasons.join(' '), /shared authored source\/render bytes/);
    await archivedFixture(root, 2);
    await write(root, 'sources/source-1.txt', 'tampered source bytes');
    const tampered = await runBakeoff(root);
    assert.equal(tampered.recommendedRevision, null);
    assert.ok(tampered.candidates.every((row) => !row.eligible));
    assert.match(tampered.candidates[1].reasons.join(' '), /source_receipt_integrity/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('CLI and desktop Tools expose the reusable bakeoff command', async () => {
  const result = spawnSync(process.execPath, ['packages/core/src/cli.ts', '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /bakeoff --root/);
  const { toolsCatalog } = await import('../../library/integrations/copilot/helpers.ts');
  const schema = toolsCatalog().coreCommands.bakeoff;
  assert.deepEqual(schema.required, ['root']);
  assert.ok(schema.options.file && schema.options.force);
});

test('generation finish requires the scored winner promoted and permits its validated challenger voice/speed', async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'a2swe-bakeoff-finish-'));
  const root = path.join(workspace, 'projects', 'bakeoff-fixture');
  try {
    const versions = await Promise.all([0, 1, 2].map((i) => archivedFixture(root, i)));
    await write(
      root,
      'canonical/domain-pack.json',
      await readFile(path.join(root, versions[0].pkg, 'domain-pack.json'))
    );
    await write(root, 'canonical/content-ir.json', await readFile(path.join(root, versions[0].pkg, 'content-ir.json')));
    await write(
      root,
      'qc/bakeoff-treatments.json',
      json({
        schemaVersion: '1.0.0',
        treatments: versions.map((v, i) => ({ revisionTitle: v.title, perspective: perspectives[i] }))
      })
    );
    await runBakeoff(root);
    assert.equal((await verifyPromotedBakeoff(root)).pass, false);
    async function simulatePromotion(index: number) {
      await rm(path.join(root, 'release'), { recursive: true, force: true });
      await cp(path.join(root, versions[index].pkg), path.join(root, 'release'), { recursive: true });
      for (const [i, version] of versions.entries()) {
        const filename = path.join(root, 'renders', version.title, 'revision.json');
        const revision = JSON.parse(await readFile(filename, 'utf8'));
        revision.status = i === index ? 'current' : 'superseded';
        revision.outputs[0].package = i === index ? 'release' : version.pkg;
        await writeFile(filename, json(revision));
      }
    }
    await simulatePromotion(2);
    await runBakeoff(root);
    const wrong = await verifyPromotedBakeoff(root);
    assert.equal(wrong.pass, false);
    assert.match(wrong.message, /promote the exact scored winner/);
    await simulatePromotion(1);
    await runBakeoff(root);
    const pass = await verifyPromotedBakeoff(root);
    assert.equal(pass.pass, true, pass.message);
    assert.equal(pass.revisionTitle, versions[1].title);
    assert.equal(pass.voiceProfile, 'flo_voice');
    assert.equal(pass.speed, 1.08);
    const { ProjectLibraryService } = await import('../../library/integrations/copilot/project-library.ts');
    const library = await new ProjectLibraryService(workspace).list('bakeoff-fixture', 'http://localhost/view/grant');
    const html = library.items.find((item) => item.path.endsWith('/qc/bakeoff/report.html'));
    assert.equal(html?.title, 'Adversarial video bakeoff');
    assert.equal(html?.previewType, 'html');
    assert.ok(library.items.some((item) => item.path.endsWith('/qc/bakeoff/report.json')));
    await write(root, 'release/content-ir.json', '{}');
    const changed = await verifyPromotedBakeoff(root);
    assert.equal(changed.pass, false);
    assert.match(changed.message, /winning release changed/);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
