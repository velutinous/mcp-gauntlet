import { createHash } from "node:crypto";
import type { JsonSchema, Surface } from "./types.js";
import { schemaTypes } from "./schema-walk.js";

export interface LockTool {
  description: string; // sha256 prefix, so the lockfile stays small and diff-friendly
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: Record<string, unknown>;
}

export interface Lockfile {
  lockfileVersion: 1;
  server: { name: string; version: string };
  tools: Record<string, LockTool>;
  prompts: string[];
  resources: string[];
}

export interface Change {
  kind: "breaking" | "compatible";
  target: string;
  message: string;
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

export function toLockfile(surface: Surface): Lockfile {
  const tools: Record<string, LockTool> = {};
  for (const t of [...surface.tools].sort((a, b) => a.name.localeCompare(b.name))) {
    tools[t.name] = sortKeys({
      description: hash(t.description ?? ""),
      inputSchema: t.inputSchema,
      ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}),
      ...(t.annotations ? { annotations: t.annotations } : {}),
    }) as LockTool;
  }
  return {
    lockfileVersion: 1,
    server: surface.server,
    tools,
    prompts: surface.prompts.map((p) => p.name).sort(),
    resources: surface.resources.map((r) => r.uri).sort(),
  };
}

interface Field {
  types: string[];
  required: boolean;
  enum?: unknown[];
}

/** Flatten nested object properties into dotted paths: "filters.state" etc. Array items use "[]". */
function fields(schema: JsonSchema | undefined, prefix = "", out = new Map<string, Field>(), parentRequired = true): Map<string, Field> {
  if (!schema || typeof schema !== "object") return out;
  const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const req = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  for (const [name, sub] of Object.entries(props)) {
    const path = prefix ? `${prefix}.${name}` : name;
    const required = parentRequired && req.has(name);
    out.set(path, { types: schemaTypes(sub).sort(), required, enum: Array.isArray(sub.enum) ? sub.enum : undefined });
    fields(sub, path, out, required);
    if (sub.items && typeof sub.items === "object" && !Array.isArray(sub.items)) fields(sub.items as JsonSchema, `${path}[]`, out, false);
  }
  return out;
}

export function diffLock(before: Lockfile, after: Lockfile): Change[] {
  const changes: Change[] = [];
  const b = before.tools, a = after.tools;
  for (const name of Object.keys(b)) {
    if (!(name in a)) {
      changes.push({ kind: "breaking", target: `tool:${name}`, message: "Tool removed. Agents and saved workflows that call it will fail." });
      continue;
    }
    const fb = fields(b[name].inputSchema), fa = fields(a[name].inputSchema);
    for (const [path, old] of fb) {
      const now = fa.get(path);
      if (!now) {
        changes.push({ kind: "breaking", target: `tool:${name}#${path}`, message: "Parameter removed. Callers that still send it may be rejected." });
        continue;
      }
      if (old.types.join() !== now.types.join() && old.types.length && now.types.length && !old.types.every((t) => now.types.includes(t)))
        changes.push({ kind: "breaking", target: `tool:${name}#${path}`, message: `Type changed from ${old.types.join("|")} to ${now.types.join("|")}.` });
      if (!old.required && now.required) changes.push({ kind: "breaking", target: `tool:${name}#${path}`, message: "Parameter became required." });
      if (old.required && !now.required) changes.push({ kind: "compatible", target: `tool:${name}#${path}`, message: "Parameter became optional." });
      if (old.enum && now.enum) {
        const gone = old.enum.filter((v) => !now.enum!.some((w) => JSON.stringify(w) === JSON.stringify(v)));
        const added = now.enum.filter((v) => !old.enum!.some((w) => JSON.stringify(w) === JSON.stringify(v)));
        if (gone.length) changes.push({ kind: "breaking", target: `tool:${name}#${path}`, message: `Enum values removed: ${gone.map((v) => JSON.stringify(v)).join(", ")}.` });
        if (added.length) changes.push({ kind: "compatible", target: `tool:${name}#${path}`, message: `Enum values added: ${added.map((v) => JSON.stringify(v)).join(", ")}.` });
      } else if (!old.enum && now.enum) {
        changes.push({ kind: "breaking", target: `tool:${name}#${path}`, message: "Parameter now restricted to an enum." });
      }
    }
    for (const [path, now] of fa) {
      if (fb.has(path)) continue;
      changes.push(now.required
        ? { kind: "breaking", target: `tool:${name}#${path}`, message: "New required parameter. Existing callers do not send it." }
        : { kind: "compatible", target: `tool:${name}#${path}`, message: "New optional parameter." });
    }
    if (b[name].description !== a[name].description) changes.push({ kind: "compatible", target: `tool:${name}`, message: "Description changed (models may pick this tool differently)." });
    const ro = (l: LockTool) => l.annotations?.readOnlyHint, de = (l: LockTool) => l.annotations?.destructiveHint;
    if (ro(b[name]) === true && ro(a[name]) !== true) changes.push({ kind: "breaking", target: `tool:${name}`, message: "No longer marked readOnlyHint; clients that auto-approved it will now ask, or worse, still auto-approve a tool that writes." });
    if (de(b[name]) !== true && de(a[name]) === true) changes.push({ kind: "compatible", target: `tool:${name}`, message: "Now marked destructiveHint." });
  }
  for (const name of Object.keys(a)) if (!(name in b)) changes.push({ kind: "compatible", target: `tool:${name}`, message: "Tool added." });
  for (const p of before.prompts) if (!after.prompts.includes(p)) changes.push({ kind: "breaking", target: `prompt:${p}`, message: "Prompt removed." });
  for (const r of before.resources) if (!after.resources.includes(r)) changes.push({ kind: "breaking", target: `resource:${r}`, message: "Resource removed." });
  return changes.sort((x, y) => (x.kind === y.kind ? x.target.localeCompare(y.target) : x.kind === "breaking" ? -1 : 1));
}
