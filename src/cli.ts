#!/usr/bin/env node
import { parseArgs } from "node:util";
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { ALL_CLIENTS, type ClientId, type Severity, type Surface } from "./types.js";
import { RULES, runRules } from "./rules/index.js";
import { connect, type Session, type Target } from "./connect.js";
import { diffLock, toLockfile, type Change, type Lockfile } from "./lock.js";
import { runSmoke, type SmokeResult } from "./smoke.js";
import { loadConfig, type Config } from "./config.js";
import { buildReport, formatGithub, formatMarkdown, formatText } from "./report.js";
import { estimateTokens } from "./tokens.js";
import { parseSurface } from "./surface.js";
import { DEFAULT_TOOL_BUDGET } from "./rules/docs.js";

const VERSION: string = createRequire(import.meta.url)("../package.json").version;
const DEFAULT_LOCK = "mcp-gauntlet.lock.json";

const HELP = `mcp-gauntlet ${VERSION}: put an MCP server through every client's rules before your users do.

Usage
  mcp-gauntlet [check] [options] -- <command> [args...]   test a stdio server
  mcp-gauntlet [check] [options] --url <url>              test a Streamable HTTP / SSE server
  mcp-gauntlet lock    [options] -- <command> [args...]   write ${DEFAULT_LOCK}
  mcp-gauntlet inspect [options] -- <command> [args...]   list tools with token costs (--json to dump)
  mcp-gauntlet rules                                      list every rule

Options
  --name <alias>        name users register the server under (default: from server info)
  --clients <list>      comma list of ${ALL_CLIENTS.join(", ")} (default: all)
  --format <fmt>        text | json | markdown | github (default: text; adds github annotations in Actions)
  --fail-on <sev>       error | warning | info (default: error)
  --lock <file>         lockfile to compare against (default: ${DEFAULT_LOCK} if present)
  --allow-breaking      do not fail on breaking changes against the lockfile
  --disable <rules>     comma list of rule ids to skip
  --surface <file>      check saved JSON instead of a live server: an inspect --json
                        dump, a tools/list result, or an array of tools
  --header <k: v>       HTTP header, repeatable (e.g. "Authorization: Bearer $TOKEN")
  --env <K=V>           environment variable for the stdio server, repeatable
  --sse                 use the legacy SSE transport for --url
  --config <file>       config file (default: mcp-gauntlet.json)
  --timeout <ms>        per-request timeout (default: 20000)
  -V, --verbose         also show info-level notes in text output
  -v, --version         print version
  -h, --help            print this help
`;

function fail(msg: string): never {
  process.stderr.write(`mcp-gauntlet: ${msg}\n`);
  process.exit(2);
}

function slug(s: string): string {
  return s.toLowerCase().replace(/^@[^/]+\//, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "server";
}

async function main(argv: string[]): Promise<number> {
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const command = dash === -1 ? [] : argv.slice(dash + 1);

  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    options: {
      name: { type: "string" },
      clients: { type: "string" },
      format: { type: "string" },
      "fail-on": { type: "string" },
      lock: { type: "string" },
      "allow-breaking": { type: "boolean" },
      disable: { type: "string" },
      surface: { type: "string" },
      url: { type: "string" },
      header: { type: "string", multiple: true },
      env: { type: "string", multiple: true },
      sse: { type: "boolean" },
      config: { type: "string" },
      timeout: { type: "string" },
      json: { type: "boolean" },
      verbose: { type: "boolean", short: "V" },
      version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.version) return void process.stdout.write(VERSION + "\n"), 0;
  const sub = positionals[0] ?? "check";
  if (values.help || !["check", "lock", "inspect", "rules"].includes(sub)) return void process.stdout.write(HELP), values.help ? 0 : 2;

  if (sub === "rules") {
    for (const r of RULES) process.stdout.write(`${r.id.padEnd(26)} ${r.summary}\n`);
    process.stdout.write(`${"protocol/tools-list".padEnd(26)} The official SDK client accepts the tools/list response\n`);
    process.stdout.write(`${"smoke/call".padEnd(26)} Configured smoke calls succeed and match outputSchema\n`);
    return 0;
  }

  const { config } = loadConfig(values.config);
  const timeout = Number(values.timeout ?? 20_000);
  const clients = (values.clients ?? config.clients?.join(",") ?? ALL_CLIENTS.join(",")).split(",").map((s) => s.trim()) as ClientId[];
  for (const c of clients) if (!ALL_CLIENTS.includes(c)) fail(`unknown client "${c}" (expected ${ALL_CLIENTS.join(", ")})`);
  const failOn = (values["fail-on"] ?? config.failOn ?? "error") as Severity;
  if (!["error", "warning", "info"].includes(failOn)) fail(`--fail-on must be error, warning or info`);

  // Resolve what to talk to.
  let session: Session | null = null;
  let surface: Surface;
  if (values.surface) {
    const file = resolve(values.surface);
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      fail(`cannot read --surface ${values.surface}: ${(e as Error).message}`);
    }
    try {
      surface = parseSurface(data, file);
    } catch (e) {
      fail(`--surface ${values.surface}: ${(e as Error).message}`);
    }
  } else {
    const target = resolveTarget(values, command, config);
    try {
      session = await connect(target, timeout);
    } catch (e) {
      fail((e as Error).message);
    }
    surface = session.surface;
  }

  try {
    if (sub === "inspect") {
      if (values.json) process.stdout.write(JSON.stringify(surface, null, 2) + "\n");
      else {
        const rows = surface.tools.map((t) => ({ t, n: estimateTokens(t) })).sort((a, b) => b.n - a.n);
        const w = Math.max(4, ...rows.map((r) => r.t.name.length));
        process.stdout.write(`${surface.server.name} ${surface.server.version}\n\n`);
        for (const { t, n } of rows) process.stdout.write(`${t.name.padEnd(w)}  ~${String(n).padStart(5)} tok  ${(t.description ?? "").split("\n")[0].slice(0, 70)}\n`);
        process.stdout.write(`\n${rows.length} tools, ~${rows.reduce((s, r) => s + r.n, 0)} tokens\n`);
      }
      return 0;
    }

    const lockPath = resolve(values.lock ?? config.lockfile ?? DEFAULT_LOCK);
    if (sub === "lock") {
      writeFileSync(lockPath, JSON.stringify(toLockfile(surface), null, 2) + "\n");
      process.stdout.write(`Wrote ${lockPath} (${surface.tools.length} tools)\n`);
      return 0;
    }

    const serverAlias = values.name ?? config.name ?? slug(surface.server.name);
    const disabled = new Set([...(config.disable ?? []), ...(values.disable?.split(",").map((s) => s.trim()) ?? [])]);
    const findings = runRules(
      {
        surface,
        serverAlias,
        clients: new Set(clients),
        budget: { totalTokens: config.budget?.totalTokens ?? 8000, descriptionChars: config.budget?.descriptionChars ?? 1024, tools: config.budget?.tools ?? DEFAULT_TOOL_BUDGET },
      },
      disabled,
    );
    if (session) findings.unshift(...session.findings.filter((f) => !disabled.has(f.rule)));

    let changes: Change[] | null = null;
    if (existsSync(lockPath)) changes = diffLock(JSON.parse(readFileSync(lockPath, "utf8")) as Lockfile, toLockfile(surface));
    else if (values.lock) fail(`lockfile not found: ${lockPath}`);

    let smoke: SmokeResult[] = [];
    if (session && config.calls?.length) {
      const res = await runSmoke(session.client, surface, config.calls, timeout);
      smoke = res.results;
      findings.push(...res.findings);
    }

    const report = buildReport(surface, clients, findings, changes, smoke);
    const inActions = process.env.GITHUB_ACTIONS === "true";
    const format = values.format ?? "text";
    if (format === "json") process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    else if (format === "markdown") process.stdout.write(formatMarkdown(report));
    else if (format === "github") process.stdout.write(formatGithub(report) + "\n");
    else if (format === "text") {
      process.stdout.write(formatText(report, (process.stdout.isTTY === true || !!process.env.FORCE_COLOR) && !process.env.NO_COLOR, values.verbose) + "\n");
      if (inActions) process.stdout.write(formatGithub(report) + "\n");
    } else fail(`unknown format "${format}"`);
    if (inActions && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, formatMarkdown(report));

    const rank = { error: 0, warning: 1, info: 2 };
    const failing = findings.some((f) => rank[f.severity] <= rank[failOn]);
    const breaking = !values["allow-breaking"] && (changes ?? []).some((c) => c.kind === "breaking");
    return failing || breaking ? 1 : 0;
  } finally {
    await session?.close().catch(() => {});
  }
}

function resolveTarget(values: { url?: string; header?: string[]; env?: string[]; sse?: boolean }, command: string[], config: Config): Target {
  const headers = Object.fromEntries((values.header ?? []).map((h) => {
    const i = h.indexOf(":");
    if (i < 1) fail(`bad --header "${h}" (expected "Name: value")`);
    return [h.slice(0, i).trim(), h.slice(i + 1).trim()];
  }));
  const env = Object.fromEntries((values.env ?? []).map((e) => {
    const i = e.indexOf("=");
    if (i < 1) fail(`bad --env "${e}" (expected KEY=value)`);
    return [e.slice(0, i), e.slice(i + 1)];
  }));
  if (values.url) return { kind: "http", url: values.url, headers, transport: values.sse ? "sse" : "streamable" };
  if (command.length) return { kind: "stdio", command: command[0], args: command.slice(1), env };
  const s = config.server;
  if (s && "url" in s) return { kind: "http", url: s.url, headers: { ...(s.headers ?? {}), ...headers }, transport: values.sse ? "sse" : s.transport };
  if (s && "command" in s) return { kind: "stdio", command: s.command, args: s.args ?? [], env: { ...(s.env ?? {}), ...env }, cwd: s.cwd };
  fail("no server given. Pass -- <command>, --url <url>, --surface <file>, or set \"server\" in mcp-gauntlet.json. See --help.");
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => fail((e as Error).stack ?? String(e)),
);
