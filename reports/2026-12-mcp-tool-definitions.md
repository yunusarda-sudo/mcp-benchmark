# What 19,227 MCP servers send to the model

*Data: 27 December 2026. Scored with `mcp-benchmark` 1.4.0 plus the union-type fix listed under Unreleased in the [changelog](../CHANGELOG.md).*

> **Correction, 28 December 2026.** An earlier version of this report counted optional parameters written as `anyOf` or `oneOf` with a `null` branch as having no type. It said 1,737 servers (9.0%) had missing parameter types; the correct figure is 653 (3.4%). The share of servers with no findings and the share graded A or A+ rose with it. The published 1.4.0 package still has this bug.

Every MCP tool definition is sent to the model as context. We scored the live `tools/list` output of 19,227 public servers, 230,875 tools in total, to see what most often goes wrong.

**Broken schemas are rare. The common problems are long descriptions and undocumented parameters.** About one server in four (4,863, 25.3%) has no findings at all.

## The five most common findings

A server counts once if at least one of its tools has the finding.

| # | Finding | Servers | Tools | What triggers it |
|---:|:---|---:|---:|:---|
| 1 | Long description (`description.long`) | 10,025 (52.1%) | 67,874 (29.4%) | The tool description is over 400 characters |
| 2 | Undocumented parameters (`schema.parameter-descriptions`) | 7,312 (38.0%) | 48,484 (21.0%) | Fewer than 80% of a tool's parameters are described |
| 3 | Large definition (`catalog.large-definition`) | 5,151 (26.8%) | 18,534 (8.0%) | Over 600 estimated tokens, or over three times the tool's token budget |
| 4 | Undocumented nested parameters (`schema.nested-parameter-descriptions`) | 1,811 (9.4%) | 5,405 (2.3%) | A property inside an object parameter has no description |
| 5 | Missing parameter types (`schema.parameter-types`) | 653 (3.4%) | 2,046 (0.9%) | Parameters have no explicit type |

Of 801,120 top-level parameters, 167,056 (20.9%) have no description.

## Context cost

| | Median | 90th percentile | 99th percentile | Maximum |
|:---|---:|---:|---:|---:|
| Tools per server | 6 | 22 | 103 | 500 |
| Estimated tokens per server | 1,212 | 6,544 | 31,218 | 567,696 |

1,091 servers (5.7%) need more than 10,000 estimated tokens for their definitions alone. Tokens are estimated as characters divided by four, so treat them as relative numbers.

## Security patterns are mostly false alarms

The prompt-override rule matched 17 tools. At least 11 of them are security scanners that describe the attacks they detect. Read a security finding as a prompt to look at the description, not as proof of an attack.

## How to fix the top two

1. **Shorten descriptions.** Say what the tool does and when to use it. Move pricing, changelogs and long examples to your docs.
2. **Describe every parameter.** Include the format, the unit and one example value where they are not obvious.

Check your own server:

```bash
npx mcp-benchmark --url https://example.com/mcp
npx mcp-benchmark -f tools.json --fix   # previews mechanical fixes
```

## Limits of this data

- **It is a sample.** It covers servers in the official MCP Registry with a remote endpoint that needs no authentication. Servers distributed only as packages are not included.
- **It leans towards new servers.** The sync probes the newest entries first. The listed versions were published between 4 November and 27 December 2026.
- **It allows up to three servers per operator.** 720 servers share an identical tool list with at least one other server.
- **Some schemas count as untyped although they constrain the value.** The rule looks for an explicit `type`. Of the 3,211 top-level parameters that still fail it, 1,228 use a `$ref`, which the rule does not follow, and 749 declare only `enum` or `const` values.
- **The thresholds are ours.** The 400-character limit is a rule in this tool, not part of the MCP specification. We did not measure how these findings affect model accuracy.
- **Grades do not separate servers well.** 76.5% get an A or A+, so the individual findings say more than the grade.

## Reproduce it

The numbers come from the registry data in commit [`15babcc5`](https://github.com/yunusarda-sudo/mcp-benchmark/tree/15babcc579e292dec3148a97e861c54ddeaaafb6/registry/servers). From a clone of this repository, on a commit that has both the script and the union-type fix (this version of the report or later):

```bash
npm ci && npm run build
git worktree add ../mcp-data 15babcc579e292dec3148a97e861c54ddeaaafb6
node scripts/ecosystem-findings.mjs ../mcp-data/registry/servers
```

See [Methodology and data](../README.md#methodology-and-data) for how servers are selected.
