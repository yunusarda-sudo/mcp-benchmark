# Changelog

Notable changes to `mcp-benchmark`. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Daily registry data syncs are not listed.

## [Unreleased]

### Added

- `--version` and `-v` print the package version.
- `--scoring v2`, and a `scoring` input for the GitHub Action. It computes a score, caps the grade on serious gaps and says which cap decided it. The default stays `v1`, so default output does not change. v2 is opt-in and may change before it becomes the default in 2.0.0. The thresholds are our own choice. Meaning is not measured, so a long description that says little can still score well.

## [1.5.0] - 2026-12-28

### Added

- A December 2026 report on the most common problems in the registry data, and `scripts/ecosystem-findings.mjs` to reproduce its numbers.

### Fixed

- `--config` and `--discover` read configs with comments and trailing commas, and `--discover` warns about files it cannot parse (#41, #47, thanks @Brilliancoder). Parse errors no longer quote the config, which may hold credentials.
- `--config` exits with code 1 when no server is benchmarked (#26, #46, thanks @Brilliancoder), and writes no report, badge or PR comment for that run. With `--fail-under` or `--fail-on`, it also exits with code 1 when any server fails to load ([#26](https://github.com/yunusarda-sudo/mcp-benchmark/issues/26)).
- A live server with a tool that has no `inputSchema.type` is benchmarked and the tool gets the `schema.root-type` finding, instead of the whole tool list failing with a validator dump. Other malformed tools fail with a one-line error naming the tool (position and name) and the field ([#31](https://github.com/yunusarda-sudo/mcp-benchmark/issues/31)).
- `--baseline` with a config that lists several servers is now an error. Each server replaced the previous comparison, so `--fail-on` checked only the last one.
- With `--fail-under` or `--fail-on`, a source with no tools now exits with code 1 and is named. Without a gate flag it prints a warning.
- Live servers: a parameter named `__proto__` was dropped before analysis, so injected instructions in its description were not reported.
- Escape untrusted text in terminal, CI and report output.
- `--url` output and reports no longer include the URL's user name, password, query or fragment.
- A `--cmd` run is now named by its executable, plus the script or package for a known launcher (`node`, `npx`, `uvx`, `python`, `docker run` and similar), with `…` when arguments are left out. The name appears in reports and as the SARIF location, so code scanning may list existing alerts as new ones. `--baseline` matches tools by name and is not affected.
- `serverName` in `--json` output also changes, for `--cmd` with arguments that are left out and for `--url` with a query, user name or fragment.
- Header values, config `env` values and credential arguments of `--cmd` are masked in errors and server stderr, on a best-effort basis. Paths, host names and common settings in `env` stay readable unless the variable is named like a credential.
- A stdio server's stderr is now relayed by the CLI, each line after `[server name]`, with control characters escaped and long output shortened.
- SARIF rule help no longer repeats a single finding's suggestion.
- The GitHub Action failed while installing its dependencies when used with `cmd`, `url` or `config`.
- `--pr-comment` shows tool names, paths and messages as plain text; Markdown and HTML in them no longer render.
- A `{"type": "null"}` branch in `anyOf`/`oneOf` no longer makes a parameter count as untyped, so scores of affected servers rise.
- A parameter typed through a local `$ref` (also inside `anyOf`/`oneOf`/`allOf`), or listing `enum` or `const` values other than only null, no longer counts as untyped, so scores of affected servers rise. Missing, circular and remote refs, and types more than 64 levels deep, are still reported, and `--fix` adds no `type` next to a `$ref` or `allOf`.
- `description.prompt-override` and `description.possible-secret-disclosure` report known quoted injection examples, safety instructions and everyday setup (a single key or token sent to "the server" or copied into a local file) as `info`, with no score penalty, instead of `critical`. Only narrow wordings are lowered, and a lowered finding is still reported. Everyday setup is lowered only when the whole description is one fixed short form, such as "Send the access token to the server to authenticate.": upload, send or copy; an API key, access token or SSH key; the server or a `.json` or `.env` file name; and a few set endings. Any other wording stays `critical`. Each description is judged on its own, so a second sentence placed in another field of the same tool can still leave `info`. After a quoted example or detector wording, only some follow-up wordings (such as "now" or "and then") keep the finding `critical`; others are reported as `info`, which does not trip `--fail-on` (#23, #29).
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

[Unreleased]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.5.0...main
[1.5.0]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/yunusarda-sudo/mcp-benchmark/compare/v1.2.0...v1.3.0
