import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { digest, sha256 } from '../../packages/core/src/canonical.ts';
import { validate } from '../../packages/core/src/contracts.ts';
import { remotion, voiceProfiles } from '../../packages/core/src/media-remotion.ts';
import type { ContentIR, RenderSpec } from '../../packages/core/src/contracts.ts';

const content: ContentIR = {
  schemaVersion: '1.0.0',
  contentId: 'voice-fixture',
  domainDigest: sha256('voice'),
  title: 'Voice fixture',
  audience: 'Reviewers',
  decision: 'Review the synthetic audition',
  language: 'en',
  summary: 'Synthetic voice test.',
  claims: [{ claimId: 'claim-1', text: 'Synthetic test.', evidenceIds: ['evidence-1'] }],
  citations: [
    {
      evidenceId: 'evidence-1',
      sourceTitle: 'Test fixture',
      canonicalUrl: 'https://example.com',
      retrievedAt: '2026-11-19T00:00:00Z'
    }
  ],
  assets: [],
  sections: [
    {
      sectionId: 'section-1',
      title: 'Test',
      body: 'Synthetic test.',
      claimIds: ['claim-1'],
      assetIds: [],
      speakerNotes: 'Review the audition.'
    }
  ],
  voice: {
    style: 'clear',
    narration: 'This is a synthetic voice audition.',
    externalTransfer: false,
    profileId: 'flo_voice'
  }
};
const spec: RenderSpec = {
  schemaVersion: '1.0.0',
  renderId: 'voice-fixture',
  contentDigest: digest(content),
  formats: ['remotion'],
  theme: { name: 'fixture', background: '#ffffff', foreground: '#111111', accent: '#0066aa', fontFamily: 'Arial' },
  viewport: { width: 1920, height: 1080 },
  video: { width: 1920, height: 1080, fps: 30, durationSeconds: 10, sampleRate: 48000 }
};
const files = () => remotion(content, spec, {});

test('stock and Gen-Audio personas include a production-bound synthetic spokesperson recipe', () => {
  const registry = voiceProfiles();
  assert.equal(registry.defaultProfileId, 'am_michael');
  assert.equal(registry.profiles.filter((p) => p.kind === 'stock').length, 28);
  assert.deepEqual(
    registry.profiles.filter((p) => p.kind === 'persona').map((p) => p.id),
    ['anton', 'alice', 'khortana', 'rocky', 'optimus', 'frank', 'nova', 'ivo', 'sable']
  );
  assert.equal(new Set(registry.profiles.map((p) => p.id)).size, 38);
  const flo = registry.profiles.find((p) => p.id === 'flo_voice')!;
  assert.match(flo.description!, /not Flo/);
  const manifest = JSON.parse(
    files()
      .find((f) => f.path.endsWith('narration-manifest.json'))!
      .bytes.toString()
  );
  assert.equal(manifest.voiceProfile.id, 'flo_voice');
  assert.deepEqual(manifest.voiceProfile.blend, flo.blend);
  assert.equal(manifest.voiceProfile.speed, 1.08);
  assert.equal(validate('ContentIR', content).voice.profileId, 'flo_voice');
  assert.throws(
    () => validate('ContentIR', { ...content, voice: { ...content.voice, profileId: '../voice' } }),
    /invalid_contract/
  );
  assert.throws(
    () => remotion({ ...content, voice: { ...content.voice, profileId: 'missing_voice' } }, spec, {}),
    /unknown_voice_profile/
  );
});

const python =
  process.env.A2SWE_TEST_SPEECH_PYTHON ?? fileURLToPath(new URL('../../.a2swe/speech315/python.exe', import.meta.url));
test(
  'generated production resolver preserves stock tensors, mixes aliases, and rejects invalid recipes',
  { skip: !existsSync(python) },
  () => {
    const temp = mkdtempSync(path.join(os.tmpdir(), 'a2swe-voice-'));
    try {
      for (const name of ['synthesize-audio.py', 'speech_runtime.py']) {
        writeFileSync(path.join(temp, name), files().find((f) => f.path.endsWith('/' + name))!.bytes);
      }
      writeFileSync(path.join(temp, 'profiles.json'), JSON.stringify(voiceProfiles().profiles));
      const run = spawnSync(
        python,
        [
          '-c',
          `
import importlib.util, json
from pathlib import Path
spec = importlib.util.spec_from_file_location('producer', 'synthesize-audio.py')
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m.configure_native_libraries()
import numpy as np
profiles = json.loads(Path('profiles.json').read_text())
packs = {p['id']: np.full((3,1,256), i + 1, dtype=np.float32) for i,p in enumerate(profiles) if p['kind']=='stock'}
np.savez('bank.npz', **packs)
for profile in profiles:
    tensor, recipe = m.resolve_voice_tensor(profile, 'bank.npz')
    assert tensor.shape == (3,1,256) and np.isfinite(tensor).all()
    if profile['kind']=='stock': assert np.array_equal(tensor, packs[profile['id']])
flo = next(p for p in profiles if p['id']=='flo_voice')
actual, recipe = m.resolve_voice_tensor(flo, 'bank.npz')
expected = sum(packs[p['voiceId']].astype(np.float64)*p['weight'] for p in flo['blend'])
assert np.allclose(actual, expected, rtol=1e-6)
assert recipe == flo['blend']
def refuses(profile):
    try: m.resolve_voice_tensor(profile, 'bank.npz')
    except SystemExit: return
    raise AssertionError('invalid recipe accepted: '+repr(profile))
for blend in [[], [{'voiceId':'af_bella','weight':1}], [{'voiceId':'af_bella','weight':0.2},{'voiceId':'af_heart','weight':0.2}], [{'voiceId':'af_bella','weight':0.5},{'voiceId':'bf_alice','weight':0.5}], [{'voiceId':'af_bella','weight':0.5},{'voiceId':'af_bella','weight':0.5}], [{'voiceId':'af_bella','weight':float('nan')},{'voiceId':'af_heart','weight':0.5}], [{'voiceId':'af_missing','weight':0.5},{'voiceId':'af_heart','weight':0.5}]]:
    refuses(dict(flo, blend=blend))
refuses(dict(flo, voiceId='af_bella'))
print('all 38 profile tensors and malformed recipes verified')
`
        ],
        { cwd: temp, encoding: 'utf8', timeout: 60000, windowsHide: true }
      );
      assert.equal(run.status, 0, run.stderr || run.stdout);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
);
