import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ClientId, Finding, JsonSchema, Rule, ToolDef } from "../types.js";
import { schemaTypes, walkSchema } from "../schema-walk.js";

const tgt = (t: ToolDef, ptr: string) => (ptr ? `tool:${t.name}#${ptr}` : `tool:${t.name}`);

function compileError(schema: JsonSchema): string | null {
  const draft = typeof schema.$schema === "string" ? schema.$schema : "";
  const ajv = draft.includes("draft-07") || draft.includes("draft-06") || draft.includes("draft-04")
    ? new Ajv({ strict: false, allErrors: true, validateFormats: false })
    : new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  try {
    ajv.compile(schema);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

const GEMINI_UNSUPPORTED = ["$ref", "oneOf", "allOf", "not", "if", "then", "else", "patternProperties", "const", "dependentSchemas", "unevaluatedProperties"];

export const schemaRules: Rule[] = [
  {
    id: "schema/root-object",
    summary: 'inputSchema is a JSON Schema with type "object"',
    check({ surface }) {
      return surface.tools
        .filter((t) => !t.inputSchema || t.inputSchema.type !== "object")
        .map<Finding>((t) => ({
          rule: "schema/root-object",
          severity: "error",
          clients: ["mcp"],
          target: tgt(t, ""),
          message: `inputSchema must have type "object" (${t.inputSchema?.type === undefined ? "it has no type" : `got ${JSON.stringify(t.inputSchema.type)}`}). The official SDK client rejects the entire tool list over this.`,
          fix: 'Wrap arguments in { "type": "object", "properties": { ... } }.',
        }));
    },
  },
  {
    id: "schema/valid",
    summary: "inputSchema and outputSchema compile as JSON Schema",
    check({ surface }) {
      const out: Finding[] = [];
      for (const t of surface.tools) {
        for (const [kind, s] of [["inputSchema", t.inputSchema], ["outputSchema", t.outputSchema]] as const) {
          if (!s) continue;
          const err = compileError(s);
          if (err) out.push({ rule: "schema/valid", severity: "error", clients: ["mcp"], target: tgt(t, ""), message: `${kind} is not valid JSON Schema: ${err}` });
        }
      }
      return out;
    },
  },
  {
    id: "schema/required-known",
    summary: "Every name in required exists in properties",
    check({ surface }) {
      const out: Finding[] = [];
      for (const t of surface.tools) {
        for (const n of walkSchema(t.inputSchema)) {
          const req = n.schema.required;
          const props = (n.schema.properties ?? {}) as Record<string, unknown>;
          if (!Array.isArray(req) || !n.schema.properties) continue;
          for (const r of req) {
            if (typeof r === "string" && !(r in props)) {
              out.push({
                rule: "schema/required-known",
                severity: "warning",
                clients: ["mcp"],
                target: tgt(t, n.pointer),
                message: `"${r}" is required but not defined in properties, so no model can supply it correctly.`,
              });
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: "schema/array-items",
    summary: "Every array schema declares items",
    check({ surface, clients }) {
      const affected = (["openai", "gemini"] as ClientId[]).filter((c) => clients.has(c));
      if (!affected.length) return [];
      const out: Finding[] = [];
      for (const t of surface.tools)
        for (const n of walkSchema(t.inputSchema))
          if (schemaTypes(n.schema).includes("array") && n.schema.items === undefined && n.schema.prefixItems === undefined)
            out.push({
              rule: "schema/array-items",
              severity: "error",
              clients: affected,
              target: tgt(t, n.pointer),
              message: 'Array without "items": OpenAI rejects the whole request ("array schema missing items") and Gemini cannot type it.',
              fix: 'Add "items": { "type": "string" } (or whatever the elements are).',
            });
      return out;
    },
  },
  {
    id: "schema/typed-properties",
    summary: "Every property declares a type (or a combinator/enum/const/$ref)",
    check({ surface }) {
      const out: Finding[] = [];
      for (const t of surface.tools)
        for (const n of walkSchema(t.inputSchema)) {
          if (!n.isProperty) continue;
          const s = n.schema;
          if (s.type === undefined && !s.anyOf && !s.oneOf && !s.allOf && !s.enum && s.const === undefined && !s.$ref)
            out.push({
              rule: "schema/typed-properties",
              severity: "warning",
              clients: ["gemini", "openai"],
              target: tgt(t, n.pointer),
              message: "Property has no type. Models guess, and Gemini often returns MALFORMED_FUNCTION_CALL for untyped arguments.",
              fix: 'Add a "type".',
            });
        }
      return out;
    },
  },
  {
    id: "schema/openai-root",
    summary: "No anyOf/oneOf/allOf/enum/not at the root of inputSchema",
    check({ surface, clients }) {
      if (!clients.has("openai")) return [];
      const out: Finding[] = [];
      for (const t of surface.tools)
        for (const k of ["anyOf", "oneOf", "allOf", "enum", "not"])
          if (t.inputSchema && t.inputSchema[k] !== undefined)
            out.push({
              rule: "schema/openai-root",
              severity: "error",
              clients: ["openai"],
              target: tgt(t, ""),
              message: `"${k}" at the top level of inputSchema; OpenAI rejects function parameters that are not a plain object at the root.`,
              fix: `Move the "${k}" into a property, or split the tool into one tool per variant.`,
            });
      return out;
    },
  },
  {
    id: "schema/openai-strict",
    summary: "Schema is ready for OpenAI strict mode (closed objects, all properties required)",
    check({ surface, clients }) {
      if (!clients.has("openai")) return [];
      const out: Finding[] = [];
      for (const t of surface.tools) {
        const problems: string[] = [];
        for (const n of walkSchema(t.inputSchema)) {
          if (!schemaTypes(n.schema).includes("object")) continue;
          const props = Object.keys((n.schema.properties ?? {}) as object);
          const req = Array.isArray(n.schema.required) ? (n.schema.required as string[]) : [];
          if (n.schema.additionalProperties !== false) problems.push(`${n.pointer || "/"} lacks additionalProperties: false`);
          const optional = props.filter((p) => !req.includes(p));
          if (optional.length) problems.push(`${n.pointer || "/"} has optional ${optional.map((p) => `"${p}"`).join(", ")}`);
        }
        if (problems.length)
          out.push({
            rule: "schema/openai-strict",
            severity: "info",
            clients: ["openai"],
            target: tgt(t, ""),
            message: `Not usable with strict: true: ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? `; +${problems.length - 3} more` : ""}.`,
            fix: 'Set additionalProperties: false and make optional fields required with type ["T", "null"].',
          });
      }
      return out;
    },
  },
  {
    id: "schema/gemini-enum",
    summary: "enum is only used on strings and has no empty or null values",
    check({ surface, clients }) {
      if (!clients.has("gemini")) return [];
      const out: Finding[] = [];
      for (const t of surface.tools)
        for (const n of walkSchema(t.inputSchema)) {
          const e = n.schema.enum;
          if (!Array.isArray(e)) continue;
          const types = schemaTypes(n.schema);
          if (e.some((v) => typeof v !== "string") || (types.length && !types.every((x) => x === "string")))
            out.push({ rule: "schema/gemini-enum", severity: "error", clients: ["gemini"], target: tgt(t, n.pointer), message: 'Gemini rejects this with "enum: only allowed for STRING type".', fix: "Use string enum values, or drop enum and describe allowed values." });
          else if (e.some((v) => v === ""))
            out.push({ rule: "schema/gemini-enum", severity: "error", clients: ["gemini"], target: tgt(t, n.pointer), message: 'Gemini rejects empty enum values ("cannot be empty").', fix: 'Remove "" from the enum and make the property optional instead.' });
        }
      return out;
    },
  },
  {
    id: "schema/gemini-subset",
    summary: "Avoid keywords outside Gemini's OpenAPI schema subset",
    check({ surface, clients }) {
      if (!clients.has("gemini")) return [];
      const out: Finding[] = [];
      for (const t of surface.tools) {
        const hits = new Set<string>();
        const typeArrays: { pointer: string; types: unknown[] }[] = [];
        let emptyObject: string | null = null;
        for (const n of walkSchema(t.inputSchema)) {
          for (const k of GEMINI_UNSUPPORTED) if (n.schema[k] !== undefined) hits.add(k);
          if (Array.isArray(n.schema.type)) typeArrays.push({ pointer: n.pointer || "/", types: n.schema.type });
          if (n.pointer && schemaTypes(n.schema).includes("object") && !n.schema.properties && emptyObject === null) emptyObject = n.pointer;
        }
        if (hits.size || typeArrays.length) {
          const uses = [...hits].map((h) => `"${h}"`);
          if (typeArrays.length) {
            const first = typeArrays[0];
            uses.push(`type array ${JSON.stringify(first.types)} at ${first.pointer}${typeArrays.length > 1 ? ` (+${typeArrays.length - 1} more)` : ""}`);
          }
          // A [T, "null"] pair maps onto OpenAPI's nullable flag; any other union does not.
          const nullablePair = (ts: unknown[]) => ts.length === 2 && ts.includes("null");
          const fixes: string[] = [];
          if (hits.has("$ref")) fixes.push("inline $ref definitions");
          if ([...hits].some((k) => k !== "$ref"))
            fixes.push("replace oneOf/allOf and other unsupported keywords with anyOf, enum or flat properties");
          if (typeArrays.some((a) => nullablePair(a.types))) fixes.push('use "nullable": true instead of ["T", "null"] type arrays');
          if (typeArrays.some((a) => !nullablePair(a.types))) fixes.push("pick a single type, or use anyOf with one type per branch, instead of multi-type arrays");
          out.push({
            rule: "schema/gemini-subset",
            severity: "warning",
            clients: ["gemini"],
            target: tgt(t, ""),
            message: `Uses ${uses.join(", ")}, outside the OpenAPI subset many Gemini integrations convert to; expect 400 errors or dropped constraints.`,
            fix: `${fixes.join("; ").replace(/^./, (c) => c.toUpperCase())}.`,
          });
        }
        if (emptyObject !== null)
          out.push({
            rule: "schema/gemini-subset",
            severity: "warning",
            clients: ["gemini"],
            target: tgt(t, emptyObject),
            message: "Free-form object with no properties; Gemini requires non-empty properties and often returns MALFORMED_FUNCTION_CALL.",
            fix: "Declare the expected keys, or accept a JSON string instead.",
          });
      }
      return out;
    },
  },
  {
    id: "schema/output-object",
    summary: 'outputSchema, when present, has type "object"',
    check({ surface }) {
      return surface.tools
        .filter((t) => t.outputSchema && t.outputSchema.type !== "object")
        .map<Finding>((t) => ({ rule: "schema/output-object", severity: "error", clients: ["mcp"], target: tgt(t, ""), message: 'outputSchema must have type "object" because structuredContent is always an object.' }));
    },
  },
];
