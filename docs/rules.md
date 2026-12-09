# Rules

Each rule has an id, a severity and the clients it affects. Turn off any rule with `--disable <id>` or `"disable": [...]` in `mcp-gauntlet.json`.

Severities:

- **error**: a client will reject the tool or the whole tool list, or the server breaks the MCP spec.
- **warning**: it works, but badly. The model may misuse the tool, a name gets truncated, or constraints are silently dropped.
- **info**: advice, or something that only matters for an opt-in feature. Hidden unless you pass `--verbose`.

A finding marked `mcp` affects every client, so it counts against all of them in the summary.

The `vscode` client (VS Code with GitHub Copilot) only has rules that VS Code documents itself. So far that is the 128-tool cap in `budget/tool-count`. VS Code's docs (read 2026-12-06) state no limits on tool name length, schema features or description length, so mcp-gauntlet does not guess any. VS Code sends tools to the model the user picks, so also select the clients for the model providers your users are likely to choose.

Rules that rest on a web page are listed in [`sources.json`](sources.json) with the exact passages they rely on. A weekly workflow (`.github/workflows/sources.yml`) re-reads each page and opens one "Rule sources changed" issue when a passage is gone or the page cannot be fetched, so a client's changed limit does not go unnoticed. Every rule that rests on a public page is pinned. These are not, because their only source is an error message or a forum report with no documentation page behind it:

- `budget/tool-count` for OpenAI: the 128-tool cap is known from the API's error (`array_above_max_length`); OpenAI's docs pages do not state it.
- `schema/gemini-enum`: known from Gemini API error reports on discuss.ai.google.dev.
- `schema/gemini-subset`, `schema/typed-properties`: describe how many integrations convert schemas, not a single vendor rule.

## Protocol

### `protocol/tools-list` (error)
mcp-gauntlet first lists tools with the official `@modelcontextprotocol/sdk` client, exactly as clients built on it do. If that client throws (most often because one tool's `inputSchema` has no `"type": "object"`), every client built on it shows **no tools at all**. mcp-gauntlet then re-reads the list leniently, so the other rules can still say which tool caused it.

## Names

### `name/spec` (error, all)
MCP tool names should be 1-128 characters of `A-Z a-z 0-9 _ - .`. Source: MCP specification, *Tools > Tool names*.

### `name/unique` (error / warning)
Duplicate names are an error. Names that differ only by case (`echo` and `Echo`) are a warning, because some clients and most models treat them as the same tool.

### `name/api-charset` (error: Claude, OpenAI)
The Anthropic Messages API takes tool names matching `^[a-zA-Z0-9_-]{1,128}$` (its [*Define tools*](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) page, read 2026-12-09; it used to be `{1,64}`). The OpenAI API takes function names of `a-z, A-Z, 0-9`, underscores and dashes, at most 64 characters (the doc comment in OpenAI's official SDK, which is generated from its API spec). So a dot is an error for both, and a name of 65 to 128 characters only for OpenAI. Some clients rewrite names first, which then breaks any instructions or prompts that mention the original name.

### `name/gemini` (error: Gemini)
Gemini function names must start with a letter or underscore, contain only `a-z A-Z 0-9 _ . : -`, and be at most 64 characters. Google's [`FunctionDeclaration` reference](https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/rest/Shared.Types/FunctionDeclaration) gives the start character and the 64 limit. Its older Vertex AI version listed letters, digits, underscores, dots and dashes; colons come from the Gemini API's own reference and are not yet confirmed against the live API, so mcp-gauntlet gives the benefit of the doubt and accepts them. Firebase's SDK docs list only underscores and dashes, so a name with `.` or `:` may still be rejected by an older client library.

### `name/claude-code-prefix` (error: Claude Code)
Claude Code exposes MCP tools to the model as `mcp__<server>__<tool>`, where `<server>` is the name the user gave the server in their config. The full string must fit in 128 characters, the API's limit. Claude Code's [error reference](https://code.claude.com/docs/en/errors#mcp-tool-name-over-128-characters) lists both outcomes: current versions leave the tool out (`Tool "mcp__<server>__<tool>" is not sent to Claude: its name has <N> characters and the API accepts at most 128`), and where the name does reach the API the request fails with `tools.N.custom.name: String should have at most 128 characters`. (Until late 2026 the limit was 64.) Set `--name` to the alias you tell users to use. The fix tells you the longest tool name that fits.

### `name/cursor-length` (warning: Cursor)
Cursor limits the server name plus the tool name to 60 characters combined. Above that, it warns, and the model sees a truncated name with a hash suffix. Source: Cursor staff on forum.cursor.com ("MCP tool names too long" threads, 2026).

## Schemas

### `schema/root-object` (error, all)
`inputSchema` must be a JSON Schema object with `"type": "object"`. This is required by the MCP spec and enforced by the SDK's client-side parser.

### `schema/valid` (error, all)
The schema must compile. mcp-gauntlet uses JSON Schema 2020-12, the default dialect in current MCP, unless `$schema` names draft-07, draft-06 or draft-04.

### `schema/required-known` (warning, all)
A name in `required` that is not in `properties` can never be supplied correctly. This is usually a renamed field. `required` inside `anyOf`/`oneOf` branches, which refers to the parent's properties, is not flagged.

### `schema/typed-properties` (warning)
A property with no `type` (and no `enum`, `const`, `$ref` or combinator) leaves the model guessing. Gemini often answers with `MALFORMED_FUNCTION_CALL`.

### `schema/array-items` (error: OpenAI, Gemini)
`{"type": "array"}` without `items`. OpenAI rejects the whole request with `array schema missing items`.

### `schema/openai-root` (error: OpenAI)
OpenAI requires function parameters to be an object schema, with no `anyOf`, `oneOf`, `allOf`, `enum` or `not` at the top level.

### `schema/openai-strict` (info: OpenAI)
Strict mode (`strict: true`) needs `additionalProperties: false` on every object and every property listed in `required`. Optional fields become `"type": ["T", "null"]`. This only matters when the client turns strict mode on, so it is a note.

### `schema/gemini-enum` (error: Gemini)
Gemini accepts `enum` only on strings (`enum: only allowed for STRING type`), and rejects empty values (`enum[0]: cannot be empty`). Source: error reports on discuss.ai.google.dev.

### `schema/gemini-subset` (warning: Gemini)
Many Gemini integrations convert tool schemas to the OpenAPI subset that Gemini function declarations use. That subset has no `$ref`, `oneOf`, `allOf`, `not`, `if/then/else`, `patternProperties`, `const` or type arrays (`["string", "null"]` maps to `nullable: true`; a union such as `["boolean", "string"]` has no direct equivalent), and requires objects to have `properties`. Newer Gemini APIs accept more JSON Schema, but many clients still convert, so expect either 400 errors or constraints being silently dropped.

### `schema/output-object` (error, all)
`outputSchema` must have `"type": "object"`, because `structuredContent` is always an object.

## Docs and cost

### `docs/tool-description` (warning)
Models choose tools by description. Missing or very short descriptions (under 12 characters) lead to the tool being ignored or misused.

### `docs/description-length` (warning)
Descriptions longer than the budget (default 1024 characters, set with `budget.descriptionChars`) cost context on every turn, and some clients truncate them.

### `docs/param-description` (info)
Parameters without a `description` or `title`.

### `docs/annotations` (info)
`readOnlyHint` and `destructiveHint` let clients auto-approve safe reads and confirm before deletes.

### `budget/tokens` (warning)
An estimate of what your tool list costs on every request (about 3.5 characters per token of JSON), compared with `budget.totalTokens` (default 8000). The finding names the heaviest tools.

### `budget/tool-count` (error: OpenAI, VS Code; warning)
Clients cap how many tools one request may carry, and that cap is shared by every server the user has enabled. The OpenAI API rejects more than 128 (`Invalid 'tools': array too long. Expected an array with maximum length 128`, error code `array_above_max_length`), so a server with more than 128 tools is an error for OpenAI. VS Code documents the same cap: its docs page [*Use tools with agents*](https://code.visualstudio.com/docs/agents/run/tools) covers the error `Cannot have more than 128 tools per request` in its troubleshooting section (read 2026-12-08; the page moved from `/docs/copilot/chat/chat-tools`, where an FAQ said "A chat request can have a maximum of 128 tools enabled at a time"), so it is an error for the `vscode` client too. The fix mentions VS Code's own ways out: deselecting tools in the tool picker, or the `github.copilot.chat.virtualTools.threshold` setting, which groups large tool sets. Separately, a server with more than `budget.tools` tools (default 40) gets a warning, because it leaves little room for the user's other servers. 40 is a judgement, not a client limit: Cursor used to send only the first 40 tools, but it no longer publishes a fixed number. Set `budget.tools` in `mcp-gauntlet.json` to change it.

## Smoke calls

### `smoke/call` (error)
A configured call failed at the protocol level, returned the wrong `isError`, missed its `contains` or `maxMs` expectation, or returned `structuredContent` that does not match `outputSchema`.

### `smoke/args` (warning)
The example args in your config do not validate against the tool's own `inputSchema`.

## Lockfile changes

Not rules, but reported alongside them:

| Change | Kind |
|-|-|
| Tool, prompt or resource removed | breaking |
| Parameter removed, type narrowed, newly required, or restricted to an enum | breaking |
| Enum values removed | breaking |
| Tool no longer `readOnlyHint` | breaking |
| Tool or optional parameter added, enum values added, type widened | compatible |
| Description changed | compatible |
