import type { Finding, Rule } from "../types.js";
import { walkSchema } from "../schema-walk.js";
import { estimateTokens } from "../tokens.js";

export const docRules: Rule[] = [
  {
    id: "docs/tool-description",
    summary: "Every tool has a description a model can choose it by",
    check({ surface }) {
      const out: Finding[] = [];
      for (const t of surface.tools) {
        const d = (t.description ?? "").trim();
        if (!d) out.push({ rule: "docs/tool-description", severity: "warning", clients: ["mcp"], target: `tool:${t.name}`, message: "No description; models pick tools by description, so this one will be misused or ignored.", fix: "Say what it does, when to use it, and what it returns." });
        else if (d.length < 12) out.push({ rule: "docs/tool-description", severity: "warning", clients: ["mcp"], target: `tool:${t.name}`, message: `Description "${d}" is too short to tell a model when to use this tool.`, fix: "Add when to use it and what it returns." });
      }
      return out;
    },
  },
  {
    id: "docs/description-length",
    summary: "Descriptions stay within the configured character budget",
    check({ surface, budget }) {
      return surface.tools
        .filter((t) => (t.description ?? "").length > budget.descriptionChars)
        .map<Finding>((t) => ({
          rule: "docs/description-length",
          severity: "warning",
          clients: ["cursor", "claude-code"],
          target: `tool:${t.name}`,
          message: `Description is ${(t.description ?? "").length} chars (budget ${budget.descriptionChars}); some clients truncate long descriptions and every char costs context on every turn.`,
          fix: "Move detail into parameter descriptions or a resource.",
        }));
    },
  },
  {
    id: "docs/param-description",
    summary: "Parameters have descriptions",
    check({ surface }) {
      const out: Finding[] = [];
      for (const t of surface.tools) {
        const missing: string[] = [];
        for (const n of walkSchema(t.inputSchema)) if (n.isProperty && !n.schema.description && !n.schema.title) missing.push(n.pointer.split("/").pop()!);
        if (missing.length) out.push({ rule: "docs/param-description", severity: "info", clients: ["mcp"], target: `tool:${t.name}`, message: `Parameters without a description: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` (+${missing.length - 6})` : ""}.` });
      }
      return out;
    },
  },
  {
    id: "docs/annotations",
    summary: "Tools declare readOnlyHint / destructiveHint so clients can decide when to ask the user",
    check({ surface }) {
      return surface.tools
        .filter((t) => !t.annotations || (t.annotations.readOnlyHint === undefined && t.annotations.destructiveHint === undefined))
        .map<Finding>((t) => ({ rule: "docs/annotations", severity: "info", clients: ["mcp"], target: `tool:${t.name}`, message: "No readOnlyHint or destructiveHint annotation; clients fall back to asking for approval on every call, or never.", fix: "Add annotations: { readOnlyHint: true } for safe reads, destructiveHint: true for deletes." }));
    },
  },
  {
    id: "budget/tokens",
    summary: "The whole tool list fits the configured context budget",
    check({ surface, budget }) {
      const sized = surface.tools.map((t) => ({ t, n: estimateTokens(t) })).sort((a, b) => b.n - a.n);
      const total = sized.reduce((s, x) => s + x.n, 0);
      if (total <= budget.totalTokens) return [];
      const top = sized.slice(0, 3).map((x) => `${x.t.name} ~${x.n}`).join(", ");
      return [{ rule: "budget/tokens", severity: "warning", clients: ["mcp"], target: "server", message: `Tool definitions cost ~${total} tokens on every request (budget ${budget.totalTokens}). Heaviest: ${top}.`, fix: "Merge overlapping tools, trim descriptions, or split into several servers users can enable separately." }];
    },
  },
];
