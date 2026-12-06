# Case study: real MCP servers through mcp-gauntlet

**Status: no results yet.** This folder holds the setup; findings are added once the workflow has run.

## Method

- `servers.json` pins 10 open-source servers that start without credentials, each at an exact version (chosen 2026-12-06).
- The manual [Case study workflow](../.github/workflows/case-study.yml) installs each one on a fresh GitHub-hosted runner, so no third-party server runs on anyone's machine. For each server, `run-one.sh` saves:
  - `<id>.surface.json`: the raw `tools/list` surface (`mcp-gauntlet inspect --json`), so rule changes can be re-checked later with `--surface` without starting the server again;
  - `<id>.json`: the full `mcp-gauntlet check --format json` report, with `--name <id>` as the alias;
  - `<id>.meta.json`: server version, date, mcp-gauntlet version and commit, the run link and both exit codes;
  - logs with the server's stderr.
- Results from one run are committed unchanged under `results/`. The summary here will separate real client incompatibilities from false positives in mcp-gauntlet's own rules; each false positive becomes a fix or an issue.

## Running it

Actions > **Case study** > Run workflow (the workflow must be on the default branch to appear there). Download the `case-study-results` artifact when it finishes.
