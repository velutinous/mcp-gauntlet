import type { ClientId, Surface, ToolDef } from "../src/types.js";
import { ALL_CLIENTS } from "../src/types.js";
import { runRules } from "../src/rules/index.js";

export function surfaceOf(tools: ToolDef[]): Surface {
  return { server: { name: "t", version: "1" }, tools, prompts: [], resources: [] };
}

export function check(tools: ToolDef[], opts: { alias?: string; clients?: ClientId[]; totalTokens?: number; descriptionChars?: number; tools?: number } = {}) {
  return runRules({
    surface: surfaceOf(tools),
    serverAlias: opts.alias ?? "srv",
    clients: new Set(opts.clients ?? ALL_CLIENTS),
    budget: { totalTokens: opts.totalTokens ?? 8000, descriptionChars: opts.descriptionChars ?? 1024, ...(opts.tools !== undefined ? { tools: opts.tools } : {}) },
  });
}

export const ok = (name: string, extra: Partial<ToolDef> = {}): ToolDef => ({
  name,
  description: "A perfectly ordinary tool that does one clear thing.",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", properties: { q: { type: "string", description: "query" } }, required: ["q"], additionalProperties: false },
  ...extra,
});

export const rulesHit = (f: { rule: string }[]) => [...new Set(f.map((x) => x.rule))].sort();
