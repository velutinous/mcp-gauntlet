export type Severity = "error" | "warning" | "info";

export type ClientId = "mcp" | "claude" | "claude-code" | "cursor" | "openai" | "gemini";

export const ALL_CLIENTS: ClientId[] = ["mcp", "claude", "claude-code", "cursor", "openai", "gemini"];

export interface JsonSchema {
  [key: string]: unknown;
}

export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: Record<string, unknown>;
}

export interface PromptDef {
  name: string;
  description?: string;
  arguments?: { name: string; description?: string; required?: boolean }[];
}

export interface ResourceDef {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

/** Everything a server exposes, captured once and then checked offline. */
export interface Surface {
  server: { name: string; version: string };
  protocolVersion?: string;
  tools: ToolDef[];
  prompts: PromptDef[];
  resources: ResourceDef[];
}

export interface Finding {
  rule: string;
  severity: Severity;
  /** Which client(s) this finding affects. "mcp" means the protocol spec itself. */
  clients: ClientId[];
  /** e.g. "tool:search_issues" or "tool:search_issues#/properties/state" */
  target: string;
  message: string;
  fix?: string;
}

export interface RuleContext {
  surface: Surface;
  /** Name the server is registered under in client configs; affects prefixed-name limits. */
  serverAlias: string;
  clients: Set<ClientId>;
  budget: { totalTokens: number; descriptionChars: number };
}

export interface Rule {
  id: string;
  summary: string;
  check(ctx: RuleContext): Finding[];
}
