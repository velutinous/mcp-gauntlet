import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";

const LenientResult = z.looseObject({});
type CallResult = { content?: unknown; structuredContent?: unknown; isError?: boolean };
import type { SmokeCall } from "./config.js";
import type { Finding, Surface } from "./types.js";

export interface SmokeResult {
  call: SmokeCall;
  ok: boolean;
  ms: number;
  detail: string;
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content.map((c: { type?: string; text?: string }) => (c?.type === "text" ? c.text ?? "" : "")).join("\n");
}

function matches(text: string, pattern: string): boolean {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(pattern);
  return m ? new RegExp(m[1], m[2]).test(text) : text.includes(pattern);
}

export async function runSmoke(client: Client, surface: Surface, calls: SmokeCall[], timeoutMs: number): Promise<{ results: SmokeResult[]; findings: Finding[] }> {
  const results: SmokeResult[] = [];
  const findings: Finding[] = [];
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  for (const call of calls) {
    const tool = surface.tools.find((t) => t.name === call.tool);
    const target = `call:${call.tool}`;
    if (!tool) {
      results.push({ call, ok: false, ms: 0, detail: "tool not listed by server" });
      findings.push({ rule: "smoke/call", severity: "error", clients: ["mcp"], target, message: `Smoke call names "${call.tool}", which the server does not list.` });
      continue;
    }
    if (call.args) {
      const validate = ajv.compile(tool.inputSchema);
      if (!validate(call.args)) findings.push({ rule: "smoke/args", severity: "warning", clients: ["mcp"], target, message: `Smoke args do not match the tool's own inputSchema: ${ajv.errorsText(validate.errors)}` });
    }
    const start = performance.now();
    let res: CallResult;
    try {
      // Raw request: the SDK's callTool validates structuredContent itself and throws, hiding the useful detail.
      res = (await client.request({ method: "tools/call", params: { name: call.tool, arguments: call.args ?? {} } }, LenientResult, { timeout: timeoutMs })) as CallResult;
    } catch (e) {
      const ms = Math.round(performance.now() - start);
      results.push({ call, ok: false, ms, detail: (e as Error).message });
      findings.push({ rule: "smoke/call", severity: "error", clients: ["mcp"], target, message: `Call failed at the protocol level: ${(e as Error).message}`, fix: "Tool failures should return isError: true with a message, not throw a JSON-RPC error." });
      continue;
    }
    const ms = Math.round(performance.now() - start);
    const problems: string[] = [];
    const isError = res.isError === true;
    const text = textOf(res.content);
    const wantError = call.expect?.error ?? false;
    if (isError !== wantError) problems.push(wantError ? "expected isError: true" : `returned isError: ${text.slice(0, 160) || "(no text)"}`);
    if (call.expect?.contains && !matches(text, call.expect.contains)) problems.push(`text does not contain ${JSON.stringify(call.expect.contains)}`);
    if (call.expect?.maxMs && ms > call.expect.maxMs) problems.push(`took ${ms} ms (max ${call.expect.maxMs})`);
    if (tool.outputSchema && !isError) {
      if (res.structuredContent === undefined) problems.push("tool declares outputSchema but returned no structuredContent");
      else {
        const validate = ajv.compile(tool.outputSchema);
        if (!validate(res.structuredContent)) problems.push(`structuredContent does not match outputSchema: ${ajv.errorsText(validate.errors)}`);
      }
    }
    results.push({ call, ok: problems.length === 0, ms, detail: problems.join("; ") || "ok" });
    for (const p of problems) findings.push({ rule: "smoke/call", severity: "error", clients: ["mcp"], target, message: p });
  }
  return { results, findings };
}
