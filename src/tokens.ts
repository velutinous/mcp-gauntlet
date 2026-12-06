import type { ToolDef } from "./types.js";

/**
 * Rough token estimate for a tool definition as clients send it to a model.
 * JSON-heavy text averages about 3.5 characters per token across current tokenizers;
 * this is a budget signal, not an exact count.
 */
export function estimateTokens(tool: ToolDef): number {
  const payload = JSON.stringify({ name: tool.name, description: tool.description ?? "", input_schema: tool.inputSchema });
  return Math.ceil(payload.length / 3.5);
}
