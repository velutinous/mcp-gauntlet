#!/usr/bin/env node
// Checks that every page cited in docs/sources.json still contains the passages a rule relies on.
// Usage: node scripts/check-sources.mjs [manifest] [--report out.md]
// Exit codes: 0 all present, 1 something changed or could not be fetched, 2 bad manifest.
import { readFile, writeFile } from "node:fs/promises";
import { checkSource, renderReport, validateManifest } from "./sources-lib.mjs";

const args = process.argv.slice(2);
const reportAt = args.indexOf("--report");
const reportPath = reportAt >= 0 ? args[reportAt + 1] : undefined;
const manifestPath = args.find((a, i) => !a.startsWith("--") && (reportAt < 0 || i !== reportAt + 1)) ?? "docs/sources.json";

let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, "utf8"));
} catch (e) {
  console.error(`${manifestPath}: ${e instanceof Error ? e.message : e}`);
  process.exit(2);
}
const problems = validateManifest(manifest);
if (problems.length) {
  for (const p of problems) console.error(`${manifestPath}: ${p}`);
  process.exit(2);
}

async function get(url) {
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt));
    try {
      const res = await fetch(url, { redirect: "follow", headers: { "user-agent": "mcp-gauntlet-source-check" }, signal: AbortSignal.timeout(30000) });
      if (res.ok) return { ok: true, body: await res.text() };
      last = `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = e instanceof Error ? [e.message, e.cause?.code ?? e.cause?.message].filter(Boolean).join(": ") : String(e);
    }
  }
  return { ok: false, error: last };
}

const results = [];
for (const s of manifest.sources) {
  const r = checkSource(s, await get(s.url));
  console.log(`${r.status.padEnd(11)} ${s.id}  ${s.url}${r.error ? `  (${r.error})` : ""}`);
  for (const q of r.missing) console.log(`            missing: "${q}"`);
  results.push(r);
}

const report = renderReport(results, new Date().toISOString().slice(0, 10));
if (reportPath) await writeFile(reportPath, report ?? "");
process.exit(report ? 1 : 0);
