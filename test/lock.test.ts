import { describe, expect, it } from "vitest";
import { diffLock, toLockfile } from "../src/lock.js";
import { ok, surfaceOf } from "./helpers.js";

const base = ok("search", {
  inputSchema: {
    type: "object",
    properties: { q: { type: "string" }, state: { type: "string", enum: ["open", "closed"] }, filter: { type: "object", properties: { label: { type: "string" } } } },
    required: ["q"],
  },
});

const lock = (tools = [base]) => toLockfile(surfaceOf(tools));

describe("lockfile", () => {
  it("is stable regardless of key order", () => {
    const shuffled = { ...base, inputSchema: { required: ["q"], properties: base.inputSchema.properties, type: "object" } };
    expect(JSON.stringify(lock([shuffled]))).toBe(JSON.stringify(lock()));
  });
  it("reports nothing for an unchanged server", () => {
    expect(diffLock(lock(), lock())).toEqual([]);
  });
  it("classifies breaking and compatible changes", () => {
    const next = ok("search", {
      description: "changed",
      inputSchema: {
        type: "object",
        properties: { q: { type: "integer" }, state: { type: "string", enum: ["open", "merged"] }, filter: { type: "object", properties: {} }, repo: { type: "string" }, page: { type: "integer" } },
        required: ["q", "repo", "state"],
      },
    });
    const changes = diffLock(lock(), lock([next, ok("added")]));
    const summary = changes.map((c) => `${c.kind} ${c.target} ${c.message.split(".")[0]}`);
    expect(summary).toEqual([
      "breaking tool:search#filter.label Parameter removed",
      "breaking tool:search#q Type changed from string to integer",
      "breaking tool:search#repo New required parameter",
      "breaking tool:search#state Parameter became required",
      'breaking tool:search#state Enum values removed: "closed"',
      "compatible tool:added Tool added",
      "compatible tool:search Description changed (models may pick this tool differently)",
      "compatible tool:search#page New optional parameter",
      'compatible tool:search#state Enum values added: "merged"',
    ]);
  });
  it("treats removed tools and lost readOnlyHint as breaking", () => {
    const a = lock([ok("one"), ok("two")]);
    const b = lock([ok("one", { annotations: { readOnlyHint: false } })]);
    expect(diffLock(a, b).map((c) => `${c.kind} ${c.target}`)).toEqual(["breaking tool:one", "breaking tool:two"]);
  });
  it("widening a type is compatible", () => {
    const a = lock([ok("t", { inputSchema: { type: "object", properties: { x: { type: "string" } } } })]);
    const b = lock([ok("t", { inputSchema: { type: "object", properties: { x: { type: ["string", "null"] } } } })]);
    expect(diffLock(a, b)).toEqual([]);
  });
});
