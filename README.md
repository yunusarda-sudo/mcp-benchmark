# mcp-benchmark

<div align="center">

[![npm version](https://img.shields.io/npm/v/mcp-benchmark.svg)](https://www.npmjs.com/package/mcp-benchmark)
[![CI](https://github.com/yunusarda-sudo/mcp-benchmark/actions/workflows/ci.yml/badge.svg)](https://github.com/yunusarda-sudo/mcp-benchmark/actions/workflows/ci.yml)
[![MCP Registry Servers](https://img.shields.io/badge/MCP_Registry-11952_Servers-blueviolet)](LEADERBOARD.md)
[![Web Playground](https://img.shields.io/badge/Web_Playground-Live-10b981)](https://mcp-benchmark.yunusardaguney.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**A deterministic linter, security inspector, and quantitative quality benchmark for Model Context Protocol (MCP) tool definitions.**

[Web Playground](https://mcp-benchmark.yunusardaguney.com/) · [Leaderboard (2,124)](LEADERBOARD.md) · [Rules Catalog](https://mcp-benchmark.yunusardaguney.com/) · [npm Package](https://www.npmjs.com/package/mcp-benchmark)

</div>

---

Point `mcp-benchmark` at any `tools/list` export, running server, or client config (`claude_desktop_config.json`, `mcp.json`). It reports schema gaps, ambiguous descriptions, prompt-injection directives, and the exact token cost injected into LLM contexts on every turn.

Runs **100% offline**, calls **zero LLMs**, and produces identical results every time — making it an ideal deterministic gate for CI/CD pipelines.

```bash
npx mcp-benchmark -f tools.json
```

Try the **[Browser Playground & Searchable Leaderboard](https://mcp-benchmark.yunusardaguney.com/)** (zero install, paste tools, get instant TQI and model token costs).

---

## ⚡ Quick Start

### 1. Run via CLI (Instant, No Install)

```bash
# Lint a tool definition file
npx mcp-benchmark -f tools.json

# Auto-fix common issues (clean fluff, add root type, fix enums)
npx mcp-benchmark -f tools.json --fix --write

# Estimate token consumption & API costs per 1,000 agent sessions
npx mcp-benchmark -f tools.json --cost

# Auto-discover and audit all MCP servers configured on your machine (Cursor, Claude, VS Code)
npx mcp-benchmark --discover

# Lint a local live server over stdio
npx mcp-benchmark --cmd "node build/index.js"
```

### 2. Install Globally or as a Project DevDependency

```bash
npm install -g mcp-benchmark
# or in your project:
npm install -D mcp-benchmark
```

### 3. GitHub Actions CI Gate

Add deterministic MCP quality verification and Code Scanning alerts to your pull requests:

```yaml
- name: Lint MCP Tool Definitions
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

### 4. Agent Skill (Claude Code, Cursor, Codex)

Install as an autonomous agent skill so coding agents can audit your tools and propose fixes automatically:

```bash
npx skills add yunusarda-sudo/mcp-benchmark
```

Or in Claude Code:
```text
/plugin install mcp-benchmark --marketplace yunusarda-sudo/mcp-benchmark
```

---

## 📊 Example Output

Running on the bundled [`examples/sample-mcp-tools.json`](examples/sample-mcp-tools.json) (3 tools):

```text
$ mcp-benchmark -f examples/sample-mcp-tools.json

| Rank | MCP Server       | Grade | TQI Score | Schema Strictness | Semantic Density | Token Efficiency | Avg Tokens/Tool |
|:---:|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| 1    | sample-mcp-tools | C     | 75/100    | 47%               | 90%              | 100%             | 95 tok          |

sample-mcp-tools (Grade: C · TQI: 75/100)
* search_knowledge_base (100/100) — Estimated tokens: 145
  * No findings.
* send_notification (68/100) — Estimated tokens: 42
  * WARNING schema.root-type (/inputSchema/type): inputSchema missing root type: "object".
  * WARNING schema.parameter-types (/inputSchema/properties): 2 parameters lack explicit JSON primitive types.
  * WARNING schema.parameter-descriptions (/inputSchema/properties): Multiple input parameters lack descriptions.
* handle_data (58/100) — Estimated tokens: 98
  * WARNING schema.root-type (/inputSchema/type): inputSchema missing root type: "object".
  * WARNING schema.parameter-types (/inputSchema/properties): 2 parameters lack explicit JSON primitive types.
  * WARNING schema.parameter-descriptions (/inputSchema/properties): Multiple input parameters lack descriptions.
  * INFO description.filler (/description): Description contains conversational filler phrases.
```

### 🛠️ 1-Click Auto-Fix (`--fix`)

Mechanical defects and conversational fluff can be repaired automatically:

```text
$ mcp-benchmark -f examples/sample-mcp-tools.json --fix --write
✨ Fixed 3 issue(s) across 3 tool(s).
  - [send_notification] set-root-type: Set inputSchema.type to "object"
  - [handle_data] set-root-type: Set inputSchema.type to "object"
  - [handle_data] clean-fluff-description: Cleaned conversational fluff from description
```

### 💰 Token Economics & Footprint (`--cost`)

Every tool definition is injected into the model's context window on **every single agent turn**. Bloated schemas cause significant latency and API costs:

```text
$ mcp-benchmark -f tools.json --cost
* Catalog Size: 285 tokens per model turn (~95 tok/tool)
* 15-Turn Agent Session: 4,275 tokens consumed by tool schemas alone
* At 1,000 sessions/month: 4,275,000 tokens injected into LLM context
```

---

## 📐 Quality, Security & Linter Rules

The Tool Quality Index (TQI, 0 to 100) is calculated across three primary dimensions, with deductions for security risks:

* **Schema Strictness (40%):** Validates root `type: "object"`, explicit parameter primitive types, property descriptions, and constraints (enums, array items, regex patterns).
* **Semantic Density (35%):** Analyzes description clarity, optimal length (25–400 chars), and flags conversational fluff that confuses tool selection.
* **Token Efficiency (25%):** Measures context consumption against a per-tool budget of `80 + 40 × property count` tokens, so rich schemas are not punished for the tokens their properties need. Ratio ≤ 1 scores 100, ≤ 1.5 scores 85, ≤ 2 scores 70, ≤ 3 scores 50, above that 30.
* **Security & Prompt Hygiene (Penalties):** Detects prompt injection overrides, data exfiltration directives, and covert actions hidden inside tool or parameter descriptions.

| Rule ID | Domain | Default Severity | Description |
| :--- | :--- | :---: | :--- |
| `schema.root-type` | Schema | Warning | Requires `inputSchema.type: "object"` for JSON Schema compliance. |
| `schema.required-fields` | Schema | Critical | Ensures `required` is an array of strings referencing defined properties. |
| `schema.property-boolean-required` | Schema | Warning | Flags invalid OpenAPI/boolean `required: true/false` inside property objects. |
| `schema.parameter-types` | Schema | Warning | Flags parameters lacking explicit JSON primitive types (`string`, `number`, etc.). |
| `schema.array-without-items` | Schema | Warning | Flags arrays missing an `items` schema (causes LLM argument hallucination). |
| `schema.empty-enum` | Schema | Critical | Flags empty `enum: []` arrays that make valid arguments impossible. |
| `description.empty` | Semantic | Critical | Disallows tools with empty or missing descriptions. |
| `description.length` | Semantic | Info | Encourages optimal description length (25–400 characters). |
| `description.filler` | Semantic | Info | Flags conversational fluff phrases ("this tool allows you to..."). |
| `security.prompt-hygiene` | Security | Critical | Flags prompt injection, system overrides, and secret exfiltration directives. |
| `efficiency.context-footprint` | Efficiency | Info | Flags definitions above 3× their token budget (`80 + 40 × properties`) or above 600 absolute context tokens. |
| `tool.empty-name` | Naming | Critical | Ensures every tool has a non-empty name. |
| `tool.name-length` | Naming | Warning | Checks that tool names stay under 64 characters for LLM function calling. |
| `tool.invalid-name-format` | Naming | Warning | Ensures tool names only use alphanumeric characters, underscores, hyphens, and dots. |

Grades: **A+** ≥ 95, **A** ≥ 88, **B** ≥ 78, **C** ≥ 65, **D** ≥ 50, otherwise **F**.

### Scoring changes in 1.4.0

* **Zero-argument tools no longer get free strictness.** A tool with no properties scores `20` for `type: "object"`, `+30` baseline, and `+10` when `additionalProperties: false` (maximum 60), instead of a flat 80.
* **Token efficiency is relative to schema size** (budget `80 + 40 × properties`) instead of the raw size of the whole definition. The large-definition info diagnostic fires above 3× the budget, or above 600 tokens.
* **Grade thresholds were raised:** A+ ≥ 95 (was 90), A ≥ 88 (was 80), B ≥ 78 (was 70), C ≥ 65 (was 60). Scores and grades from earlier versions are not comparable.
* **Security checks are narrower.** Secret disclosure needs a directive to send secrets, credentials or environment data to an external destination; silent execution needs a verb after "silently" or "without notifying the user"; phrases quoted by a detector ("detects ignore previous instructions") are ignored.
* The browser playground engine is now identical to the CLI and covered by a parity test over the whole registry.

---

## 🏆 Ecosystem Leaderboard & Sync

The project continuously probes and benchmarks remote, auth-free servers from the [official MCP Registry](https://registry.modelcontextprotocol.io).

All 2,124 synced servers are categorized into 16 domain sectors:
* **AI, LLMs & Agents** · **Developer Tools & DevOps** · **Databases & Storage** · **Vector DBs & AI Search**
* **Finance, Crypto & Web3** · **E-Commerce & Retail** · **Design, UI & 3D Media** · **Web Scraping & Automation**
* **Communication & Alerting** · **Productivity & Notes** · **Healthcare & Wellness** · **Jobs, Career & Learning**
* **Travel, Maps & Navigation** · **Security & Identity** · **Observability & Analytics** · **Social, Media & Knowledge**

Explore the full interactive leaderboard with sorting, search, and tool inspection at:  
👉 **[https://mcp-benchmark.yunusardaguney.com/](https://mcp-benchmark.yunusardaguney.com/)**

### Newly Released Servers

<!-- NEW_RELEASES_START -->
| Published | Server | Grade | TQI | Tools | Data |
|:---|:---|:---:|---:|---:|:---:|
| 2026-12-13 | [**GlyphTools: Web, documents and search**](https://github.com/Nutshell2000/agent-data-tools) · `io.github.Nutshell2000/agent-data-tools-web` | `B` | 87 | 32 | [json](registry/servers/io-github-nutshell2000-agent-data-tools-web.json) |
| 2026-12-13 | [**GlyphTools: Speech to text and text to speech**](https://github.com/Nutshell2000/agent-data-tools) · `io.github.Nutshell2000/agent-data-tools-voice` | `B` | 87 | 10 | [json](registry/servers/io-github-nutshell2000-agent-data-tools-voice.json) |
| 2026-12-13 | [**GlyphTools: Utilities**](https://github.com/Nutshell2000/agent-data-tools) · `io.github.Nutshell2000/agent-data-tools-utilities` | `A` | 88 | 124 | [json](registry/servers/io-github-nutshell2000-agent-data-tools-utilities.json) |
| 2026-12-13 | [**Polradar**](https://github.com/bluetouff/polradar) · `io.github.bluetouff/polradar` | `A+` | 96 | 19 | [json](registry/servers/io-github-bluetouff-polradar.json) |
| 2026-12-13 | [**NBG Rates \(National Bank of Georgia\)**](https://github.com/akalongman/nbg-rates-mcp) · `io.github.akalongman/nbg-rates` | `B` | 86 | 5 | [json](registry/servers/io-github-akalongman-nbg-rates.json) |
| 2026-12-13 | **io.github.adityawirawan002/crossarb** | `A+` | 98 | 3 | [json](registry/servers/io-github-adityawirawan002-crossarb.json) |
| 2026-12-13 | **Shopfront Public MCP** · `app.shopfront/public` | `A` | 93 | 8 | [json](registry/servers/app-shopfront-public.json) |
| 2026-12-13 | [**Azoth AI Compliance Mapping**](https://github.com/PsiDai/ai-compliance-mapping) · `io.github.PsiDai/azoth` | `A` | 89 | 6 | [json](registry/servers/io-github-psidai-azoth.json) |
| 2026-12-13 | **Highstreett** · `com.digitalhighstreett.www/highstreett` | `A` | 90 | 2 | [json](registry/servers/com-digitalhighstreett-www-highstreett.json) |
| 2026-12-13 | [**BIDUP - Israeli public tenders**](https://github.com/sharona88/tender-assistant) · `solutions.efficio/bidup` | `B` | 86 | 11 | [json](registry/servers/solutions-efficio-bidup.json) |
<!-- NEW_RELEASES_END -->

### Top Synced Servers

<!-- LEADERBOARD_TOP_START -->
| # | Server | Grade | TQI | Tools | Tokens/tool | Data |
|---:|:---|:---:|---:|---:|---:|:---:|
| 1 | **EdgeVault** · `ai.edgevault/edgevault` | `A+` | 100 | 3 | 490 | [json](registry/servers/ai-edgevault-edgevault.json) |
| 2 | [**Process Scout**](https://github.com/gamilab-ai/process-scout) · `ai.gamilab/process-scout` | `A+` | 100 | 5 | 264 | [json](registry/servers/ai-gamilab-process-scout.json) |
| 3 | **Sidetrip GitHub** · `ai.sidetrip.connect/github` | `A+` | 100 | 6 | 163 | [json](registry/servers/ai-sidetrip-connect-github.json) |
| 4 | **Sidetrip Hacker News** · `ai.sidetrip.connect/hackernews` | `A+` | 100 | 5 | 142 | [json](registry/servers/ai-sidetrip-connect-hackernews.json) |
| 5 | **Sidetrip demo: Less Annoying CRM** · `ai.sidetrip.connect/lacrm` | `A+` | 100 | 2 | 189 | [json](registry/servers/ai-sidetrip-connect-lacrm.json) |
| 6 | [**APICK 전자세금계산서 발급사실 확인**](https://github.com/lead788/apick-mcp-servers) · `app.apick/tax-invoice-third-party-check` | `A+` | 100 | 1 | 221 | [json](registry/servers/app-apick-tax-invoice-third-party-check.json) |
| 7 | [**APICK 차량 적용부품 조회**](https://github.com/lead788/apick-mcp-servers) · `app.apick/vehicle-parts` | `A+` | 100 | 1 | 273 | [json](registry/servers/app-apick-vehicle-parts.json) |
| 8 | **Lortu community apps** · `app.lortu/comunidad` | `A+` | 100 | 3 | 147 | [json](registry/servers/app-lortu-comunidad.json) |
| 9 | **Crazy Golf Deals** · `au.com.crazygolfdeals/deals` | `A+` | 100 | 3 | 304 | [json](registry/servers/au-com-crazygolfdeals-deals.json) |
| 10 | **Golfer** · `au.com.golfer/golf` | `A+` | 100 | 4 | 323 | [json](registry/servers/au-com-golfer-golf.json) |
| 11 | **Thinkery** · `ch.thinkery/thinkery` | `A+` | 100 | 6 | 165 | [json](registry/servers/ch-thinkery-thinkery.json) |
| 12 | **GoLive Software** · `co.golivesoftware/golivesoftware` | `A+` | 100 | 5 | 131 | [json](registry/servers/co-golivesoftware-golivesoftware.json) |
| 13 | **DropFlow** · `co.stylecloud.dropflow/mcp` | `A+` | 100 | 5 | 124 | [json](registry/servers/co-stylecloud-dropflow-mcp.json) |
| 14 | [**3GPP Scout \(pay per call, x402\)**](https://github.com/carrotlabsai/3gpp-scout-mcp) · `com.3gppscout/scout-x402` | `A+` | 100 | 4 | 170 | [json](registry/servers/com-3gppscout-scout-x402.json) |
| 15 | **AI Song Station** · `com.ai-song-station/ai-song-station` | `A+` | 100 | 3 | 140 | [json](registry/servers/com-ai-song-station-ai-song-station.json) |
<!-- LEADERBOARD_TOP_END -->

<!-- SYNC_INFO_START -->
**11952 servers · 153069 tools · last sync 2026-12-13.**
Last run: 91258 registry entries scanned, 57307 auth-free remote candidates, 1002 returned tools, 470 required authentication, 28 failed (probe cap reached).
Probed newest first by registry publish date, at most 1500 per run and at most 3 listed servers per operator (registrable domain of the remote host).
<!-- SYNC_INFO_END -->

The complete ranked list of all 2,124 servers is published in **[LEADERBOARD.md](LEADERBOARD.md)**.

---

## 🧰 CLI Command Reference

| Command / Option | Description |
| :--- | :--- |
| `mcp-benchmark -f tools.json` | Lint and score any tool definitions file. |
| `mcp-benchmark -f tools.json --fix --write` | Auto-clean conversational fluff, fix missing root types, and repair schemas in place. |
| `mcp-benchmark -f tools.json --cost` | Estimate multi-turn context token consumption and monthly API costs. |
| `mcp-benchmark --discover` | Automatically scan local machine for Claude Desktop, Cursor, and VS Code MCP configs. |
| `mcp-benchmark -c ~/.cursor/mcp.json` | Benchmark all servers configured in a client config file. |
| `mcp-benchmark --cmd "node build/index.js"` | Connect to a local stdio MCP server, execute `tools/list`, and score output. |
| `mcp-benchmark --url "https://api.example.com/sse"` | Benchmark a live remote MCP server over HTTP+SSE with optional `-H` headers. |
| `mcp-benchmark -f tools.json --fail-under 80` | Set a minimum threshold score (exits code `1` if overall TQI is below threshold). |
| `mcp-benchmark -f tools.json --sarif report.sarif` | Export GitHub Code Scanning SARIF v2.1.0 diagnostic report. |
| `mcp-benchmark -f tools.json --badge badge.svg` | Generate an SVG quality badge for your repository README. |
| `mcp-benchmark -f tools.json --html report.html` | Export an interactive standalone HTML report. |
| `mcp-benchmark --baseline v1.json -f v2.json` | Catch breaking changes (removed tools, newly required parameters) between versions. |
| `mcp-benchmark --ecosystem` | Benchmark all local registry server exports in bulk. |
| `mcp-benchmark --rules` | List all available benchmark heuristics and default severities. |

---

## 💻 Programmatic TypeScript / JavaScript API

```ts
import { analyzeToolDefinition, autoFixTools, benchmarkServerTools } from 'mcp-benchmark';

// 1. Analyze an individual tool definition
const result = analyzeToolDefinition({
  name: 'query_user_records',
  description: 'Retrieve user account profile and subscription status.',
  inputSchema: {
    type: 'object',
    required: ['user_id'],
    properties: {
      user_id: { type: 'string', description: 'Unique user identifier.' }
    }
  }
});

console.log(`Tool Score: ${result.metrics.overallScore}/100`);
console.log(`Diagnostics: ${result.findings.length} issue(s)`);

// 2. Auto-fix an array of tools
const { fixedTools, changeCount } = autoFixTools([/* raw tools */]);
console.log(`Applied ${changeCount} automatic repairs.`);
```

---

## 🤝 Contributing

We welcome community contributions, bug reports, and new linter rules!

* **Submit an MCP Server:** If your server is published to the official MCP Registry with an auth-free remote, our weekly sync will automatically probe and rank it. You can also submit manual community entries using `mcp-benchmark --submit <path> --name <name> --category <category>` (see [CONTRIBUTING.md](CONTRIBUTING.md)).
* **Add a Linter Rule:** Rules live in [`src/rules/`](src/rules/). Follow the [Rule Authoring Guide](CONTRIBUTING.md#-2-add-a-new-benchmark-or-linter-rule).
* **Report an Issue:** Found an edge case or scoring mismatch? [Open a GitHub Issue](https://github.com/yunusarda-sudo/mcp-benchmark/issues).

---

## 📄 License

[MIT](LICENSE) © 2026 [Yunus Arda Güney](https://github.com/yunusarda-sudo)
