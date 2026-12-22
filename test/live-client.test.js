import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { fetchToolsFromRemoteServer, generateSarifReport, loadToolsFromConfig } from '../dist/index.js';

// The SDK's server transport (test fixture only) needs the global that Node 18 lacks.
globalThis.crypto ??= webcrypto;

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const tool = (name) => ({ name, description: `Return ${name}.`, inputSchema: { type: 'object', properties: {} } });

function createMcpServer() {
  const server = new Server({ name: 'fixture', version: '1.0.0' }, { capabilities: { tools: {} } });
  // Two pages, so the tests also cover pagination.
  server.setRequestHandler(ListToolsRequestSchema, async ({ params }) =>
    params?.cursor === 'page-2' ? { tools: [tool('second')] } : { tools: [tool('first')], nextCursor: 'page-2' }
  );
  return server;
}

async function listen(t, handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, headers: req.headers });
    Promise.resolve(handler(req, res)).catch((err) => res.destroy(err));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, requests };
}

async function streamableHandler() {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => 'session-1' });
  await createMcpServer().connect(transport);
  return (req, res) => transport.handleRequest(req, res);
}

/** Legacy server: GET opens the stream, POST is only valid on /messages. */
function sseHandler(rejectStatus) {
  let transport;
  return async (req, res) => {
    if (req.method === 'GET') {
      transport = new SSEServerTransport('/messages', res);
      await createMcpServer().connect(transport);
    } else if (req.url.startsWith('/messages')) {
      await transport.handlePostMessage(req, res);
    } else {
      res.writeHead(rejectStatus).end();
    }
  };
}

const names = (tools) => tools.map((entry) => entry.name);

test('fetches every page over Streamable HTTP, sends headers and ends the session', async (t) => {
  const { url, requests } = await listen(t, await streamableHandler());
  assert.deepEqual(names(await fetchToolsFromRemoteServer(url, { 'X-Api-Key': 'test' })), ['first', 'second']);
  assert.ok(requests.every(({ headers }) => headers['x-api-key'] === 'test'));
  assert.equal(requests.at(-1).method, 'DELETE');
});

for (const status of [400, 404, 405]) {
  test(`falls back to legacy SSE when the endpoint answers POST with ${status}`, async (t) => {
    const { url } = await listen(t, sseHandler(status));
    assert.deepEqual(names(await fetchToolsFromRemoteServer(url)), ['first', 'second']);
  });
}

for (const status of [401, 403, 429, 500]) {
  test(`does not retry over SSE after HTTP ${status}`, async (t) => {
    const { url, requests } = await listen(t, (_req, res) => res.writeHead(status).end());
    await assert.rejects(() => fetchToolsFromRemoteServer(url));
    assert.deepEqual(requests.map(({ method }) => method), ['POST']);
  });
}

test('reports both attempts when neither transport works', async (t) => {
  const { url } = await listen(t, (_req, res) => res.writeHead(404).end());
  await assert.rejects(() => fetchToolsFromRemoteServer(url), /Streamable HTTP .* legacy HTTP\+SSE/s);
});

test('applies the timeout to a server that never answers', async (t) => {
  const { url } = await listen(t, () => {});
  await assert.rejects(() => fetchToolsFromRemoteServer(url, undefined, 100), /timed out after 100ms/);
});

test('config entries use Streamable HTTP, and type "sse" goes straight to SSE', async (t) => {
  const streamable = await listen(t, await streamableHandler());
  const legacy = await listen(t, sseHandler(405));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-benchmark-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ mcpServers: { modern: { url: streamable.url }, legacy: { type: 'sse', url: legacy.url } } })
  );

  const results = await loadToolsFromConfig(file);
  assert.deepEqual(results.map(({ error, tools }) => [error, names(tools)]), [
    [undefined, ['first', 'second']],
    [undefined, ['first', 'second']],
  ]);
  assert.equal(legacy.requests[0].method, 'GET');
});

test('SARIF reports carry the package version', () => {
  assert.equal(JSON.parse(generateSarifReport([])).runs[0].tool.driver.version, pkg.version);
});

test('config entries pass env to the server, without leaking the rest of the environment', async (t) => {
  process.env.FIXTURE_PARENT_SECRET = 'do-not-forward';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-benchmark-'));
  t.after(() => {
    delete process.env.FIXTURE_PARENT_SECRET;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, 'mcp.json');
  const server = { command: process.execPath, args: [path.resolve('fixtures/env-mcp-server.mjs')] };
  fs.writeFileSync(
    file,
    JSON.stringify({ mcpServers: { withKey: { ...server, env: { FIXTURE_API_KEY: 'from-config' } }, withoutKey: server } })
  );

  const [withKey, withoutKey] = await loadToolsFromConfig(file);
  assert.equal(withKey.error, undefined);
  assert.deepEqual(names(withKey.tools), ['PATH', 'FIXTURE_API_KEY']);
  assert.ok(withoutKey.error);
});
