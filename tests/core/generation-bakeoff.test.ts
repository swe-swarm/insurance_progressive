import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { DesktopBridge } from '../../library/integrations/copilot/desktop.ts';
import { validate } from '../../packages/core/src/contracts.ts';
import { isVideoBakeoff, generationBakeoffInstructions } from '../../packages/core/src/generation-bakeoff.ts';
import type { GenerationRequest } from '../../packages/core/src/contracts.ts';
import { digest } from '../../packages/core/src/canonical.ts';

test('ordinary generation omits evaluation and preserves request identity unless explicitly enabled', async () => {
  const bridge = new DesktopBridge(process.cwd());
  const builder = bridge as unknown as {
    buildGenerationRequest(params: Record<string, unknown>): Promise<GenerationRequest>;
  };
  const params = { name: 'Synthetic bakeoff identity fixture', brief: 'Create a synthetic local fixture' };
  const before = await builder.buildGenerationRequest(params);
  const omitted = await builder.buildGenerationRequest({ ...params, evaluation: undefined });
  assert.equal(Object.hasOwn(before, 'evaluation'), false);
  assert.deepEqual(before, omitted);
  assert.equal(digest(before), digest(omitted));
  assert.equal(isVideoBakeoff(before), false);
  assert.equal(generationBakeoffInstructions(before), '');
  const enabled = await builder.buildGenerationRequest({ ...params, evaluation: 'adversarial-bakeoff' });
  assert.equal(enabled.evaluation, 'adversarial-bakeoff');
  assert.notEqual(enabled.id, before.id);
  assert.equal(isVideoBakeoff(enabled), true);
  assert.match(generationBakeoffInstructions(enabled), /THREE distinct original/);
  assert.match(generationBakeoffInstructions(enabled), /Promote exactly the report recommendedRevision/);
  assert.equal(isVideoBakeoff({ ...enabled, formats: ['pdf'] }), false);
  assert.throws(
    () => validate('GenerationRequest', { ...before, evaluation: 'automatic-first-pass' }),
    /invalid_contract/
  );
});

test('a passing first guided draft cannot auto-complete an opt-in bakeoff', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2swe-guided-bakeoff-'));
  try {
    const request: GenerationRequest = {
      schemaVersion: '1.0.0',
      id: 'fixture',
      name: 'Fixture',
      kind: 'topic',
      brief: 'Synthetic fixture',
      audience: 'Reviewers',
      sources: [],
      libraryPaths: [],
      voiceProfile: 'am_michael',
      speed: 1,
      formats: ['remotion'],
      mode: 'guided',
      evaluation: 'adversarial-bakeoff'
    };
    const stateFile = path.join(root, 'state.json');
    await writeFile(
      stateFile,
      JSON.stringify({
        schemaVersion: '1.0.0',
        projectId: 'fixture',
        requestDigest: digest(request),
        request,
        state: 'running',
        projectPath: 'projects/fixture',
        requestPath: 'request.json',
        sessionId: 'session-fixture',
        updatedAt: '2026-11-19T00:00:00Z'
      })
    );
    const bridge = new DesktopBridge(root);
    const internals = bridge as unknown as {
      activeGenerationStateFile: string;
      inspectGenerationOutputs: () => Promise<unknown>;
      runCompletionCheck: (sessionId: string) => Promise<void>;
    };
    internals.activeGenerationStateFile = stateFile;
    internals.inspectGenerationOutputs = async () => ({
      message: 'synthetic passing output gate',
      completion: { releasePath: 'release', parityPath: 'release/parity-manifest.json', outputs: [] }
    });
    await internals.runCompletionCheck('session-fixture');
    const saved = JSON.parse(await readFile(stateFile, 'utf8'));
    assert.equal(saved.state, 'needs-attention');
    assert.notEqual(saved.state, 'completed');
    assert.match(saved.errors.at(-1).message, /requires a passing review/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
