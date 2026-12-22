# Security Policy

## Supported versions

Security fixes go into the latest release only.

## Reporting a vulnerability

Please do not open a public issue for a vulnerability.

Report it through GitHub: open the repository's [Security tab](https://github.com/yunusarda-sudo/mcp-benchmark/security) and choose **Report a vulnerability**. If that option is not available, open an issue that only asks for a private contact, without any details.

Include the version, the command or input that triggers the problem, and what an attacker could do with it.

## What to know before running it

- `--file` runs offline and does not execute anything from the file.
- `--cmd` runs the command you give it, and `--config` starts every local server in the config file. Use them only with servers you trust.
- `--url` and `--config` connect to the endpoints you specify and send them the headers you configure.
- A high score is not a security audit. The security rules match known patterns in tool descriptions and do not inspect a server's code or behavior.

## Scope

Examples of what to report: code execution from a tool definitions file, script injection in the HTML report or web playground, and leaked request headers.

A malicious description that the rules miss is a detection gap, not a vulnerability. Please open a normal issue for those.
