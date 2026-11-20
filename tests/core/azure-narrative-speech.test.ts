import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, mkdir, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { synthesizeAzureUtterance } from '../../packages/core/src/azure-narrative-speech.ts';
import { resolveGenerationSpec, writeGenerationSpec } from '../../packages/core/src/bob-narrative.ts';
import type { SpeechConfig } from '../../packages/core/src/bob-narrative.ts';

function configuration(budget = 1, rate = 1): SpeechConfig {
  return {
    provider: 'azure-speech',
    region: 'eastus',
    credentialRef: 'A2SWE_TEST_AZURE_NARRATIVE_KEY',
    roleVoices: [{ speakerId: 'rae', azureVoiceId: 'en-US-AvaNeural' }],
    azureConsent: {
      approved: true,
      textOnly: true,
      approvedBy: 'Synthetic test consent',
      approvedAt: '2026-11-19T00:00:00Z',
      costBudgetUsd: budget
    },
    costPerMillionCharactersUsd: rate,
    costRecordingRequired: true,
    voiceClone: false
  };
}
function monoWav() {
  const frames = 4800,
    buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(48000, 24);
  buffer.writeUInt32LE(96000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) buffer.writeInt16LE(Math.round(1000 * Math.sin(i / 20)), 44 + i * 2);
  return buffer;
}
async function setup(config: SpeechConfig) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-azure-mock-'));
  await writeGenerationSpec(root, resolveGenerationSpec({ narrativeVariants: { enabled: true, speech: config } }));
  return root;
}
const fakeKey = 'test-only-private-key-must-never-be-written';

test('Windows junction aliases and canonical output paths share project scope; junction escapes fail before directory creation or transfer',async()=>{
  const base=await mkdtemp(path.join(os.tmpdir(),'a2swe-azure-paths-')),root=path.join(base,'project'),alias=path.join(base,'project-alias'),outside=path.join(base,'outside'),previous=process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
  try{
    await mkdir(root);await mkdir(outside);await symlink(root,alias,process.platform==='win32'?'junction':'dir');await symlink(outside,path.join(root,'escape'),process.platform==='win32'?'junction':'dir');
    const config=configuration();await writeGenerationSpec(root,resolveGenerationSpec({narrativeVariants:{enabled:true,speech:config}}));process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY=fakeKey;let calls=0;const mock:typeof fetch=async()=>{calls++;return new Response(monoWav(),{status:200});};
    await synthesizeAzureUtterance('Legitimate aliased output','rae',config,path.join(alias,'renders/new/take.wav'),{projectRoot:root,fetch:mock});assert.equal(calls,1);assert.ok(existsSync(path.join(root,'renders/new/take.wav')));
    await synthesizeAzureUtterance('Legitimate aliased output','rae',config,path.join(root,'renders/canonical.wav'),{projectRoot:alias,fetch:mock});assert.equal(calls,1);
    for(const output of [path.join(root,'escape/uncreated/take.wav'),path.join(root,'../outside/traversal.wav')])await assert.rejects(synthesizeAzureUtterance('Rejected output','rae',config,output,{projectRoot:alias,fetch:mock}),/outside_project/);
    assert.equal(calls,1);assert.equal(existsSync(path.join(outside,'uncreated')),false);assert.equal(existsSync(path.join(outside,'traversal.wav')),false);
  }finally{if(previous===undefined)delete process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;else process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY=previous;await rm(base,{recursive:true,force:true});}
});

test('Azure adapter sends escaped text only, caches concurrent takes, writes real stereo WAV and never persists credentials', async () => {
  const config = configuration(),
    root = await setup(config),
    previous = process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
  process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY = fakeKey;
  try {
    let calls = 0;
    const mock: typeof fetch = async (input, init) => {
      calls++;
      assert.equal(String(input), 'https://eastus.tts.speech.microsoft.com/cognitiveservices/v1');
      assert.equal(init?.redirect, 'error');
      assert.ok(String(init?.body).includes('Hello &lt;review&gt; &amp; evidence'));
      assert.equal((init!.headers as Record<string, string>)['Ocp-Apim-Subscription-Key'], fakeKey);
      return new Response(monoWav(), { status: 200 });
    };
    const args = ['Hello <review> & evidence', 'rae', config] as const;
    const receipts = await Promise.all([
      synthesizeAzureUtterance(...args, path.join(root, 'renders/character/rae.wav'), {
        projectRoot: root,
        fetch: mock
      }),
      synthesizeAzureUtterance(...args, path.join(root, 'renders/hybrid/rae.wav'), { projectRoot: root, fetch: mock })
    ]);
    assert.equal(calls, 1);
    assert.equal(receipts[0].requestId, receipts[1].requestId);
    assert.equal(receipts[0].durationSeconds, 0.1);
    assert.equal(receipts[0].channels, 2);
    assert.equal(receipts[0].transfer, 'text-only');
    const wav = await readFile(path.join(root, 'renders/character/rae.wav'));
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt32LE(24), 48000);
    for (const name of await readdir(root, { recursive: true })) {
      if (name.endsWith('.json')) assert.ok(!(await readFile(path.join(root, name), 'utf8')).includes(fakeKey));
    }
  } finally {
    if (previous === undefined) delete process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
    else process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('parallel branches cannot overspend the cumulative configured project budget', async () => {
  const config = configuration(0.18, 1000),
    root = await setup(config),
    previous = process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
  process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY = fakeKey;
  try {
    let calls = 0;
    const mock: typeof fetch = async () => {
      calls++;
      return new Response(monoWav(), { status: 200 });
    };
    const runs = await Promise.allSettled(
      ['alpha payload', 'bravo payload'].map((text, i) =>
        synthesizeAzureUtterance(text, 'rae', config, path.join(root, `renders/${i}.wav`), {
          projectRoot: root,
          fetch: mock
        })
      )
    );
    assert.equal(runs.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(calls, 1);
    const rejected = runs.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    assert.match(String(rejected.reason), /project_budget_exceeded/);
    const ledger = JSON.parse(await readFile(path.join(root, 'qc/speech/azure-budget.json'), 'utf8'));
    assert.equal(ledger.requests.length, 1);
    assert.ok(ledger.requests.reduce((sum: number, item: { costNanos: number }) => sum + item.costNanos, 0) <= 0.18e9);
  } finally {
    if (previous === undefined) delete process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
    else process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('consent, credentials and output scope fail before requests; uncertain provider failures retain budget and redact errors', async () => {
  const config = configuration(0.18, 1000),
    root = await setup(config),
    previous = process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
  try {
    let calls = 0;
    const mock: typeof fetch = async () => {
      calls++;
      throw new Error(fakeKey);
    };
    delete process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
    await assert.rejects(
      synthesizeAzureUtterance('alpha payload', 'rae', config, path.join(root, 'x.wav'), {
        projectRoot: root,
        fetch: mock
      }),
      /credential_unavailable/
    );
    assert.equal(existsSync(path.join(root, 'qc/speech/azure-budget.json')), false);
    process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY = fakeKey;
    await assert.rejects(
      synthesizeAzureUtterance(
        'alpha payload',
        'rae',
        { ...config, azureConsent: { ...config.azureConsent!, approvedBy: 'Changed unpersisted consent' } },
        path.join(root, 'x.wav'),
        { projectRoot: root, fetch: mock }
      ),
      /not_persisted_for_project/
    );
    await assert.rejects(
      synthesizeAzureUtterance('alpha payload', 'rae', config, path.join(root, '../outside.wav'), {
        projectRoot: root,
        fetch: mock
      }),
      /outside_project/
    );
    assert.equal(calls, 0);
    await assert.rejects(
      synthesizeAzureUtterance('alpha payload', 'rae', config, path.join(root, 'x.wav'), {
        projectRoot: root,
        fetch: mock
      }),
      /request_failed_reservation_retained/
    );
    assert.equal(calls, 1);
    const ledger = await readFile(path.join(root, 'qc/speech/azure-budget.json'), 'utf8');
    assert.ok(ledger.includes('uncertain'));
    assert.ok(!ledger.includes(fakeKey));
    await assert.rejects(
      synthesizeAzureUtterance('bravo payload', 'rae', config, path.join(root, 'y.wav'), {
        projectRoot: root,
        fetch: mock
      }),
      /project_budget_exceeded/
    );
    assert.equal(calls, 1);
  } finally {
    if (previous === undefined) delete process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY;
    else process.env.A2SWE_TEST_AZURE_NARRATIVE_KEY = previous;
    await rm(root, { recursive: true, force: true });
  }
});
