import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { PermissionRequest } from '@microsoft/copilot-sdk';
import { permissionMode, profileClient, profilePermissions, profileSession } from './profile.ts';
import { flobotContext } from './flobot.ts';
import { searchKnowledge } from './helpers.ts';

test('Flobot preserves each profile and preloads the complete current platform guide', async () => {
  const workspace = fileURLToPath(new URL('../../../', import.meta.url));
  const guide = await readFile(path.join(workspace, 'library/skills/copilot-studio-harness-picker/references/current-platform-context.md'), 'utf8');
  const prior = process.env.FLOBOT_PROFILE;
  try {
    for (const profile of ['flobot-analyst', 'flobot-flashcard', 'flobot-swe', 'flobot-claims']) {
      process.env.FLOBOT_PROFILE = profile;
      const context = await flobotContext(workspace);
      assert.equal(context.profile, profile);
      assert.ok(context.instructions.includes(await readFile(path.join(workspace, `agent/profiles/${profile}.md`), 'utf8')));
      assert.ok(context.instructions.includes(guide));
    }
    process.env.FLOBOT_PROFILE = '../other';
    await assert.rejects(flobotContext(workspace), /Unknown Flobot profile/);
  } finally {
    if (prior === undefined) delete process.env.FLOBOT_PROFILE;
    else process.env.FLOBOT_PROFILE = prior;
  }
});

test('knowledge retrieval finds source-linked modern workflow and manifest context', async () => {
  const workspace = fileURLToPath(new URL('../../../', import.meta.url));
  for (const [query, id, source] of [
    ['agentConnectors', 'copilot-plugin-manifests', '/cowork/cowork-plugin-development'],
    ['Respond to agent', 'studio-agent-tool', '/workflows-experience/flow-agent']
  ]) {
    const response = await searchKnowledge(workspace, query);
    const chunk = response.results.find(result => result.id === id);
    assert.ok(chunk);
    assert.ok(chunk.text?.includes(source));
    assert.equal(chunk.source, 'chunk');
    assert.ok((await readFile(path.join(workspace, chunk.path!), 'utf8')).includes('##'));
  }
});

test('profile mode preserves keychain auth, native catalogs and persistent sessions', () => {
  const runtime = { runtime: 'copilot' as const, cli: '/existing/copilot', args: [], baseDirectory: '/home/user/.copilot', workingDirectory: '/repo', source: 'explicit' as const };
  const client = profileClient(runtime);
  assert.throws(() => profileClient({ ...runtime, runtime: 'agency', args: ['copilot'] }), /cannot launch SDK/);
  assert.equal(client.mode, 'coding-agent');
  assert.equal(client.github?.useLoggedInUser, true);
  assert.equal(client.runtime?.kind, 'spawned-stdio');
  assert.ok(client.runtime?.kind==='spawned-stdio');
  assert.equal(client.runtime.baseDirectory, '/home/user/.copilot');
  assert.equal(client.runtime.path,'/existing/copilot');
  assert.deepEqual(client.runtime.args,[]);
  const sdkDefault = profileClient({ ...runtime, cli: undefined, source: 'sdk-default' });
  assert.ok(sdkDefault.runtime?.kind==='spawned-stdio' && !sdkDefault.runtime.path, 'SDK uses its bundled executable by default');
  const permission = () => ({ kind: 'reject' as const, feedback: 'test' });
  const session = profileSession('/repo', permission, { agent: 'existing-agent' });
  assert.equal(session.agents?.selected, 'existing-agent');
  assert.equal(session.enableConfigDiscovery, true);
  assert.equal(session.state?.enableCrossSessionStore,true);
  assert.equal(session.skills?.enabled,true);
  assert.equal(session.permissions?.onRequest,permission);
  for (const key of ['availableTools', 'excludedTools', 'customAgents', 'mcpServers', 'pluginDirectories', 'skillDirectories']) {
    assert.equal(Object.hasOwn(session, key), false, `${key} must not override native discovery`);
  }
});

test('automatic permissions approve without prompting and never override managed policy', async () => {
  const request = { kind: 'read' } as PermissionRequest;
  let prompted = false;
  const handler = profilePermissions('auto', () => { prompted = true; return { kind: 'reject' }; });
  assert.equal(permissionMode(), 'auto');
  assert.deepEqual(await handler(request, { sessionId: 'fixture' }), { kind: 'approve-once' });
  assert.equal(prompted, false);
  const managed = await handler(request, { sessionId: 'fixture', managedSettingsEnabled: true });
  assert.equal(managed.kind, 'reject');
  assert.equal((await handler({ ...request, managedApprovalRequired: true }, { sessionId: 'fixture' })).kind, 'reject');
  assert.equal(prompted, false);
});

test('explicit ask and deny modes remain available and invalid modes fail before runtime launch', async () => {
  const request = { kind: 'read' } as PermissionRequest;
  const ask = () => ({ kind: 'approve-once' as const });
  assert.equal(profilePermissions('ask', ask), ask);
  assert.equal((await profilePermissions('deny')(request, { sessionId: 'fixture' })).kind, 'reject');
  assert.throws(() => profilePermissions('ask'), /requires an interactive/);
  assert.throws(() => permissionMode('all'), /permissions must/);
  assert.equal(permissionMode('ask'), 'ask');
  assert.equal(permissionMode('deny'), 'deny');
});

test('live noninteractive session writes an owned fixture without approval prompts and resumes',
  { skip: process.env.A2SWE_LIVE_COPILOT_TEST !== '1', timeout: 420000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'a2swe-auto-permissions-'));
    const marker = `A2SWE_AUTO_${randomUUID()}`;
    const runner = fileURLToPath(new URL('./session.ts', import.meta.url));
    const execute = promisify(execFile);
    const options = { timeout: 190000, maxBuffer: 1024 * 1024, encoding: 'utf8' as const };
    try {
      const first = await execute(process.execPath, [runner, '--cwd', directory, '--prompt',
        `This is an isolated local integration test. Use a local file editing tool to create sentinel.txt in the working directory with exactly ${marker}. Do not use external integrations, subagents or network tools. Do not change any other files. Reply with only the marker after the file exists.`], options);
      assert.equal((await readFile(path.join(directory, 'sentinel.txt'), 'utf8')).trim(), marker);
      assert.ok(first.stderr.includes('permissions: auto'));
      assert.ok(!first.stderr.includes('Approve this request'));
      const sessionId = /Copilot session: ([a-f0-9-]+);/.exec(first.stderr)?.[1];
      assert.ok(sessionId, 'actual session ID must be returned');
      const second = await execute(process.execPath, [runner, '--cwd', directory, '--resume', sessionId, '--prompt',
        'Reply with only the exact marker from the previous turn. Do not use tools or change files.'], options);
      assert.ok(second.stdout.includes(marker));
      assert.ok(!second.stderr.includes('Approve this request'));
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
