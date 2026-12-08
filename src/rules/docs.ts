import type { Finding, Rule } from "../types.js";
import { walkSchema } from "../schema-walk.js";
import { estimateTokens } from "../tokens.js";

/** Per-request tool caps are shared by every server a user enables, so one server should leave room. */
export const DEFAULT_TOOL_BUDGET = 40;
/** OpenAI API: "Invalid 'tools': array too long. Expected an array with maximum length 128". */
export const OPENAI_MAX_TOOLS = 128;
/** VS Code shows "Cannot have more than 128 tools per request." code.visualstudio.com/docs/agents/run/tools, troubleshooting (pinned in docs/sources.json). */
export const VSCODE_MAX_TOOLS = 128;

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
  {
    id: "budget/tool-count",
    summary: "The server leaves room under clients' per-request tool caps (128 in the OpenAI API and VS Code)",
    check({ surface, budget, clients }) {
      const n = surface.tools.length;
      const limit = budget.tools ?? DEFAULT_TOOL_BUDGET;
      const out: Finding[] = [];
      if (n > OPENAI_MAX_TOOLS && clients.has("openai")) {
        out.push({ rule: "budget/tool-count", severity: "error", clients: ["openai"], target: "server", message: `${n} tools: the OpenAI API rejects any request with more than ${OPENAI_MAX_TOOLS} tools ("array too long"), so no request that includes this server can succeed.`, fix: "Split the server into smaller ones by area, or merge tools that differ only by a parameter." });
      }
      if (n > VSCODE_MAX_TOOLS && clients.has("vscode")) {
        out.push({ rule: "budget/tool-count", severity: "error", clients: ["vscode"], target: "server", message: `${n} tools: VS Code allows at most ${VSCODE_MAX_TOOLS} tools per chat request across every enabled tool ("Cannot have more than ${VSCODE_MAX_TOOLS} tools per request"), so this server cannot be enabled in full.`, fix: "Split the server into smaller ones by area, or tell VS Code users to deselect tools in the tool picker or turn on github.copilot.chat.virtualTools.threshold." });
      }
      if (n > limit) {
        out.push({ rule: "budget/tool-count", severity: "warning", clients: ["mcp"], target: "server", message: `${n} tools (budget ${limit}). Clients cap tools per request across every server the user has enabled (128 in VS Code and the OpenAI API), so a large server crowds out others or gets tools dropped.`, fix: "Group related actions behind one tool with an action parameter, or offer focused servers users can enable separately." });
      }
      return out;
    },
  },
];
