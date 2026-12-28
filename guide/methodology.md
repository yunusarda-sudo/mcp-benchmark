# Methodology and data

**What the sync probes.** [`scripts/sync-registry.mjs`](../scripts/sync-registry.mjs) reads the latest version of every entry in the official MCP Registry. It keeps servers that publish an auth-free remote endpoint (streamable HTTP, public host), and runs a live `initialize` → `tools/list` handshake against each one. Candidates are probed newest first by registry publish date, capped per run (default 1,500 probes) and per operator (default 3 listed servers per registrable domain of the remote host). A server is written to [`registry/servers/`](../registry/servers/) only if it returns at least one valid tool. The stored tool list is exactly what the server returned. Nothing is invented or edited.

**What it excludes.**

- Servers that are only distributed as packages (npm, PyPI, Docker, …). Packages are never downloaded or run.
- Remotes that require authentication, plus probes that fail or time out. These are counted in the sync summary in the [README](../README.md#methodology-and-data) but not listed.
- Servers beyond the per-run probe cap or the per-operator cap. They are picked up in later runs or not listed.

**How to read the scores.** Listed servers are scored with the same deterministic engine as the CLI, so a score reflects only the quality of the tool definitions. It does not measure reliability, security of the implementation, or usefulness. The leaderboard is a sample of the public, auth-free part of the registry, not the whole MCP ecosystem. Entries marked "manual entry" were submitted with `--submit` and were not probed live. The counts in the badge and the sync summary come from `registry/servers/` and are regenerated on every sync by [`scripts/generate-ecosystem-artifacts.mjs`](../scripts/generate-ecosystem-artifacts.mjs).
