import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";
import type { Finding, PromptDef, ResourceDef, Surface, ToolDef } from "./types.js";

const LenientPage = z.looseObject({ nextCursor: z.string().optional() });

export type Target =
  | { kind: "stdio"; command: string; args: string[]; env?: Record<string, string>; cwd?: string }
  | { kind: "http"; url: string; headers?: Record<string, string>; transport?: "streamable" | "sse" };

export interface Session {
  client: Client;
  surface: Surface;
  /** Protocol-level problems seen while capturing the surface. */
  findings: Finding[];
  stderr: string[];
  close(): Promise<void>;
}

function makeTransport(target: Target, stderr: string[]): Transport {
  if (target.kind === "stdio") {
    const t = new StdioClientTransport({
      command: target.command,
      args: target.args,
      env: { ...getDefaultEnvironment(), ...(target.env ?? {}) },
      cwd: target.cwd,
      stderr: "pipe",
    });
    t.stderr?.on("data", (chunk: Buffer) => {
      stderr.push(chunk.toString());
      if (stderr.length > 200) stderr.shift();
    });
    return t;
  }
  const url = new URL(target.url);
  const requestInit = { headers: target.headers ?? {} };
  return target.transport === "sse" ? new SSEClientTransport(url, { requestInit }) : new StreamableHTTPClientTransport(url, { requestInit });
}

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Connect, capture every tool, prompt and resource (following pagination), and keep the session open for smoke calls. */
export async function connect(target: Target, timeoutMs = 20_000): Promise<Session> {
  const stderr: string[] = [];
  const client = new Client({ name: "mcp-gauntlet", version: "0.1.0" }, { capabilities: {} });
  const transport = makeTransport(target, stderr);
  try {
    await withTimeout(client.connect(transport), timeoutMs, "initialize");
  } catch (e) {
    const tail = stderr.join("").trim().split("\n").slice(-8).join("\n");
    throw new Error(`Could not connect: ${(e as Error).message}${tail ? `\n--- server stderr ---\n${tail}` : ""}`);
  }
  const caps = client.getServerCapabilities() ?? {};
  const info = client.getServerVersion() ?? { name: "unknown", version: "0.0.0" };

  const tools: ToolDef[] = [];
  const prompts: PromptDef[] = [];
  const resources: ResourceDef[] = [];
  const opts = { timeout: timeoutMs };

  const findings: Finding[] = [];
  if (caps.tools) {
    // First as the official SDK client would; if it refuses, say so and re-read leniently so every other rule still runs.
    try {
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : {}, opts);
        tools.push(...(page.tools as ToolDef[]));
        cursor = page.nextCursor;
      } while (cursor);
    } catch (e) {
      findings.push({
        rule: "protocol/tools-list",
        severity: "error",
        clients: ["mcp"],
        target: "server",
        message: `The official MCP TypeScript SDK client rejects this server's tools/list response, so clients built on it see no tools at all: ${summarize(e)}`,
      });
      tools.length = 0;
      let cursor: string | undefined;
      do {
        const page = (await client.request({ method: "tools/list", params: cursor ? { cursor } : {} }, LenientPage, opts)) as { tools?: ToolDef[]; nextCursor?: string };
        tools.push(...(page.tools ?? []));
        cursor = page.nextCursor;
      } while (cursor);
    }
  }
  if (caps.prompts) {
    let cursor: string | undefined;
    do {
      const page = await client.listPrompts(cursor ? { cursor } : {}, opts);
      prompts.push(...(page.prompts as PromptDef[]));
      cursor = page.nextCursor;
    } while (cursor);
  }
  if (caps.resources) {
    let cursor: string | undefined;
    do {
      const page = await client.listResources(cursor ? { cursor } : {}, opts);
      resources.push(...(page.resources as ResourceDef[]));
      cursor = page.nextCursor;
    } while (cursor);
  }

  return {
    client,
    stderr,
    findings,
    surface: {
      server: { name: info.name, version: info.version },
      protocolVersion: (transport as { protocolVersion?: string }).protocolVersion,
      tools,
      prompts,
      resources,
    },
    close: () => client.close(),
  };
}

function summarize(e: unknown): string {
  const msg = (e as Error).message ?? String(e);
  try {
    const issues = JSON.parse(msg) as { path?: unknown[]; message?: string }[];
    if (Array.isArray(issues)) return issues.slice(0, 3).map((i) => `${(i.path ?? []).join(".")}: ${i.message}`).join("; ");
  } catch {
    /* not a zod issue list */
  }
  return msg.split("\n")[0];
}
