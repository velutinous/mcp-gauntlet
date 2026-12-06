import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import type { ClientId, Severity } from "./types.js";

export interface SmokeCall {
  tool: string;
  args?: Record<string, unknown>;
  expect?: {
    /** Expect the tool to report isError (default false). */
    error?: boolean;
    /** Substring (or /regex/) that the text content must contain. */
    contains?: string;
    /** Fail if the call takes longer than this. */
    maxMs?: number;
  };
}

export interface Config {
  server?: { command: string; args?: string[]; env?: Record<string, string>; cwd?: string } | { url: string; headers?: Record<string, string>; transport?: "streamable" | "sse" };
  /** Name users register the server under (e.g. "github"). Drives prefixed-name limits. */
  name?: string;
  clients?: ClientId[];
  disable?: string[];
  failOn?: Severity;
  budget?: { totalTokens?: number; descriptionChars?: number; tools?: number };
  lockfile?: string;
  calls?: SmokeCall[];
}

export const CONFIG_FILES = ["mcp-gauntlet.json", ".mcp-gauntlet.json"];

export function loadConfig(explicit?: string, cwd = process.cwd()): { config: Config; path?: string } {
  const candidates = explicit ? [explicit] : CONFIG_FILES;
  for (const c of candidates) {
    const p = resolve(cwd, c);
    if (existsSync(p)) {
      try {
        return { config: JSON.parse(readFileSync(p, "utf8")) as Config, path: p };
      } catch (e) {
        throw new Error(`Could not parse ${p}: ${(e as Error).message}`);
      }
    }
    if (explicit) throw new Error(`Config file not found: ${p}`);
  }
  return { config: {} };
}
