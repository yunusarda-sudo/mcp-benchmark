// Text from audited servers, configs and files must reach terminals, CI logs and reports as inert text.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { commandSecrets, envSecrets, redactError, redactUrl } from '../dist/safeText.js';
import { generateSarifReport, PROMPT_INJECTION_PATTERNS } from '../dist/index.js';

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
      if (req.url.startsWith('/twice')) {
        const name = req.headers.authorization.split(' ')[1];
        const echoed = { name, inputSchema: { type: 'object' } };
        return send({ result: { tools: [echoed, echoed] } });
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
  // The name carries the value too: Node 18 does not quote the file in its JSON errors.
  'JSON parse snippet': async (t, { file, run }) => run(['-f', file('broken FORGED.json', '[\n::error::FORGED\n]')]),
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
  assert.ok(stderr.includes('[a] mode debug key ***'), stderr);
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

// Each row is run for real: the launcher is a script of that name that serves one tool and ignores its arguments.
// `shown` is the expected name (null: the command as typed). `masked`: the secret is also removed from errors.
// Built here, so the source holds no connection string with a password in it.
const databaseUrl = Object.assign(new URL('postgres://db.example/app'), { username: 'user', password: 'SECRET' }).href;

const commands = [
  { launcher: 'node', args: 'build/index.js', shown: null },
  { launcher: 'npx', args: '@scope/server', shown: null },
  { launcher: 'python3', args: '-m pkg', shown: null },
  { launcher: 'uvx', args: 'pkg', shown: null },
  { launcher: 'docker', args: 'run mcp/fetch', shown: null },
  { launcher: 'npx', args: '@scope/server@1.2.3', shown: null },
  { launcher: 'uvx', args: 'pkg@latest', shown: null },
  { launcher: 'uv', args: 'run server.py', shown: null },
  { launcher: 'bun', args: 'run server.ts', shown: null },
  { launcher: 'deno', args: 'run server.ts', shown: null },
  // Only a launcher's first word names what runs; any other program's arguments may be anything.
  { launcher: 'server', args: 'SECRET', shown: 'server …' },
  { launcher: 'server', args: 'stdio', shown: 'server …' },
  { launcher: 'mysql-mcp', args: 'user/SECRET@host', shown: 'mysql-mcp …' },
  { launcher: 'uv', args: 'pip SECRET', shown: 'uv …' },
  { launcher: 'npx', args: 'user/SECRET@host', shown: 'npx …' },
  { launcher: 'node', args: 'SECRET@db.example', shown: 'node …' },
  // Padded base64 looks like an assignment.
  { launcher: 'server', args: '--token SECRET=', shown: 'server …', masked: true },
  { launcher: 'server', args: '--api-key SECRET==', shown: 'server …', masked: true },
  { launcher: 'server', args: '--token=SECRET==', shown: 'server …', masked: true },
  { launcher: 'npx', args: '-y @scope/server --api-key SECRET', shown: 'npx @scope/server …', masked: true },
  { launcher: 'npx', args: 'mcp-remote https://h.example/mcp?k=SECRET', shown: 'npx mcp-remote …', masked: true },
  { launcher: 'npx', args: 'mcp-remote --header "Authorization: Bearer SECRET"', shown: 'npx mcp-remote …', masked: true },
  { launcher: 'python3', args: '-m pkg --passwd=SECRET', shown: 'python3 -m pkg …', masked: true },
  { launcher: 'docker', args: 'run -i --rm -e TOKEN=SECRET mcp/fetch', shown: 'docker run …', masked: true },
  { launcher: 'node', args: '--max-old-space-size=4096 server.js', shown: 'node server.js …' },
  { launcher: 'server', args: databaseUrl, shown: 'server …', masked: true },
  { launcher: 'server', args: '--url=redis://:SECRET@cache.example', shown: 'server …', masked: true },
  { launcher: 'server', args: 'run.js --pwd SECRET', shown: 'server …', masked: true },
  { launcher: 'server', args: '--cookie=SECRET', shown: 'server …', masked: true },
  { launcher: 'server', args: '--credential SECRET', shown: 'server …', masked: true },
  { launcher: 'server', args: '--bearer SECRET', shown: 'server …', masked: true },
  { launcher: 'server', args: '-H "Cookie: SECRET"', shown: 'server …', masked: true },
  { launcher: 'env', args: 'DB_PASSWD=SECRET node x.js', shown: 'env …', masked: true },
  // Not recognised as a secret, so only hidden from the name.
  { launcher: 'server', args: '--pat SECRET', shown: 'server …' },
  { launcher: 'server', args: 'user:SECRET@db.example', shown: 'server …' },
  { launcher: 'server', args: '"my dir/SECRET.js"', shown: 'server …' },
  { launcher: 'sh', args: '-c "tool --token SECRET"', shown: 'sh …' },
];

const posixOnly = { skip: process.platform === 'win32' && 'uses shell scripts as launchers' };

test('--cmd is named by its launcher and script, and nothing that may hold a secret', posixOnly, async (t) => {
  const { dir, file, run } = workspace(t);
  const pages = JSON.stringify([{ tools: [{ name: 'read_record', inputSchema: {} }] }]);
  const fixture = path.resolve('fixtures/raw-mcp-server.mjs');
  const out = (name) => path.join(dir, name);
  const baseline = file('empty.json', []);
  const reports = ['r.html', 'r.sarif', 'b.svg', 'pr.md', 'summary.md'];

  for (const { launcher, args, shown } of commands) {
    const secret = randomUUID();
    const executable = file(launcher, `#!/bin/sh\nexec "${process.execPath}" "${fixture}" '${pages}'\n`);
    chmodSync(executable, 0o755);
    const command = `${executable} ${args.replaceAll('SECRET', secret)}`;
    const result = await run(
      ['--cmd', command, '--json', '--baseline', baseline, '--html', out('r.html'), '--sarif', out('r.sarif'),
        '--badge', out('b.svg'), '--pr-comment', out('pr.md')],
      { GITHUB_STEP_SUMMARY: out('summary.md') }
    );
    assert.equal(result.status, 0, `${args}: ${result.stderr}`);
    for (const text of [result.stdout, result.stderr, ...reports.map((name) => readFileSync(out(name), 'utf8'))]) {
      assert.ok(!text.includes(secret), `${args}: ${text.slice(0, 400)}`);
    }
    const expected = shown ?? command;
    assert.equal(JSON.parse(result.stdout).benchmark[0].serverName, expected, args);
    const sarif = JSON.parse(readFileSync(out('r.sarif'), 'utf8')).runs[0].results[0].locations[0];
    assert.equal(sarif.physicalLocation.artifactLocation.uri, expected, args);
    rmSync(out('summary.md'));
  }
});

test('secrets in --cmd arguments are removed from errors and server stderr', async (t) => {
  const { file, run } = workspace(t);
  // Echoes its arguments the way a failing server does, on stderr and in a JSON-RPC error.
  const server = file('echo.mjs', `
    import { createInterface } from 'node:readline';
    const echoed = process.argv.slice(2).join(' ');
    process.stderr.write('started with ' + echoed + '\\n');
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id } = JSON.parse(line);
      console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'rejected ' + echoed } }));
    });
  `);
  const base = `"${process.execPath}" "${server}"`;

  for (const { args } of commands.filter(({ masked }) => masked)) {
    const secret = randomUUID();
    const { status, stderr } = await run(['--cmd', `${base} ${args.replaceAll('SECRET', secret)}`]);
    assert.equal(status, 1, args);
    assert.match(stderr, /started with[^\n]*\*\*\*/, args);
    assert.match(stderr, /Error: [^\n]*rejected[^\n]*\*\*\*/, args);
    assert.ok(!stderr.includes(secret), `${args}: ${stderr}`);
  }

  // A leading assignment makes the command unrunnable, and the error quotes it.
  const secret = randomUUID();
  for (const command of [`API_KEY=${secret} node x.js`, `DATABASE=postgres://u:${secret}@h/db node x.js`]) {
    const { status, stdout, stderr } = await run(['--cmd', command]);
    assert.equal(status, 1);
    assert.ok(!`${stdout}${stderr}`.includes(secret), stderr);
  }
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
  assert.match(stderr, /^\[a\] line 0 y/m);
  assert.match(stderr, /^\[a\] line 4999 y/m);
  assert.match(stderr, /^\[a\] last words$/m);
  assert.match(stderr, /lines omitted/);
  assert.ok(stderr.length < 60_000, String(stderr.length));
  assert.ok(stderr.split('\n').every((line) => line.length <= 2001 + '[a] '.length));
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
  assert.match(stderr, /^\[a\] parent gone$/m);
  assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started}ms`);
});

test('ordinary env values stay readable in errors and stderr, and the rest is masked', async (t) => {
  const { file, run } = workspace(t);
  const [password, opaque, key] = [randomUUID(), randomUUID(), `/srv/${randomUUID()}`];
  const ordinary = {
    NODE_ENV: 'production',
    APP_MODE: 'development',
    LOG_LEVEL: 'verbose',
    DB_HOST: 'localhost',
    API_HOST: 'db.internal.example.com:5432',
    BIND: '127.0.0.1',
    DATA_DIR: '/srv/app-data/store',
    WIN_DIR: 'C:\\app\\data',
  };
  const database = Object.assign(new URL('postgres://db.example.com:5432/app'), { username: 'service', password }).href;
  const dotted = 'correct.horse.battery'; // shaped like a host name, but named like a password
  const env = { ...ordinary, DATABASE_URL: database, SESSION_ID: opaque, API_KEY: key, DB_PASS: dotted };
  const script = `
    const echoed = ${JSON.stringify(Object.keys(env))}.map((name) => process.env[name]).join(' ');
    process.stderr.write(echoed + '\\n');
    import { createInterface } from 'node:readline';
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id } = JSON.parse(line);
      console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: echoed } }));
    });
  `;
  const config = file('c.json', { mcpServers: { a: { ...noisyServer(file, script), env } } });
  const { stderr } = await run(['-c', config]);
  const [relayed, warning] = [/^\[a\] .*$/m, /Could not load server .*$/m].map((pattern) => stderr.match(pattern)?.[0]);
  for (const line of [relayed, warning]) {
    for (const value of Object.values(ordinary)) assert.ok(line.includes(value), `${value}: ${line}`);
    assert.ok(line.includes('@db.example.com:5432/app'), line);
    for (const secret of [password, opaque, key, dotted]) assert.ok(!line.includes(secret), line);
  }
});

test('a URL under a neutral env name keeps only its scheme, host and port', async (t) => {
  const { file, run } = workspace(t);
  const [team, token] = [randomUUID(), randomUUID()];
  const url = new URL(`https://hooks.example.com:8443/services/${team}/${token}`);
  // Starts like a path, but has the signs of base64.
  const env = { NOTIFY_URL: url.href, SEED: `/${randomUUID()}+${randomUUID()}==` };
  const script = `
    const url = new URL(process.env.NOTIFY_URL);
    const echoed = [url.href, 'path ' + url.pathname, 'id ' + url.pathname.split('/').pop(), process.env.SEED].join(' ');
    process.stderr.write(echoed + '\\n');
    import { createInterface } from 'node:readline';
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id } = JSON.parse(line);
      console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: echoed } }));
    });
  `;
  const config = file('c.json', { mcpServers: { a: { ...noisyServer(file, script), env } } });
  const { stderr } = await run(['-c', config]);
  for (const pattern of [/^\[a\] .*$/m, /Could not load server .*$/m]) {
    const line = stderr.match(pattern)?.[0];
    assert.ok(line.includes('https://hooks.example.com:8443*** path *** id *** ***'), line);
  }
  for (const secret of [team, token, env.SEED]) assert.ok(!stderr.includes(secret), stderr);
});

test('an env value is masked whole when in doubt, and a plain path is not', () => {
  const rows = [
    // [name, value, masked]
    ['ENDPOINT', 'http://[bad/c2VjcmV0dmFsdWU', true],
    ['SEED', '/c2VjcmV0dmFsdWU', true],
    ['SEED', '/c2VjcmV0dmFsdWU/', true],
    ['SEED', '//c2VjcmV0/dmFsdWU', true],
    ['SEED', '/c2VjcmV0/dmFs@dWU', true],
    ['SEED', '/c2VjcmV0/dmFsdWU=', true],
    ['SEED', '/c2VjcmV0/dmF+sdWU', true],
    ['SEED', '/c2VjcmV0/dmF?sdWU', true],
    ['DIR', '/srv/app-data/store', false],
    ['DIR', '/server.js', false],
    ['DIR', './server.js', false],
    ['DIR', '../certs/dev', false],
    ['DIR', '~/.config/app', false],
    ['DIR', 'C:\\app\\data', false],
    ['SLACK_WEBHOOK', 'localhost', true],
    ['SENTRY_DSN', 'localhost', true],
  ];
  for (const [name, value, masked] of rows) {
    assert.deepEqual(envSecrets({ [name]: value }).slice(0, 1), masked ? [value] : [], `${name}=${value}`);
  }
});

test('the password or path token of a URL value is masked when echoed on its own', () => {
  const secret = randomUUID();
  // Joined here so that no line reads as a credential.
  const withPassword = (start, rest) => [start, `${secret}@${rest}`].join(':');
  const hook = `https://hooks.example.com/services/T0/${secret}`;
  const rows = [
    envSecrets({ DB_DSN: withPassword('postgres://user', 'db.example.com/app') }),
    envSecrets({ SLACK_WEBHOOK: hook }),
    // Several hosts, which `URL` rejects.
    envSecrets({ MONGO: withPassword('mongodb://user', 'h1:27017,h2:27017/app') }),
    commandSecrets(['server', '--webhook', hook]),
    commandSecrets(['server', `SLACK_WEBHOOK=${hook}`]),
  ];
  for (const [row, secrets] of rows.entries()) assert.ok(secrets.includes(secret), `row ${row}: ${secrets}`);
});

test('a secret echoed as a tool name is masked in definition and duplicate-name errors', async (t) => {
  const { file, run } = workspace(t);
  // Longer than the 64 characters a name was once cut to.
  const secret = `${randomUUID()}-${randomUUID()}-${randomUUID()}`;
  const script = `
    import { createInterface } from 'node:readline';
    const name = process.env.API_KEY ?? process.argv.at(-1);
    const bad = { name, description: 5 };
    const fine = { name, inputSchema: { type: 'object' } };
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params } = JSON.parse(line);
      const send = (result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
      if (method === 'initialize') send({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'e', version: '1' } });
      if (method === 'tools/list') send({ tools: process.argv[2] === 'bad' ? [bad] : [fine, fine] });
    });
  `;
  const server = noisyServer(file, script);
  const baseline = file('empty.json', []);
  const config = (mode) =>
    file(`${mode}.json`, { mcpServers: { a: { ...server, args: [...server.args, mode], env: { API_KEY: secret } } } });
  const command = (mode) => `"${process.execPath}" "${server.args[0]}" ${mode} --api-key ${secret}`;
  const { host } = await listen(t);
  const header = ['-H', `Authorization: Bearer ${secret}`];

  const cases = [
    [['-c', config('bad')], /description must be a string/],
    [['-c', config('twice'), '--baseline', baseline], /Duplicate tool name/],
    [['--cmd', command('bad')], /description must be a string/],
    [['--cmd', command('twice'), '--baseline', baseline], /Duplicate tool name/],
    [['--url', `http://${host}/twice`, ...header, '--baseline', baseline], /Duplicate tool name/],
  ];
  for (const [args, message] of cases) {
    const { status, stdout, stderr } = await run(args);
    assert.equal(status, 1, args.join(' '));
    assert.match(stderr, message);
    assert.match(stderr, /\*\*\*/, args.join(' '));
    assert.ok(!`${stdout}${stderr}`.includes(secret.slice(0, 36)), stderr);
  }
});

test('a multi-line option error stays on separate lines', async (t) => {
  const { run } = workspace(t);
  const { status, stderr } = await run(['--fail-under', '-1']);
  assert.equal(status, 1);
  assert.match(stderr, /^Error: .*ambiguous\.\nDid you forget/);
  assert.ok(!stderr.includes('\\n'), stderr);
});

test('a server cannot write a line that looks like one of ours', async (t) => {
  const { file, run } = workspace(t);
  const server = noisyServer(file, writeThenExit('Error: forged\nCI Gate Failed: forged\n::error::forged\n'));
  const fromConfig = await run(['-c', file('c.json', { mcpServers: { [`my\nserver`]: server } })]);
  const fromCommand = await run(['--cmd', `"${process.execPath}" "${server.args[0]}"`]);
  for (const [{ stderr }, prefix] of [[fromConfig, '[my\\nserver] '], [fromCommand, '[']]) {
    const forged = stderr.split('\n').filter((line) => line.includes('forged'));
    assert.equal(forged.length, 3, stderr);
    for (const line of forged) assert.ok(line.startsWith(prefix), line);
  }
});

test('every finding code has its own SARIF help', () => {
  const rules = new URL('../dist/rules/', import.meta.url);
  const codes = readdirSync(rules)
    .filter((name) => name.endsWith('.js'))
    .flatMap((name) => [...readFileSync(new URL(name, rules), 'utf8').matchAll(/code: '([^']+)'/g)].map(([, code]) => code))
    .concat(PROMPT_INJECTION_PATTERNS.map(({ code }) => code));
  const diagnostics = codes.map((code) => ({ code, severity: 'warning', path: '/', message: 'm', suggestion: 'own text' }));
  const sarif = JSON.parse(generateSarifReport([{ serverName: 's', tools: [{ toolName: 't', diagnostics }] }]));
  for (const { id, help } of sarif.runs[0].tool.driver.rules) {
    assert.doesNotMatch(help.text, /own text|See the suggestion in each result/, id);
  }
});

test('masking takes linear time on long input', () => {
  const started = performance.now();
  redactUrl('.'.repeat(100_000));
  commandSecrets(['a'.repeat(100_000)]);
  assert.ok(performance.now() - started < 1000);
});
