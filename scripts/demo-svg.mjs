#!/usr/bin/env node
// Renders assets/demo.svg from a real run of mcp-gauntlet against examples/demo-server.mjs.
// Usage: npm run build && node scripts/demo-svg.mjs [--check]
// --check exits 1 if assets/demo.svg is out of date (used by the test suite).
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "assets/demo.svg");
export const COMMAND = ["--name", "acme-tracker", "--", "node", "examples/demo-server.mjs"];

const FONT = 14;
const CHAR_W = 8.43; // advance of a 14px monospace glyph, close enough for the common fonts
const LINE_H = 20;
const PAD = 20;
const BAR = 36;
const WRAP = 96; // columns; longer lines wrap with a hanging indent so the image stays readable at README width
const COLORS = { 31: "#ff6b6b", 32: "#5fd38d", 33: "#f5c451", 34: "#6cb6ff", 35: "#d2a8ff", 36: "#56d4dd" };
const FG = "#e6edf3";
const BG = "#0d1117";

export function runDemo() {
  const r = spawnSync(process.execPath, [join(root, "dist/cli.js"), ...COMMAND], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, FORCE_COLOR: "1", NO_COLOR: "", GITHUB_ACTIONS: "" },
  });
  if (r.status !== 0 && r.status !== 1) throw new Error(`mcp-gauntlet exited ${r.status}: ${r.stderr}`);
  return r.stdout.replace(/\n+$/, "");
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Splits one line with SGR escapes into styled runs. */
export function parseAnsi(line) {
  const runs = [];
  let style = { bold: false, dim: false, color: null };
  let i = 0;
  for (const m of line.matchAll(/\x1b\[([\d;]*)m/g)) {
    if (m.index > i) runs.push({ text: line.slice(i, m.index), ...style });
    for (const code of (m[1] || "0").split(";").map(Number)) {
      if (code === 0) style = { bold: false, dim: false, color: null };
      else if (code === 1) style = { ...style, bold: true };
      else if (code === 2) style = { ...style, dim: true };
      else if (code === 22) style = { ...style, bold: false, dim: false };
      else if (code === 39) style = { ...style, color: null };
      else if (COLORS[code]) style = { ...style, color: COLORS[code] };
    }
    i = m.index + m[0].length;
  }
  if (i < line.length) runs.push({ text: line.slice(i), ...style });
  return runs;
}

/** Wraps styled runs at word boundaries to at most `cols` columns; continuation lines keep the message indent. */
export function wrapRuns(runs, cols = WRAP) {
  const text = runs.map((r) => r.text).join("");
  if ([...text].length <= cols) return [runs];
  const indent = " ".repeat(/^(\s*(?:error|warn |note )?\s*(?:→ )?)/.exec(text)[1].length);
  // Character-level styles, then greedy word wrap.
  const chars = runs.flatMap((r) => [...r.text].map((ch) => ({ ...r, text: ch })));
  const out = [];
  let start = 0;
  let first = true;
  while (start < chars.length) {
    const room = first ? cols : cols - indent.length;
    let end = start + room;
    if (end < chars.length) {
      let cut = end;
      while (cut > start && chars[cut].text !== " ") cut--;
      if (cut > start) end = cut;
    } else end = chars.length;
    const piece = chars.slice(start, end);
    if (!first) piece.unshift({ text: indent, bold: false, dim: false, color: null });
    out.push(merge(piece));
    start = end;
    while (start < chars.length && chars[start].text === " ") start++;
    first = false;
  }
  return out;
}

function merge(chars) {
  const runs = [];
  for (const c of chars) {
    const last = runs[runs.length - 1];
    if (last && last.bold === c.bold && last.dim === c.dim && last.color === c.color) last.text += c.text;
    else runs.push({ ...c });
  }
  return runs;
}

export function renderSvg(output) {
  const prompt = `$ npx mcp-gauntlet ${COMMAND.join(" ")}`;
  const lines = [`\x1b[2m$\x1b[0m npx mcp-gauntlet ${COMMAND.join(" ")}`, "", ...output.split("\n")].flatMap((l) => wrapRuns(parseAnsi(l)));
  const cols = Math.max(...lines.map((runs) => [...runs.map((r) => r.text).join("")].length));
  const width = Math.ceil(cols * CHAR_W + PAD * 2);
  const height = BAR + PAD + lines.length * LINE_H + PAD / 2;
  const typeMs = 1200;
  const step = 60;

  const body = lines
    .map((line, n) => {
      const y = BAR + PAD + n * LINE_H + FONT;
      const tspans = line
        .map((r) => {
          const attrs = [];
          if (r.color) attrs.push(`fill="${r.color}"`);
          if (r.bold) attrs.push(`font-weight="bold"`);
          if (r.dim) attrs.push(`fill-opacity="0.6"`);
          return `<tspan${attrs.length ? " " + attrs.join(" ") : ""}>${esc(r.text)}</tspan>`;
        })
        .join("");
      const cls = n === 0 ? "cmd" : "ln";
      const delay = n === 0 ? 0 : typeMs + 300 + n * step;
      return `  <text class="${cls}" x="${PAD}" y="${y}" xml:space="preserve" style="animation-delay:${delay}ms">${tspans}</text>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t">
  <title id="t">mcp-gauntlet run against the demo server: Claude, OpenAI and Gemini fail; per-tool errors with fixes</title>
  <!-- Generated by scripts/demo-svg.mjs from a real run. Do not edit by hand: run npm run demo:svg. -->
  <style>
    text { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: ${FONT}px; fill: ${FG}; }
    .cmd { clip-path: inset(0 100% 0 0); animation: type ${typeMs}ms steps(${prompt.length}, end) forwards; }
    .ln { opacity: 0; animation: show 1ms linear forwards; }
    @keyframes type { to { clip-path: inset(0 0 0 0); } }
    @keyframes show { to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .cmd, .ln { animation: none; clip-path: none; opacity: 1; } }
  </style>
  <rect width="100%" height="100%" rx="8" fill="${BG}"/>
  <circle cx="20" cy="18" r="6" fill="#ff5f57"/><circle cx="40" cy="18" r="6" fill="#febc2e"/><circle cx="60" cy="18" r="6" fill="#28c840"/>
${body}
</svg>
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const svg = renderSvg(runDemo());
  if (process.argv.includes("--check")) {
    const current = readFileSync(OUT, "utf8").replace(/\r\n/g, "\n");
    if (current !== svg) {
      process.stderr.write("assets/demo.svg is out of date: run npm run build && npm run demo:svg\n");
      process.exit(1);
    }
  } else {
    writeFileSync(OUT, svg);
    process.stdout.write(`Wrote ${OUT}\n`);
  }
}
