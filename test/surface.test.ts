import { describe, expect, it } from "vitest";
import { parseSurface } from "../src/surface.js";

const tool = { name: "echo", description: "Echo text back.", inputSchema: { type: "object", properties: { text: { type: "string" } } } };

describe("parseSurface", () => {
  it("keeps an inspect --json dump as it is", () => {
    const dump = { server: { name: "demo", version: "1.2.3" }, protocolVersion: "2025-06-18", tools: [tool], prompts: [{ name: "p" }], resources: [] };
    expect(parseSurface(dump, "dump.json")).toEqual(dump);
  });

  it("accepts a tools/list result and names the server after the file", () => {
    const s = parseSurface({ tools: [tool], nextCursor: "abc" }, "/x/my-server.tools.json");
    expect(s).toEqual({ server: { name: "my-server.tools", version: "unknown" }, tools: [tool], prompts: [], resources: [] });
  });

  it("accepts a JSON-RPC response wrapping a tools/list result", () => {
    const s = parseSurface({ jsonrpc: "2.0", id: 2, result: { tools: [tool] } }, "log.json");
    expect(s.tools).toEqual([tool]);
  });

  it("accepts a bare array of tools", () => {
    const s = parseSurface([tool], "tools.json");
    expect(s.server.name).toBe("tools");
    expect(s.tools).toEqual([tool]);
  });

  it("fills in missing prompts and resources on a partial dump", () => {
    const s = parseSurface({ server: { name: "d", version: "1" }, tools: [tool] }, "d.json");
    expect(s.prompts).toEqual([]);
    expect(s.resources).toEqual([]);
  });

  it.each([
    ["a string", "hello", /expected an inspect --json dump, a tools\/list result \{"tools": \[...\]\} or an array of tools/],
    ["an object without tools", { foo: 1 }, /expected an inspect --json dump/],
    ["tools that is not an array", { tools: { echo: {} } }, /"tools" must be an array/],
    ["a tool with no name", [{ description: "x" }], /tool 0 has no "name"/],
    ["a tool that is not an object", [tool, 7], /tool 1 is not an object/],
    ["a JSON-RPC error response", { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } }, /JSON-RPC error response: Method not found/],
  ])("rejects %s with a clear message", (_label, input, msg) => {
    expect(() => parseSurface(input, "f.json")).toThrow(msg);
  });
});
