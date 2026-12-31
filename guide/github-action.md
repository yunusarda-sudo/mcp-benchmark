# GitHub Action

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
| `scoring` | `v1` (default) or `v2`. See [Scoring v2](rules.md#scoring-v2-opt-in). |
