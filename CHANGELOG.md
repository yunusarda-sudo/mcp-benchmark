# Changelog

Notable changes to `mcp-benchmark`. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Daily registry data syncs are not listed.

## [Unreleased]

### Added

- A December 2026 report on the most common problems in the registry data, and `scripts/ecosystem-findings.mjs` to reproduce its numbers.

### Fixed

- The GitHub Action failed while installing its dependencies when used with `cmd`, `url` or `config`.
- `--pr-comment` shows tool names, paths and messages as plain text; Markdown and HTML in them no longer render.
- `description.prompt-override` and `description.possible-secret-disclosure` report known quoted injection examples, safety instructions and everyday setup (a single key or token sent to "the server" or copied into a local file) as `info`, with no score penalty, instead of `critical`. Only narrow wordings are lowered, and a lowered finding is still reported. Everyday setup is lowered only when the description is that one directive and opens with its verb, such as "Send" or "Copy"; a leading "Please" or another clause keeps it `critical`. Each description is judged on its own, so a second sentence placed in another field of the same tool can still leave `info`. After a quoted example or detector wording, only some follow-up wordings (such as "now" or "and then") keep the finding `critical`; others are reported as `info`, which does not trip `--fail-on` (#23, #29).
- `description.possible-secret-disclosure` now counts an email address as a destination, and "override these rules" is flagged.
- Words such as "scan" or "prevents" shortly before a prompt override no longer suppress the finding; it is reported as `info`.
- Security rules also match text after NFKC normalisation with invisible characters removed. Invisible characters between letters are reported as the new `description.hidden-characters` warning; hidden Unicode tag text outside a flag emoji is `high`.
- Security rules now read every description in `inputSchema`, under any keyword, including nested properties, array items, `anyOf`/`oneOf`/`allOf` branches and `$defs`/`definitions`, and count them in the score (#30). A schema too deep to serialise now fails with "Tool schema nested too deeply".

## [1.4.0] - 2026-12-22

Scores from earlier versions are not comparable. Check any `--fail-under` threshold before upgrading.

### Changed

- **Breaking:** recalibrated TQI scoring, with a token budget relative to the number of parameters, a lower cap for tools without parameters and higher grade thresholds.
- `--url`, and `url` entries in `--config` files, now connect over Streamable HTTP first. They fall back to legacy HTTP+SSE when the endpoint rejects it with a 4xx status other than 401, 403, 408 or 429.
- **Breaking:** the npm package no longer includes the registry data. `--ecosystem` needs a clone of the repository, passed with `--registry-dir <clone>/registry/servers`.
- `--fix` also removes `required` names with no matching property in open schemas and infers a missing type from enum values.

### Added

- `fetchToolsFromRemoteServer` and `fetchToolsFromStreamableHttpServer` in the JavaScript API. `fetchToolsFromSseServer` is still available and uses SSE only.
- `"type": "sse"` in a client config entry connects over SSE directly.
- `SECURITY.md` and this changelog.

### Fixed

- Security rules no longer flag many benign descriptions, such as negated rules and text about detecting attacks.
- Security rules catch more exfiltration and hidden-action phrasings, including IP address destinations.
- Requires `@modelcontextprotocol/sdk` 1.24.0 or later. The SSE fallback does not work with older versions.
- `--config` passes each server's `env` values to it, so servers that read an API key from there can start.
- SARIF reports and the MCP client handshake now report the installed version instead of 1.3.0.
- The web playground renders registry data and findings as text, which closes a cross-site scripting hole.
- The web playground's cost estimate matches the CLI.

## [1.3.1] - 2026-11-23

### Changed

- Gave the GitHub Action a unique name for GitHub Marketplace.

### Added

- Detection of prompt injection and exfiltration directives in parameter descriptions.
- Detection and auto-fix of boolean `required` on properties.
- Discovery of Cursor's global MCP config.

## [1.3.0] - 2026-11-23

First version on npm.

### Added

- Leaderboard built from live tool definitions in the official MCP Registry.
- Agent skill and Claude Code plugin marketplace entry.

### Removed

- The synthetic ecosystem corpus.

For earlier versions, see the [tags](https://github.com/yunusarda-sudo/mcp-benchmark/tags).

[Unreleased]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.4.0...main
[1.4.0]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.2.0...v1.3.0
