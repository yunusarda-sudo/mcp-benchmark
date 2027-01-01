#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { benchmarkServerTools } from './analyzer.js';
import { gradeFromScore } from './scoring.js';
import { explainGrade } from './scoringV2.js';
import { compareToolCatalogs } from './compare.js';
import { generateHtmlReport } from './htmlReport.js';
import { fixToolCatalog } from './fixer.js';
import { generateSarifReport } from './sarif.js';
import { loadToolsFromConfig, readConfigServers, redactEntryError } from './configLoader.js';
import { generateSvgBadge } from './badge.js';
import { assertToolDefinition, isRecord } from './toolDefinition.js';
import { commandSecrets, displayCommand, errorText, escapeText, headerSecrets, inertJson, redactError, redactUrl, } from './safeText.js';
import { estimateTokenEconomics, formatTokenEconomicsMarkdown } from './costEstimator.js';
import { formatPrComment } from './prComment.js';
import { getAllRules } from './rules/index.js';
import { findLocalMcpConfigs, formatDiscoveryReport } from './wizard.js';
import { updateReadmeLeaderboard, registerServer, loadRegistry, PACKAGE_REGISTRY_DIR } from './registry.js';
import { VERSION } from './version.js';
// Split a command line string into executable + args, respecting quotes.
function splitCommand(input) {
    const tokens = [];
    let current = '';
    let quote = null;
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            if (ch === quote)
                quote = null;
            else
                current += ch;
        }
        else if (ch === '"' || ch === "'") {
            quote = ch;
        }
        else if (/\s/.test(ch)) {
            if (current) {
                tokens.push(current);
                current = '';
            }
        }
        else {
            current += ch;
        }
    }
    if (quote)
        throw new Error('--cmd contains an unclosed quote.');
    if (current)
        tokens.push(current);
    return tokens;
}
// Realistic tool definitions for top MCP servers:
const DATASETS = {
    'Filesystem MCP (Official)': [
        {
            name: 'read_file',
            description: 'Read the complete contents of a file from the local file system using UTF-8 encoding.',
            inputSchema: {
                type: 'object',
                required: ['path'],
                properties: {
                    path: { type: 'string', description: 'The absolute path to the file to read.' },
                },
            },
        },
        {
            name: 'write_file',
            description: 'Create a new file or completely overwrite an existing file with the provided contents.',
            inputSchema: {
                type: 'object',
                required: ['path', 'content'],
                properties: {
                    path: { type: 'string', description: 'The absolute path to write the file to.' },
                    content: { type: 'string', description: 'The string content to write.' },
                },
            },
        },
        {
            name: 'list_directory',
            description: 'List the contents of a directory, returning filenames and file types.',
            inputSchema: {
                type: 'object',
                required: ['path'],
                properties: {
                    path: { type: 'string', description: 'The directory path to inspect.' },
                },
            },
        },
    ],
    'Postgres MCP (Official)': [
        {
            name: 'query',
            description: 'Execute a read-only SQL query against the connected PostgreSQL database and return rows as JSON.',
            inputSchema: {
                type: 'object',
                required: ['sql'],
                properties: {
                    sql: { type: 'string', description: 'The read-only SELECT query to run.' },
                },
            },
        },
    ],
    'Taskade MCP': [
        {
            name: 'createTask',
            description: 'Create a new task inside a designated project workspace with priority and due date.',
            inputSchema: {
                type: 'object',
                required: ['workspaceId', 'title'],
                properties: {
                    workspaceId: { type: 'string', description: 'The unique ID of the target workspace.' },
                    title: { type: 'string', description: 'Title or summary of the task.' },
                    priority: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Urgency level.' },
                    notify: { type: 'boolean', description: 'Whether to alert collaborators.' },
                },
            },
        },
        {
            name: 'getTask',
            description: 'Retrieve detailed task metadata, subtasks, and execution status by ID.',
            inputSchema: {
                type: 'object',
                required: ['taskId'],
                properties: {
                    taskId: { type: 'string', description: 'The unique identifier of the task.' },
                    includeArchived: { type: 'boolean', description: 'Include completed or archived records.' },
                },
            },
        },
    ],
    'Cremind MCP': [
        {
            name: 'search_notes',
            description: 'Search indexed documents and developer knowledge base using semantic vector retrieval.',
            inputSchema: {
                type: 'object',
                required: ['query'],
                properties: {
                    query: { type: 'string', description: 'The semantic search query.' },
                    limit: { type: 'integer', description: 'Maximum number of items to return.' },
                },
            },
        },
    ],
    'Unoptimized / Ambiguous MCP (Baseline Negative)': [
        {
            name: 'do_action',
            description: 'This tool allows you to basically do whatever action you need on the data.',
            inputSchema: {
                properties: {
                    data: { description: 'The payload' },
                    opts: {},
                },
            },
        },
    ],
};
function markdownText(value) {
    return escapeText(value.replace(/\r?\n|\r/g, ' '))
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/[\\|`*_\[\]]/g, '\\$&');
}
function formatComparison(comparison) {
    const lines = [
        '## Catalog comparison',
        '',
        `Added: ${comparison.addedTools.length} · Removed: ${comparison.removedTools.length} · Changed: ${comparison.changedTools.length} · Breaking: ${comparison.breakingChanges.length} · New findings: ${comparison.newDiagnostics.length} · Resolved: ${comparison.resolvedDiagnostics.length}`,
        '',
    ];
    for (const tool of comparison.addedTools)
        lines.push(`- Added **${markdownText(tool)}**.`);
    for (const tool of comparison.removedTools)
        lines.push(`- Removed **${markdownText(tool)}**.`);
    for (const change of comparison.changedTools)
        lines.push(`- Changed **${markdownText(change.toolName)}** (${change.fields.join(', ')}).`);
    for (const change of comparison.breakingChanges) {
        if (change.kind === 'required-input-added') {
            lines.push(`- **${markdownText(change.toolName)}** now requires ${markdownText(change.property)}.`);
        }
    }
    for (const finding of comparison.newDiagnostics) {
        lines.push(`- New **${finding.severity}** ${finding.code} on **${markdownText(finding.toolName)}** (${markdownText(finding.path || '/')}): ${markdownText(finding.message)}. ${markdownText(finding.suggestion)}`);
    }
    return lines.join('\n') + '\n\n';
}
export function formatMarkdownLeaderboard(results) {
    let md = '# 📊 Model Context Protocol (MCP) Tool Quality Benchmark — Leaderboard\n\n';
    if (results.some(r => r.scoring === 'v2'))
        md += 'Scoring: v2 (opt-in, may change before 2.0.0).\n\n';
    md += '| Rank | MCP Server | Grade | TQI Score | Schema Strictness | Semantic Density | Token Efficiency | Avg Tokens/Tool |\n';
    md += '|:---:|:---|:---:|:---:|:---:|:---:|:---:|:---:|\n';
    results.forEach((r, idx) => {
        md += `| ${idx + 1} | **${markdownText(r.serverName)}** | \`${r.grade}\` | **${r.overallTQI}/100** | ${r.averageSchemaStrictness}% | ${r.averageSemanticDensity}% | ${r.averageTokenEfficiency}% | ${r.averageTokensPerTool} tok |\n`;
    });
    md += '\n\n### 🔍 Detailed Diagnostic Insights\n\n';
    for (const r of results) {
        md += `#### ${markdownText(r.serverName)} (Grade: ${r.grade} · TQI: ${r.overallTQI}/100)\n`;
        if (r.scoring === 'v2')
            md += `${explainGrade(r).map(line => `> - ${line}`).join('\n')}\n\n`;
        for (const t of r.tools) {
            md += `* **${markdownText(t.toolName)}** (${t.metrics.overallScore}/100) — Estimated tokens: ${t.tokenCount}\n`;
            if (t.diagnostics?.length) {
                for (const finding of t.diagnostics) {
                    md += `  * ${finding.severity.toUpperCase()} ${finding.code} (${markdownText(finding.path || '/')}): ${markdownText(finding.message)}. ${markdownText(finding.suggestion)}\n`;
                }
            }
            else if (t.findings.length) {
                for (const finding of t.findings)
                    md += `  * ${markdownText(finding)}\n`;
            }
            else {
                md += '  * No findings.\n';
            }
        }
        md += '\n';
    }
    return md;
}
// Parse command line arguments
const args = process.argv.slice(2);
if (args.includes('--version') || args.includes('-v')) {
    console.log(VERSION);
    process.exit(0);
}
if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Usage: mcp-benchmark [options]

Deterministic quantitative quality benchmark and linter for Model Context Protocol (MCP) tool definitions.

Options:
  --version, -v          Show the package version
  --file, -f <path>      Path to a JSON file containing tool definitions to lint
  --cmd <command>        Launch a local MCP server over stdio and benchmark its live tools
  --url, -u <endpoint>   Connect to a remote MCP server over Streamable HTTP
                         (falls back to legacy HTTP+SSE)
  --config, -c <path>    Load and benchmark all servers defined in a client config (claude_desktop_config.json, mcp.json)
  --header, -H <k:v>     Custom HTTP header for remote MCP connection (can be specified multiple times)
  --fix                  Automatically clean conversational fluff and schema inconsistencies in --file
  --write [path]         Save fixed tools back to disk (defaults to overwriting --file if path omitted)
  --fail-under <score>   Require a minimum TQI from 0 to 100
  --baseline <path>      Compare a tool catalog against the input source
  --fail-on <level>      Fail on critical, high (or higher), or breaking changes; repeatable
  --english-style        Add advisory checks for English wording
  --scoring <v1|v2>      Grading system (default: v1). v2 caps the grade on serious gaps and says why
  --json                 Output results as JSON
  --markdown, -m         Output results as a Markdown table (default)
  --html [path]          Write a self-contained HTML report to disk (default: mcp-benchmark-report.html)
  --sarif [path]         Write a GitHub Code Scanning SARIF v2.1.0 report (default: mcp-benchmark.sarif)
  --badge [path]         Write a SVG quality badge for READMEs (default: mcp-badge.svg)
  --ecosystem            Benchmark servers synced from the MCP Registry (live tools/list data)
  --registry-dir <path>  Registry directory for --ecosystem (default: registry/servers of a
                         repository checkout; the npm package does not include it)
  --cost                 Estimate context window token consumption and financial cost
  --pr-comment [path]    Write a formatted GitHub PR comment markdown summary (default: mcp-pr-comment.md)
  --rules, --list-rules  List all available linter and benchmark quality rules
  --discover             Scan local machine for MCP client configs (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf)
  --submit <path>        Add a manual MCP server entry to registry/servers (marked as manual)
  --update-leaderboard   Recompute and refresh the README.md Leaderboard from registry
  --name <name>          Custom name when submitting a server (used with --submit)
  --category <category>  Ecosystem category for submission (used with --submit)
  --repo <url>           Repository URL for submission (used with --submit)
  --help, -h             Show this help message

Examples:
  mcp-benchmark                         Run the bundled examples
  mcp-benchmark --ecosystem             Benchmark remote servers synced from the MCP Registry
  mcp-benchmark -f tools.json         Lint and score your own MCP tool definitions
  mcp-benchmark -f tools.json --cost  Estimate token footprint & API cost per 1k sessions
  mcp-benchmark -f tools.json --fix --write  Auto-clean descriptions and fix schema issues
  mcp-benchmark -c ~/.cursor/mcp.json Benchmark all servers in a configuration file
  mcp-benchmark --cmd "node fixtures/echo-mcp-server.mjs"
  mcp-benchmark --url "http://localhost:8000/mcp"
  mcp-benchmark -u "https://api.example.com/mcp" -H "Authorization: Bearer token"
  mcp-benchmark -f tools.json --fail-under 80
  mcp-benchmark --baseline before.json --file after.json --pr-comment pr-comment.md
  mcp-benchmark --html report.html      Write a shareable HTML report
  mcp-benchmark -f tools.json --sarif   Export SARIF report for GitHub Code Scanning
  mcp-benchmark -f tools.json --badge   Generate SVG quality badge for README
`);
    process.exit(0);
}
function readOptions(args) {
    const normalized = args.map((arg, i) => {
        if (arg === '--html' && (!args[i + 1] || args[i + 1].startsWith('-'))) {
            return '--html=mcp-benchmark-report.html';
        }
        if (arg === '--sarif' && (!args[i + 1] || args[i + 1].startsWith('-'))) {
            return '--sarif=mcp-benchmark.sarif';
        }
        if (arg === '--badge' && (!args[i + 1] || args[i + 1].startsWith('-'))) {
            return '--badge=mcp-badge.svg';
        }
        if (arg === '--pr-comment' && (!args[i + 1] || args[i + 1].startsWith('-'))) {
            return '--pr-comment=mcp-pr-comment.md';
        }
        if (arg === '--write' && (!args[i + 1] || args[i + 1].startsWith('-'))) {
            return '--write=__DEFAULT__';
        }
        return arg;
    });
    const { values } = parseArgs({
        args: normalized,
        options: {
            file: { type: 'string', short: 'f' },
            cmd: { type: 'string' },
            url: { type: 'string', short: 'u' },
            config: { type: 'string', short: 'c' },
            header: { type: 'string', short: 'H', multiple: true },
            fix: { type: 'boolean' },
            write: { type: 'string' },
            'fail-under': { type: 'string' },
            baseline: { type: 'string' },
            'fail-on': { type: 'string', multiple: true },
            'english-style': { type: 'boolean' },
            scoring: { type: 'string' },
            json: { type: 'boolean' },
            markdown: { type: 'boolean', short: 'm' },
            html: { type: 'string' },
            sarif: { type: 'string' },
            badge: { type: 'string' },
            ecosystem: { type: 'boolean' },
            'registry-dir': { type: 'string' },
            cost: { type: 'boolean' },
            'pr-comment': { type: 'string' },
            rules: { type: 'boolean' },
            'list-rules': { type: 'boolean' },
            discover: { type: 'boolean' },
            'update-leaderboard': { type: 'boolean' },
            submit: { type: 'string' },
            name: { type: 'string' },
            category: { type: 'string' },
            repo: { type: 'string' },
        },
    });
    const sources = [values.file, values.cmd, values.url, values.config].filter(value => value !== undefined);
    if (sources.length > 1)
        throw new Error('Choose only one of --file, --cmd, --url, or --config.');
    if (sources.some(value => !value.trim()))
        throw new Error('The selected input option requires a non-empty value.');
    if (values.json && values.markdown)
        throw new Error('Choose either --json or --markdown.');
    if (values.fix && !values.file) {
        throw new Error('--fix requires --file to specify the tool catalog to clean.');
    }
    const threshold = values['fail-under'];
    if (threshold !== undefined && (!/^\d+$/.test(threshold) || Number(threshold) > 100)) {
        throw new Error('--fail-under must be an integer from 0 to 100.');
    }
    const failOn = values['fail-on'] ?? [];
    if (failOn.some(level => level !== 'critical' && level !== 'high' && level !== 'breaking')) {
        throw new Error('--fail-on must be critical, high, or breaking.');
    }
    if (values.baseline !== undefined && (!values.baseline.trim() || sources.length !== 1)) {
        throw new Error('--baseline requires a file path and one of --file, --cmd, --url, or --config.');
    }
    if (failOn.includes('breaking') && !values.baseline)
        throw new Error('--fail-on breaking requires --baseline.');
    const scoring = values.scoring;
    if (scoring !== undefined && scoring !== 'v1' && scoring !== 'v2')
        throw new Error('--scoring must be v1 or v2.');
    // These modes grade nothing, or (--submit) rewrite a leaderboard that is always v1.
    const ungraded = ['rules', 'list-rules', 'discover', 'update-leaderboard', 'submit']
        .find(mode => values[mode] !== undefined);
    if (scoring === 'v2' && ungraded)
        throw new Error(`--scoring v2 cannot be used with --${ungraded}.`);
    if (values.header && !values.url)
        throw new Error('--header requires --url.');
    const headers = Object.fromEntries((values.header ?? []).map(header => {
        const colon = header.indexOf(':');
        const name = header.slice(0, colon).trim();
        if (colon < 1 || !name)
            throw new Error('--header must use the format Name: value.');
        return [name, header.slice(colon + 1).trim()];
    }));
    return {
        ...values,
        scoring: scoring,
        headers: values.header ? headers : undefined,
        failOn,
        failUnder: threshold === undefined ? null : Number(threshold),
    };
}
function readToolFile(file) {
    return readToolCatalog(file).tools;
}
function readToolCatalog(file) {
    const filePath = path.resolve(file);
    let input;
    try {
        input = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Cannot read tool definitions from ${filePath}: ${message}`);
    }
    let list = input;
    if (isRecord(input) && input.jsonrpc === '2.0') {
        if (!isRecord(input.result) || Object.hasOwn(input, 'error')) {
            throw new Error('Expected a successful tools/list JSON-RPC response.');
        }
        list = input.result;
    }
    if (isRecord(list) && list.nextCursor !== undefined && list.nextCursor !== null) {
        throw new Error('The export lists only one page. Combine all tools into a single array and try again.');
    }
    const tools = isRecord(list) ? list.tools : list;
    if (!Array.isArray(tools)) {
        throw new Error('Expected a tool array, a { "tools": [...] } object, or a tools/list JSON-RPC response.');
    }
    tools.forEach(assertToolDefinition);
    return {
        tools: tools,
        replaceTools(fixedTools) {
            if (Array.isArray(input))
                return fixedTools;
            if (isRecord(list))
                list.tools = fixedTools;
            return input;
        },
    };
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
async function run() {
    const options = readOptions(args);
    const analysis = { englishStyle: options['english-style'], scoring: options.scoring };
    if (options.rules || options['list-rules']) {
        const rules = getAllRules();
        console.log('# 📋 Model Context Protocol (MCP) Benchmark & Linter Rules\n');
        console.log('| Rule ID | Category | Severity | Description |');
        console.log('|:---|:---:|:---:|:---|');
        for (const rule of rules) {
            console.log(`| \`${rule.id}\` | \`${rule.category}\` | \`${rule.defaultSeverity}\` | ${rule.description} |`);
        }
        return;
    }
    if (options.discover) {
        const configs = findLocalMcpConfigs();
        console.log(formatDiscoveryReport(configs));
        return;
    }
    if (options['update-leaderboard']) {
        const result = updateReadmeLeaderboard();
        if (result.updated) {
            console.error(`🏆 Successfully updated Leaderboard in README.md with ${result.count} ranked MCP servers!`);
        }
        else if (!result.markersFound) {
            console.error('README.md has no <!-- LEADERBOARD_START --> / <!-- LEADERBOARD_END --> markers; nothing to update. ' +
                'In the mcp-benchmark repository, run `npm run generate-ecosystem` to regenerate LEADERBOARD.md.');
        }
        else {
            console.error(`Leaderboard in README.md is already up to date (${result.count} servers).`);
        }
        return;
    }
    if (options.submit) {
        const tools = readToolFile(options.submit);
        const serverName = options.name || path.basename(options.submit, path.extname(options.submit));
        const category = options.category || 'Other';
        const repository = options.repo;
        const registeredPath = registerServer({
            name: serverName,
            category,
            repository,
            tools,
        });
        console.error(`✅ Server registered at ${escapeText(registeredPath)}`);
        const bench = benchmarkServerTools(serverName, tools, analysis);
        console.log(`\n🏆 Benchmark Result for ${escapeText(serverName)}: Grade ${bench.grade} (${bench.overallTQI}/100 TQI)`);
        console.log(`   Tokens: ${bench.totalTokens} (${bench.averageTokensPerTool} tok/tool)`);
        console.log(`   Strictness: ${bench.averageSchemaStrictness}% · Density: ${bench.averageSemanticDensity}% · Efficiency: ${bench.averageTokenEfficiency}%`);
        updateReadmeLeaderboard();
        return;
    }
    if (options.fix && options.file) {
        const catalog = readToolCatalog(options.file);
        const { tools: fixedTools, changes } = fixToolCatalog(catalog.tools);
        if (options.write) {
            const targetPath = options.write === '__DEFAULT__' ? path.resolve(options.file) : path.resolve(options.write);
            fs.writeFileSync(targetPath, JSON.stringify(catalog.replaceTools(fixedTools), null, 2), 'utf-8');
            console.error(`✨ Fixed ${changes.length} issue(s) across ${fixedTools.length} tool(s). Saved to ${escapeText(targetPath)}`);
        }
        else {
            console.error(`✨ Fixed ${changes.length} issue(s) across ${fixedTools.length} tool(s). (Pass --write to save)`);
        }
        if (changes.length > 0) {
            for (const change of changes) {
                console.error(`  - [${escapeText(change.toolName)}] ${change.action}: ${escapeText(change.detail)}`);
            }
        }
    }
    const baseline = options.baseline === undefined ? undefined : readToolFile(options.baseline);
    const results = [];
    let comparison;
    const failedServers = [];
    const quoteNames = (names) => names.map(name => `"${escapeText(name)}"`).join(', ');
    const shownCommand = options.cmd === undefined ? undefined : displayCommand(options.cmd, splitCommand(options.cmd));
    const benchmark = (name, tools) => {
        if (baseline)
            comparison = compareToolCatalogs(baseline, tools, analysis);
        results.push(benchmarkServerTools(name, tools, analysis));
    };
    if (options.cmd !== undefined) {
        const [command, ...cmdArgs] = splitCommand(options.cmd);
        if (!command)
            throw new Error('--cmd requires a non-empty executable name.');
        const { fetchToolsFromStdioServer } = await import('./liveClient.js');
        // benchmark() is inside: its errors quote tool names, which a server may fill with a secret.
        try {
            benchmark(shownCommand, await fetchToolsFromStdioServer(command, cmdArgs, undefined, undefined, shownCommand));
        }
        catch (error) {
            throw new Error(redactError(errorMessage(error), undefined, commandSecrets([command, ...cmdArgs])));
        }
    }
    else if (options.url !== undefined) {
        const { fetchToolsFromRemoteServer } = await import('./liveClient.js');
        const { url } = options;
        try {
            benchmark(redactUrl(url), await fetchToolsFromRemoteServer(url, options.headers));
        }
        catch (error) {
            throw new Error(redactError(errorMessage(error), url, headerSecrets(options.headers)));
        }
    }
    else if (options.config !== undefined) {
        // Each server would overwrite the comparison, leaving the gates to check only the last one.
        const serverCount = baseline ? Object.keys(readConfigServers(options.config)).length : 0;
        if (serverCount > 1) {
            throw new Error(`--baseline compares one catalog, but the config lists ${serverCount} servers. Use a config with one server.`);
        }
        const loaded = await loadToolsFromConfig(options.config);
        for (const server of loaded) {
            if (server.error) {
                console.error(`⚠️ Could not load server "${escapeText(server.serverName)}": ${errorText(server.error)}`);
                failedServers.push(server.serverName);
            }
            else {
                try {
                    benchmark(server.serverName, server.tools);
                }
                catch (error) {
                    const entry = readConfigServers(options.config)[server.serverName];
                    throw new Error(redactEntryError(errorMessage(error), entry));
                }
            }
        }
        if (results.length === 0) {
            // Thrown before any report, badge or comment is written; --json consumers still get valid JSON.
            if (options.json)
                console.log('[]');
            const reason = loaded.length === 0
                ? 'the config lists no servers'
                : `all ${loaded.length} server(s) failed to load: ${quoteNames(failedServers)}`;
            throw new Error(`No server was benchmarked: ${reason}.`);
        }
    }
    else if (options.file !== undefined) {
        const serverName = path.basename(options.file, path.extname(options.file));
        benchmark(serverName, readToolFile(options.file));
    }
    else if (options.ecosystem) {
        const registryDir = options['registry-dir'] ? path.resolve(options['registry-dir']) : PACKAGE_REGISTRY_DIR;
        if (!options['registry-dir'] && !fs.existsSync(registryDir)) {
            // Printed here: the top-level handler puts every error on one line.
            console.error('Error: The npm package does not include the registry data that --ecosystem needs. Download it and pass its path:\n' +
                '  git clone --depth 1 https://github.com/yunusarda-sudo/mcp-benchmark.git\n' +
                '  mcp-benchmark --ecosystem --registry-dir mcp-benchmark/registry/servers');
            process.exitCode = 1;
            return;
        }
        const { servers } = loadRegistry(registryDir);
        if (Object.keys(servers).length === 0)
            throw new Error(`No registry entries with source provenance found in ${registryDir}.`);
        for (const [serverName, tools] of Object.entries(servers))
            benchmark(serverName, tools);
        results.sort((a, b) => b.overallTQI - a.overallTQI || a.serverName.localeCompare(b.serverName));
    }
    else {
        for (const [serverName, tools] of Object.entries(DATASETS))
            benchmark(serverName, tools);
        results.sort((a, b) => b.overallTQI - a.overallTQI);
    }
    const markdown = (comparison ? formatComparison(comparison) : '') + formatMarkdownLeaderboard(results);
    if (options.json) {
        console.log(inertJson(comparison ? { comparison, benchmark: results } : results));
    }
    else {
        console.log(markdown);
    }
    if (options.html !== undefined) {
        const resolvedHtmlPath = path.resolve(options.html);
        fs.writeFileSync(resolvedHtmlPath, generateHtmlReport(results, comparison), 'utf-8');
        console.error(`📄 HTML report written to ${escapeText(resolvedHtmlPath)}`);
    }
    if (options.sarif !== undefined) {
        const resolvedSarifPath = path.resolve(options.sarif);
        const sourceUri = options.file || shownCommand
            || (options.url && redactUrl(options.url)) || options.config || 'bundled-datasets';
        fs.writeFileSync(resolvedSarifPath, generateSarifReport(results, sourceUri), 'utf-8');
        console.error(`🛡️ SARIF report written to ${escapeText(resolvedSarifPath)}`);
    }
    if (options.badge !== undefined) {
        const resolvedBadgePath = path.resolve(options.badge);
        const avgScore = results.length > 0 ? Math.round(results.reduce((sum, r) => sum + r.overallTQI, 0) / results.length) : 0;
        const grade = gradeFromScore(avgScore);
        fs.writeFileSync(resolvedBadgePath, generateSvgBadge(avgScore, grade), 'utf-8');
        console.error(`🛡️ SVG quality badge written to ${escapeText(resolvedBadgePath)}`);
    }
    if (options.cost) {
        const totalTokens = results.reduce((acc, r) => acc + r.totalTokens, 0);
        const totalTools = results.reduce((acc, r) => acc + r.toolsAnalyzed, 0);
        const costReport = estimateTokenEconomics(totalTokens, totalTools);
        const formattedCostReport = formatTokenEconomicsMarkdown(costReport);
        if (options.json) {
            console.error(formattedCostReport);
        }
        else {
            console.log('\n' + formattedCostReport);
        }
    }
    if (options['pr-comment'] !== undefined) {
        if (!comparison) {
            throw new Error('--pr-comment requires --baseline to compare changes against.');
        }
        const resolvedPrCommentPath = path.resolve(options['pr-comment']);
        const baselineBenchmark = baseline ? benchmarkServerTools('baseline', baseline, analysis) : undefined;
        const candidateBenchmark = results[0] ?? benchmarkServerTools('candidate', [], analysis);
        const prCommentMd = formatPrComment(comparison, candidateBenchmark, baselineBenchmark);
        fs.writeFileSync(resolvedPrCommentPath, prCommentMd, 'utf-8');
        console.error(`💬 GitHub PR comment written to ${escapeText(resolvedPrCommentPath)}`);
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown, 'utf-8');
    }
    const gated = options.failUnder !== null || options.failOn.length > 0;
    if (failedServers.length && gated) {
        console.error(`CI Gate Failed: ${failedServers.length} server(s) could not be loaded and were not checked: ${quoteNames(failedServers)}.`);
        process.exitCode = 1;
    }
    const emptyServers = results.filter(result => result.toolsAnalyzed === 0).map(result => result.serverName);
    if (emptyServers.length) {
        const summary = `${emptyServers.length} server(s) returned no tools: ${quoteNames(emptyServers)}.`;
        if (gated) {
            console.error(`CI Gate Failed: ${summary}`);
            process.exitCode = 1;
        }
        else {
            console.error(`⚠️ ${summary}`);
        }
    }
    const minScore = Math.min(...results.map(result => result.overallTQI));
    if (options.failUnder !== null && minScore < options.failUnder) {
        console.error(`CI Gate Failed: Minimum TQI score (${minScore}) is below required threshold (${options.failUnder}).`);
        process.exitCode = 1;
    }
    if (options.failOn.includes('breaking') && comparison?.breakingChanges.length) {
        console.error(`CI Gate Failed: ${comparison.breakingChanges.length} breaking catalog change(s).`);
        process.exitCode = 1;
    }
    const minimumSeverity = options.failOn.includes('high') ? 'high'
        : options.failOn.includes('critical') ? 'critical' : undefined;
    if (minimumSeverity) {
        const diagnostics = comparison?.newDiagnostics
            ?? results.flatMap(result => result.tools.flatMap(tool => tool.diagnostics ?? []));
        const count = diagnostics.filter(finding => finding.severity === 'critical' || (minimumSeverity === 'high' && finding.severity === 'high')).length;
        if (count) {
            console.error(`CI Gate Failed: ${count} ${comparison ? 'new ' : ''}finding(s) at ${minimumSeverity} severity or higher.`);
            process.exitCode = 1;
        }
    }
}
try {
    await run();
}
catch (error) {
    // Messages quote server replies, file contents and names, so none is printed as it is.
    // Node's option errors keep their lines, none of which may start with `::`, a CI command.
    const message = errorMessage(error);
    const safe = String(error?.code).startsWith('ERR_PARSE_ARGS')
        ? message.split('\n').map(line => errorText(line).replace(/^(\s*):(?=:)/, '$1\\u003a')).join('\n')
        : errorText(message);
    console.error(`Error: ${safe}`);
    process.exitCode = 1;
}
