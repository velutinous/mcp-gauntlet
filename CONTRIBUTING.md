# Contributing

Thanks for helping. The most useful contributions are:

1. **A client rule that is wrong or out of date.** Open an issue with the client, its version and the exact error. Rules should cite a source in `docs/rules.md`.
2. **A real server that mcp-gauntlet gets wrong.** A false positive or a missed failure, ideally with the `inspect --json` dump attached.
3. **New rules** for problems you have seen in a real client.

## Development

```bash
npm install
npm test          # builds, then runs the unit tests and the CLI against the fixture servers
npm run lint      # type-check
node dist/cli.js --name acme-tracker -- node examples/demo-server.mjs
npm run demo:svg  # regenerate assets/demo.svg after changing output; a test fails if it is stale
```

Adding a rule:

- Put it in `src/rules/names.ts`, `schema.ts` or `docs.ts`. A rule is `{ id, summary, check(ctx) => Finding[] }`.
- Say which clients it affects, and only report it when those clients are selected.
- Write the message as what will happen to users, and add a `fix` where one is possible.
- Add a passing and a failing case to `test/rules.test.ts`, and document the rule and its source in `docs/rules.md`. If the source is a web page, add it to `docs/sources.json` with the passage the rule depends on, so the weekly source check notices when it changes (`node scripts/check-sources.mjs` runs it locally).

Keep runtime dependencies to the MCP SDK, Ajv and zod.
