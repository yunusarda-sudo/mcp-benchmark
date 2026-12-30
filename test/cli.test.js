import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { fetchToolsFromStdioServer } from '../dist/index.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const sample = fileURLToPath(new URL('../examples/sample-mcp-tools.json', import.meta.url));
const fixture = fileURLToPath(new URL('../fixtures/paginated-mcp-server.mjs', import.meta.url));
const sampleTools = JSON.parse(readFileSync(sample, 'utf8')).tools;
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function run(args, options) {
  const env = { ...process.env };
  delete env.GITHUB_STEP_SUMMARY;
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    env,
    ...options,
  });
  assert.ifError(result.error);
  return result;
}

function workspace(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-benchmark-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('--version and -v print only the package version', () => {
  for (const option of ['--version', '-v']) {
    const result = run([option, '--file', 'missing.json', '--unknown']);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${version}\n`);
    assert.equal(result.stderr, '');
  }
});

for (const [format, wrap] of [
  ['bare array', tools => tools],
  ['tools object', tools => ({ tools, version: 3, metadata: { source: 'local' } })],
  ['JSON-RPC response', tools => ({
    jsonrpc: '2.0', id: 7, trace: 'abc', result: { tools, _meta: { count: 1 }, nextCursor: null },
  })],
]) {
  test(`--fix --write preserves a ${format}`, (t) => {
    const file = path.join(workspace(t), 'tools.json');
    const tool = { name: 'ping', description: 'Check server availability.' };
    writeFileSync(file, JSON.stringify(wrap([tool])));

    const result = run(['-f', file, '--fix', '--write']);
    assert.equal(result.status, 0, result.stderr);
    const fixed = { ...tool, inputSchema: { type: 'object', properties: {} } };
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), wrap([fixed]));
  });
}

test('--fix --write preserves metadata at an explicit path and leaves the input untouched', (t) => {
  const dir = workspace(t);
  const file = path.join(dir, 'tools.json');
  const output = path.join(dir, 'fixed.json');
  const original = JSON.stringify({ tools: [{ name: 'ping' }], version: 1 });
  writeFileSync(file, original);

  const result = run(['-f', file, '--fix', '--write', output]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    tools: [{ name: 'ping', inputSchema: { type: 'object', properties: {} } }], version: 1,
  });
});

test('--fix --write leaves malformed and incomplete exports untouched', (t) => {
  const file = path.join(workspace(t), 'tools.json');
  for (const input of ['{', '{"tools":[null]}', '{"jsonrpc":"2.0","result":{"tools":[],"nextCursor":"more"}}']) {
    writeFileSync(file, input);
    const result = run(['-f', file, '--fix', '--write']);
    assert.equal(result.status, 1);
    assert.equal(readFileSync(file, 'utf8'), input);
  }
});

test('reports the same tool scores from a bare array, tools object, and JSON-RPC result', (t) => {
  const dir = workspace(t);
  const exports = [sampleTools, { tools: sampleTools }, { jsonrpc: '2.0', id: 1, result: { tools: sampleTools } }];
  const file = path.join(dir, 'tools.json');
  const reports = exports.map(input => {
    writeFileSync(file, JSON.stringify(input));
    const result = run(['-f', file, '--json']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout)[0].toolsAnalyzed, sampleTools.length);
    return result.stdout;
  });
  assert.deepEqual(reports, [reports[0], reports[0], reports[0]]);
});

test('--json --cost keeps stdout as parseable JSON and writes costs to stderr', () => {
  const result = run(['-f', sample, '--json', '--cost']);

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report[0].toolsAnalyzed, sampleTools.length);
  assert.match(result.stderr, /Context Window Token Economics/);
});

test('invalid options fail without scoring bundled fixtures', () => {
  for (const args of [
    ['--file'], ['--fiel', sample], ['--fail-under', 'abc'], ['--fail-under', '3.5'],
    ['--fail-under', '101'], ['--fail-under', '10points'], ['--file', sample, '--cmd', 'echo'],
  ]) {
    const result = run(args);
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Error:/);
  }
});

test('invalid and incomplete exports fail with a useful diagnostic', (t) => {
  const file = path.join(workspace(t), 'tools.json');
  for (const [input, message] of [
    [{ unrelated: [] }, /Expected a tool array/],
    [{ tools: [null] }, /Tool 1 must have a non-empty name/],
    [{ tools: [{ name: 'ping', description: 42 }] }, /description must be a string/],
    [{ tools: [{ name: 'ping', inputSchema: { required: [1] } }] }, /required must be an array of strings/],
    [{ jsonrpc: '2.0', id: 1, error: { code: -32601 } }, /successful tools\/list/],
    [{ jsonrpc: '2.0', id: 1, result: { tools: sampleTools, nextCursor: 'page-2' } }, /only one page/],
  ]) {
    writeFileSync(file, JSON.stringify(input));
    const result = run(['--file', file, '--json']);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
});

test('threshold is inclusive, and an exceeded threshold retains machine-readable output', () => {
  const report = run(['--file', sample, '--json']);
  assert.equal(report.status, 0, report.stderr);
  const [{ overallTQI }] = JSON.parse(report.stdout);
  assert.equal(run(['--file', sample, '--fail-under', String(overallTQI), '--json']).status, 0);
  const below = run(['--file', sample, '--fail-under', String(overallTQI + 1), '--json']);
  assert.equal(below.status, 1);
  assert.equal(below.stdout, report.stdout);
  assert.match(below.stderr, /below required threshold/);
});

test('live stdio scores all list pages and rejects a repeated cursor', async () => {
  const command = `"${process.execPath}" "${fixture}"`;
  const complete = run(['--cmd', command, '--json']);
  assert.equal(complete.status, 0, complete.stderr);
  const [report] = JSON.parse(complete.stdout);
  assert.deepEqual(report.tools.map(tool => tool.toolName), ['first_page', 'second_page']);

  const tools = await fetchToolsFromStdioServer(process.execPath, [fixture]);
  assert.equal(tools[0].outputSchema.properties.count.type, 'integer');

  const repeated = run(['--cmd', `${command} --repeat-cursor`, '--json']);
  assert.equal(repeated.status, 1);
  assert.match(repeated.stderr, /repeated tools\/list cursor/);
});

test('optional HTML path defaults to a standalone report in the working directory', (t) => {
  const cwd = workspace(t);
  const result = run(['--file', sample, '--html', '--json'], { cwd });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout)[0].toolsAnalyzed, sampleTools.length);
  assert.match(readFileSync(path.join(cwd, 'mcp-benchmark-report.html'), 'utf8'), /^<!DOCTYPE html>/);
});

test('baseline gate fails for new critical findings and ignores existing ones', (t) => {
  const dir = workspace(t);
  const base = path.join(dir, 'base.json');
  const candidate = path.join(dir, 'candidate.json');
  const existing = { name: 'existing', description: '', inputSchema: { type: 'object' } };
  writeFileSync(base, JSON.stringify([existing]));
  writeFileSync(candidate, JSON.stringify([existing]));
  const args = ['--baseline', base, '--file', candidate, '--fail-on', 'critical', '--json'];
  const unchanged = run(args);
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.equal(JSON.parse(unchanged.stdout).comparison.newDiagnostics.length, 0);
  assert.equal(run(['--file', candidate, '--fail-on', 'critical']).status, 1);

  writeFileSync(candidate, JSON.stringify([existing, { ...existing, name: 'new_tool' }]));
  const regressed = run(args);
  assert.equal(regressed.status, 1);
  assert.match(regressed.stderr, /1 new finding/);
  const { comparison, benchmark } = JSON.parse(regressed.stdout);
  assert.equal(benchmark[0].toolsAnalyzed, 2);
  assert.deepEqual(comparison.addedTools, ['new_tool']);
  assert.deepEqual(comparison.newDiagnostics.map(({ code, severity, path, toolName }) => ({ code, severity, path, toolName })), [
    { code: 'description.empty', severity: 'critical', path: '/description', toolName: 'new_tool' },
  ]);
});

test('baseline gate reports tool removal and new required inputs in HTML and JSON', (t) => {
  const dir = workspace(t);
  const base = path.join(dir, 'base.json');
  const candidate = path.join(dir, 'candidate.json');
  const html = path.join(dir, 'report.html');
  const book = {
    name: 'create_booking',
    description: 'Create a booking for the selected service.',
    inputSchema: { type: 'object', properties: { staffId: { type: 'string' } } },
  };
  writeFileSync(base, JSON.stringify([book, { ...book, name: 'get_customer' }]));
  writeFileSync(candidate, JSON.stringify([{ ...book, inputSchema: { ...book.inputSchema, required: ['staffId'] } }]));
  const result = run(['--baseline', base, '--file', candidate, '--fail-on', 'breaking', '--html', html, '--json']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /2 breaking catalog change/);
  const { comparison } = JSON.parse(result.stdout);
  assert.deepEqual(comparison.breakingChanges, [
    { kind: 'required-input-added', toolName: 'create_booking', property: 'staffId' },
    { kind: 'tool-removed', toolName: 'get_customer' },
  ]);
  assert.deepEqual(comparison.changedTools, [{ toolName: 'create_booking', fields: ['inputSchema'] }]);
  assert.match(readFileSync(html, 'utf8'), /create_booking now requires staffId/);
});

const broken = { command: process.execPath, args: ['does-not-exist.mjs'] };
const working = { command: process.execPath, args: [fixture] };

function writeConfig(dir, mcpServers) {
  const file = path.join(dir, 'mcp.json');
  writeFileSync(file, JSON.stringify({ mcpServers }));
  return file;
}

test('--config fails and writes no result files when no server is benchmarked', (t) => {
  const dir = workspace(t);
  const outputs = ['report.html', 'report.sarif', 'badge.svg', 'comment.md', 'summary.md'].map(name => path.join(dir, name));
  const [html, sarif, badge, comment, summary] = outputs;
  for (const [servers, reason] of [[{ broken }, /all 1 server\(s\) failed to load: "broken"/], [{}, /config lists no servers/]]) {
    const result = run([
      '-c', writeConfig(dir, servers), '--baseline', sample, '--html', html, '--sarif', sarif,
      '--badge', badge, '--pr-comment', comment, '--cost',
    ], { env: { ...process.env, GITHUB_STEP_SUMMARY: summary } });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Error: No server was benchmarked/);
    assert.match(result.stderr, reason);
    assert.equal(result.stdout, '');
    assert.deepEqual(outputs.filter(file => existsSync(file)), []);
  }
});

test('--config --json prints an empty list when no server is benchmarked', (t) => {
  const dir = workspace(t);
  for (const servers of [{ broken }, {}]) {
    const result = run(['-c', writeConfig(dir, servers), '--json']);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), []);
  }
});

test('a gate fails when any configured server could not be loaded', (t) => {
  const dir = workspace(t);
  const config = writeConfig(dir, { working, broken });

  for (const gate of [['--fail-under', '0'], ['--fail-on', 'critical']]) {
    const result = run(['-c', config, '--json', ...gate]);
    assert.equal(result.status, 1, `${gate}: ${result.stderr}`);
    assert.match(result.stderr, /CI Gate Failed: 1 server\(s\) could not be loaded and were not checked: "broken"/);
    assert.equal(JSON.parse(result.stdout)[0].serverName, 'working');
  }

  const ungated = run(['-c', config, '--json']);
  assert.equal(ungated.status, 0, ungated.stderr);
  assert.match(ungated.stderr, /Could not load server "broken"/);
  assert.equal(JSON.parse(ungated.stdout).length, 1);
});

test('a malformed server entry does not stop the other servers', (t) => {
  const dir = workspace(t);
  const malformed = [
    { url: 'http://127.0.0.1:9/mcp', headers: null }, { ...working, args: 5 }, { url: 5 }, { url: {} },
  ];
  for (const bad of malformed) {
    const result = run(['-c', writeConfig(dir, { bad, working }), '--json']);
    assert.equal(result.status, 0, `${JSON.stringify(bad)}: ${result.stderr}`);
    assert.match(result.stderr, /Could not load server "bad"/);
    assert.deepEqual(JSON.parse(result.stdout).map(report => report.serverName), ['working']);
  }

  const nullEnv = run(['-c', writeConfig(dir, { working: { ...working, env: null } }), '--json']);
  assert.equal(nullEnv.status, 0, nullEnv.stderr);
  assert.equal(JSON.parse(nullEnv.stdout).length, 1);
});

test('URL errors are redacted on Node versions without URL.canParse', (t) => {
  const dir = workspace(t);
  const preload = path.join(dir, 'old-node.cjs');
  writeFileSync(preload, 'delete URL.canParse;');
  const result = run(['--url', 'http://127.0.0.1:9/mcp?key=PRIVATEvalue'], {
    env: { ...process.env, NODE_OPTIONS: `--require ${preload}` },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /127\.0\.0\.1:9\/mcp|fetch failed/);
  assert.doesNotMatch(result.stderr, /canParse|PRIVATE/);
});

test('a tool definition nested too deeply to serialize is named in a one-line error', (t) => {
  const file = path.join(workspace(t), 'tools.json');
  const depth = 100_000;
  writeFileSync(file, `[{"name":"deep","inputSchema":${'{"not":'.repeat(depth)}{}${'}'.repeat(depth)}}]`);
  const result = run(['-f', file]);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, 'Error: Tool 1 ("deep") is too deeply nested to analyze.\n');
});

const rawFixture = fileURLToPath(new URL('../fixtures/raw-mcp-server.mjs', import.meta.url));
const emptyPages = JSON.stringify([{ tools: [] }]);

test('--baseline rejects a config with several servers before contacting any of them', (t) => {
  const dir = workspace(t);
  const marker = path.join(dir, 'started');
  const spy = { command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`] };
  const result = run(['-c', writeConfig(dir, { first: spy, second: spy }), '--baseline', sample, '--fail-on', 'critical']);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Error: --baseline compares one catalog, but the config lists 2 servers. Use a config with one server.\n');
  assert.equal(existsSync(marker), false);

  const single = run(['-c', writeConfig(dir, { working }), '--baseline', sample, '--json']);
  assert.equal(single.status, 0, single.stderr);
  assert.ok(JSON.parse(single.stdout).comparison.removedTools.length > 0);
});

test('a gate fails on a source with no tools, which otherwise only warns', (t) => {
  const dir = workspace(t);
  const file = path.join(dir, 'empty.json');
  writeFileSync(file, '[]');
  const empty = { command: process.execPath, args: [rawFixture, emptyPages] };
  const sources = [
    [['-f', file], 'empty'],
    [['--cmd', `"${process.execPath}" "${rawFixture}" '${emptyPages}'`], 'raw-mcp-server'],
    [['-c', writeConfig(dir, { working, hollow: empty })], '"hollow"'],
  ];

  for (const [source, name] of sources) {
    for (const gate of [['--fail-under', '0'], ['--fail-on', 'critical']]) {
      const result = run([...source, '--json', ...gate]);
      assert.equal(result.status, 1, `${source} ${gate}: ${result.stderr}`);
      assert.match(result.stderr, /CI Gate Failed: 1 server\(s\) returned no tools/);
      assert.ok(result.stderr.includes(name), result.stderr);
      assert.ok(JSON.parse(result.stdout).some(server => server.toolsAnalyzed === 0));
    }
    const ungated = run([...source, '--json']);
    assert.equal(ungated.status, 0, ungated.stderr);
    assert.match(ungated.stderr, /returned no tools/);
    assert.doesNotMatch(ungated.stderr, /CI Gate Failed/);
    assert.ok(JSON.parse(ungated.stdout).some(server => server.toolsAnalyzed === 0));
  }
});

test('errors name the tool, escaped and capped', (t) => {
  const file = path.join(workspace(t), 'tools.json');
  const name = `evil\n\u001b[2J\u007f\u009b\u202e\u2028${'x'.repeat(5000)}`;
  writeFileSync(file, JSON.stringify([{ name, description: 5 }]));
  const result = run(['-f', file]);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.startsWith('Error: Tool 1 ("evil\\n\\u001b[2J\\u007f\\u009b\\u202e\\u2028xxx'), result.stderr);
  assert.ok(result.stderr.endsWith('x…\n'), result.stderr);
  assert.doesNotMatch(result.stderr.trimEnd(), /[\p{C}\p{Zl}\p{Zp}]/u);
  assert.ok(result.stderr.length < 1100);
});

test('--config exits non-zero when no server could be benchmarked', (t) => {
  const dir = workspace(t);
  const config = path.join(dir, 'bad.json');
  const badge = path.join(dir, 'b.svg');
  writeFileSync(config, JSON.stringify({
    mcpServers: { broken: { command: process.execPath, args: ['does-not-exist.mjs'] } },
  }));

  const result = run(['-c', config, '--fail-under', '80', '--fail-on', 'critical', '--badge', badge], { cwd: dir });
  assert.notEqual(result.status, 0, result.stderr);
  assert.match(result.stderr, /Could not load server "broken"/);
  assert.match(result.stderr, /No server was benchmarked/);
  assert.equal(existsSync(badge), false);

  writeFileSync(config, JSON.stringify({ mcpServers: {} }));
  const empty = run(['-c', config], { cwd: dir });
  assert.notEqual(empty.status, 0, empty.stderr);
  assert.match(empty.stderr, /No server was benchmarked/);
});

test('--config still benchmarks the servers that load when another fails', (t) => {
  const dir = workspace(t);
  const config = path.join(dir, 'mixed.json');
  writeFileSync(config, JSON.stringify({
    mcpServers: {
      broken: { command: process.execPath, args: ['does-not-exist.mjs'] },
      fixture: { command: process.execPath, args: [fixture] },
    },
  }));

  const result = run(['-c', config, '--json'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Could not load server "broken"/);
  assert.deepEqual(JSON.parse(result.stdout).map(report => report.serverName), ['fixture']);
});
