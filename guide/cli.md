# Command line and API

## Quick start

```bash
# Lint and score a tool definitions file
npx mcp-benchmark -f tools.json

# Preview mechanical fixes, then write them back to the file
npx mcp-benchmark -f tools.json --fix
npx mcp-benchmark -f tools.json --fix --write

# Estimate how many context tokens the tool catalog costs
npx mcp-benchmark -f tools.json --cost

# Fail (exit code 1) if any server scores below 80
npx mcp-benchmark -f tools.json --fail-under 80

# Benchmark a local server over stdio
npx mcp-benchmark --cmd "node build/index.js"

# Benchmark a remote server (Streamable HTTP or legacy SSE)
npx mcp-benchmark --url https://example.com/mcp

# Benchmark every server in a client config
npx mcp-benchmark -c ~/.cursor/mcp.json

# Find MCP client configs on this machine (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf)
npx mcp-benchmark --discover
```

`--file` accepts a tool array, a `{ "tools": [...] }` object, or a successful `tools/list` JSON-RPC response. Paginated exports (with a `nextCursor`) are rejected: combine all pages into one array first.

Install it if you prefer:

```bash
npm install -D mcp-benchmark   # or: npm install -g mcp-benchmark
```

Requires Node.js 18 or newer.

Discovery also checks the current project's `.mcp.json`, `~/.claude.json` (top-level user-scoped Claude Code MCP servers), and the Windsurf `~/.codeium/windsurf/mcp_config.json` path. Discovery lists the files and configured server names; it does not start or connect to servers.

## Auto-fix (`--fix`)

`--fix` repairs mechanical problems only. It never invents descriptions or types it cannot infer:

- sets a missing `inputSchema.type` to `"object"` and adds a missing `properties` object;
- moves property-level `required: true` into the parent `required` array (and drops `required: false`);
- removes empty `enum: []`, infers a missing `type` from enum values, adds `items: { "type": "string" }` to arrays without `items`;
- removes duplicate `required` names, and removes names with no matching property only when the schema is open (not `additionalProperties: false`);
- strips filler phrases such as "This tool allows you to" and "basically" from descriptions.

Without `--write` it only prints the changes. `--write` overwrites `--file`; `--write out.json` writes elsewhere.

```text
$ npx mcp-benchmark -f examples/sample-mcp-tools.json --fix
✨ Fixed 3 issue(s) across 3 tool(s). (Pass --write to save)
  - [send_notification] set-root-type: Set inputSchema.type to "object"
  - [handle_data] set-root-type: Set inputSchema.type to "object"
  - [handle_data] clean-fluff-description: Cleaned conversational fluff from description: "This tool allows you to basically do wha..." -> "Do whatever you need with the provided d..."
```

## Token cost (`--cost`)

`--cost` adds the catalog's estimated token footprint per model turn, across a multi-turn session and per 1,000 sessions, with cost estimates at several price tiers. Token counts are a `characters / 4` estimate of the serialized definition, not a model tokenizer, so treat them as relative numbers.

## CLI reference

| Option | Description |
| :--- | :--- |
| `-v, --version` | Print the package version. |
| `-f, --file <path>` | Lint a JSON file of tool definitions. |
| `--cmd <command>` | Start a local MCP server over stdio and benchmark its `tools/list`. Reports name it by the executable, plus the script or package for a known launcher (`npx @scope/server …`). |
| `-u, --url <endpoint>` | Connect to a remote MCP server over Streamable HTTP. Falls back to legacy HTTP+SSE if the endpoint rejects it. User name, password, query and fragment are left out of output and reports. |
| `-H, --header <Name: value>` | HTTP header for `--url`. Repeatable. |
| `-c, --config <path>` | Benchmark every server in a client config (`claude_desktop_config.json`, `mcp.json`). Exits with code 1 if no server can be benchmarked, or if one fails to load while `--fail-under` or `--fail-on` is set. |
| `--fix` / `--write [path]` | Apply mechanical fixes to `--file`. `--write` saves them (default: overwrite `--file`). |
| `--fail-under <score>` | Exit with code 1 if any server's TQI is below the score. |
| `--baseline <path>` | Compare against a baseline catalog: removed tools, newly required inputs, new findings. With `--config`, the config must list one server. |
| `--fail-on <level>` | Exit with code 1 on `critical`, `high` or `breaking`. Repeatable. With `--baseline`, only new findings count. With this or `--fail-under`, a source that has no tools also fails. |
| `--english-style` | Turn on the advisory English wording check. |
| `--scoring <v1\|v2>` | Grading system, default `v1`. `v2` caps the grade on serious gaps and says why. It is opt-in and may change before it becomes the default in 2.0.0. Not allowed with `--rules`, `--list-rules`, `--discover`, `--submit` or `--update-leaderboard`. See [Scoring v2](rules.md#scoring-v2-opt-in). |
| `--json` / `-m, --markdown` | Output format (Markdown is the default). |
| `--html [path]` | Write a standalone HTML report (default `mcp-benchmark-report.html`). |
| `--sarif [path]` | Write a SARIF v2.1.0 report (default `mcp-benchmark.sarif`). |
| `--badge [path]` | Write an SVG quality badge (default `mcp-badge.svg`). |
| `--pr-comment [path]` | Write a PR comment summary. Requires `--baseline` (default `mcp-pr-comment.md`). |
| `--cost` | Add the token footprint and cost estimate. |
| `--ecosystem` | Benchmark the synced registry entries. The npm package does not include them: clone this repository and pass `--registry-dir <clone>/registry/servers`. |
| `--rules` | List all rules with category and default severity. |
| `--discover` | Find MCP client configs (Claude Desktop, Claude Code, Cursor, VS Code, Windsurf). |
| `--submit <path>` | Add a manual entry to `registry/servers` (with `--name`, `--category`, `--repo`). |
| `-h, --help` | Show help. |

Running `mcp-benchmark` with no input benchmarks a small set of bundled demo tool definitions.

## TypeScript / JavaScript API

```ts
import { analyzeToolDefinition, benchmarkServerTools, fixToolCatalog } from 'mcp-benchmark';

const report = analyzeToolDefinition({
  name: 'query_user_records',
  description: 'Retrieve user account profile and subscription status.',
  inputSchema: {
    type: 'object',
    required: ['user_id'],
    properties: {
      user_id: { type: 'string', description: 'Unique user identifier.' },
    },
  },
});
console.log(report.metrics.overallScore, report.diagnostics);

const server = benchmarkServerTools('my-server', tools);
console.log(server.grade, server.overallTQI);

const { tools: fixedTools, changes } = fixToolCatalog(tools);
console.log(`${changes.length} automatic fixes`);
```

Also exported: the rule catalog (`getAllRules`, `getRuleById`), `gradeFromScore`, and the SARIF, HTML, badge, cost, PR-comment and catalog-comparison helpers.
