import { basename } from "node:path";
import type { Surface, ToolDef } from "./types.js";

const SHAPES = `expected an inspect --json dump, a tools/list result {"tools": [...]} or an array of tools`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Turn the contents of a --surface file into a Surface. Accepts an `inspect --json` dump,
 * a tools/list result (optionally inside its JSON-RPC response), or a bare array of tools.
 * Throws an Error with a user-facing message for anything else.
 */
export function parseSurface(data: unknown, file: string): Surface {
  if (isObject(data) && data.jsonrpc !== undefined) {
    if (isObject(data.error)) throw new Error(`JSON-RPC error response: ${String(data.error.message ?? "no message")}`);
    data = data.result;
  }
  const raw = Array.isArray(data) ? data : isObject(data) && "tools" in data ? data.tools : undefined;
  if (raw === undefined) throw new Error(SHAPES);
  if (!Array.isArray(raw)) throw new Error(`"tools" must be an array (${SHAPES})`);
  raw.forEach((t, i) => {
    if (!isObject(t)) throw new Error(`tool ${i} is not an object`);
    if (typeof t.name !== "string") throw new Error(`tool ${i} has no "name"`);
  });
  const tools = raw as ToolDef[];

  if (isObject(data) && isObject(data.server)) {
    const d = data as Partial<Surface> & { server: Surface["server"] };
    return { ...d, tools, prompts: d.prompts ?? [], resources: d.resources ?? [] };
  }
  return { server: { name: basename(file).replace(/\.json$/i, ""), version: "unknown" }, tools, prompts: [], resources: [] };
}
