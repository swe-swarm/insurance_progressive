import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { BRIDGE_METHODS, startAcpServer } from '../../library/integrations/copilot/acp-server.ts';
import type { AcpBridge, JsonRpcMessage } from '../../library/integrations/copilot/acp-server.ts';
import { AcpHttpClient } from '../../library/integrations/copilot/acp-client.ts';

type JsonObject = Record<string, unknown>;
const workspace = path.resolve(import.meta.dirname, '..', '..');
const TOKEN = 'test-token-0123456789abcdef';

/** A scripted desktop bridge: one Copilot-like turn with a delta stream, a tool call and a permission prompt. */
class FakeBridge implements AcpBridge {
  calls: Array<{ method: string; params?: JsonObject }> = [];
  private listeners = new Set<(name: string, data: JsonObject) => void>();
  private permission?: (approved: boolean) => void;
  onEvent(listener: (name: string, data: JsonObject) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  emit(name: string, data: JsonObject) {
    for (const listener of [...this.listeners]) listener(name, data);
  }
  async handle(envelope: { method: string; params?: JsonObject }) {
    this.calls.push({ method: envelope.method, params: envelope.params });
    switch (envelope.method) {
      case 'status': return { connected: true };
      case 'tools.list': return { tools: [{ name: 'a2swe_validate' }, { name: 'a2swe_audio_render' }] };
      case 'tools.call': return { ok: true, name: envelope.params?.name };
      case 'agent.start': return { sessionId: 'copilot-session-1', resumed: false, saved: true };
      case 'agent.abort': this.emit('agent.status', { state: 'aborted', sessionId: 'copilot-session-1' }); return { aborted: true };
      case 'agent.permission': this.permission?.(envelope.params?.approved === true); return { resolved: true };
      case 'agent.send': {
        const sessionId = 'copilot-session-1';
        this.emit('agent.status', { state: 'running', sessionId });
        setTimeout(async () => {
          this.emit('agent.message.delta', { text: 'Rendering ', sessionId });
          this.emit('agent.tool', { name: 'a2swe_audio_render', status: 'start', details: { toolCallId: 'call-1' }, sessionId });
          this.emit('project.generation.unit', { unit: 'audio', state: 'running' });
          const approved = await new Promise<boolean>((resolve) => {
            this.permission = resolve;
            this.emit('agent.permission', { requestId: 'perm-1', request: { kind: 'shell', toolName: 'a2swe_audio_render' } });
          });
          this.emit('agent.tool', { status: approved ? 'complete' : 'error', details: { toolCallId: 'call-1' }, sessionId });
          this.emit('agent.message.delta', { text: approved ? 'done.' : 'skipped.', sessionId });
          this.emit('agent.status', { state: 'idle', sessionId });
        }, 5);
        return { queued: true, sessionId };
      }
      default: throw new Error(`unexpected ${envelope.method}`);
    }
  }
}

async function withServer(run: (url: string, bridge: FakeBridge) => Promise<void>) {
  const bridge = new FakeBridge();
  const server = await startAcpServer({ bridge, token: TOKEN, port: 0, version: '9.9.9' });
  try { await run(server.url, bridge); } finally { await server.close(); }
}

test('ACP bridge allowlist matches the Tauri shell allowlist', async () => {
  const main = await readFile(path.join(workspace, 'apps', 'desktop', 'src-tauri', 'src', 'main.rs'), 'utf8');
  const block = /ALLOWED_METHODS: &\[&str\] = &\[([^\]]*)\]/.exec(main)?.[1] ?? '';
  const tauri = [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
  assert.deepEqual([...BRIDGE_METHODS].sort(), tauri);
});

test('the ACP endpoint requires the bearer token, a loopback Origin and an initialized session', async () => {
  await withServer(async (url) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } });
    assert.equal((await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } })).status, 401);
    const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
    assert.equal((await fetch(url, { method: 'POST', body, headers: { ...auth, origin: 'https://evil.example' } })).status, 403);
    const call = JSON.stringify({ jsonrpc: '2.0', id: 2, method: '_a2swe/tools/list' });
    assert.equal((await fetch(url, { method: 'POST', body: call, headers: auth })).status, 404);
    assert.equal((await fetch(url.replace('/acp', '/other'), { method: 'POST', body, headers: auth })).status, 404);
    await assert.rejects(startAcpServer({ bridge: new FakeBridge(), token: TOKEN, host: '0.0.0.0' }), /non_loopback/);
  });
});

test('initialize, tools and allowlisted bridge methods work over JSON responses', async () => {
  await withServer(async (url, bridge) => {
    const client = new AcpHttpClient(url, TOKEN);
    const init = await client.request('initialize', { protocolVersion: 1 }) as JsonObject;
    assert.equal(init.protocolVersion, 1);
    assert.deepEqual(init.agentInfo, { name: 'a2swe', title: 'a2swe', version: '9.9.9' });
    assert.ok(client.sessionHeader);
    assert.equal(((await client.request('_a2swe/tools/list')) as { tools: unknown[] }).tools.length, 2);
    assert.deepEqual(await client.request('_a2swe/tools/call', { name: 'a2swe_validate', arguments: { file: 'x' } }), { ok: true, name: 'a2swe_validate' });
    assert.deepEqual(await client.request('_a2swe/bridge', { method: 'status' }), { connected: true });
    await assert.rejects(client.request('_a2swe/bridge', { method: 'shutdown' }), /not allowed/);
    await assert.rejects(client.request('session/new', { cwd: 'relative' }), /absolute/);
    assert.deepEqual(bridge.calls.at(-1), { method: 'status', params: {} });
    await client.close();
    await assert.rejects(client.request('_a2swe/tools/list'), /acp_http_404/);
  });
});

test('session/prompt streams agent chunks, tool calls and a permission round trip over SSE, and UI events reach the GET stream', async () => {
  await withServer(async (url, bridge) => {
    const client = new AcpHttpClient(url, TOKEN);
    await client.request('initialize', { protocolVersion: 1 });
    const { sessionId } = await client.request('session/new', { cwd: workspace, mcpServers: [], _meta: { projectId: 'demo' } }) as { sessionId: string };
    assert.equal(sessionId, 'copilot-session-1');
    assert.deepEqual(bridge.calls.at(-1), { method: 'agent.start', params: { new: true, projectId: 'demo', permissions: 'ask' } });

    const uiEvents: string[] = [];
    const updates: JsonObject[] = [];
    const listening = new AbortController();
    const stream = new AcpHttpClient(url, TOKEN);
    stream.sessionHeader = client.sessionHeader;
    stream.onNotification = (message: JsonRpcMessage) => { uiEvents.push(String((message.params as JsonObject).name)); };
    const streaming = stream.listen(listening.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const permissionRequests: JsonObject[] = [];
    client.onServerRequest = (message) => {
      permissionRequests.push(message.params as JsonObject);
      return { outcome: { outcome: 'selected', optionId: 'allow_once' } };
    };
    client.onNotification = (message) => { if (message.method === 'session/update') updates.push((message.params as JsonObject).update as JsonObject); };
    const result = await client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Render the narration' }] });
    assert.deepEqual(result, { stopReason: 'end_turn' });
    assert.deepEqual(updates.map((update) => update.sessionUpdate), ['agent_message_chunk', 'tool_call', 'tool_call_update', 'agent_message_chunk']);
    assert.equal((updates[1] as { toolCallId: string }).toolCallId, 'call-1');
    assert.equal((updates[2] as { status: string }).status, 'completed');
    assert.equal(((updates[3] as { content: { text: string } }).content).text, 'done.');
    assert.equal(permissionRequests.length, 1);
    assert.equal((permissionRequests[0].toolCall as JsonObject).toolCallId, 'perm-1');
    assert.ok(bridge.calls.some((call) => call.method === 'agent.permission' && call.params?.approved === true));
    assert.deepEqual(bridge.calls.find((call) => call.method === 'agent.send')?.params, { prompt: 'Render the narration' });

    await client.notify('session/cancel', { sessionId });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(bridge.calls.some((call) => call.method === 'agent.abort'));
    listening.abort();
    await streaming;
    assert.ok(uiEvents.includes('project.generation.unit'));
    assert.ok(uiEvents.includes('agent.permission'));
    await client.close();
  });
});
