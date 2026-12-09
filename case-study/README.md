# Case study: real MCP servers through mcp-gauntlet

**Status: first run complete (2026-12-06).** Results are in [`results/`](results/) and summarised below.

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

## Results: run of 2026-12-06

[Workflow run 47671549506](https://github.com/velutinous/mcp-gauntlet/actions/runs/47671549506), mcp-gauntlet 0.2.0 at commit c8158a4, all clients selected, `--fail-on error`. All 10 servers started and answered `tools/list` on a fresh runner. An earlier run on `main` ([47671359873](https://github.com/velutinous/mcp-gauntlet/actions/runs/47671359873)) gave the same exit codes.

| Server | Package | Version | Tools | ~Tokens | Errors | Warnings | Notes |
|-|-|-|-|-|-|-|-|
| chrome-devtools | `chrome-devtools-mcp` | 1.15.0 | 33 | 8925 | 0 | 2 | 25 |
| context7 | `@upstash/context7-mcp` | 4.9.5 | 2 | 1499 | 0 | 1 | 2 |
| everything | `@modelcontextprotocol/server-everything` | 2.4.1 | 16 | 2136 | 0 | 0 | 16 |
| fetch | `mcp-server-fetch` | 2026.12.5 | 1 | 385 | 0 | 0 | 1 |
| filesystem | `@modelcontextprotocol/server-filesystem` | 2.4.2 | 16 | 4025 | 0 | 0 | 16 |
| git | `mcp-server-git` | 2026.12.5 | 14 | 2322 | 0 | 0 | 14 |
| memory | `@modelcontextprotocol/server-memory` | 2.2.3 | 9 | 2347 | 0 | 0 | 9 |
| playwright | `@playwright/mcp` | 0.0.86 | 25 | 5296 | 0 | 1 | 20 |
| sequential-thinking | `@modelcontextprotocol/server-sequential-thinking` | 2.2.1 | 1 | 637 | 0 | 1 | 1 |
| time | `mcp-server-time` | 2026.12.5 | 3 | 587 | 0 | 0 | 3 |

"Notes" are info-level findings. Every one of them is `schema/openai-strict`: the schema is not ready for OpenAI's opt-in strict mode. That matters only to people who turn strict mode on, so it is not counted as a problem.

### What we found

**No server fails any client at error level.** These are popular, actively maintained servers, so this is mainly evidence that mcp-gauntlet does not raise false alarms on good servers. It does not show that the servers work in every client: the client rules come from documentation and reported errors, and have not yet been checked against the live APIs (backlog item 1 in [PROGRESS.md](../PROGRESS.md)).

The five warnings, and what we think of each:

| Server | Rule | Finding | Assessment |
|-|-|-|-|
| playwright | `schema/gemini-subset` | `browser_drop` parameter `data` is a free-form object with no `properties` | **Candidate upstream report.** Gemini's function declarations reject or mishandle empty object schemas. Not yet reproduced against the Gemini API. |
| sequential-thinking | `schema/gemini-subset` | Uses the JSON Schema type array `["boolean","string"]` on `nextThoughtNeeded` and two other flags | **Candidate upstream report**, same caveat. Many Gemini integrations convert to the OpenAPI subset, whose `nullable` flag covers only `["T","null"]`, so a boolean-or-string union has no direct equivalent there. |
| chrome-devtools | `budget/tokens` | 33 tool definitions cost about 8,900 tokens per request | Against mcp-gauntlet's default budget of 8,000, not a client limit. A fair design note, not a bug. |
| chrome-devtools | `docs/description-length` | `get_css_styles` description is 1,124 characters | Against the default 1,024-character budget. Some clients truncate long descriptions; not verified for this tool. |
| context7 | `docs/description-length` | `resolve-library-id` description is 1,839 characters | Same as above. |

No warning turned out to be a bug in mcp-gauntlet's own rules on this sample. One message was misleading, though: in the committed `sequential-thinking.json` (produced by 0.2.x), the finding says "type arrays like `[\"string\",\"null\"]`" and suggests `"nullable": true`, which is a fixed example that does not match this server's `["boolean","string"]`. Later versions name the actual type array and where it is, and only suggest `nullable` for `["T","null"]` pairs. The committed results are left as they were produced.

### How these files were produced

The canonical output is the run's `case-study-results` artifact. The files here were taken from the same run's job log, where `run-one.sh` also prints them, because the artifact store was not reachable from the environment that committed them. One string was changed: GitHub's log masking replaced part of an example `Authorization` header inside a `chrome-devtools` parameter description with `***`, which broke the JSON. The closing quote was restored so the file parses. That description is shorter here than in the original, so its character counts are approximate.
