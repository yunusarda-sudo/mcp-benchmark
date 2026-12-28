import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  getAllRules,
  getRuleById,
  getRulesByCategory,
  loadRegistry,
  benchmarkRegistry,
  registerServer,
  generateLeaderboardMarkdown,
  findLocalMcpConfigs,
  formatDiscoveryReport,
  parseJsonc,
} from '../dist/index.js';

test('Rule engine exports all rules and filters by category and id', () => {
  const allRules = getAllRules();
  assert.ok(allRules.length >= 10, 'Expected at least 10 pluggable rules');

  const emptyName = getRuleById('tool.empty-name');
  assert.ok(emptyName);
  assert.equal(emptyName.category, 'naming');
  assert.equal(emptyName.defaultSeverity, 'critical');

  const schemaRules = getRulesByCategory('schema');
  assert.ok(schemaRules.length >= 4);

  const securityRules = getRulesByCategory('security');
  assert.ok(securityRules.length >= 1);
});

const SAMPLE_REGISTRY = path.join(process.cwd(), 'fixtures', 'registry-sample');

test('loadRegistry keeps entries with source provenance and skips unsourced ones', () => {
  const { servers, metadata } = loadRegistry(SAMPLE_REGISTRY);

  assert.deepEqual(Object.keys(servers).sort(), ['Notes Manual MCP', 'io.example/weather']);
  assert.equal(metadata['io.example/weather'].source.type, 'registry');
  assert.equal(metadata['Notes Manual MCP'].source.type, 'manual');
});

test('benchmarkRegistry ranks every loaded entry in descending TQI order', () => {
  const results = benchmarkRegistry(SAMPLE_REGISTRY);

  assert.equal(results.length, 2);
  assert.ok(results[0].overallTQI >= results[1].overallTQI);
});

test('generateLeaderboardMarkdown escapes untrusted names and marks manual entries', () => {
  const results = benchmarkRegistry(SAMPLE_REGISTRY);
  const { metadata } = loadRegistry(SAMPLE_REGISTRY);
  const hostile = { ...metadata['io.example/weather'], title: 'Evil <img src=x onerror=alert(1)> | [link](javascript:x)' };

  const md = generateLeaderboardMarkdown(results, { ...metadata, 'io.example/weather': hostile });

  assert.ok(!md.includes('<img'), 'raw HTML must be escaped');
  assert.ok(md.includes('&lt;img'));
  assert.ok(md.includes('\\|'), 'pipes must be escaped so the table row stays intact');
  assert.ok(md.includes('\\[link\\]'), 'link syntax must be escaped');
  assert.match(md, /Notes Manual MCP.*manual entry/);
});

test('registerServer creates new server entry in target registry', () => {
  const tempDir = path.join(process.cwd(), 'fixtures', 'temp-registry');
  fs.mkdirSync(tempDir, { recursive: true });

  try {
    const filePath = registerServer(
      {
        name: 'Acme Custom MCP',
        category: 'Developer Tools & VCS',
        description: 'Custom tools for testing registry',
        repository: 'https://github.com/acme/mcp',
        maintainer: '@acme-team',
        tools: [
          {
            name: 'custom_ping',
            description: 'Ping the remote Acme API server.',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
      tempDir
    );

    assert.ok(fs.existsSync(filePath));
    const content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(content.name, 'Acme Custom MCP');
    assert.equal(content.category, 'Developer Tools & VCS');
    assert.equal(content.tools.length, 1);
    assert.equal(content.source.type, 'manual');
    assert.ok(!Number.isNaN(Date.parse(content.source.submittedAt)));
    assert.equal(path.basename(filePath), 'manual-acme-custom-mcp.json');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

function mockMcpClientConfigs(t) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-discover-'));
  const home = path.join(tempDir, 'home');
  const project = path.join(tempDir, 'project');
  const appData = path.join(home, 'AppData', 'Roaming');
  const expected = [
    [path.join(project, 'mcp.json'), 'existing-project'],
    [path.join(project, '.mcp.json'), 'claude-project'],
    [path.join(home, '.claude.json'), 'claude-user'],
    [path.join(home, '.codeium', 'windsurf', 'mcp_config.json'), 'windsurf-user'],
  ];
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: appData };

  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  for (const [file, name] of expected) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { [name]: { command: 'stand-in' } } }));
  }

  return { home, project, appData, expected, env };
}

test('Wizard discovers local MCP configs and formats report', (t) => {
  const { home, project, appData, expected } = mockMcpClientConfigs(t);
  t.mock.method(os, 'homedir', () => home);
  const previousAppData = process.env.APPDATA;
  process.env.APPDATA = appData;
  t.after(() => {
    if (previousAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = previousAppData;
  });

  const configs = findLocalMcpConfigs(project);
  assert.equal(configs.length, expected.length);
  for (const [file, name] of expected) {
    const config = configs.find(c => c.path === file);
    assert.ok(config, `missing ${file}`);
    assert.equal(config.serversCount, 1);
    assert.deepEqual(config.serverNames, [name]);
  }

  const report = formatDiscoveryReport(configs);
  for (const [file, name] of expected) {
    assert.ok(report.includes(file));
    assert.ok(report.includes(name));
  }
});

test('CLI supports --rules and --discover', (t) => {
  const cliPath = path.resolve('dist/cli.js');
  const { project, env, expected } = mockMcpClientConfigs(t);

  const rulesOutput = execFileSync(process.execPath, [cliPath, '--rules'], { encoding: 'utf8', cwd: project, env });
  assert.ok(rulesOutput.includes('Model Context Protocol (MCP) Benchmark & Linter Rules'));
  assert.ok(rulesOutput.includes('tool.empty-name'));
  assert.ok(rulesOutput.includes('security.prompt-hygiene'));

  const discoverOutput = execFileSync(process.execPath, [cliPath, '--discover'], { encoding: 'utf8', cwd: project, env });
  for (const [file, name] of expected) {
    assert.ok(discoverOutput.includes(file));
    assert.ok(discoverOutput.includes(name));
  }
  const helpOutput = execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8', cwd: project, env });
  assert.match(helpOutput, /--discover.*Claude Code.*Windsurf/);
});

test('parseJsonc allows comments and trailing commas without touching strings', () => {
  const parsed = parseJsonc(`{
    // team servers
    /* block
       comment */
    "servers": {
      "x": {
        "homepage": "https://example.com/a//b",
        "note": "keep, } and /* this */ and \\"quoted\\"",
        "args": ["one", "two",],
      },
    },
  }`);
  assert.equal(parsed.servers.x.homepage, 'https://example.com/a//b');
  assert.equal(parsed.servers.x.note, 'keep, } and /* this */ and "quoted"');
  assert.deepEqual(parsed.servers.x.args, ['one', 'two']);
  assert.throws(() => parseJsonc('{ not json'));
});

test('JSONC configs are discovered and loaded, and unparseable ones warn with their path', (t) => {
  const tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-jsonc-')));
  const home = path.join(tempDir, 'home');
  const project = path.join(tempDir, 'project');
  const vscodeConfig = path.join(project, '.vscode', 'mcp.json');
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming') };
  delete env.GITHUB_STEP_SUMMARY;
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  fs.mkdirSync(path.dirname(vscodeConfig), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  // No command/url: --config reports the entry without starting any server.
  fs.writeFileSync(vscodeConfig, `{
    // team servers
    "servers": { "x": { "homepage": "https://example.com", }, },
  }`);

  t.mock.method(os, 'homedir', () => home);
  const configs = findLocalMcpConfigs(project);
  assert.equal(configs.length, 1);
  assert.deepEqual(configs[0].serverNames, ['x']);
  assert.equal(configs[0].config.servers.x.homepage, 'https://example.com');

  const cliPath = path.resolve('dist/cli.js');
  const loaded = spawnSync(process.execPath, [cliPath, '-c', vscodeConfig], { encoding: 'utf8', cwd: project, env });
  assert.match(loaded.stderr, /Server entry must specify either "command" or "url"/);
  assert.doesNotMatch(loaded.stderr, /Failed to read configuration file/);

  fs.writeFileSync(vscodeConfig, '{ not json');
  const discovered = spawnSync(process.execPath, [cliPath, '--discover'], { encoding: 'utf8', cwd: project, env });
  assert.equal(discovered.status, 0, discovered.stderr);
  assert.match(discovered.stdout, /No active MCP client configuration files found/);
  assert.ok(discovered.stderr.includes(`Warning: could not parse MCP config at ${vscodeConfig}`), discovered.stderr);
});

test('a broken config is reported without quoting its content', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-broken-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const config = path.join(project, '.mcp.json');
  const env = { ...process.env, HOME: project, USERPROFILE: project, APPDATA: project };
  const cliPath = path.resolve('dist/cli.js');
  for (const value of ['PRIVATEvalue', '"PRIVATEvalue" "x"', '"PRIVATEvalue']) {
    fs.writeFileSync(config, `{"mcpServers":{"a":{"env":{"K": ${value}}}}}`);
    for (const args of [['--discover'], ['-c', config]]) {
      const { stderr } = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', cwd: project, env });
      assert.match(stderr, /\.mcp\.json: \S/);
      assert.doesNotMatch(stderr, /PRIV/);
    }
  }
});
