// What «Una sola Backstage» settled once for every screen, and no component may spell its own way: how a
// disabled control looks, which weights the brand's faces have, and what a quiet state offers.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { stripComments, syntaxFor } from "../../../scripts/lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => stripComments(readFileSync(path.join(ROOT, rel), "utf8"), { syntax: syntaxFor(rel) });
const sources = (readdirSync(path.join(ROOT, "app"), { recursive: true }) as string[])
  .filter((rel) => /\.tsx?$/.test(rel) && !rel.includes("__tests__"))
  .map((rel) => ({ file: path.join("app", rel), src: read(path.join("app", rel)) }));

/** Every place `pattern` matches, as `file: match`. */
const found = (pattern: RegExp) => sources.flatMap(({ file, src }) => (src.match(pattern) ?? []).map((hit) => `${file}: ${hit}`));

it("a disabled control is at half strength, the whole of it", () => {
  expect(found(/disabled:opacity-(?!50\b)[\w[\].%]+/g)).toEqual([]);
  expect(found(/cursor-not-allowed[^"`\n]* opacity-(?!50\b)\d+/g)).toEqual([]);
});

it("asks only for weights the brand's faces are loaded in", () => {
  const WEIGHT: Record<string, string> = { thin: "100", extralight: "200", light: "300", normal: "400", medium: "500", semibold: "600", bold: "700", extrabold: "800", black: "900" };
  const loaded = new Set([...read("app/brandFonts.ts").matchAll(/"(\d{3})"/g)].map((m) => m[1]));
  expect(loaded).toEqual(new Set(["400", "600", "800"]));
  const missing = Object.keys(WEIGHT).filter((name) => !loaded.has(WEIGHT[name]));
  // The browser draws the nearest one it has and says nothing: a «medium» was a regular all along.
  expect(found(new RegExp(`\\bfont-(?:${missing.join("|")})(?![\\w-])`, "g"))).toEqual([]);
});

it("a quiet state's action is quiet; only a whole-page error is filled", () => {
  const filled = sources
    .filter(({ src }) => [...src.matchAll(/<QuietState\b[\s\S]*?<\/QuietState>/g)].some(([block]) => block.includes('variant="primary"')))
    .map(({ file }) => file)
    .sort();
  expect(filled).toEqual(["app/(client)/error.tsx", "app/(client)/not-found.tsx", "app/(client)/posts/not-found.tsx"]);
});
