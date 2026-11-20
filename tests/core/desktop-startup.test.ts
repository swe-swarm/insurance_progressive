import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DesktopBridge } from '../../library/integrations/copilot/desktop.ts';
import { acceptsAgentEvent, selectedProjectAgent } from '../../apps/desktop/src/agent-scope.ts';

function session(id: string, send: () => Promise<string> = async () => 'message') {
  let listener: (event: unknown) => void = () => undefined;
  return {
    sessionId: id,
    send,
    on(callback: typeof listener) {
      listener = callback;
    },
    emit(type: string, data = {}) {
      listener({ type, data });
    },
    abort: async () => undefined,
    disconnect: async () => undefined,
    getEvents: async () => []
  };
}

test('a manual SDK idle clears busy and permits a later project generation; old sessions cannot clear a new live turn', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-startup-'));
  const output: string[] = [];
  t.mock.method(process.stdout, 'write', ((line: string) => {
    output.push(String(line));
    return true;
  }) as typeof process.stdout.write);
  // Private state is intentionally inspected to exercise the real bridge handlers with a fake SDK and no live process.
  const bridge = new DesktopBridge(workspace) as any;
  try {
    bridge.persistState = async () => undefined;
    bridge.verifyActiveGenerationCompletion = async () => undefined;
    const first = session('first');
    bridge.session = first;
    bridge.wireSessionEvents(first);
    await bridge.handle({ id: 'send', method: 'agent.send', params: { prompt: 'Research this topic' } });
    assert.equal(bridge.agentBusy, true);
    first.emit('session.idle');
    assert.equal(bridge.agentBusy, false);
    bridge.launchProjectGeneration = async () => ({ projectId: 'next', state: 'running' });
    assert.deepEqual(
      await bridge.handle({ id: 'generate', method: 'project.generate', params: { brief: 'A new project' } }),
      { projectId: 'next', state: 'running' }
    );
    const second = session('second');
    bridge.session = second;
    bridge.wireSessionEvents(second);
    bridge.agentBusy = true;
    const before = output.length;
    first.emit('assistant.idle');
    first.emit('tool.execution_start', { toolName: 'old-project-tool' });
    assert.equal(bridge.agentBusy, true);
    assert.equal(output.length, before);
    second.emit('assistant.idle');
    assert.equal(bridge.agentBusy, false);
    bridge.agentBusy = true;
    second.emit('session.error', { message: 'Terminal SDK session failure' });
    assert.equal(bridge.agentBusy, false);
    assert.equal(JSON.parse(output.at(-2)!).data.state, 'failed');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('manual send rejection unlocks idle and preserves the original rejection even when cleanup persistence fails', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-send-reject-'));
  t.mock.method(process.stdout, 'write', (() => true) as typeof process.stdout.write);
  const bridge = new DesktopBridge(workspace) as any;
  try {
    const failure = new Error('SDK send rejected');
    bridge.session = session('reject', async () => {
      throw failure;
    });
    let writes = 0;
    bridge.persistState = async () => {
      if (++writes > 1) throw new Error('cleanup failed');
    };
    await assert.rejects(
      bridge.handle({ id: 'send', method: 'agent.send', params: { prompt: 'Test' } }),
      (error) => error === failure
    );
    assert.equal(bridge.agentBusy, false);
    bridge.agentBusy = true;
    bridge.persistState = async () => undefined;
    await assert.rejects(
      bridge.handle({ id: 'send-existing', method: 'agent.send', params: { prompt: 'Queue while running' } }),
      (error) => error === failure
    );
    assert.equal(bridge.agentBusy, true, 'a rejected queued message must not unlock the existing live turn');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('a prior idle persistence cannot overwrite the state of the next accepted turn', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-idle-persistence-'));
  t.mock.method(process.stdout, 'write', (() => true) as typeof process.stdout.write);
  const bridge = new DesktopBridge(workspace) as any;
  try {
    const active = session('same-session');
    bridge.session = active;
    bridge.wireSessionEvents(active);
    bridge.verifyActiveGenerationCompletion = async () => undefined;
    bridge.agentBusy = true;
    active.emit('session.idle');
    await bridge.handle({ id: 'next-send', method: 'agent.send', params: { prompt: 'Next turn' } });
    const saved = JSON.parse(await readFile(path.join(workspace, '.a2swe', 'desktop', 'state.json'), 'utf8'));
    assert.equal(saved.lastState, 'running');
    assert.equal(bridge.agentBusy, true);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('SDK idle during generation stays running until completion and a launch send rejection becomes terminal', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-launch-reject-'));
  const output: string[] = [];
  t.mock.method(process.stdout, 'write', ((line: string) => {
    output.push(String(line));
    return true;
  }) as typeof process.stdout.write);
  const bridge = new DesktopBridge(workspace) as any;
  try {
    bridge.persistState = async () => undefined;
    bridge.verifyActiveGenerationCompletion = async () => undefined;
    const active = session('active');
    bridge.session = active;
    bridge.wireSessionEvents(active);
    bridge.activeGenerationStateFile = 'running-file';
    bridge.agentBusy = true;
    active.emit('session.idle');
    assert.equal(bridge.agentBusy, true);
    assert.equal(JSON.parse(output.at(-1)!).data.state, 'running');
    bridge.loadState = async () => ({ schemaVersion: '1.0.0', lastState: 'ready' });
    const snapshot = await bridge.handle({ id: 'snapshot', method: 'agent.snapshot', params: {} });
    assert.equal(snapshot.sessionState.lastState, 'running');
    bridge.activeGenerationStateFile = undefined;
    bridge.agentBusy = false;
    const request = {
      schemaVersion: '1.0.0',
      id: 'new-project',
      name: 'New project',
      kind: 'topic',
      brief: 'Source-backed briefing',
      audience: 'Executive decision-makers',
      sources: [],
      libraryPaths: [],
      voiceProfile: 'am_michael',
      speed: 1,
      formats: ['html'],
      mode: 'auto'
    };
    bridge.buildGenerationRequest = async () => request;
    bridge.findActiveGeneration = async () => undefined;
    bridge.projectDefaults = async () => ({});
    bridge.startRunGovernor = () => undefined;
    bridge.stopRunGovernor = () => undefined;
    bridge.fileExists = async () => true;
    bridge.generationPrompt = () => 'Generate';
    const rejection = new Error('generation send rejected');
    bridge.agentStart = async () => {
      bridge.session = session('launch', async () => {
        throw rejection;
      });
      return { sessionId: 'launch' };
    };
    await assert.rejects(
      bridge.handle({ id: 'generate', method: 'project.generate', params: { brief: request.brief } }),
      (error) => error === rejection
    );
    assert.equal(bridge.agentBusy, false);
    assert.equal(bridge.activeGenerationStateFile, undefined);
    const persisted = JSON.parse(
      await readFile(path.join(workspace, '.a2swe', 'project-generation', 'new-project.json'), 'utf8')
    );
    assert.equal(persisted.state, 'failed');
    const events = output.map((line) => JSON.parse(line));
    assert.ok(
      events.some(
        (e) => e.event === 'agent.status' && e.data.state === 'running' && e.data.activeProjectId === 'new-project'
      )
    );
    assert.equal(events.at(-1).data.state, 'failed');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('attaching an SDK session during generation reports running rather than ready', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-attach-state-'));
  const output: string[] = [];
  t.mock.method(process.stdout, 'write', ((line: string) => {
    output.push(String(line));
    return true;
  }) as typeof process.stdout.write);
  const bridge = new DesktopBridge(workspace) as any;
  try {
    const attached = session('generation-session');
    bridge.ensureClient = async () => ({ createSession: async () => attached });
    bridge.disconnectSession = async () => undefined;
    bridge.loadState = async () => ({ schemaVersion: '1.0.0' });
    bridge.sessionConfig = async () => ({});
    const states: string[] = [];
    bridge.persistState = async (state: { lastState: string }) => {
      states.push(state.lastState);
    };
    bridge.activeGenerationStateFile = 'current-generation';
    await bridge.handle({ id: 'start', method: 'agent.start', params: { projectId: 'new-project', new: true } });
    assert.equal(bridge.agentBusy, true);
    assert.deepEqual(states, ['running']);
    assert.equal(JSON.parse(output.at(-1)!).data.state, 'running');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('a rejected automatic review prompt terminates the generation instead of retaining a running lock', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-review-send-'));
  const output: string[] = [];
  t.mock.method(process.stdout, 'write', ((line: string) => {
    output.push(String(line));
    return true;
  }) as typeof process.stdout.write);
  const bridge = new DesktopBridge(workspace) as any;
  try {
    const file = path.join(workspace, 'generation.json');
    const state = {
      schemaVersion: '1.0.0',
      projectId: 'test-project',
      projectPath: 'projects/test-project',
      requestPath: 'request.json',
      requestDigest: 'fixture',
      sessionId: 'review-session',
      state: 'running',
      updatedAt: new Date().toISOString(),
      request: { mode: 'auto', formats: ['html'] }
    };
    await writeFile(file, JSON.stringify(state));
    const rejection = new Error('review send rejected');
    bridge.session = session('review-session', async () => {
      throw rejection;
    });
    bridge.activeGenerationStateFile = file;
    bridge.agentBusy = true;
    bridge.persistState = async () => undefined;
    bridge.inspectGenerationOutputs = async () => ({ message: 'Missing outputs' });
    bridge.writeReviewLedger = async () => undefined;
    bridge.stopRunGovernor = () => undefined;
    await assert.rejects(bridge.runCompletionCheck('review-session'), (error) => error === rejection);
    assert.equal(bridge.agentBusy, false);
    assert.equal(bridge.activeGenerationStateFile, undefined);
    const failed = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(failed.state, 'failed');
    assert.equal(failed.phase, 'review-send-failed');
    assert.equal(failed.errors.at(-1).message, 'review send rejected');
    assert.equal(JSON.parse(output.at(-1)!).data.state, 'failed');
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('selected project views exclude an old attached conversation, activity and pending approvals', () => {
  const original = {
    messages: [{ text: 'Old project' }],
    activities: [{ name: 'old-tool' }],
    permissions: [{ id: 'old-permission' }],
    inputs: [{ question: 'Old question' }],
    state: 'running'
  };
  const selected = selectedProjectAgent('new-project', 'old-project', original);
  for (const field of ['messages', 'activities', 'permissions', 'inputs'] as const)
    assert.deepEqual(selected[field], []);
  assert.equal(original.messages[0].text, 'Old project');
  assert.equal(selectedProjectAgent('old-project', 'old-project', original), original);
  assert.equal(
    acceptsAgentEvent(
      { event: 'agent.tool', data: { sessionId: 'old', activeProjectId: 'old-project' } },
      { sessionId: 'new', projectId: 'new-project' }
    ),
    false
  );
  assert.equal(
    acceptsAgentEvent(
      { event: 'agent.message', data: { sessionId: 'new', activeProjectId: 'new-project' } },
      { sessionId: 'new', projectId: 'new-project' }
    ),
    true
  );
  assert.equal(
    acceptsAgentEvent(
      { event: 'agent.status', data: { sessionId: 'new', activeProjectId: 'new-project', state: 'running' } },
      { sessionId: 'old', projectId: 'old-project' }
    ),
    true
  );
});
