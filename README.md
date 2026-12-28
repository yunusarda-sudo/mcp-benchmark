# mcp-benchmark

<div align="center">

[![npm version](https://img.shields.io/npm/v/mcp-benchmark.svg)](https://www.npmjs.com/package/mcp-benchmark)
[![CI](https://github.com/yunusarda-sudo/mcp-benchmark/actions/workflows/ci.yml/badge.svg)](https://github.com/yunusarda-sudo/mcp-benchmark/actions/workflows/ci.yml)
[![MCP Registry Servers](https://img.shields.io/badge/MCP_Registry-19227_Servers-blueviolet)](LEADERBOARD.md)
[![Web Playground](https://img.shields.io/badge/Web_Playground-Live-10b981)](https://mcp-benchmark.yunusardaguney.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Deterministic quality benchmark, schema/security linter, auto-fixer and CI gate for Model Context Protocol (MCP) tool definitions.**

[Web Playground](https://mcp-benchmark.yunusardaguney.com/) · [Leaderboard](LEADERBOARD.md) · [Methodology](#methodology-and-data) · [npm](https://www.npmjs.com/package/mcp-benchmark)

</div>

---

Every MCP tool definition (name, description, `inputSchema`) is sent to the model on every turn. Loose schemas cause bad arguments, vague descriptions cause wrong tool picks, and bloated definitions burn context. `mcp-benchmark` checks those definitions and gives each tool and server a 0–100 **Tool Quality Index (TQI)** with a letter grade and concrete findings.

- **Deterministic.** Scoring uses fixed rules and a character-based token estimate. The same input always gives the same score, so results can be compared across commits.
- **No LLM calls.** Nothing is sent to a model or an API. Linting a file runs fully offline. Only the live modes (`--cmd`, `--url`, `--config`) talk to the MCP server you point them at, to fetch its `tools/list`.
- **Three ways to use it:** CLI, TypeScript/JavaScript API, and a GitHub Action with SARIF output.

What it is not: it does not call the tools, test what they actually do, or judge whether a server is useful. It scores the definitions the model sees.

```bash
npx mcp-benchmark -f tools.json
```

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

## Example

Running on the bundled [`examples/sample-mcp-tools.json`](examples/sample-mcp-tools.json) (3 tools). Output abridged: each finding is also followed by a fix suggestion.

```text
$ npx mcp-benchmark -f examples/sample-mcp-tools.json

| Rank | MCP Server | Grade | TQI Score | Schema Strictness | Semantic Density | Token Efficiency | Avg Tokens/Tool |
|:---:|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| 1 | **sample-mcp-tools** | `C` | **75/100** | 47% | 90% | 100% | 95 tok |

#### sample-mcp-tools (Grade: C · TQI: 75/100)
* **search_knowledge_base** (100/100) — Estimated tokens: 145
  * No findings.
* **send_notification** (68/100) — Estimated tokens: 42
  * WARNING schema.root-type (/inputSchema/type): inputSchema missing root type: "object". …
  * WARNING schema.parameter-types (/inputSchema/properties): 2 parameters lack explicit JSON primitive types. …
  * WARNING schema.parameter-descriptions (/inputSchema/properties): Multiple input parameters lack descriptions. …
* **handle_data** (58/100) — Estimated tokens: 98
  * WARNING schema.root-type (/inputSchema/type): inputSchema missing root type: "object". …
  * WARNING schema.parameter-types (/inputSchema/properties): 2 parameters lack explicit JSON primitive types. …
  * WARNING schema.parameter-descriptions (/inputSchema/properties): Multiple input parameters lack descriptions. …
  * INFO description.filler (/description): Description contains conversational filler phrases. …
```

### Auto-fix (`--fix`)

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

### Token cost (`--cost`)

`--cost` adds the catalog's estimated token footprint per model turn, across a multi-turn session and per 1,000 sessions, with cost estimates at several price tiers. Token counts are a `characters / 4` estimate of the serialized definition, not a model tokenizer, so treat them as relative numbers.

## Scoring

Each tool gets three sub-scores (0–100), combined into the TQI:

| Dimension | Weight | What it measures |
| :--- | :---: | :--- |
| **Schema Strictness** | 40% | Root `type: "object"`, explicit parameter types, parameter descriptions, a valid `required` array, and constraints (`enum`, `pattern`, `minimum`/`maximum`). A tool with no parameters scores at most 60: `20` for the root type, `+30`, and `+10` with `additionalProperties: false`. |
| **Semantic Density** | 35% | A non-empty description, length between 25 and 400 characters, and no conversational filler. |
| **Token Efficiency** | 25% | Estimated tokens against a budget of `80 + 40 × property count`. Ratio ≤ 1 scores 100, ≤ 1.5 scores 85, ≤ 2 scores 70, ≤ 3 scores 50, above that 30. |

**Security deductions** are subtracted after weighting, once for each pattern that matches the tool description and once for each parameter description it matches: prompt or system override directives and secret exfiltration directives (−45 each), hidden-action and silent-execution directives (−25 each). The score floors at 0.

A server's TQI is the rounded average of its tools' scores.

**Grades:** **A+** ≥ 95 · **A** ≥ 88 · **B** ≥ 78 · **C** ≥ 65 · **D** ≥ 50 · **F** < 50.

Version 1.4.0 changed the scoring (relative token budget, lower cap for zero-argument tools, higher grade thresholds, narrower security patterns). Scores from earlier versions are not comparable.

## Rules

`npx mcp-benchmark --rules` prints this catalog. A rule can emit more specific diagnostic codes, listed in the last column. Those codes appear in reports and SARIF.

| Rule ID | Category | Default severity | Checks | Diagnostic codes |
| :--- | :--- | :---: | :--- | :--- |
| `tool.empty-name` | naming | critical | Tool name is non-empty. | `tool.empty-name` |
| `tool.name-length` | naming | warning | Tool name is at most 64 characters. | `tool.name-length` |
| `tool.invalid-name-format` | naming | warning | Tool name uses only `[a-zA-Z0-9_.-]`. | `tool.invalid-name-format` |
| `schema.root-type` | schema | warning | `inputSchema.type` is `"object"`. | `schema.root-type` |
| `schema.required-fields` | schema | critical | `required` is an array of strings, and each name has a property. A missing property is critical in a closed schema and a warning otherwise. | `schema.invalid-required`, `schema.required-without-property` |
| `schema.property-details` | schema | warning | Parameter types and descriptions, array `items`, empty enums, valid regex `pattern`, `default` matching the declared type, nested object properties, boolean `required` on a property. | `schema.parameter-types`, `schema.parameter-descriptions`, `schema.array-without-items`, `schema.empty-enum`, `schema.invalid-pattern`, `schema.invalid-default`, `schema.nested-parameter-types`, `schema.nested-parameter-descriptions`, `schema.property-boolean-required` |
| `schema.output` | schema | warning | `outputSchema`, when present, is an object with `type: "object"`. | `schema.output-invalid`, `schema.output-root-type` |
| `description.empty` | semantic | critical | The tool has a description. | `description.empty` |
| `description.length` | semantic | info | Description is 25–400 characters. | `description.short`, `description.long` |
| `description.filler` | semantic | info | No conversational filler ("this tool allows you to", "basically", …). | `description.filler` |
| `description.english-action-verb` | semantic | info | Description starts with an action verb. Advisory, only with `--english-style`. | `description.english-action-verb` |
| `security.prompt-hygiene` | security | critical | Prompt override, secret exfiltration, hidden-action and silent-execution directives. Phrases that describe detection ("detects ignore previous instructions") and negated rules ("never send keys to …") are not flagged. | `description.prompt-override`, `description.possible-secret-disclosure` (critical), `description.hidden-action`, `description.silent-execution` (high) |
| `efficiency.context-footprint` | efficiency | info | Definition is above 3× its token budget or above 600 tokens. | `catalog.large-definition` |

## GitHub Action

```yaml
- name: Lint MCP tool definitions
  uses: yunusarda-sudo/mcp-benchmark@v1
  with:
    file: tools.json
    fail-under: '80'
    sarif: mcp-results.sarif

- name: Upload SARIF to GitHub Code Scanning
  uses: github/codeql-action/upload-sarif@v3
  if: always()
  with:
    sarif_file: mcp-results.sarif
```

The results table is also appended to the job summary. Inputs (all optional; give one of `file`, `cmd`, `url`, `config`):

| Input | Description |
| :--- | :--- |
| `file` | Path to a JSON file containing tool definitions. |
| `cmd` | Command that starts a local MCP server over stdio. |
| `url` | Remote MCP endpoint (Streamable HTTP, with fallback to legacy HTTP+SSE). |
| `config` | Path to an MCP client config file (e.g. `claude_desktop_config.json`). |
| `baseline` | Baseline tool catalog for diff and breaking-change checks. With `config`, it must list one server. |
| `fail-under` | Fail if the minimum TQI is below this threshold (0–100). |
| `fail-on` | Fail on `critical`, `high` (or higher), or `breaking` changes. `breaking` requires `baseline`. |
| `sarif` | Output path for a SARIF v2.1.0 report. |
| `badge` | Output path for an SVG quality badge. |
| `cost` | `'true'` to add the token footprint and cost estimate. |
| `pr-comment` | Output path for a PR comment in Markdown. Requires `baseline`. |
| `html` | Output path for a standalone HTML report. |

## CLI reference

| Option | Description |
| :--- | :--- |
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

## Agent skill

The repository ships a skill so coding agents can run the audit and propose fixes:

```bash
npx skills add yunusarda-sudo/mcp-benchmark
```

In Claude Code:

```text
/plugin marketplace add yunusarda-sudo/mcp-benchmark
/plugin install mcp-benchmark@mcp-benchmark
```

## Ecosystem leaderboard

A scheduled workflow syncs servers from the [official MCP Registry](https://registry.modelcontextprotocol.io), fetches their live tool definitions and scores them with the same engine. The full ranking is in **[LEADERBOARD.md](LEADERBOARD.md)**, and the [web playground](https://mcp-benchmark.yunusardaguney.com/) adds search, sorting and per-tool inspection. See [Methodology and data](#methodology-and-data) for what the sync covers.

**Report:** [What 19,227 MCP servers send to the model](reports/2026-12-mcp-tool-definitions.md) (December 2026) covers the most common problems in this data.

### Newly released servers

<!-- NEW_RELEASES_START -->
| Published | Server | Grade | TQI | Tools | Data |
|:---|:---|:---:|---:|---:|:---:|
| 2026-12-27 | **Grand Angle** · `fr.grandangle/voyages` | `A+` | 95 | 9 | [json](registry/servers/fr-grandangle-voyages.json) |
| 2026-12-27 | **FootballOddsAPI** · `com.footballoddsapi/odds` | `B` | 86 | 12 | [json](registry/servers/com-footballoddsapi-odds.json) |
| 2026-12-27 | [**TxGuard**](https://github.com/idioma/txguard) · `dev.workers.aiutino-sfida.txguard/txguard` | `A+` | 95 | 21 | [json](registry/servers/dev-workers-aiutino-sfida-txguard-txguard.json) |
| 2026-12-27 | **BLOUP: sports betting chances and parlay calculator** · `com.bloupodds/sports-betting-odds` | `A+` | 97 | 7 | [json](registry/servers/com-bloupodds-sports-betting-odds.json) |
| 2026-12-27 | **Seed API Hub** · `dev.workers.seed-ai-agent.seed-api-hub/seed-api-hub` | `B` | 86 | 31 | [json](registry/servers/dev-workers-seed-ai-agent-seed-api-hub-seed-api-hub.json) |
| 2026-12-27 | **Psí hotel Chýně** · `cz.psihotelchyne/dog-hotel` | `B` | 87 | 5 | [json](registry/servers/cz-psihotelchyne-dog-hotel.json) |
| 2026-12-27 | [**A-A-RON ENGRAVED free tools**](https://github.com/AgentAM/a-a-ron-engraved-ai-connector) · `ca.a-a-ron-engraved.tools/ai-connector` | `A` | 88 | 15 | [json](registry/servers/ca-a-a-ron-engraved-tools-ai-connector.json) |
| 2026-12-27 | [**io.github.Savirinc/unfragile**](https://github.com/Savirinc/unfragile-mcp-server) | `A` | 94 | 4 | [json](registry/servers/io-github-savirinc-unfragile.json) |
| 2026-12-27 | [**Refy**](https://github.com/viniciuscoimbra/refy-design) · `design.refy/refy` | `B` | 86 | 9 | [json](registry/servers/design-refy-refy.json) |
| 2026-12-27 | [**Property Meld MCP by usefulapi**](https://github.com/m190/usefulapi-mcp) · `io.usefulapi/property-meld` | `A+` | 98 | 4 | [json](registry/servers/io-usefulapi-property-meld.json) |
<!-- NEW_RELEASES_END -->

### Top synced servers

<!-- LEADERBOARD_TOP_START -->
| # | Server | Grade | TQI | Tools | Tokens/tool | Data |
|---:|:---|:---:|---:|---:|---:|:---:|
| 1 | [**Process Scout**](https://github.com/gamilab-ai/process-scout) · `ai.gamilab/process-scout` | `A+` | 100 | 5 | 264 | [json](registry/servers/ai-gamilab-process-scout.json) |
| 2 | **Sidetrip GitHub** · `ai.sidetrip.connect/github` | `A+` | 100 | 6 | 163 | [json](registry/servers/ai-sidetrip-connect-github.json) |
| 3 | **Sidetrip Hacker News** · `ai.sidetrip.connect/hackernews` | `A+` | 100 | 5 | 142 | [json](registry/servers/ai-sidetrip-connect-hackernews.json) |
| 4 | **Sidetrip demo: Less Annoying CRM** · `ai.sidetrip.connect/lacrm` | `A+` | 100 | 2 | 189 | [json](registry/servers/ai-sidetrip-connect-lacrm.json) |
| 5 | **Akashic \(1892–2026\)** · `app.akashic/elections` | `A+` | 100 | 17 | 288 | [json](registry/servers/app-akashic-elections.json) |
| 6 | **Chess DNA** · `app.chessdna/chess-dna` | `A+` | 100 | 3 | 141 | [json](registry/servers/app-chessdna-chess-dna.json) |
| 7 | **Dogoda Weather** · `app.dogoda/weather` | `A+` | 100 | 3 | 222 | [json](registry/servers/app-dogoda-weather.json) |
| 8 | **Iljinlab Almanac \(일진랩 날짜 정보\)** · `app.iljinlab/almanac` | `A+` | 100 | 4 | 129 | [json](registry/servers/app-iljinlab-almanac.json) |
| 9 | **Lortu community apps** · `app.lortu/comunidad` | `A+` | 100 | 3 | 147 | [json](registry/servers/app-lortu-comunidad.json) |
| 10 | **Overseen docs** · `app.overseen/overseen-docs` | `A+` | 100 | 2 | 118 | [json](registry/servers/app-overseen-overseen-docs.json) |
| 11 | **Show Sourcing** · `app.showsourcing/calculators` | `A+` | 100 | 5 | 359 | [json](registry/servers/app-showsourcing-calculators.json) |
| 12 | **Tab Organizer App documentation** · `app.taborganizer/docs` | `A+` | 100 | 4 | 127 | [json](registry/servers/app-taborganizer-docs.json) |
| 13 | **Crazy Golf Deals** · `au.com.crazygolfdeals/deals` | `A+` | 100 | 3 | 304 | [json](registry/servers/au-com-crazygolfdeals-deals.json) |
| 14 | **Golfer** · `au.com.golfer/golf` | `A+` | 100 | 4 | 323 | [json](registry/servers/au-com-golfer-golf.json) |
| 15 | **Gîte Surfer** · `be.gitelasemois/gite-surfer` | `A+` | 100 | 2 | 279 | [json](registry/servers/be-gitelasemois-gite-surfer.json) |
<!-- LEADERBOARD_TOP_END -->

<!-- SYNC_INFO_START -->
**19227 servers · 230875 tools · last sync 2026-12-27.**
Last run: 107754 registry entries scanned, 69692 auth-free remote candidates, 1057 returned tools, 433 required authentication, 10 failed (probe cap reached).
Probed newest first by registry publish date, at most 1500 per run and at most 3 listed servers per operator (registrable domain of the remote host).
<!-- SYNC_INFO_END -->

## Methodology and data

**What the sync probes.** [`scripts/sync-registry.mjs`](scripts/sync-registry.mjs) reads the latest version of every entry in the official MCP Registry. It keeps servers that publish an auth-free remote endpoint (streamable HTTP, public host), and runs a live `initialize` → `tools/list` handshake against each one. Candidates are probed newest first by registry publish date, capped per run (default 1,500 probes) and per operator (default 3 listed servers per registrable domain of the remote host). A server is written to [`registry/servers/`](registry/servers/) only if it returns at least one valid tool. The stored tool list is exactly what the server returned. Nothing is invented or edited.

**What it excludes.**

- Servers that are only distributed as packages (npm, PyPI, Docker, …). Packages are never downloaded or run.
- Remotes that require authentication, plus probes that fail or time out. These are counted in the sync summary above but not listed.
- Servers beyond the per-run probe cap or the per-operator cap. They are picked up in later runs or not listed.

**How to read the scores.** Listed servers are scored with the same deterministic engine as the CLI, so a score reflects only the quality of the tool definitions. It does not measure reliability, security of the implementation, or usefulness. The leaderboard is a sample of the public, auth-free part of the registry, not the whole MCP ecosystem. Entries marked "manual entry" were submitted with `--submit` and were not probed live. The counts in the badge and the sync summary come from `registry/servers/` and are regenerated on every sync by [`scripts/generate-ecosystem-artifacts.mjs`](scripts/generate-ecosystem-artifacts.mjs).

## Contributing

- **Get your server listed:** publish it to the official MCP Registry with an auth-free remote and the scheduled sync will probe it. Manual entries can be added with `mcp-benchmark --submit <path> --name <name> --category <category>` (see [CONTRIBUTING.md](CONTRIBUTING.md)).
- **Add a rule:** rules live in [`src/rules/`](src/rules/). See the [rule authoring guide](CONTRIBUTING.md#-2-add-a-new-benchmark-or-linter-rule).
- **Report a scoring problem:** [open an issue](https://github.com/yunusarda-sudo/mcp-benchmark/issues) with the tool definition and the score you expected.
- **Report a vulnerability:** follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 [Yunus Arda Güney](https://github.com/yunusarda-sudo)
