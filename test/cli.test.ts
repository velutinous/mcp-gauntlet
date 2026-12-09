import { describe, expect, it, beforeAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(__dirname, "..");
const cli = join(root, "dist/cli.js");
const fixture = join(root, "test/fixtures/server.mjs");

function run(args: string[], cwd = root, env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", NO_COLOR: "1", ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeAll(() => {
  execFileSync("npm", ["run", "build"], { cwd: root, shell: true, stdio: "ignore" });
});

describe("cli against real servers", () => {
  it("passes a well-built server", () => {
    const r = run(["--", "node", fixture, "good"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("fixture-good 1.0.0");
    expect(r.out).toMatch(/✔ Claude Code/);
    expect(r.out).toMatch(/✔ VS Code/);
    expect(r.out).toContain("0 errors");
  });

  it("fails a broken server with findings for each client", () => {
    const r = run(["--format", "json", "--", "node", fixture, "bad"]);
    expect(r.code).toBe(1);
    const report = JSON.parse(r.out);
    const rules = new Set(report.findings.map((f: { rule: string }) => f.rule));
    for (const id of ["protocol/tools-list", "name/api-charset", "name/claude-code-prefix", "schema/root-object", "schema/openai-root", "schema/array-items", "schema/gemini-enum", "schema/required-known", "name/unique"]) expect(rules).toContain(id);
  });

  it("--clients narrows what can fail", () => {
    const r = run(["--clients", "gemini", "--disable", "protocol/tools-list,schema/root-object,schema/required-known,name/unique,schema/gemini-enum,schema/array-items,docs/tool-description,schema/typed-properties,name/gemini", "--format", "json", "--", "node", fixture, "bad"]);
    const report = JSON.parse(r.out);
    expect(report.findings.filter((f: { severity: string }) => f.severity === "error")).toEqual([]);
    expect(r.code).toBe(0);
  });

  it("writes a lockfile and catches breaking changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "gauntlet-"));
    expect(run(["lock", "--", "node", fixture, "good"], dir).code).toBe(0);
    const lock = JSON.parse(readFileSync(join(dir, "mcp-gauntlet.lock.json"), "utf8"));
    expect(Object.keys(lock.tools)).toEqual(["echo", "search_issues"]);
    const same = run(["--", "node", fixture, "good"], dir);
    expect(same.code).toBe(0);
    expect(same.out).toContain("No changes against lockfile");
    const next = run(["--", "node", fixture, "v2"], dir);
    expect(next.code).toBe(1);
    expect(next.out).toContain("BREAKING  tool:echo  Tool removed");
    expect(next.out).toContain("BREAKING  tool:search_issues#repo  New required parameter");
    expect(run(["--allow-breaking", "--", "node", fixture, "v2"], dir).code).toBe(0);
  });

  it("runs smoke calls from config and validates structuredContent", () => {
    const dir = mkdtempSync(join(tmpdir(), "gauntlet-"));
    writeFileSync(join(dir, "mcp-gauntlet.json"), JSON.stringify({
      server: { command: "node", args: [fixture, "good"] },
      calls: [
        { tool: "echo", args: { text: "hello" }, expect: { contains: "/^hel+o$/" } },
        { tool: "search_issues", args: { query: "boom" }, expect: { error: true } },
        { tool: "search_issues", args: { query: "wrongshape" } },
        { tool: "missing_tool" },
      ],
    }));
    const r = run(["--format", "json"], dir);
    expect(r.code).toBe(1);
    const report = JSON.parse(r.out);
    expect(report.smoke.map((s: { ok: boolean }) => s.ok)).toEqual([true, true, false, false]);
    expect(report.smoke[2].detail).toContain("structuredContent does not match outputSchema: data/count must be integer");
  });

  it("emits markdown and GitHub annotations", () => {
    const md = run(["--format", "markdown", "--", "node", fixture, "bad"]).out;
    expect(md).toContain("| MCP spec | Claude | Claude Code | Cursor | OpenAI | Gemini | VS Code |");
    expect(md).toContain("❌");
    const dir = mkdtempSync(join(tmpdir(), "gauntlet-"));
    const summary = join(dir, "summary.md");
    writeFileSync(summary, "");
    const gh = run(["--", "node", fixture, "bad"], root, { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary });
    expect(gh.out).toMatch(/^::error title=name\/api-charset tool:files\.read::/m);
    expect(readFileSync(summary, "utf8")).toContain("### mcp-gauntlet");
  });

  it("round-trips a saved surface through inspect --json", () => {
    const dir = mkdtempSync(join(tmpdir(), "gauntlet-"));
    const dump = run(["inspect", "--json", "--", "node", fixture, "good"]).out;
    writeFileSync(join(dir, "surface.json"), dump);
    const r = run(["--surface", join(dir, "surface.json")], dir);
    expect(r.code).toBe(0);
    expect(run(["inspect", "--", "node", fixture, "good"]).out).toMatch(/search_issues\s+~\s*\d+ tok/);
  });

  it("checks a plain tools/list result or a bare array of tools with --surface", () => {
    const dir = mkdtempSync(join(tmpdir(), "gauntlet-"));
    const { tools } = JSON.parse(run(["inspect", "--json", "--", "node", fixture, "bad"]).out);
    writeFileSync(join(dir, "listed.json"), JSON.stringify({ tools }));
    writeFileSync(join(dir, "bare.json"), JSON.stringify(tools));
    for (const f of ["listed.json", "bare.json"]) {
      const r = run(["--format", "json", "--surface", join(dir, f)], dir);
      expect(r.code).toBe(1);
      const report = JSON.parse(r.out);
      expect(report.surface.server).toEqual({ name: f.replace(".json", ""), version: "unknown" });
      expect(report.findings.map((x: { rule: string }) => x.rule)).toContain("name/api-charset");
    }
  });

  it("rejects a --surface file of the wrong shape with exit code 2", () => {
    const dir = mkdtempSync(join(tmpdir(), "gauntlet-"));
    writeFileSync(join(dir, "wrong.json"), JSON.stringify({ hello: "world" }));
    writeFileSync(join(dir, "broken.json"), "{ not json");
    const wrong = run(["--surface", join(dir, "wrong.json")], dir);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain('expected an inspect --json dump, a tools/list result {"tools": [...]} or an array of tools');
    const broken = run(["--surface", join(dir, "broken.json")], dir);
    expect(broken.code).toBe(2);
    expect(broken.err).toContain("cannot read --surface");
  });

  it("explains connection failures and bad usage with exit code 2", () => {
    const r = run(["--", "node", "-e", "console.error('missing API_KEY'); process.exit(1)"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("missing API_KEY");
    expect(run(["--clients", "netscape", "--", "node", fixture]).code).toBe(2);
    expect(run([], mkdtempSync(join(tmpdir(), "gauntlet-"))).err).toContain("no server given");
  });

  it("lists rules and prints version", () => {
    expect(run(["rules"]).out).toContain("name/claude-code-prefix");
    expect(run(["--version"]).out.trim()).toBe(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
  });
});

describe("README demo", () => {
  it("assets/demo.svg matches a fresh run against the demo server", () => {
    const r = spawnSync(process.execPath, [join(root, "scripts/demo-svg.mjs"), "--check"], { cwd: root, encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
