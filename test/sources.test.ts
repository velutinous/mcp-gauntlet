import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module without type declarations
import { checkSource, normalise, pageText, renderReport, validateManifest } from "../scripts/sources-lib.mjs";

const page = readFileSync(new URL("./fixtures/sources/page.html", import.meta.url), "utf8");
const source = {
  id: "vscode-tool-cap",
  rules: ["budget/tool-count"],
  url: "https://code.visualstudio.com/docs/copilot/chat/chat-tools",
  quotes: ["A chat request can have a maximum of 128 tools enabled at a time", "github.copilot.chat.virtualTools.threshold"],
};

describe("rule source check", () => {
  it("finds quotes across tags, line breaks and case", () => {
    expect(checkSource(source, { ok: true, body: page })).toMatchObject({ status: "ok", missing: [] });
  });

  it("ignores text in scripts, styles and comments", () => {
    const text = pageText(page);
    expect(text).not.toContain("var hidden");
    expect(text).not.toContain("limited to 64");
    expect(text).not.toContain("content:");
  });

  it("decodes entities and typographic quotes", () => {
    expect(pageText(page)).toContain(normalise(`I'm getting an error that says "Cannot have more than 128 tools per request."`));
  });

  it("reports a passage that is gone", () => {
    const changed = page.replace("maximum of <strong>128</strong>", "maximum of <strong>256</strong>");
    const r = checkSource(source, { ok: true, body: changed });
    expect(r.status).toBe("changed");
    expect(r.missing).toEqual([source.quotes[0]]);
    const report = renderReport([r], "2026-12-08");
    expect(report).toContain("### `vscode-tool-cap` (changed)");
    expect(report).toContain(`No longer found: "${source.quotes[0]}"`);
    expect(report).toContain("`budget/tool-count`");
  });

  it("reports a page that could not be fetched", () => {
    const r = checkSource(source, { ok: false, error: "HTTP 404" });
    expect(r.status).toBe("unreachable");
    expect(renderReport([r], "2026-12-08")).toContain("Could not fetch: HTTP 404");
  });

  it("has nothing to report when every source checks out", () => {
    expect(renderReport([checkSource(source, { ok: true, body: page })], "2026-12-08")).toBeNull();
  });

  it("validates the manifest", () => {
    expect(validateManifest({})).toEqual(['manifest has no "sources" array']);
    expect(validateManifest({ sources: [source, { ...source }, { id: "x", url: "http://a", quotes: [" "] }] })).toEqual([
      "sources[1] (vscode-tool-cap): duplicate id",
      "sources[2] (x): url must be https",
      "sources[2] (x): needs at least one non-empty quote",
    ]);
  });

  it("the committed manifest is valid", () => {
    const manifest = JSON.parse(readFileSync(new URL("../docs/sources.json", import.meta.url), "utf8"));
    expect(validateManifest(manifest)).toEqual([]);
  });
});
