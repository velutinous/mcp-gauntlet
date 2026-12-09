<div align="center">

# mcp-gauntlet

**Run your MCP server through every client's rules before your users hit them.**

Claude, Claude Code, Cursor, OpenAI, Gemini and VS Code each reject different tool names and JSON Schema features.<br>
mcp-gauntlet connects to your server like a real client does, and tells you what will break, where, and how to fix it.

[![CI](https://github.com/velutinous/mcp-gauntlet/actions/workflows/ci.yml/badge.svg)](https://github.com/velutinous/mcp-gauntlet/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)

<img src="assets/demo.svg" alt="mcp-gauntlet run against a demo server: Claude, Claude Code, OpenAI and Gemini fail, with each error and its fix" width="850">

</div>

## Why

An MCP server that works in one client can still fail in another:

- `issues.search` works in Cursor and Gemini. **OpenAI and Anthropic reject the dot.**
- `"type": "array"` with no `items` is valid JSON Schema. **OpenAI rejects the whole request.**
- `"enum": [1, 2, 3]` is fine everywhere except **Gemini: `enum: only allowed for STRING type`**.
- A 49-character tool name is fine until it is installed as `acme-tracker`. Then **Cursor's 60-character limit on server name plus tool name** kicks in, and the model sees a truncated, hashed name. A 65-character name works with Claude but **OpenAI rejects it**.
- One tool whose `inputSchema` lacks `"type": "object"` makes the **official TypeScript SDK client reject the entire tool list**. That client sees zero tools, not one broken tool.

You only learn this from bug reports, one client at a time. mcp-gauntlet checks all of them in a single run, in CI, on every pull request.

## Quick start

```bash
# stdio server
npx mcp-gauntlet -- node dist/index.js

# Python server
npx mcp-gauntlet -- uv run my-server

# remote server (Streamable HTTP; add --sse for legacy SSE)
npx mcp-gauntlet --url https://example.com/mcp --header "Authorization: Bearer $TOKEN"
```

It exits `0` when no client is broken, `1` when something will fail, and `2` when it cannot connect. The connect error includes the server's stderr, so a missing API key is easy to spot.

> Pass `--name <alias>` with the name users put in their client config (for example `github`). Claude Code and Cursor build the full tool name from it, so the length checks depend on it.

## What it checks

| | Check | Clients |
|-|-|-|
| **Protocol** | The official SDK client accepts your `tools/list` response at all | all |
| **Names** | MCP spec charset and length; uniqueness and case-only collisions | all |
| | `^[A-Za-z0-9_-]{1,128}$` / `{1,64}`: no dots, max 128 / 64 | Claude / OpenAI |
| | Starts with a letter or `_`, max 64 | Gemini |
| | `mcp__<alias>__<tool>` ≤ 128 | Claude Code |
| | `<alias>` + `<tool>` ≤ 60 | Cursor |
| **Schemas** | Root is `type: object`; schemas compile (2020-12, or draft-07 when declared) | all |
| | `required` lists only properties that exist; every property has a type | all |
| | Arrays declare `items`; no `anyOf`/`oneOf`/`allOf`/`enum`/`not` at the root | OpenAI, Gemini |
| | Strict-mode readiness: closed objects, every field required | OpenAI (note) |
| | `enum` only on strings, no empty values; no `$ref`/`oneOf`/`allOf`/`const`/type arrays; no free-form objects | Gemini |
| | `outputSchema` is an object, and smoke-call `structuredContent` matches it | all |
| **Docs and cost** | Tools have real descriptions; descriptions stay within budget; params are described | all |
| | No more than 128 tools; warn above `budget.tools` (default 40), since every enabled server shares the per-request cap | OpenAI and VS Code (error), all |
| | `readOnlyHint` / `destructiveHint` annotations, so clients know when to ask the user | all |
| | Token cost of the whole tool list, with the heaviest tools named | all |

Run `mcp-gauntlet rules` for the full list. [docs/rules.md](docs/rules.md) explains each rule, why it exists, and where the limit comes from.

## Catch breaking changes with a lockfile

Agents, saved prompts and other people's workflows depend on your tool signatures. Snapshot them:

```bash
npx mcp-gauntlet lock -- node dist/index.js   # writes mcp-gauntlet.lock.json, commit it
```

From then on, every check compares against the lockfile:

```
BREAKING  tool:echo                   Tool removed. Agents and saved workflows that call it will fail.
BREAKING  tool:search_issues#repo     New required parameter. Existing callers do not send it.
BREAKING  tool:search_issues#state    Enum values removed: "closed".
change    tool:search_issues#page     New optional parameter.
```

Breaking changes fail the run unless you pass `--allow-breaking`. When the change is intended, re-run `lock`. The lockfile stores description hashes, not full text, so it stays small and diffs cleanly.

## Smoke calls

Listing tools proves little. Calling them proves more. Add an `mcp-gauntlet.json`:

```json
{
  "server": { "command": "node", "args": ["dist/index.js"] },
  "name": "issues",
  "calls": [
    { "tool": "search_issues", "args": { "query": "crash" }, "expect": { "contains": "/\\d+ match/", "maxMs": 2000 } },
    { "tool": "search_issues", "args": { "query": "" }, "expect": { "error": true } }
  ]
}
```

Each call must:

- succeed (or return `isError: true` when you expect it to);
- contain the expected text (a plain substring, or `/regex/flags`);
- finish within `maxMs`;
- return `structuredContent` that matches the tool's `outputSchema`.

mcp-gauntlet also checks your `args` against the tool's own `inputSchema`, so the example cannot drift from the schema either. A tool that throws a JSON-RPC error instead of returning `isError` is reported too, because clients show the model nothing useful when that happens.

## GitHub Action

```yaml
# .github/workflows/mcp.yml
name: MCP
on: [push, pull_request]
jobs:
  gauntlet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build
      - uses: velutinous/mcp-gauntlet@v0
        with:
          command: node dist/index.js
          name: issues
```

Findings appear as annotations on the run, and a per-client pass/fail table is written to the job summary. To post the table as a PR comment, run the CLI with `--format markdown`.

| Input | Default | |
|-|-|-|
| `command` | | Command that starts a stdio server |
| `url` | | Streamable HTTP URL (start the server in an earlier step) |
| `name` | server name | Alias users register the server under |
| `clients` | all | `mcp,claude,claude-code,cursor,openai,gemini,vscode` |
| `fail-on` | `error` | `error`, `warning` or `info` |
| `allow-breaking` | `false` | Report lockfile breaks without failing |
| `args` | | Extra CLI flags |
| `working-directory` | `.` | Where `mcp-gauntlet.json` and the lockfile live |

## CLI reference

```
mcp-gauntlet [check] [options] -- <command> [args...]
mcp-gauntlet [check] [options] --url <url>
mcp-gauntlet lock    [options] -- <command> [args...]
mcp-gauntlet inspect [options] -- <command> [args...]   tools sorted by token cost (--json to dump)
mcp-gauntlet rules
```

| Option | |
|-|-|
| `--name <alias>` | Name users register the server under |
| `--clients <list>` | Only check these clients |
| `--format <fmt>` | `text`, `json`, `markdown`, `github` |
| `--fail-on <sev>` | Lowest severity that fails the run (default `error`) |
| `--lock <file>` / `--allow-breaking` | Lockfile path / do not fail on breaks |
| `--disable <rules>` | Comma list of rule ids to skip |
| `--surface <file>` | Check saved JSON with no server running: an `inspect --json` dump, a `tools/list` result (`{"tools": [...]}`, bare or in its JSON-RPC response) or a plain array of tools |
| `--header "K: V"` / `--env K=V` | Repeatable, for HTTP and stdio servers |
| `-V, --verbose` | Show info-level notes too |

Every option can also go in `mcp-gauntlet.json`. See [examples/mcp-gauntlet.json](examples/mcp-gauntlet.json).

## Use it as a library

```ts
import { connect, runRules, toLockfile, diffLock } from "mcp-gauntlet";

const session = await connect({ kind: "stdio", command: "node", args: ["dist/index.js"] });
const findings = runRules({
  surface: session.surface,
  serverAlias: "issues",
  clients: new Set(["claude-code", "openai"]),
  budget: { totalTokens: 8000, descriptionChars: 1024 },
});
await session.close();
```

## Try it on the demo server

```bash
git clone https://github.com/velutinous/mcp-gauntlet && cd mcp-gauntlet && npm install
node dist/cli.js --name acme-tracker -- node examples/demo-server.mjs
```

## How accurate are the client rules?

Each rule cites its source in [docs/rules.md](docs/rules.md): an API error message, official documentation, or a client maintainer's statement. Client limits change. If one has moved, please [open an issue](https://github.com/velutinous/mcp-gauntlet/issues/new?template=client-rule.yml) with the error you saw, and the rule will be updated in a patch release. Rules that only matter for opt-in features, such as OpenAI strict mode, are notes, not errors.

## Contributing

Bug reports with a failing server are the most valuable thing you can send. See [CONTRIBUTING.md](CONTRIBUTING.md). `npm test` runs every rule against real stdio servers in `test/fixtures`.

## License

MIT
