# Changelog

## Unreleased

- `--surface` also accepts a raw `tools/list` result (bare or inside its JSON-RPC response) or a plain array of tools, so you can check a server you cannot run in CI. Files of any other shape get a clear error.

## 0.2.0 (2026-12-06)

- New rule `budget/tool-count`: an error for OpenAI when a server lists more than 128 tools (the API rejects the request), and a warning above `budget.tools` (default 40), because clients share one per-request tool cap across every enabled server.

## 0.1.0 (2026-12-06)

First release.

- 21 rules across the MCP spec, Claude, Claude Code, Cursor, OpenAI and Gemini.
- Detects when the official SDK client rejects the whole `tools/list` response, then still reports the cause.
- Lockfile with breaking and compatible change detection, including nested parameters and enum values.
- Smoke calls with `isError`, text/regex, latency and `outputSchema` checks.
- stdio, Streamable HTTP and SSE transports.
- Text, JSON, Markdown and GitHub annotation output, plus the job summary in Actions.
- Composite GitHub Action.
