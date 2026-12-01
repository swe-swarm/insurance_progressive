import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {parseArgs} from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {values} = parseArgs({options: {
  port: {type: 'string', default: '0'},
  'connection-file': {type: 'string', default: path.join(root, '.a2swe', 'protocol', 'flobot-analyst.json')},
}});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Expected --port from 0 to 65535.');
const token = randomBytes(32).toString('hex');
const canvasPath = path.join(root, 'Progressive_Insurance_canvas_live.html');
await readFile(canvasPath);
const methods = new Set(['status', 'projects', 'agent.snapshot', 'agent.start', 'agent.send', 'agent.abort', 'agent.permission', 'agent.input', 'tools.list', 'canvas.disconnect']);
let authority, upstream, session, initialization, nextId = 1;

async function rpc(method, params, initialize = false) {
  const response = await fetch(upstream.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${upstream.token}`,
      ...(!initialize && session ? {'a2swe-connection-id': session} : {}),
    },
    body: JSON.stringify({jsonrpc: '2.0', id: nextId++, method, params}),
    signal: AbortSignal.timeout(115000),
  });
  if (!response.ok) {
    if (response.status === 404 && !initialize) { session = undefined; initialization = undefined; }
    throw new Error(`Flobot returned HTTP ${response.status}. Verify that the desktop is still running and reconnect.`);
  }
  const reply = await response.json();
  if (reply.error) throw new Error(reply.error.message || 'Flobot request failed.');
  if (initialize) {
    session = response.headers.get('a2swe-connection-id');
    if (!session) throw new Error('Flobot did not return a native connection identifier.');
  }
  return reply.result;
}

async function initialize() {
  const descriptor = JSON.parse(await readFile(values['connection-file'], 'utf8'));
  const endpoint = new URL(descriptor.endpoint);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.pathname !== '/acp' || endpoint.username || endpoint.password
    || typeof descriptor.token !== 'string' || !/^[a-f0-9]{64}$/.test(descriptor.token)) throw new Error('Invalid local Flobot connection descriptor.');
  if (upstream && (upstream.endpoint !== endpoint.href || upstream.token !== descriptor.token)) await disconnect();
  if (session) return;
  if (!initialization) initialization = (async () => {
    upstream = {endpoint: endpoint.href, token: descriptor.token};
    await rpc('initialize', {protocolVersion: 1, clientCapabilities: {}, clientInfo: {name: 'progressive-portable-canvas', version: '1.0.0'}}, true);
  })().catch(error => {
    initialization = undefined;
    throw new Error(`Cannot connect to running Flobot: ${error.message}`);
  });
  return initialization;
}

async function disconnect() {
  const previous = session, host = upstream;
  session = undefined; initialization = undefined;
  if (previous && host) {
    try {
      await fetch(host.endpoint, {method: 'DELETE', headers: {Authorization: `Bearer ${host.token}`, 'a2swe-connection-id': previous}, signal: AbortSignal.timeout(3000)});
    } catch {}
  }
}
function authorized(req) {
  const value = req.headers.authorization;
  if (typeof value !== 'string') return false;
  const received = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${token}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; frame-src 'self'; connect-src http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if (req.headers.host !== authority) return json(res, 403, {error: 'Local host mismatch.'});
  const origin = req.headers.origin;
  if (origin && origin !== `http://${authority}` && origin !== 'null') return json(res, 403, {error: 'Origin not allowed.'});
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS' && req.url === '/api') {
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    res.writeHead(204); return res.end();
  }
  if (req.method === 'GET' && (req.url === '/' || req.url === '/Progressive_Insurance_canvas_live.html')) {
    try {
      const html = await readFile(canvasPath);
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      return res.end(html);
    } catch { return json(res, 503, {error: 'Rebuild the portable HTML with scripts\\build-progressive-canvas.mjs.'}); }
  }
  if (req.method !== 'POST' || req.url !== '/api') return json(res, 404, {error: 'Not found.'});
  if (!authorized(req)) return json(res, 401, {error: 'A current local canvas launch token is required.'});
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return json(res, 415, {error: 'Expected application/json.'});
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 256 * 1024) return json(res, 413, {error: 'Request exceeds 256 KB.'});
      chunks.push(chunk);
    }
    let input;
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return json(res, 400, {error: 'Invalid JSON request.'}); }
    if (!input || !methods.has(input.method) || !input.params || typeof input.params !== 'object' || Array.isArray(input.params)) {
      return json(res, 400, {error: 'Unsupported canvas request.'});
    }
    if (input.method === 'agent.start' && !['ask', 'deny'].includes(input.params.permissions)) {
      return json(res, 400, {error: 'Canvas sessions require ask or deny tool permissions.'});
    }
    if (input.method === 'canvas.disconnect') {
      await disconnect(); return json(res, 200, {result: {connected: false}});
    }
    await initialize();
    if (['agent.send', 'agent.abort'].includes(input.method)) {
      const current = await rpc('_a2swe/call', {method: 'agent.snapshot', arguments: {limit: 1}});
      if (!input.params.projectId || current.sessionState?.activeProjectId !== input.params.projectId) {
        return json(res, 409, {error: 'The agent is scoped to another project. Start / resume the selected project first.'});
      }
    }
    const result = await rpc('_a2swe/call', {method: input.method, arguments: input.params});
    json(res, 200, {result});
  } catch (error) {
    if (!res.headersSent) json(res, 502, {error: error.message});
  }
});
server.requestTimeout = 125000;
server.headersTimeout = 15000;
server.listen(port, '127.0.0.1', () => {
  authority = `127.0.0.1:${server.address().port}`;
  console.log(`Progressive canvas: http://${authority}/#token=${token}`);
  console.log('Loopback only. Keep the launch URL private. Flobot must be running; Ctrl+C stops this adapter.');
});
async function close() {
  server.close();
  await disconnect();
  server.closeAllConnections();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
