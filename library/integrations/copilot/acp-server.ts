import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { JsonObject } from './helpers.ts';

/**
 * Agent Client Protocol (ACP) over streamable HTTP with SSE for a2swe.
 *
 * One endpoint, /acp, carries JSON-RPC 2.0:
 * - POST a request: JSON reply, or an SSE stream (session/prompt) of session/update
 *   notifications, server-to-client requests (session/request_permission, _a2swe/input),
 *   then the final response. POST a notification or a response: 202.
 * - GET with Accept: text/event-stream: the transport's standalone stream of every bridge
 *   UI event as _a2swe/event notifications. Last-Event-ID replays missed events.
 * - DELETE: ends the transport session.
 * `initialize` returns the Acp-Session-Id header every later request must send. Every request
 * needs `Authorization: Bearer <token>`. The listener binds loopback unless allowRemote is set,
 * and browser Origins other than loopback are refused.
 */

export const ACP_PROTOCOL_VERSION = 1;
export const ACP_PATH = '/acp';
export const SESSION_HEADER = 'acp-session-id';
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const HISTORY_LIMIT = 1000;
const KEEPALIVE_MS = 15000;

/** Desktop bridge methods a client may call through `_a2swe/bridge`; the same list the Tauri shell allows. */
export const BRIDGE_METHODS = [
  'status', 'context', 'context.refresh', 'projects', 'project.generate', 'project.generation.status',
  'project.audience.get', 'project.audience.set', 'project.videoContext.review', 'project.videoContext.list',
  'narrative.review', 'narrative.story.import', 'narrative.decide', 'narrative.produce',
  'library', 'library.project', 'library.open', 'wiki.list', 'knowledge.search',
  'agent.start', 'agent.send', 'agent.abort', 'agent.permission', 'agent.input', 'agent.snapshot',
  'tools.list', 'tools.call', 'tools.cancel', 'intake', 'brand.project',
  'review.list', 'review.open', 'review.state', 'review.studio', 'review.seek', 'review.play', 'review.pause',
  'review.ack', 'review.update', 'review.frame', 'review.subtitles', 'review.spectrogram'
] as const;
const BRIDGE_METHOD_SET = new Set<string>(BRIDGE_METHODS);

export type AcpBridge = {
  handle(envelope: { id: string; method: string; params?: JsonObject }): Promise<unknown>;
  onEvent(listener: (name: string, data: JsonObject) => void): () => void;
  shutdown?(): Promise<void>;
};

export type JsonRpcId = string | number;
export type JsonRpcMessage = {
  jsonrpc: '2.0';
  id?: JsonRpcId | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

export type AcpServerOptions = { bridge: AcpBridge; token: string; host?: string; port?: number; allowRemote?: boolean; version?: string };
export type AcpServer = { url: string; close(): Promise<void> };

class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

type Sink = (message: JsonRpcMessage) => void;
type Transport = {
  id: string;
  streams: Set<http.ServerResponse>;
  history: Array<{ eventId: number; message: JsonRpcMessage }>;
  nextEventId: number;
  pending: Map<string, (message: JsonRpcMessage) => void>;
  agentSessionId?: string;
  unsubscribe: () => void;
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return LOOPBACK_HOSTS.has(url.hostname.replace(/^\[|\]$/g, ''));
  } catch {
    return false;
  }
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!match) return false;
  const given = Buffer.from(match[1].trim());
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function objectParams(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

function requireString(params: JsonObject, name: string): string {
  const value = params[name];
  if (typeof value !== 'string' || !value.trim()) throw new RpcError(-32602, `${name} is required`);
  return value;
}

/** Text of an ACP prompt: text blocks plus embedded text resources, in order. */
export function promptText(prompt: unknown): string {
  if (!Array.isArray(prompt) || prompt.length === 0) throw new RpcError(-32602, 'prompt must be a non-empty array of content blocks');
  const parts: string[] = [];
  for (const block of prompt) {
    const item = objectParams(block);
    if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
    else if (item.type === 'resource') {
      const resource = objectParams(item.resource);
      if (typeof resource.text === 'string') parts.push(`<resource uri="${String(resource.uri ?? '')}">\n${resource.text}\n</resource>`);
    } else if (item.type === 'resource_link' && typeof item.uri === 'string') parts.push(`Resource: ${item.uri}`);
    else throw new RpcError(-32602, `unsupported content block: ${String(item.type)}`);
  }
  const text = parts.join('\n\n').trim();
  if (!text) throw new RpcError(-32602, 'prompt has no text');
  return text;
}

function sessionUpdate(sessionId: string, update: JsonObject): JsonRpcMessage {
  return { jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } };
}

function writeSse(response: http.ServerResponse, message: JsonRpcMessage, eventId?: number) {
  if (response.writableEnded) return;
  response.write(`${eventId === undefined ? '' : `id: ${eventId}\n`}event: message\ndata: ${JSON.stringify(message)}\n\n`);
}

function openSse(response: http.ServerResponse, headers: Record<string, string> = {}) {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', ...headers });
  response.flushHeaders();
}

function sendJson(response: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
}

async function readBody(request: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new RpcError(-32600, 'request body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class AcpHttpServer {
  private readonly transports = new Map<string, Transport>();
  private activeTurn?: string;
  private readonly options: AcpServerOptions;

  constructor(options: AcpServerOptions) {
    this.options = options;
  }

  async listen(): Promise<AcpServer> {
    const host = this.options.host ?? '127.0.0.1';
    if (!LOOPBACK_HOSTS.has(host) && !this.options.allowRemote) throw new Error(`acp_refuses_non_loopback_bind: ${host}`);
    if (this.options.token.length < 16) throw new Error('acp_token_too_short');
    const server = http.createServer((request, response) => {
      this.route(request, response).catch((error: unknown) => {
        if (!response.headersSent) sendJson(response, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: error instanceof Error ? error.message : 'internal_error' } });
        else response.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.options.port ?? 0, host, () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('acp_listen_failed');
    const urlHost = address.family === 'IPv6' ? `[${address.address}]` : address.address;
    return {
      url: `http://${urlHost}:${address.port}${ACP_PATH}`,
      close: async () => {
        for (const transport of this.transports.values()) this.endTransport(transport);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    };
  }

  private async route(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== ACP_PATH) return sendJson(response, 404, { error: 'not_found' });
    const origin = request.headers.origin;
    if (origin && !isLoopbackOrigin(origin)) return sendJson(response, 403, { error: 'origin_not_allowed' });
    if (!tokenMatches(request.headers.authorization, this.options.token)) {
      return sendJson(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
    }
    const sessionHeader = request.headers[SESSION_HEADER];
    const transport = typeof sessionHeader === 'string' ? this.transports.get(sessionHeader) : undefined;
    if (request.method === 'GET') {
      if (!String(request.headers.accept ?? '').includes('text/event-stream')) return sendJson(response, 406, { error: 'accept_text_event_stream' });
      if (!transport) return sendJson(response, 404, { error: 'unknown_session' });
      return this.openStandaloneStream(transport, request, response);
    }
    if (request.method === 'DELETE') {
      if (!transport) return sendJson(response, 404, { error: 'unknown_session' });
      this.endTransport(transport);
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'method_not_allowed' }, { allow: 'GET, POST, DELETE' });

    let message: JsonRpcMessage;
    try {
      const parsed = JSON.parse(await readBody(request)) as unknown;
      if (Array.isArray(parsed)) throw new RpcError(-32600, 'batch requests are not supported');
      message = parsed as JsonRpcMessage;
      if (!message || message.jsonrpc !== '2.0') throw new RpcError(-32600, 'jsonrpc must be "2.0"');
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32700;
      return sendJson(response, 400, { jsonrpc: '2.0', id: null, error: { code, message: error instanceof Error ? error.message : 'parse_error' } });
    }

    if (message.method === 'initialize' && message.id !== undefined && message.id !== null) {
      const created = this.createTransport();
      return sendJson(response, 200, { jsonrpc: '2.0', id: message.id, result: this.initialize(objectParams(message.params)) }, { [SESSION_HEADER]: created.id });
    }
    if (!transport) return sendJson(response, 404, { jsonrpc: '2.0', id: message.id ?? null, error: { code: -32001, message: 'unknown or missing Acp-Session-Id' } });

    if (message.method === undefined) {
      // A client's response to a server-to-client request.
      const waiter = message.id === undefined || message.id === null ? undefined : transport.pending.get(String(message.id));
      if (waiter) {
        transport.pending.delete(String(message.id));
        waiter(message);
      }
      response.writeHead(202).end();
      return;
    }
    if (message.id === undefined || message.id === null) {
      response.writeHead(202).end();
      await this.notify(transport, message.method, objectParams(message.params)).catch(() => undefined);
      return;
    }

    const id = message.id;
    const wantsStream = String(request.headers.accept ?? '').includes('text/event-stream');
    if (message.method === 'session/prompt' && wantsStream) {
      openSse(response, { [SESSION_HEADER]: transport.id });
      const sink: Sink = (out) => writeSse(response, out);
      try {
        const result = await this.prompt(transport, objectParams(message.params), sink);
        writeSse(response, { jsonrpc: '2.0', id, result });
      } catch (error) {
        writeSse(response, { jsonrpc: '2.0', id, error: this.rpcError(error) });
      }
      response.end();
      return;
    }
    try {
      const result = message.method === 'session/prompt'
        ? await this.prompt(transport, objectParams(message.params), (out) => this.broadcast(transport, out))
        : await this.call(transport, message.method, objectParams(message.params));
      sendJson(response, 200, { jsonrpc: '2.0', id, result: result ?? null }, { [SESSION_HEADER]: transport.id });
    } catch (error) {
      sendJson(response, 200, { jsonrpc: '2.0', id, error: this.rpcError(error) }, { [SESSION_HEADER]: transport.id });
    }
  }

  private rpcError(error: unknown) {
    if (error instanceof RpcError) return { code: error.code, message: error.message };
    return { code: -32000, message: error instanceof Error ? error.message : 'request_failed' };
  }

  private createTransport(): Transport {
    const id = randomUUID();
    const transport: Transport = { id, streams: new Set(), history: [], nextEventId: 1, pending: new Map(), unsubscribe: () => undefined };
    transport.unsubscribe = this.options.bridge.onEvent((name, data) => {
      this.broadcast(transport, { jsonrpc: '2.0', method: '_a2swe/event', params: { name, data } });
    });
    this.transports.set(id, transport);
    return transport;
  }

  private endTransport(transport: Transport) {
    transport.unsubscribe();
    for (const stream of transport.streams) stream.end();
    transport.streams.clear();
    for (const waiter of transport.pending.values()) waiter({ jsonrpc: '2.0', error: { code: -32001, message: 'session ended' } });
    transport.pending.clear();
    this.transports.delete(transport.id);
  }

  private broadcast(transport: Transport, message: JsonRpcMessage) {
    const eventId = transport.nextEventId++;
    transport.history.push({ eventId, message });
    if (transport.history.length > HISTORY_LIMIT) transport.history.splice(0, transport.history.length - HISTORY_LIMIT);
    for (const stream of transport.streams) writeSse(stream, message, eventId);
  }

  private openStandaloneStream(transport: Transport, request: http.IncomingMessage, response: http.ServerResponse) {
    openSse(response, { [SESSION_HEADER]: transport.id });
    const lastEventId = Number(request.headers['last-event-id']);
    if (Number.isFinite(lastEventId)) {
      for (const entry of transport.history) if (entry.eventId > lastEventId) writeSse(response, entry.message, entry.eventId);
    }
    transport.streams.add(response);
    const keepalive = setInterval(() => { if (!response.writableEnded) response.write(': keepalive\n\n'); }, KEEPALIVE_MS);
    const close = () => { clearInterval(keepalive); transport.streams.delete(response); };
    request.on('close', close);
    response.on('close', close);
  }

  private initialize(params: JsonObject) {
    const requested = typeof params.protocolVersion === 'number' ? params.protocolVersion : ACP_PROTOCOL_VERSION;
    return {
      protocolVersion: Math.min(requested, ACP_PROTOCOL_VERSION),
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: false, audio: false, embeddedContext: true },
        mcpCapabilities: { http: false, sse: false }
      },
      authMethods: [],
      agentInfo: { name: 'a2swe', title: 'a2swe', version: this.options.version ?? '0.0.0' },
      _meta: {
        a2swe: {
          transport: 'streamable-http+sse',
          bridgeMethods: [...BRIDGE_METHODS],
          extensions: ['_a2swe/bridge', '_a2swe/tools/list', '_a2swe/tools/call', '_a2swe/event', '_a2swe/input']
        }
      }
    };
  }

  private bridgeCall(method: string, params: JsonObject = {}) {
    return this.options.bridge.handle({ id: `acp-${randomUUID()}`, method, params });
  }

  private async call(transport: Transport, method: string, params: JsonObject): Promise<unknown> {
    switch (method) {
      case 'session/new': {
        const cwd = requireString(params, 'cwd');
        if (!path.isAbsolute(cwd)) throw new RpcError(-32602, 'cwd must be an absolute path');
        const meta = objectParams(params._meta);
        const started = objectParams(await this.bridgeCall('agent.start', {
          new: true,
          ...(typeof meta.projectId === 'string' ? { projectId: meta.projectId } : {}),
          ...(typeof meta.model === 'string' ? { model: meta.model } : {}),
          permissions: typeof meta.permissions === 'string' ? meta.permissions : 'ask'
        }));
        const sessionId = requireString(started, 'sessionId');
        transport.agentSessionId = sessionId;
        return { sessionId };
      }
      case 'session/load': {
        const sessionId = requireString(params, 'sessionId');
        const meta = objectParams(params._meta);
        const started = objectParams(await this.bridgeCall('agent.start', {
          sessionId, resume: true, ...(typeof meta.projectId === 'string' ? { projectId: meta.projectId } : {})
        }));
        transport.agentSessionId = requireString(started, 'sessionId');
        return {};
      }
      case '_a2swe/bridge': {
        const target = requireString(params, 'method');
        if (!BRIDGE_METHOD_SET.has(target)) throw new RpcError(-32601, `bridge method not allowed: ${target}`);
        return this.bridgeCall(target, objectParams(params.params));
      }
      case '_a2swe/tools/list':
        return this.bridgeCall('tools.list');
      case '_a2swe/tools/call':
        return this.bridgeCall('tools.call', { name: requireString(params, 'name'), arguments: objectParams(params.arguments) });
      default:
        throw new RpcError(-32601, `method not found: ${method}`);
    }
  }

  private async notify(transport: Transport, method: string, params: JsonObject) {
    if (method === 'session/cancel') {
      if (params.sessionId !== transport.agentSessionId) return;
      await this.bridgeCall('agent.abort', {});
    }
  }

  /** Runs one agent turn and streams it as ACP session/update notifications. */
  private async prompt(transport: Transport, params: JsonObject, sink: Sink): Promise<{ stopReason: string }> {
    const sessionId = requireString(params, 'sessionId');
    if (sessionId !== transport.agentSessionId) throw new RpcError(-32602, `unknown sessionId: ${sessionId}`);
    const text = promptText(params.prompt);
    if (this.activeTurn) throw new RpcError(-32000, 'agent_turn_active');
    this.activeTurn = sessionId;
    const toolCalls: string[] = [];
    let streamedText = false;
    let running = false;
    try {
      return await new Promise<{ stopReason: string }>((resolve, reject) => {
        let settled = false;
        const finish = (outcome: { stopReason: string } | Error) => {
          if (settled) return;
          settled = true;
          off();
          if (outcome instanceof Error) reject(outcome); else resolve(outcome);
        };
        const off = this.options.bridge.onEvent((name, data) => {
          if (typeof data.sessionId === 'string' && data.sessionId !== sessionId) return;
          switch (name) {
            case 'agent.message.delta':
              if (typeof data.text === 'string' && data.text) {
                streamedText = true;
                sink(sessionUpdate(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: data.text } }));
              }
              break;
            case 'agent.message':
              if (!streamedText && typeof data.text === 'string' && data.text) {
                sink(sessionUpdate(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: data.text } }));
              }
              streamedText = false;
              break;
            case 'agent.tool': {
              const details = objectParams(data.details);
              if (data.status === 'start') {
                const toolCallId = typeof details.toolCallId === 'string' ? details.toolCallId : `tool-${randomUUID()}`;
                toolCalls.push(toolCallId);
                sink(sessionUpdate(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: String(data.name ?? 'tool'), kind: 'other', status: 'in_progress', rawInput: details }));
              } else {
                const toolCallId = typeof details.toolCallId === 'string' ? details.toolCallId : toolCalls.at(-1);
                if (!toolCallId) break;
                const status = data.status === 'complete' ? 'completed' : data.status === 'error' ? 'failed' : 'in_progress';
                if (status !== 'in_progress') toolCalls.splice(toolCalls.indexOf(toolCallId), 1);
                sink(sessionUpdate(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status, rawOutput: details }));
              }
              break;
            }
            case 'agent.permission':
              void this.requestPermission(transport, sessionId, data, sink);
              break;
            case 'agent.input':
              void this.requestInput(transport, sessionId, data, sink);
              break;
            case 'agent.status': {
              const state = String(data.state ?? '');
              if (state === 'running') running = true;
              else if (state === 'idle' && running) finish({ stopReason: 'end_turn' });
              else if (state === 'aborted') finish({ stopReason: 'cancelled' });
              else if (state === 'failed' || state === 'timed_out') finish(new RpcError(-32000, `agent turn ${state}`));
              break;
            }
            default:
              break;
          }
        });
        this.bridgeCall('agent.send', { prompt: text }).catch((error: unknown) => finish(error instanceof Error ? error : new Error(String(error))));
      });
    } finally {
      this.activeTurn = undefined;
    }
  }

  private serverRequest(transport: Transport, sink: Sink, method: string, params: JsonObject): Promise<JsonRpcMessage> {
    const id = `a2swe-${randomUUID()}`;
    return new Promise((resolve) => {
      transport.pending.set(id, resolve);
      sink({ jsonrpc: '2.0', id, method, params });
    });
  }

  private async requestPermission(transport: Transport, sessionId: string, data: JsonObject, sink: Sink) {
    const requestId = String(data.requestId ?? '');
    if (!requestId) return;
    const request = objectParams(data.request);
    const title = typeof request.toolName === 'string' ? request.toolName : typeof request.kind === 'string' ? request.kind : 'Agent permission';
    const reply = await this.serverRequest(transport, sink, 'session/request_permission', {
      sessionId,
      toolCall: { toolCallId: requestId, title, status: 'pending', rawInput: request },
      options: [
        { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
      ]
    });
    const outcome = objectParams(objectParams(reply.result).outcome);
    const approved = outcome.outcome === 'selected' && outcome.optionId === 'allow_once';
    await this.bridgeCall('agent.permission', { requestId, approved }).catch(() => undefined);
  }

  private async requestInput(transport: Transport, sessionId: string, data: JsonObject, sink: Sink) {
    const requestId = String(data.requestId ?? '');
    if (!requestId) return;
    const reply = await this.serverRequest(transport, sink, '_a2swe/input', { sessionId, requestId, question: data.question, choices: data.choices });
    const answer = objectParams(reply.result).answer;
    await this.bridgeCall('agent.input', { requestId, answer: typeof answer === 'string' ? answer : '' }).catch(() => undefined);
  }
}

export async function startAcpServer(options: AcpServerOptions): Promise<AcpServer> {
  return new AcpHttpServer(options).listen();
}

async function main() {
  const { values } = parseArgs({ options: {
    workspace: { type: 'string' }, host: { type: 'string' }, port: { type: 'string' },
    'allow-remote': { type: 'boolean' }, help: { type: 'boolean' }
  } });
  if (values.help) {
    process.stderr.write('a2swe ACP server (streamable HTTP + SSE): --workspace PATH [--host 127.0.0.1] [--port 8765] [--allow-remote]\nToken: A2SWE_ACP_TOKEN or a random token printed on stdout.\n');
    return;
  }
  const workspace = path.resolve(values.workspace ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
  const desktop = await import('./desktop.ts');
  desktop.setBridgeStdout(false);
  const bridge = new desktop.DesktopBridge(workspace);
  const token = process.env.A2SWE_ACP_TOKEN?.trim() || randomBytes(24).toString('base64url');
  const { readFile } = await import('node:fs/promises');
  const version = (JSON.parse(await readFile(path.join(workspace, 'package.json'), 'utf8')) as { version?: string }).version;
  const server = await startAcpServer({
    bridge: { handle: (envelope) => bridge.handle(envelope), onEvent: desktop.onBridgeEvent, shutdown: () => bridge.shutdown() },
    token, host: values.host ?? '127.0.0.1', port: values.port ? Number(values.port) : 8765,
    allowRemote: values['allow-remote'] === true, version
  });
  process.stdout.write(`${JSON.stringify({ url: server.url, token, workspace })}\n`);
  const close = async () => { await server.close(); await bridge.shutdown(); };
  process.on('SIGINT', () => { void close().finally(() => process.exit(130)); });
  process.on('SIGTERM', () => { void close().finally(() => process.exit(143)); });
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '')) main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
