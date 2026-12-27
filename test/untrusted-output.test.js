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
import { redactError } from '../dist/safeText.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

// Line-start and inline CI log commands (GitHub and Azure), ANSI (7 and 8 bit), bidi override and a Unicode line break.
const HOSTILE = 'x\n::error::FORGED\r::add-mask::FORGED\u001b[2J\u009b31m\u202e\u2028##[error]FORGED##VsO[task.complete]';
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
      if (req.url.startsWith('/auth')) {
        const { authorization } = req.headers;
        return res.writeHead(401).end(`bad token ${authorization} (${authorization?.split(' ')[1]})`);
      }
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

function noisyServer(file, body) {
  return { command: process.execPath, args: [file('noisy.mjs', body)] };
}

const writeThenExit = (text) => `process.stderr.write(${JSON.stringify(text)}, () => process.exit(1));`;

function assertInert(text, label) {
  // Newlines are our layout; tabs are kept in a server's stderr.
  assert.doesNotMatch(text.replaceAll('\n', '').replaceAll('\t', ''), /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u, `${label}: control character`);
  assert.doesNotMatch(text, /^\s*::/m, `${label}: line starts a workflow command`);
  assert.doesNotMatch(text, /##(vso)?\[/i, `${label}: inline log command`);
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
  'stdio server stderr': async (t, { file, run }) => {
    const server = noisyServer(file, writeThenExit(`${HOSTILE}\n::error::FORGED\n \t::warning::FORGED\n`));
    return run(['-c', file('c.json', { mcpServers: { noisy: server } })]);
  },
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
  // A boolean "required" is the finding whose suggestion quotes the property name.
  const tools = file('tools.json', [tool(`${HOSTILE} ${LINKS}`), tool(LINKS, { [LINKS]: { required: true } })]);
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

  // Rule help is rendered as Markdown and shared by all results of a rule: static text only.
  const { rules } = JSON.parse(read('r.sarif')).runs[0].tool.driver;
  assert.ok(rules.length > 0);
  for (const { id, help } of rules) assert.doesNotMatch(`${help.text} ${help.markdown}`, /FORGED|evil|octocat/, id);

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

test('secrets are masked before URLs are cut out of an error', async () => {
  const url = 'https://h.example?api_key=SECRET(1)TAIL-END';
  for (const echoed of [url, new URL(url).href, '/?api_key=SECRET(1)TAIL-END']) {
    assert.doesNotMatch(redactError(`fetch failed for ${echoed}`, url), /SECRET|TAIL/, echoed);
  }
  const encoded = 'https://h.example/?api_key=SECRET%2F1%3DTAIL';
  for (const echoed of ['SECRET%2F1%3DTAIL', 'SECRET/1=TAIL']) {
    assert.doesNotMatch(redactError(`bad key ${echoed}`, encoded), /SECRET|TAIL/, echoed);
  }
  assert.equal(redactError('bad token abc', undefined, ['abc']), 'bad token abc', 'short values stay readable');
});

test('header and env values a server echoes are masked', async (t) => {
  const { file, run } = workspace(t);
  const { host } = await listen(t);
  const token = randomUUID();
  const header = `Bearer ${token}`;
  const stdio = (body) => ({ ...noisyServer(file, body), env: { API_KEY: token, MODE: 'debug' } });
  const echoEnv = 'process.stderr.write(`mode ${process.env.MODE} key ${process.env.API_KEY}\\n`, () => process.exit(1));';

  const runs = [
    ['--url', `http://${host}/auth`, '-H', `Authorization: ${header}`],
    ['-c', file('http.json', { mcpServers: { a: { url: `http://${host}/auth`, headers: { Authorization: header } } } })],
    ['-c', file('stdio.json', { mcpServers: { a: stdio(echoEnv) } })],
  ];
  for (const args of runs) {
    const { stdout, stderr } = await run(args);
    assert.match(stderr, /\*\*\*/, args.join(' '));
    assert.ok(!`${stdout}${stderr}`.includes(token), stderr);
  }
  const { stderr } = await run(['-c', file('stdio.json', { mcpServers: { a: stdio(echoEnv) } })]);
  assert.ok(stderr.includes('mode debug key ***'), stderr);
});

test('a JSON-RPC error from a stdio server is masked too', async (t) => {
  const { file, run } = workspace(t);
  const token = randomUUID();
  const server = noisyServer(file, `
    import { createInterface } from 'node:readline';
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id } = JSON.parse(line);
      console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'rejected ' + process.argv[3] + ' ' + process.env.API_KEY } }));
    });
  `);
  const config = file('c.json', { mcpServers: { a: { ...server, env: { API_KEY: token } } } });
  const fromConfig = await run(['-c', config]);
  assert.ok(fromConfig.stderr.includes('***') && !fromConfig.stderr.includes(token), fromConfig.stderr);

  const fromCommand = await run(['--cmd', `"${process.execPath}" "${server.args[0]}" --api-key ${token}`]);
  assert.ok(fromCommand.stderr.includes('rejected ***'), fromCommand.stderr);
  assert.ok(!fromCommand.stderr.includes(token), fromCommand.stderr);
});

test('credential arguments of --cmd are masked in the shown name', async (t) => {
  const { dir, file, run } = workspace(t);
  const fixture = path.resolve('fixtures/raw-mcp-server.mjs');
  const pages = JSON.stringify([{ tools: [{ name: 'read_record', inputSchema: { type: 'object' } }] }]);
  const base = `"${process.execPath}" "${fixture}" '${pages}'`;
  const value = randomUUID();
  const out = (name) => path.join(dir, name);

  const secret = await run(
    ['--cmd', `${base} --api-key ${value} --auth-token="${value}" DB_PASSWORD='${value}'`, '--html', out('r.html'), '--sarif', out('r.sarif')],
    { GITHUB_STEP_SUMMARY: out('summary.md') }
  );
  assert.equal(secret.status, 0, secret.stderr);
  for (const text of [secret.stdout, secret.stderr, ...['r.html', 'r.sarif', 'summary.md'].map((name) => readFileSync(out(name), 'utf8'))]) {
    assert.ok(!text.includes(value), text.slice(0, 500));
  }

  const json = await run(['--cmd', `${base} --api-key ${value} --auth-token="${value}" DB_PASSWORD='${value}'`, '--json']);
  assert.equal(JSON.parse(json.stdout)[0].serverName, `${base} --api-key *** --auth-token=*** DB_PASSWORD=***`);

  const plain = `${base}  --port 8080 --name="a b" MODE=debug`;
  assert.equal(JSON.parse((await run(['--cmd', plain, '--json'])).stdout)[0].serverName, plain);
});

test('a chatty stdio server does not block, keeps its last words and prints a bounded amount', async (t) => {
  const { file, run } = workspace(t);
  const server = noisyServer(file, `
    const write = (text) => new Promise((resolve) => process.stderr.write(text, resolve));
    for (let i = 0; i < 5000; i++) await write('line ' + i + ' ' + 'y'.repeat(1000) + '\\n');
    await write('z'.repeat(1_000_000) + '\\n');
    await write('last words', () => {});
    process.exit(1);
  `);
  const { stderr } = await run(['-c', file('c.json', { mcpServers: { a: server } })]);
  assert.match(stderr, /^line 0 y/m);
  assert.match(stderr, /^line 4999 y/m);
  assert.match(stderr, /^last words$/m);
  assert.match(stderr, /lines omitted/);
  assert.ok(stderr.length < 60_000, String(stderr.length));
  assert.ok(stderr.split('\n').every((line) => line.length <= 2001));
});

test('a grandchild that keeps stderr open does not keep the run alive', async (t) => {
  const { file, run } = workspace(t);
  const server = noisyServer(file, `
    import { spawn } from 'node:child_process';
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: ['ignore', 'ignore', 'inherit'], detached: true }).unref();
    ${writeThenExit('parent gone\n')}
  `);
  const started = Date.now();
  const { stderr } = await run(['-c', file('c.json', { mcpServers: { a: server } })]);
  assert.match(stderr, /^parent gone$/m);
  assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started}ms`);
});
