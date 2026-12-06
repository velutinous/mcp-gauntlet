import type { Finding, Rule, RuleContext } from "../types.js";
import { nameRules } from "./names.js";
import { schemaRules } from "./schema.js";
import { docRules } from "./docs.js";

export const RULES: Rule[] = [...nameRules, ...schemaRules, ...docRules];

const ORDER = { error: 0, warning: 1, info: 2 } as const;

export function runRules(ctx: RuleContext, disabled: Set<string> = new Set()): Finding[] {
  const out: Finding[] = [];
  for (const rule of RULES) {
    if (disabled.has(rule.id)) continue;
    out.push(...rule.check(ctx));
  }
  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.target.localeCompare(b.target));
}
