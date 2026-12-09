# Progress

_Last updated: 2026-12-09_

## Current objective

Make mcp-gauntlet the standard pre-release check for MCP servers: one command, in CI, that says which clients will reject a server's tools and why, catches breaking changes, and smoke-tests tool calls.

## Status of capabilities

| Capability | State |
|-|-|
| Client rules for MCP spec, Claude, Claude Code, Cursor, OpenAI, Gemini, VS Code | Implemented and tested against fixture servers. Limits come from docs and reported errors, each cited in docs/rules.md. **Not yet verified against the live APIs** |
| Detecting when the SDK client rejects the whole `tools/list` | Implemented and tested |
| Lockfile with breaking/compatible change detection | Implemented and tested |
| Smoke calls (`isError`, text/regex, latency, `outputSchema`) | Implemented and tested |
| stdio, Streamable HTTP, SSE transports | Implemented; stdio and HTTP tested, SSE tested only through the SDK |
| `--surface` offline checks (inspect dump, `tools/list` result, array) | Implemented and tested |
| GitHub Action (`velutinous/mcp-gauntlet@v0`) | Implemented; dogfooded in this repo's CI on every push |
| npm package `mcp-gauntlet` | 0.2.0 published by hand. Automated publishing is not set up (see blockers) |
| Case study on 10 real servers | Done 2026-12-06, see case-study/README.md |

## Completed

- 0.1.0 and 0.2.0 (2026-12-06): first releases, CI on 3 operating systems, Action, demo server.
- After 0.2.0: `vscode` client, `--surface` for raw `tools/list` files, generated SVG demo, case study.
- 0.3.0 (2026-12-07): released those changes; the npm step of the release workflow no longer fails the release when npm publishing is not configured.

## Important decisions

- **Errors only for documented or reproduced client failures.** Opt-in behaviour (OpenAI strict mode) is info-level; budgets (tokens, description length, tool count) are warnings.
- **Every rule cites a source** in docs/rules.md, so users can check and challenge it.
- **Lockfile stores description hashes,** not text, so it stays small and diffs cleanly.
- **Releases come from a workflow** that tags and releases when `package.json`'s version has no tag. Bump the version and CHANGELOG, merge, and the release happens.
- **npm trusted publishing was dropped** (Luca, 2026-12-06). The workflow still tries `npm stage publish`, marked `continue-on-error`, so adding a trusted publisher on npmjs.com later turns it on with no code change.
- **Rule sources are checked by passage, not by page hash** (2026-12-08). Docs pages change markup, navigation and dates constantly, so a whole-page hash would open an issue nearly every week. `docs/sources.json` pins the exact sentences each rule relies on; the weekly job reports only when one of those disappears.
- **Claude's name limits follow Anthropic's current docs: 128, not 64** (2026-12-09). Pinning the sources found that Anthropic's *Define tools* page now gives `^[a-zA-Z0-9_-]{1,128}$` and Claude Code's error reference says "the API accepts at most 128". OpenAI stays at 64 (its SDK doc comment). `name/api-charset` and `name/claude-code-prefix` were changed to match; the README demo now shows Cursor's 60-character limit instead.
- **Forum posts are pinned when they are the only source** (Cursor's 60-character limit), with a note in sources.json that they are not documentation. Rules whose only source is an API error message are listed as unpinned in docs/rules.md.
- **Case study servers run only on GitHub-hosted runners,** never on a maintainer's machine.

## Test results

- 2026-12-09: rule sources pinned and Claude name limits changed to 128: `npm run lint` clean; `npm test` 69 of 69 passing (Node 22, Linux). The live source check runs only in Actions (no internet in the dev sandbox).
- 2026-12-09: after merging main (PR 12 and 13) into this branch: `npm run lint` clean; `npm test` 67 of 67 passing (Node 22, Linux).
- 2026-12-08: `npm run lint` clean; `npm test` 59 of 59 passing (Node 22, Linux), with two new tests for the `schema/gemini-subset` message and fix.
- 2026-12-08: `npm run lint` clean; `npm test` 65 of 65 passing (Node 22, Linux), including 8 offline tests of the source check.
- 2026-12-07: `npm run lint` clean; `npm test` 57 of 57 passing (Node 22, Linux). CI runs Node 20, 22 and 24 on Linux, macOS and Windows plus a dogfood job.
- 2026-12-06: case study, 10 of 10 servers checked, no error-level findings, 5 warnings assessed.

## Remaining blockers

- **npm lags GitHub releases.** `npx mcp-gauntlet` installs 0.2.0 until a maintainer runs `npm publish` for 0.3.0 (needs Luca's npm 2FA) or sets up a trusted publisher. Checked 2026-12-08: the 0.3.0 release run's npm step failed with E401 (no trusted publisher), so nothing is staged; the run only looked green because of `continue-on-error`.

## Backlog (bounded)

1. Verify the OpenAI, Anthropic and Gemini rules against the live APIs with a small script, and record the results in docs/rules.md.
2. Report the two Gemini schema findings upstream (playwright, sequential-thinking) once reproduced. Needs Luca's review before posting.
3. Resources and prompts checks (only once a client limit for them is documented).

## Next concrete action

Merge the 0.3.0 pull request, confirm the GitHub release appears, then publish 0.3.0 to npm.
