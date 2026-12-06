import type { Change } from "./lock.js";
import type { SmokeResult } from "./smoke.js";
import type { ClientId, Finding, Severity, Surface } from "./types.js";
import { estimateTokens } from "./tokens.js";

export interface Report {
  surface: Surface;
  clients: ClientId[];
  findings: Finding[];
  changes: Change[] | null;
  smoke: SmokeResult[];
  tokens: number;
}

export function buildReport(surface: Surface, clients: ClientId[], findings: Finding[], changes: Change[] | null, smoke: SmokeResult[]): Report {
  return { surface, clients, findings, changes, smoke, tokens: surface.tools.reduce((s, t) => s + estimateTokens(t), 0) };
}

const count = (f: Finding[], s: Severity) => f.filter((x) => x.severity === s).length;

/** Per-client verdict: does any error affect this client (or the spec, which affects all)? */
export function verdicts(r: Report): Record<ClientId, "pass" | "warn" | "fail"> {
  const out = {} as Record<ClientId, "pass" | "warn" | "fail">;
  for (const c of r.clients) {
    const hit = r.findings.filter((f) => f.clients.includes(c) || f.clients.includes("mcp"));
    out[c] = hit.some((f) => f.severity === "error") ? "fail" : hit.some((f) => f.severity === "warning") ? "warn" : "pass";
  }
  return out;
}

const RANK = { error: 0, warning: 1, info: 2 } as const;

/** Group findings by target; worst groups first, and worst findings first within a group. */
export function groupByTarget(findings: Finding[]): [string, Finding[]][] {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) groups.set(f.target, [...(groups.get(f.target) ?? []), f]);
  const worst = (g: Finding[]) => Math.min(...g.map((f) => RANK[f.severity]));
  return [...groups.entries()]
    .map(([t, g]) => [t, g.sort((a, b) => RANK[a.severity] - RANK[b.severity])] as [string, Finding[]])
    .sort((a, b) => worst(a[1]) - worst(b[1]) || a[0].localeCompare(b[0]));
}

const LABEL: Record<ClientId, string> = { mcp: "MCP spec", claude: "Claude", "claude-code": "Claude Code", cursor: "Cursor", openai: "OpenAI", gemini: "Gemini", vscode: "VS Code" };

export function formatText(r: Report, color: boolean, verbose = false): string {
  const c = (code: number, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const sev = { error: c(31, "error"), warning: c(33, "warn "), info: c(36, "info ") };
  const lines: string[] = [];
  const s = r.surface;
  lines.push(c(1, `${s.server.name} ${s.server.version}`) + c(2, `  ${s.tools.length} tools · ${s.prompts.length} prompts · ${s.resources.length} resources · ~${r.tokens} tokens of tool definitions`));
  lines.push("");
  const v = verdicts(r);
  lines.push(r.clients.map((k) => `${v[k] === "pass" ? c(32, "✔") : v[k] === "warn" ? c(33, "▲") : c(31, "✖")} ${LABEL[k]}`).join("   "));
  lines.push("");
  const shown = verbose ? r.findings : r.findings.filter((f) => f.severity !== "info");
  groupByTarget(shown).forEach(([target, group], i) => {
    if (i) lines.push("");
    lines.push(c(1, target));
    for (const f of group) {
      lines.push(`  ${sev[f.severity]}  ${f.message} ${c(2, `[${f.rule}]`)}`);
      if (f.fix) lines.push(`         ${c(2, "→ " + f.fix)}`);
    }
  });
  if (r.changes) {
    lines.push("");
    if (!r.changes.length) lines.push(c(2, "No changes against lockfile."));
    for (const ch of r.changes) lines.push(`${ch.kind === "breaking" ? c(31, "BREAKING") : c(32, "change  ")}  ${ch.target}  ${ch.message}`);
  }
  if (r.smoke.length) {
    lines.push("");
    for (const sm of r.smoke) lines.push(`${sm.ok ? c(32, "✔") : c(31, "✖")} ${sm.call.tool} ${c(2, `${sm.ms} ms`)}${sm.ok ? "" : "  " + sm.detail}`);
  }
  lines.push("");
  const breaking = r.changes?.filter((x) => x.kind === "breaking").length ?? 0;
  lines.push(`${count(r.findings, "error")} errors, ${count(r.findings, "warning")} warnings, ${count(r.findings, "info")} notes${!verbose && count(r.findings, "info") ? " (--verbose to show)" : ""}${r.changes ? `, ${breaking} breaking changes` : ""}`);
  return lines.join("\n");
}

export function formatMarkdown(r: Report): string {
  const v = verdicts(r);
  const icon = { pass: "✅", warn: "⚠️", fail: "❌" };
  const s = r.surface;
  const out: string[] = [];
  out.push(`### mcp-gauntlet · ${s.server.name} ${s.server.version}`);
  out.push("");
  out.push(`| ${r.clients.map((k) => LABEL[k]).join(" | ")} |`);
  out.push(`|${r.clients.map(() => ":-:").join("|")}|`);
  out.push(`| ${r.clients.map((k) => icon[v[k]]).join(" | ")} |`);
  out.push("");
  out.push(`${s.tools.length} tools · ~${r.tokens} tokens · ${count(r.findings, "error")} errors · ${count(r.findings, "warning")} warnings · ${count(r.findings, "info")} notes`);
  const rows = r.findings.filter((f) => f.severity !== "info");
  if (rows.length) {
    out.push("", "| | Where | Problem | Clients |", "|-|-|-|-|");
    for (const f of rows) out.push(`| ${f.severity === "error" ? "❌" : "⚠️"} | \`${f.target}\` | ${f.message.replace(/\|/g, "\\|")}${f.fix ? `<br><sub>→ ${f.fix.replace(/\|/g, "\\|")}</sub>` : ""} | ${f.clients.map((k) => LABEL[k]).join(", ")} |`);
  }
  if (r.changes?.length) {
    out.push("", "**Changes since lockfile**", "");
    for (const ch of r.changes) out.push(`- ${ch.kind === "breaking" ? "**BREAKING**" : "compatible"} \`${ch.target}\` ${ch.message}`);
  }
  if (r.smoke.length) {
    out.push("", "**Smoke calls**", "");
    for (const sm of r.smoke) out.push(`- ${sm.ok ? "✅" : "❌"} \`${sm.call.tool}\` ${sm.ms} ms${sm.ok ? "" : ` — ${sm.detail}`}`);
  }
  const notes = r.findings.filter((f) => f.severity === "info");
  if (notes.length) {
    out.push("", `<details><summary>${notes.length} notes</summary>`, "");
    for (const f of notes) out.push(`- \`${f.target}\` ${f.message}`);
    out.push("", "</details>");
  }
  return out.join("\n") + "\n";
}

/** GitHub Actions workflow commands, so findings show up as annotations on the run. */
export function formatGithub(r: Report): string {
  const lvl = { error: "error", warning: "warning", info: "notice" };
  const esc = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const lines = r.findings.map((f) => `::${lvl[f.severity]} title=${esc(`${f.rule} ${f.target}`)}::${esc(f.message + (f.fix ? ` → ${f.fix}` : ""))}`);
  for (const ch of r.changes ?? []) if (ch.kind === "breaking") lines.push(`::error title=${esc(`breaking ${ch.target}`)}::${esc(ch.message)}`);
  return lines.join("\n");
}
