// Pure helpers for check-sources.mjs, kept separate so tests run without network.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201C", rdquo: "\u201D", ndash: "\u2013", mdash: "\u2014", hellip: "..." };

/** Visible text of an HTML page, or plain text, normalised for phrase matching. */
export function pageText(body) {
  return normalise(
    body
      .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        return ENTITIES[e.toLowerCase()] ?? m;
      }),
  );
}

/** Case, whitespace and typographic quotes/dashes do not count as changes. */
export function normalise(s) {
  return s
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Validate the manifest shape; returns a list of problems (empty when valid). */
export function validateManifest(m) {
  const problems = [];
  if (!m || !Array.isArray(m.sources)) return ["manifest has no \"sources\" array"];
  const ids = new Set();
  for (const [i, s] of m.sources.entries()) {
    const at = `sources[${i}]${s && s.id ? ` (${s.id})` : ""}`;
    if (!s || typeof s.id !== "string" || !s.id) problems.push(`${at}: missing id`);
    else if (ids.has(s.id)) problems.push(`${at}: duplicate id`);
    else ids.add(s.id);
    if (!s || typeof s.url !== "string" || !/^https:\/\//.test(s.url)) problems.push(`${at}: url must be https`);
    if (!s || !Array.isArray(s.quotes) || s.quotes.length === 0 || s.quotes.some((q) => typeof q !== "string" || !q.trim()))
      problems.push(`${at}: needs at least one non-empty quote`);
  }
  return problems;
}

/**
 * Compare one source with the fetched page.
 * fetched is { ok: true, body } or { ok: false, error }.
 */
export function checkSource(source, fetched) {
  if (!fetched.ok) return { id: source.id, url: source.url, rules: source.rules ?? [], status: "unreachable", error: fetched.error, missing: [] };
  const text = pageText(fetched.body);
  const missing = source.quotes.filter((q) => !text.includes(normalise(q)));
  return { id: source.id, url: source.url, rules: source.rules ?? [], status: missing.length ? "changed" : "ok", missing };
}

export const ISSUE_TITLE = "Rule sources changed";

/** Markdown body for the tracking issue, or null when every source checks out. */
export function renderReport(results, when) {
  const bad = results.filter((r) => r.status !== "ok");
  if (bad.length === 0) return null;
  const lines = [
    `The weekly source check (${when}) found ${bad.length} of ${results.length} cited source(s) that need a look. A rule may be out of date: re-read the page, then update the rule, docs/rules.md and docs/sources.json.`,
    "",
  ];
  for (const r of bad) {
    lines.push(`### \`${r.id}\` (${r.status})`, "", `- Page: ${r.url}`);
    if (r.rules.length) lines.push(`- Rules: ${r.rules.map((x) => `\`${x}\``).join(", ")}`);
    if (r.status === "unreachable") lines.push(`- Could not fetch: ${r.error}`);
    for (const q of r.missing) lines.push(`- No longer found: "${q}"`);
    lines.push("");
  }
  lines.push("This issue is updated by `.github/workflows/sources.yml`. Close it once the rules are updated; the next run reopens a new one if anything is still missing.");
  return lines.join("\n");
}
