import type { JsonSchema } from "./types.js";

export interface SchemaNode {
  schema: JsonSchema;
  /** JSON pointer from the root of the input schema. */
  pointer: string;
  /** True when this node is a named property of an object. */
  isProperty: boolean;
}

const CHILD_MAPS = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];
const CHILD_ARRAYS = ["anyOf", "oneOf", "allOf", "prefixItems"];
const CHILD_SINGLE = ["items", "additionalProperties", "not", "if", "then", "else", "contains", "propertyNames"];

function esc(seg: string): string {
  return seg.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** Depth-first walk over every sub-schema, yielding JSON pointers. */
export function* walkSchema(root: JsonSchema, pointer = "", isProperty = false): Generator<SchemaNode> {
  if (!root || typeof root !== "object" || Array.isArray(root)) return;
  yield { schema: root, pointer, isProperty };
  for (const key of CHILD_MAPS) {
    const map = root[key];
    if (map && typeof map === "object" && !Array.isArray(map)) {
      for (const [name, child] of Object.entries(map as Record<string, JsonSchema>)) {
        yield* walkSchema(child, `${pointer}/${key}/${esc(name)}`, key === "properties");
      }
    }
  }
  for (const key of CHILD_ARRAYS) {
    const arr = root[key];
    if (Array.isArray(arr)) {
      for (let i = 0; i < arr.length; i++) yield* walkSchema(arr[i] as JsonSchema, `${pointer}/${key}/${i}`);
    }
  }
  for (const key of CHILD_SINGLE) {
    const child = root[key];
    if (child && typeof child === "object") {
      if (Array.isArray(child)) {
        for (let i = 0; i < child.length; i++) yield* walkSchema(child[i] as JsonSchema, `${pointer}/${key}/${i}`);
      } else {
        yield* walkSchema(child as JsonSchema, `${pointer}/${key}`);
      }
    }
  }
}

export function schemaTypes(schema: JsonSchema): string[] {
  const t = schema.type;
  if (typeof t === "string") return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === "string");
  return [];
}

export function maxDepth(root: JsonSchema): number {
  let max = 0;
  for (const node of walkSchema(root)) {
    const depth = node.pointer.split("/properties/").length - 1;
    if (depth > max) max = depth;
  }
  return max;
}
