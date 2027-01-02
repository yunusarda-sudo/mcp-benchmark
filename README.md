# mcp-benchmark

![A label for sample-mcp-tools.json: grade C, 75 out of 100, 285 tokens. Two of its three tools have parameters without a type or a description.](https://raw.githubusercontent.com/yunusarda-sudo/mcp-benchmark/main/assets/readme-hero.png)

[![npm version](https://img.shields.io/npm/v/mcp-benchmark.svg)](https://www.npmjs.com/package/mcp-benchmark)
[![CI](https://github.com/yunusarda-sudo/mcp-benchmark/actions/workflows/ci.yml/badge.svg)](https://github.com/yunusarda-sudo/mcp-benchmark/actions/workflows/ci.yml)
[![MCP Registry Servers](https://img.shields.io/badge/MCP_Registry-22874_Servers-141212)](LEADERBOARD.md)

A model reads your MCP tool definitions before it can use them. `mcp-benchmark` finds the ones that will confuse it or waste its context, and tells you what to fix.

```bash
npx mcp-benchmark -f tools.json
```

No file at hand? [Try it in the browser](https://mcp-benchmark.yunusardaguney.com/) or look up a server on the [leaderboard](LEADERBOARD.md).

## What it finds

This tool looks fine at a glance:

```json
{
  "name": "send_notification",
  "description": "Send a notification message to a channel.",
  "inputSchema": {
    "required": ["channel"],
    "properties": { "channel": {}, "message": {} }
  }
}
```

It scores 68 out of 100, because the model has to guess what `channel` and `message` are:

```text
send_notification (68/100)
  WARNING schema.root-type               inputSchema missing root type: "object"
  WARNING schema.parameter-types         2 parameters lack explicit JSON primitive types
  WARNING schema.parameter-descriptions  Multiple input parameters lack descriptions
```

The output is shortened here. The real one adds a suggestion to every finding. `--fix` previews the mechanical repairs, and `--fix --write` saves them.

## Use it

| To check | Run |
| :--- | :--- |
| A file | `npx mcp-benchmark -f tools.json` |
| A local server | `npx mcp-benchmark --cmd "node build/index.js"` |
| A remote server | `npx mcp-benchmark --url https://example.com/mcp` |
| Every server in a client config | `npx mcp-benchmark -c ~/.cursor/mcp.json` |
| What the definitions cost | `npx mcp-benchmark -f tools.json --cost` |

It needs Node.js 18 or later. All options and the TypeScript API are in the [command line guide](guide/cli.md). `--scoring v2` is an opt-in, stricter grading that [caps the grade on serious gaps](guide/rules.md#scoring-v2-opt-in).

### In CI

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

`fail-under` stops the build when the score drops below your limit. More inputs, such as baselines and PR comments, are in the [GitHub Action guide](guide/github-action.md).

### In a coding agent

```bash
npx skills add yunusarda-sudo/mcp-benchmark
```

In Claude Code, run `/plugin marketplace add yunusarda-sudo/mcp-benchmark`, then `/plugin install mcp-benchmark@mcp-benchmark`.

## Rules

| Area | Share of the score | Looks at |
| :--- | :---: | :--- |
| Schema | 40% | Types, parameter descriptions, required fields and constraints |
| Description | 35% | Missing, very short or very long text, and filler |
| Tokens | 25% | Size compared with the number of parameters |
| Security | Deduction | Prompt injection, secret disclosure and hidden actions |

The rules are fixed and no model is called, so the same input always gets the same score. Checking a file works offline. `--cmd`, `--url` and `--config` contact only the servers you point them at. Grades, thresholds and every rule ID are in [Scoring and rules](guide/rules.md).

The score covers only the definitions. It does not call the tools or tell you whether a server is safe, reliable or useful.

## Methodology and data

The [leaderboard](LEADERBOARD.md) scores real `tools/list` output from public servers in the official MCP Registry. A scheduled job keeps it up to date.

<!-- SYNC_INFO_START -->
**22874 servers · 270889 tools · last sync 2027-01-02.**
Last run: 114701 registry entries scanned, 75058 auth-free remote candidates, 1008 returned tools, 432 required authentication, 60 failed (probe cap reached).
Probed newest first by registry publish date, at most 1500 per run and at most 3 listed servers per operator (registrable domain of the remote host).
1 of the listed servers are manual community entries (marked "manual entry"), not live probes.
<!-- SYNC_INFO_END -->

See [how servers are chosen and what is left out](guide/methodology.md), or read the report on [the most common problems](reports/2026-12-mcp-tool-definitions.md).

## Contributing

Issues marked [good first issue](https://github.com/yunusarda-sudo/mcp-benchmark/labels/good%20first%20issue) are a good place to start. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to add a rule or a server. If a score looks wrong, [open an issue](https://github.com/yunusarda-sudo/mcp-benchmark/issues) with the tool definition and the score you expected. Report vulnerabilities through [SECURITY.md](SECURITY.md).

[Changelog](CHANGELOG.md) · [MIT license](LICENSE) · Made by [Yunus Arda Güney](https://github.com/yunusarda-sudo)
