import type { Finding, Rule } from "../types.js";

const MCP_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const API_NAME = /^[A-Za-z0-9_-]{1,64}$/; // OpenAI and Anthropic function/tool names
const GEMINI_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]{0,63}$/;

export const CLAUDE_CODE_MAX = 64;
export const CURSOR_MAX = 60;

export const nameRules: Rule[] = [
  {
    id: "name/spec",
    summary: "Tool names follow the MCP spec: 1-128 chars of A-Z a-z 0-9 _ - .",
    check({ surface }) {
      return surface.tools
        .filter((t) => !MCP_NAME.test(t.name))
        .map<Finding>((t) => ({
          rule: "name/spec",
          severity: "error",
          clients: ["mcp"],
          target: `tool:${t.name}`,
          message: `"${t.name}" is not a valid MCP tool name (1-128 chars, letters, digits, "_", "-", ".").`,
          fix: `Rename to something like "${suggest(t.name, 64)}".`,
        }));
    },
  },
  {
    id: "name/unique",
    summary: "Tool names are unique, and do not collide when compared case-insensitively",
    check({ surface }) {
      const out: Finding[] = [];
      const seen = new Map<string, string>();
      for (const t of surface.tools) {
        const key = t.name.toLowerCase();
        const prev = seen.get(key);
        if (prev === t.name) {
          out.push({ rule: "name/unique", severity: "error", clients: ["mcp"], target: `tool:${t.name}`, message: `Tool "${t.name}" is listed more than once.` });
        } else if (prev !== undefined) {
          out.push({
            rule: "name/unique",
            severity: "warning",
            clients: ["mcp"],
            target: `tool:${t.name}`,
            message: `"${t.name}" and "${prev}" differ only by case; some clients and models treat them as the same tool.`,
          });
        } else seen.set(key, t.name);
      }
      return out;
    },
  },
  {
    id: "name/api-charset",
    summary: "Names are accepted unchanged by the OpenAI and Anthropic APIs (^[A-Za-z0-9_-]{1,64}$)",
    check({ surface, clients }) {
      const affected = (["claude", "openai"] as const).filter((c) => clients.has(c));
      if (!affected.length) return [];
      return surface.tools
        .filter((t) => MCP_NAME.test(t.name) && !API_NAME.test(t.name))
        .map<Finding>((t) => ({
          rule: "name/api-charset",
          severity: "error",
          clients: [...affected],
          target: `tool:${t.name}`,
          message:
            t.name.length > 64
              ? `"${t.name}" is ${t.name.length} chars; OpenAI and Anthropic reject tool names over 64.`
              : `"${t.name}" contains "." which OpenAI and Anthropic reject in tool names; clients either fail or silently rename it.`,
          fix: `Use "${suggest(t.name, 64)}".`,
        }));
    },
  },
  {
    id: "name/gemini",
    summary: "Names are valid Gemini function names (start with a letter or _, max 64)",
    check({ surface, clients }) {
      if (!clients.has("gemini")) return [];
      return surface.tools
        .filter((t) => MCP_NAME.test(t.name) && !GEMINI_NAME.test(t.name))
        .map<Finding>((t) => ({
          rule: "name/gemini",
          severity: "error",
          clients: ["gemini"],
          target: `tool:${t.name}`,
          message: `"${t.name}" is not a valid Gemini function name (must start with a letter or "_" and be at most 64 chars).`,
          fix: `Use "${suggest(t.name, 64)}".`,
        }));
    },
  },
  {
    id: "name/claude-code-prefix",
    summary: `"mcp__<server>__<tool>" fits Claude Code's ${CLAUDE_CODE_MAX}-char limit`,
    check({ surface, clients, serverAlias }) {
      if (!clients.has("claude-code")) return [];
      return surface.tools
        .map((t) => ({ t, full: `mcp__${serverAlias}__${t.name}` }))
        .filter(({ full }) => full.length > CLAUDE_CODE_MAX)
        .map<Finding>(({ t, full }) => ({
          rule: "name/claude-code-prefix",
          severity: "error",
          clients: ["claude-code"],
          target: `tool:${t.name}`,
          message: `Claude Code exposes this tool as "${full}" (${full.length} chars), over its ${CLAUDE_CODE_MAX}-char limit, so the API rejects the whole tool list.`,
          fix: `Shorten the tool name to at most ${Math.max(1, CLAUDE_CODE_MAX - 7 - serverAlias.length)} chars, or tell users to register the server under a shorter name than "${serverAlias}".`,
        }));
    },
  },
  {
    id: "name/cursor-length",
    summary: `Server name + tool name fits Cursor's ${CURSOR_MAX}-char limit`,
    check({ surface, clients, serverAlias }) {
      if (!clients.has("cursor")) return [];
      return surface.tools
        .filter((t) => serverAlias.length + t.name.length > CURSOR_MAX)
        .map<Finding>((t) => ({
          rule: "name/cursor-length",
          severity: "warning",
          clients: ["cursor"],
          target: `tool:${t.name}`,
          message: `"${serverAlias}" + "${t.name}" is ${serverAlias.length + t.name.length} chars; Cursor warns above ${CURSOR_MAX} and shows the model a truncated, hashed name.`,
          fix: `Keep tool names to at most ${Math.max(1, CURSOR_MAX - serverAlias.length)} chars for a server registered as "${serverAlias}".`,
        }));
    },
  },
];

/** Produce a safe replacement name: API charset, starting with a letter, bounded length. */
export function suggest(name: string, max: number): string {
  let s = name.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^[^A-Za-z]+/, "");
  if (!s) s = "tool";
  if (s.length > max) s = s.slice(0, max).replace(/[_-]+$/, "");
  return s;
}
