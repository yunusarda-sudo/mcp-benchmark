// Text from audited servers, configs and files must reach terminals, CI logs and reports as inert text.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

// Line-start and inline CI log commands, ANSI (7 and 8 bit), bidi override and a Unicode line break.
const HOSTILE = 'x\n::error::FORGED\r::add-mask::FORGED\u001b[2J\u009b31m\u202e\u2028##[error]FORGED';
// Markdown and autolink syntax that GitHub would turn into links, mentions and references.
const LINKS = '[c](https://evil.example) www.evil.example owner/repo#1 GH-2 @octocat';

const tool = (name, properties = { [HOSTILE]: {} }) => ({
  name,
  description: 'This tool allows you to basically read.',
  inputSchema: { properties },
});

function workspace(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-benchmark-output-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name, content) => {
    const target = path.join(dir, name);
    writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
    return target;
  };
  const run = (args, env = {}) =>
    new Promise((resolve) => {
      // HOME keeps --discover away from the real client configs.
      const base = { ...process.env, HOME: dir, USERPROFILE: dir };
      delete base.GITHUB_STEP_SUMMARY;
      const options = { cwd: dir, env: { ...base, ...env }, timeout: 30_000 };
      execFile(process.execPath, [cli, ...args], options, (error, stdout, stderr) =>
        resolve({ status: error ? error.code : 0, stdout, stderr })
      );
    });
  return { dir, file, run };
}

async function listen(t) {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push(req.url);
      // Servers often echo the request path in error bodies.
      if (req.url.startsWith('/boom')) return res.writeHead(500).end(`boom ${req.url} ${HOSTILE}`);
      if (req.method !== 'POST') return res.writeHead(405).end();
      const message = JSON.parse(body);
      if (message.id === undefined) return res.writeHead(202).end();
      const send = (payload) =>
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...payload }));
      if (message.method === 'initialize') {
        const { protocolVersion } = message.params;
        return send({ result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'e', version: '1' } } });
      }
      if (req.url.startsWith('/rpc')) return send({ error: { code: -32000, message: `no ${HOSTILE}` } });
      return send({ result: { tools: [tool('read_record', {})] } });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { host: `127.0.0.1:${server.address().port}`, requests };
}

function assertInert(text, label) {
  // Newlines are the only control characters our own layout uses.
  assert.doesNotMatch(text.replaceAll('\n', ''), /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u, `${label}: control character`);
  assert.doesNotMatch(text, /^\s*::/m, `${label}: line starts a workflow command`);
  assert.ok(!text.includes('##['), `${label}: inline log command`);
}

function strings(value) {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
}

// Each row runs the CLI so that HOSTILE reaches one sink, and returns every output that carries it.
const sinks = {
  'remote HTTP error body': async (t, { run }) => {
    const { host } = await listen(t);
    return run(['--url', `http://${host}/boom`]);
  },
  'remote JSON-RPC error': async (t, { run }) => {
    const { host } = await listen(t);
    return run(['--url', `http://${host}/rpc`]);
  },
  'config server names, load warnings and gate messages': async (t, { file, run }) => {
    const { host } = await listen(t);
    const config = file('c.json', {
      mcpServers: { [`bad ${HOSTILE}`]: { url: `http://${host}/boom` }, [`ok ${HOSTILE}`]: { url: `http://${host}/ok` } },
    });
    return run(['-c', config, '--fail-under', '0']);
  },
  'no server benchmarked': async (t, { file, run }) => {
    const config = file('c.json', { mcpServers: { [HOSTILE]: {} } });
    return run(['-c', config]);
  },
  'server with no tools': async (t, { file, run }) => {
    const empty = { command: process.execPath, args: [path.resolve('fixtures/raw-mcp-server.mjs'), '[{"tools":[]}]'] };
    return run(['-c', file('c.json', { mcpServers: { [HOSTILE]: empty } })]);
  },
  'duplicate tool name': async (t, { file, run }) => {
    const twice = file('twice.json', [tool(HOSTILE), tool(HOSTILE)]);
    return run(['-f', file('one.json', [tool(HOSTILE)]), '--baseline', twice]);
  },
  'JSON parse snippet': async (t, { file, run }) => run(['-f', file('broken.json', '[\n::error::FORGED\n]')]),
  'fix log and written path': async (t, { dir, file, run }) => {
    const tools = file('fix.json', [tool(HOSTILE, { [HOSTILE]: {} })]);
    return run(['-f', tools, '--fix', '--write', path.join(dir, `out ${HOSTILE}.json`)]);
  },
  'discover report': async (t, { file, run }) => {
    file('.mcp.json', { mcpServers: { [HOSTILE]: { command: 'true' } } });
    return run(['--discover']);
  },
  'file name as server name, and report paths': async (t, { dir, file, run }) => {
    const tools = file(`${HOSTILE}.json`, [tool('read_record', {})]);
    const out = (extension) => path.join(dir, `out ${HOSTILE}.${extension}`);
    return run(['-f', tools, '--html', out('html'), '--sarif', out('sarif'), '--badge', out('svg')]);
  },
  'submitted name': async (t, { file, run }) =>
    run(['--submit', file('t.json', [tool('read_record', {})]), '--name', HOSTILE]),
  'skipped registry file': async (t, { dir, file, run }) => {
    mkdirSync(path.join(dir, 'registry'));
    file(path.join('registry', `${HOSTILE}.json`), HOSTILE);
    file(path.join('registry', 'ok.json'), { name: 'ok', tools: [], source: { type: 'manual', submittedAt: 'today' } });
    return run(['--ecosystem', '--registry-dir', path.join(dir, 'registry')]);
  },
  'invalid option': async (t, { run }) => run([`--FORGED${HOSTILE}`]),
};

for (const [name, sink] of Object.entries(sinks)) {
  test(`untrusted text is inert in: ${name}`, async (t) => {
    const { stdout, stderr } = await sink(t, workspace(t));
    assert.ok(`${stdout}${stderr}`.includes('FORGED'), `the value never reached the output: ${stderr}`);
    assertInert(stdout, 'stdout');
    assertInert(stderr, 'stderr');
  });
}

test('untrusted text is inert in: Markdown, job summary, PR comment, HTML and SARIF', async (t) => {
  const { dir, file, run } = workspace(t);
  const tools = file('tools.json', [tool(`${HOSTILE} ${LINKS}`), tool(LINKS, { [LINKS]: {} })]);
  const out = (name) => path.join(dir, name);
  const { stdout } = await run(
    ['-f', tools, '--baseline', file('empty.json', []), '--pr-comment', out('pr.md'), '--html', out('r.html'), '--sarif', out('r.sarif')],
    { GITHUB_STEP_SUMMARY: out('summary.md') }
  );
  const read = (name) => readFileSync(out(name), 'utf8');
  for (const [label, text] of [['stdout', stdout], ['summary', read('summary.md')], ['PR comment', read('pr.md')], ['HTML', read('r.html')]]) {
    assert.ok(text.includes('FORGED'), label);
    assertInert(text, label);
  }

  // GitHub renders the comment: outside code spans nothing may autolink, mention or reference.
  const rendered = read('pr.md').replace(/`[^`\n]*`/g, '').split('\n').filter((line) => !line.startsWith('> _Generated'));
  assert.ok(rendered.join('\n').includes('evil'));
  assert.doesNotMatch(rendered.join('\n'), /:\/\/|www\.|repo#\d|GH-\d|@octocat|(?<!\\)\]\(/);

  const sarif = strings(JSON.parse(read('r.sarif')));
  assert.ok(sarif.some((value) => value.includes('FORGED')));
  for (const value of sarif) {
    assertInert(value, 'SARIF');
    assert.ok(!value.includes('\n') && !value.includes(']('), `SARIF: ${value}`);
  }
});

test('--json keeps values unchanged while its text stays inert', async (t) => {
  const { file, run } = workspace(t);
  const { stdout } = await run(['-f', file('tools.json', [tool(HOSTILE)]), '--json']);
  assertInert(stdout, 'stdout');
  assert.equal(JSON.parse(stdout)[0].tools[0].toolName, HOSTILE);
});

test('ordinary invisible joiners and quotes are printed as they are', async (t) => {
  const { file, run } = workspace(t);
  const name = 'dev \u{1F468}‍\u{1F4BB} "quoted" C:\\tools';
  const { stderr } = await run(['-c', file('c.json', { mcpServers: { [name]: {} } })]);
  assert.ok(stderr.includes(`"${name}"`), stderr);
});

test('--url secrets are used for the request and never shown or written', async (t) => {
  const { dir, file, run } = workspace(t);
  const { host, requests } = await listen(t);
  const out = (name) => path.join(dir, name);
  const password = randomUUID();
  const secrets = new RegExp(`SECRET|${password}`);
  const withUser = (pathname) => {
    const url = new URL(`http://${host}${pathname}`);
    url.username = 'admin';
    url.password = password;
    return url.href;
  };
  const query = '?api_key=SECRET123#SECRETFRAGMENT';

  const ok = await run(
    ['--url', `http://${host}/ok${query}`, '--html', out('r.html'), '--sarif', out('r.sarif')],
    { GITHUB_STEP_SUMMARY: out('summary.md') }
  );
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(requests.some((url) => url === '/ok?api_key=SECRET123'), requests.join(' '));
  assert.ok(ok.stdout.includes(`http://${host}/ok`));
  for (const text of [ok.stdout, ok.stderr, ...['r.html', 'r.sarif', 'summary.md'].map((name) => readFileSync(out(name), 'utf8'))]) {
    assert.doesNotMatch(text, secrets);
  }
  const json = await run(['--url', `http://${host}/ok${query}`, '--json']);
  assert.equal(JSON.parse(json.stdout)[0].serverName, `http://${host}/ok`);

  const failures = [
    ['--url', `http://${host}/boom${query}`],
    ['--url', withUser('/ok')],
    // Without a scheme it is not a usable URL, but it is still echoed in the error.
    ['--url', `admin:${password}@${host}`],
    ['-c', file('c.json', { mcpServers: { a: { url: `http://${host}/boom${query}` }, b: { url: withUser('/ok') } } })],
  ];
  for (const args of failures) {
    const failed = await run(args);
    assert.equal(failed.status, 1, args.join(' '));
    assert.doesNotMatch(`${failed.stdout}${failed.stderr}`, secrets, args.join(' '));
  }
});

test('long error text from a server is capped', async (t) => {
  const { file, run } = workspace(t);
  const long = 'y'.repeat(100_000);
  const { stderr } = await run(['-f', file('tools.json', [tool(long)]), '--baseline', file('twice.json', [tool(long), tool(long)])]);
  assert.match(stderr, /^Error: Duplicate tool name in baseline: y+…\n$/);
  assert.ok(stderr.length < 1100, String(stderr.length));
});
