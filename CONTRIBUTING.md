# Contributing to MCP Benchmark

Welcome! We are excited to collaborate with the AI and Model Context Protocol (MCP) community to build the definitive, transparent, and reproducible quality standard for LLM tool interfaces.

Whether you want to **list your MCP server on the leaderboard**, **author a new linter or security check**, or **improve automated fixers**, this guide will help you get started quickly.

---

## 🌟 1. Get Your MCP Server on the Leaderboard

The leaderboard ranks tool definitions fetched live from remote servers in the [official MCP Registry](https://registry.modelcontextprotocol.io). Nothing on it is hand-written or generated.

### Option A: Publish to the MCP Registry (recommended)
Publish your server to the [MCP Registry](https://github.com/modelcontextprotocol/registry) with an auth-free `streamable-http` remote over HTTPS. The automated sync (`npm run sync-registry`, see [`scripts/sync-registry.mjs`](scripts/sync-registry.mjs)) runs daily at 02:00 UTC. It runs `initialize` → `tools/list` against the server. When registry data changes, the workflow attempts to push the updates directly to `main`. If that push is rejected, it opens or updates a pull request. The synced entries in `registry/servers/<slug>.json` include a `source` provenance block:

```json
"source": {
  "type": "registry",
  "registry": "registry.modelcontextprotocol.io",
  "name": "io.github.acme/weather",
  "version": "1.3.0",
  "remoteUrl": "https://mcp.acme.example/mcp",
  "fetchedAt": "2026-11-22T06:00:00.000Z",
  "toolsSha256": "<sha256 of the tools array>"
}
```

Do not edit these files by hand; the next sync overwrites them.

### Option B: Manual entry
For servers that cannot be probed (local-only or authenticated), export your real `tools/list` output and run:
```bash
node dist/cli.js --submit my-tools.json \
  --name "My Awesome MCP" \
  --category "Productivity & Notes" \
  --repo "https://github.com/my-org/my-awesome-mcp"
```
This writes `registry/servers/manual-<slug>.json` with `"source": { "type": "manual", "submittedAt": "..." }`, conforming to [`registry/schema.json`](registry/schema.json). The leaderboard labels these as manual entries. Open a pull request with the file. The Validate Server Submission workflow checks added or changed registry files against the schema (including provenance and timestamps) and fails with the filename and field for invalid entries.

---

## 📐 2. Add a New Benchmark or Linter Rule

All rules in `mcp-benchmark` are modular and pluggable under [`src/rules/`](src/rules/). You can view all currently registered rules at any time:
```bash
npm run rules
# or: node dist/cli.js --rules
```

### Rule Categories
- **`naming`**: Tool naming conventions, length restrictions, characters (`src/rules/namingRules.ts`).
- **`schema`**: JSON Schema correctness, required fields, array items, enums, defaults (`src/rules/schemaRules.ts`).
- **`semantic`**: Description adequacy, action verbs, filler phrases (`src/rules/semanticRules.ts`).
- **`security`**: Prompt injection defense, covert instructions, exfiltration patterns (`src/rules/securityRules.ts`).
- **`efficiency`**: Token footprint, oversized schemas, redundant properties (`src/rules/efficiencyRules.ts`).

### Authoring a New Rule
1. Open the relevant file in `src/rules/` (e.g. `src/rules/schemaRules.ts`) or create a new one.
2. Implement the `RuleDefinition` interface:
   ```typescript
   import { RuleDefinition, RuleContext } from './types.js';
   import { ToolDiagnostic } from '../types.js';

   export const myNewRule: RuleDefinition = {
     id: 'schema.disallow-redundant-keys',
     name: 'Avoid duplicate required keys',
     category: 'schema',
     defaultSeverity: 'warning',
     description: 'Checks that inputSchema.required does not contain duplicate entries.',
     suggestion: 'Deduplicate property names in required array.',
     check(ctx: RuleContext): ToolDiagnostic[] {
       // Inspect ctx.tool, ctx.properties, ctx.desc, etc.
       return [];
     },
   };
   ```
3. Export the rule in `ALL_RULES` in `src/rules/index.ts`.
4. Add a test in `test/features.test.js` or `test/community.test.js`.
5. Run tests:
   ```bash
   npm run build && npm test
   ```

---

## 🔧 3. Improve Automated Fixers

The automated fixer (`src/fixer.ts`) powers `--fix` and `--write`, allowing developers to automatically clean conversational fluff, fix missing root types, and repair broken schemas with a single command:
```bash
node dist/cli.js -f my-tools.json --fix --write
```
To contribute a new fix:
- Open [`src/fixer.ts`](src/fixer.ts).
- Add or improve logic inside `fixToolDefinition()`.
- Record changes in the `changes` array with `action` and `detail`.
- Add test coverage in `test/features.test.js`.

---

## 💻 Local Development Workflow

```bash
# 1. Install dependencies
npm ci

# 2. Build TypeScript
npm run build

# 3. Run test suite (Node built-in test runner)
npm test

# 4. Discover local MCP setups on your machine
npm run discover

# 5. Lint a sample file
node dist/cli.js --file examples/sample-mcp-tools.json
```

### Registry data for the site

`docs/ecosystem-data.js` holds the leaderboard data of the web page. It is
generated from `registry/servers` when the site is deployed and is not
committed. To see the leaderboard when you open the site locally, generate it:

```bash
npm run build && npm run generate-ecosystem
```

This also refreshes the generated parts of `README.md` and `LEADERBOARD.md`.
Leave those two out of your commit; the daily sync updates them.

### Browser tests (optional locally)

The static site has a separate Chromium suite for the auditor's user flows,
including a narrow viewport and keyboard tab navigation. It serves the
checked-in `docs/` assets on localhost, with a small fixture for the registry
data, and blocks requests to external origins. No model calls or API keys are required.

After installing dependencies, run:

```bash
npx playwright install chromium --only-shell
npm run test:browser
```

The regular `npm test` command does not run browser tests. CI runs them in
a separate job. On Linux, add `--with-deps` to the install command if system
libraries are missing. If Chromium is already installed, set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path instead.

### Pre-commit Checklist
- [x] Code adheres to TypeScript strict configuration.
- [x] `npm run build` compiles with zero errors.
- [x] `npm test` passes 100%.
- [x] Changes to `dist/` are included in your commit (CI verifies `git diff --exit-code -- dist`).
- [x] PR adheres to conventional or clear commit messages.
