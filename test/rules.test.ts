import { describe, expect, it } from "vitest";
import { check, ok, rulesHit } from "./helpers.js";
import { suggest } from "../src/rules/names.js";

describe("a clean tool", () => {
  it("produces no findings at all", () => {
    expect(check([ok("search")])).toEqual([]);
  });
});

describe("names", () => {
  it("rejects names outside the MCP charset", () => {
    expect(rulesHit(check([ok("read file")]))).toContain("name/spec");
  });
  it("flags dots for OpenAI/Claude but not for Gemini or the spec", () => {
    const f = check([ok("files.read")]);
    expect(f.find((x) => x.rule === "name/api-charset")?.clients).toEqual(["claude", "openai"]);
    expect(rulesHit(f)).not.toContain("name/spec");
    expect(rulesHit(f)).not.toContain("name/gemini");
  });
  it("Gemini names must start with a letter or underscore", () => {
    expect(rulesHit(check([ok("1password_lookup")]))).toContain("name/gemini");
  });
  it("names of 65-128 chars fail only for OpenAI; Anthropic accepts up to 128", () => {
    const long = "a".repeat(80);
    const f = check([ok(long)]);
    const api = f.find((x) => x.rule === "name/api-charset");
    expect(api?.clients).toEqual(["openai"]);
    expect(api?.message).toContain("80 chars; OpenAI rejects tool names over 64");
    expect(api?.fix).toBe(`Use "${"a".repeat(64)}".`);
    expect(rulesHit(check([ok(long)], { clients: ["claude"] }))).not.toContain("name/api-charset");
    expect(rulesHit(check([ok("a".repeat(64))]))).not.toContain("name/api-charset");
  });
  it("a long dotted name names both problems", () => {
    const f = check([ok(`files.${"r".repeat(70)}`)]);
    const api = f.find((x) => x.rule === "name/api-charset");
    expect(api?.clients).toEqual(["claude", "openai"]);
    expect(api?.message).toMatch(/contains "\." which OpenAI and Anthropic reject.*, and is 76 chars/);
  });
  it("computes Claude Code's mcp__alias__tool limit (128) from the alias", () => {
    expect(rulesHit(check([ok("x".repeat(104))], { alias: "my-company-github" }))).not.toContain("name/claude-code-prefix"); // 5+17+2+104 = 128
    const f = check([ok("x".repeat(105))], { alias: "my-company-github" }); // 129
    const cc = f.find((x) => x.rule === "name/claude-code-prefix");
    expect(cc?.message).toContain("129 chars");
    expect(cc?.fix).toContain("at most 104 chars");
  });
  it("Cursor: alias + tool over 60 is a warning, exactly 60 passes", () => {
    expect(rulesHit(check([ok("y".repeat(55))], { alias: "abcde" }))).not.toContain("name/cursor-length");
    const f = check([ok("y".repeat(56))], { alias: "abcde" });
    expect(f.find((x) => x.rule === "name/cursor-length")?.severity).toBe("warning");
  });
  it("detects duplicates and case-only collisions", () => {
    const f = check([ok("echo"), ok("Echo"), ok("echo")]);
    const u = f.filter((x) => x.rule === "name/unique").map((x) => x.severity).sort();
    expect(u).toEqual(["error", "warning"]);
  });
  it("only reports for selected clients", () => {
    expect(rulesHit(check([ok("files.read")], { clients: ["gemini"] }))).toEqual([]);
  });
  it("suggests safe replacement names", () => {
    expect(suggest("files.read", 64)).toBe("files_read");
    expect(suggest("123 go!", 64)).toBe("go_");
    expect(suggest("a".repeat(80), 64)).toHaveLength(64);
  });
});

describe("schemas", () => {
  it("requires an object root", () => {
    expect(rulesHit(check([ok("t", { inputSchema: { type: "string" } })]))).toContain("schema/root-object");
  });
  it("reports invalid JSON Schema", () => {
    expect(rulesHit(check([ok("t", { inputSchema: { type: "object", properties: { a: { type: "strin" } } } })]))).toContain("schema/valid");
  });
  it("honours draft-07 $schema", () => {
    const s = { $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { q: { type: "string", description: "x" } }, required: ["q"], additionalProperties: false };
    expect(check([ok("t", { inputSchema: s })])).toEqual([]);
  });
  it("catches arrays without items for OpenAI and Gemini", () => {
    const f = check([ok("t", { inputSchema: { type: "object", properties: { a: { type: "array", description: "x" } }, required: ["a"], additionalProperties: false } })]);
    expect(f.find((x) => x.rule === "schema/array-items")).toMatchObject({ severity: "error", clients: ["openai", "gemini"], target: "tool:t#/properties/a" });
  });
  it("catches top-level combinators for OpenAI", () => {
    expect(rulesHit(check([ok("t", { inputSchema: { type: "object", anyOf: [{ required: ["a"] }] } })]))).toContain("schema/openai-root");
  });
  it("catches required names that do not exist", () => {
    const f = check([ok("t", { inputSchema: { type: "object", properties: { a: { type: "string" } }, required: ["a", "b"] } })]);
    expect(f.find((x) => x.rule === "schema/required-known")?.message).toContain('"b"');
  });
  it("does not treat anyOf branches' required as unknown", () => {
    const s = { type: "object", properties: { a: { type: "string", description: "x" }, b: { type: "string", description: "x" } }, anyOf: [{ required: ["a"] }, { required: ["b"] }], additionalProperties: false };
    expect(rulesHit(check([ok("t", { inputSchema: s })], { clients: ["claude"] }))).not.toContain("schema/required-known");
  });
  it("Gemini: enum on non-strings and empty enum values", () => {
    const f = check([ok("t", { inputSchema: { type: "object", properties: { n: { type: "integer", enum: [1, 2], description: "x" }, s: { type: "string", enum: ["", "a"], description: "x" } }, required: ["n", "s"], additionalProperties: false } })]);
    expect(f.filter((x) => x.rule === "schema/gemini-enum")).toHaveLength(2);
  });
  it("Gemini: $ref, oneOf, type arrays and free-form objects", () => {
    const s = { type: "object", $defs: { X: { type: "string" } }, properties: { a: { $ref: "#/$defs/X" }, b: { type: ["string", "null"] }, c: { type: "object" } } };
    const f = check([ok("t", { inputSchema: s })], { clients: ["gemini"] }).filter((x) => x.rule === "schema/gemini-subset");
    expect(f).toHaveLength(2);
    expect(f[0].message + f[1].message).toMatch(/\$ref.*type arrays|type arrays.*\$ref|no properties/s);
  });
  it("Gemini: names the actual type array and where it is, not a fixed example", () => {
    const s = { type: "object", properties: { flag: { type: ["boolean", "string"] }, more: { type: ["integer", "string"] } } };
    const f = check([ok("t", { inputSchema: s })], { clients: ["gemini"] }).filter((x) => x.rule === "schema/gemini-subset");
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('["boolean","string"] at /properties/flag (+1 more)');
    expect(f[0].message).not.toContain('["string","null"]');
    expect(f[0].fix).toContain("anyOf");
    expect(f[0].fix).not.toContain("nullable");
  });
  it("Gemini: a nullable type array gets the nullable fix", () => {
    const s = { type: "object", properties: { b: { type: ["string", "null"] } } };
    const f = check([ok("t", { inputSchema: s })], { clients: ["gemini"] }).filter((x) => x.rule === "schema/gemini-subset");
    expect(f[0].message).toContain('["string","null"] at /properties/b');
    expect(f[0].fix).toContain('"nullable": true');
    expect(f[0].fix).not.toContain("$ref");
  });
  it("OpenAI strict readiness is an info note listing the problem", () => {
    const f = check([ok("t", { inputSchema: { type: "object", properties: { q: { type: "string", description: "x" } } } })]);
    const n = f.find((x) => x.rule === "schema/openai-strict");
    expect(n?.severity).toBe("info");
    expect(n?.message).toContain("additionalProperties");
    expect(n?.message).toContain('optional "q"');
  });
  it("outputSchema must be an object", () => {
    expect(rulesHit(check([ok("t", { outputSchema: { type: "array", items: {} } })]))).toContain("schema/output-object");
  });
  it("flags untyped properties", () => {
    expect(rulesHit(check([ok("t", { inputSchema: { type: "object", properties: { a: { description: "anything" } } } })]))).toContain("schema/typed-properties");
  });
});

describe("docs and budget", () => {
  it("wants real tool descriptions", () => {
    expect(check([ok("t", { description: "" })]).find((x) => x.rule === "docs/tool-description")?.message).toMatch(/No description/);
    expect(check([ok("t", { description: "Reads" })]).find((x) => x.rule === "docs/tool-description")?.message).toMatch(/too short/);
  });
  it("enforces the description budget", () => {
    expect(rulesHit(check([ok("t", { description: "word ".repeat(300) })], { descriptionChars: 1000 }))).toContain("docs/description-length");
  });
  it("notes missing annotations and parameter descriptions", () => {
    const f = check([ok("t", { annotations: undefined, inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"], additionalProperties: false } })]);
    expect(rulesHit(f)).toEqual(["docs/annotations", "docs/param-description"]);
  });
  it("warns when the tool list blows the token budget and names the heaviest tools", () => {
    const tools = Array.from({ length: 30 }, (_, i) => ok(`tool_${i}`, { description: "Explains itself at great length. ".repeat(20) }));
    const f = check(tools, { totalTokens: 2000 }).find((x) => x.rule === "budget/tokens");
    expect(f?.message).toMatch(/~\d+ tokens.*Heaviest: tool_/);
  });
  it("stays quiet at 40 tools by default and warns above it", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ok(`tool_${i}`));
    expect(rulesHit(check(many(40), { totalTokens: 1e9 }))).not.toContain("budget/tool-count");
    const f = check(many(41), { totalTokens: 1e9 }).filter((x) => x.rule === "budget/tool-count");
    expect(f.map((x) => x.severity)).toEqual(["warning"]);
    expect(f[0].message).toMatch(/41 tools/);
  });
  it("honours a configured tool-count threshold", () => {
    const tools = Array.from({ length: 12 }, (_, i) => ok(`tool_${i}`));
    expect(rulesHit(check(tools, { tools: 10 }))).toContain("budget/tool-count");
    expect(rulesHit(check(tools, { tools: 20 }))).not.toContain("budget/tool-count");
  });
  it("is an OpenAI error above 128 tools, and only when OpenAI is selected", () => {
    const tools = Array.from({ length: 129 }, (_, i) => ok(`tool_${i}`));
    const f = check(tools, { totalTokens: 1e9 }).filter((x) => x.rule === "budget/tool-count");
    const err = f.find((x) => x.severity === "error");
    expect(err?.clients).toEqual(["openai"]);
    expect(err?.message).toMatch(/129 tools.*128/);
    const noOpenai = check(tools, { totalTokens: 1e9, clients: ["claude", "cursor"] }).filter((x) => x.rule === "budget/tool-count");
    expect(noOpenai.map((x) => x.severity)).toEqual(["warning"]);
  });
  it("is a VS Code error above 128 tools, and only when VS Code is selected", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ok(`tool_${i}`));
    const at = check(many(128), { totalTokens: 1e9, clients: ["vscode"] }).filter((x) => x.rule === "budget/tool-count");
    expect(at.map((x) => x.severity)).toEqual(["warning"]);
    const over = check(many(129), { totalTokens: 1e9, clients: ["vscode"] }).filter((x) => x.rule === "budget/tool-count");
    const err = over.find((x) => x.severity === "error");
    expect(err?.clients).toEqual(["vscode"]);
    expect(err?.message).toMatch(/129 tools: VS Code allows at most 128/);
    expect(err?.fix).toMatch(/virtualTools/);
    const noVscode = check(many(129), { totalTokens: 1e9, clients: ["openai"] }).filter((x) => x.rule === "budget/tool-count" && x.clients.includes("vscode"));
    expect(noVscode).toEqual([]);
  });
});
