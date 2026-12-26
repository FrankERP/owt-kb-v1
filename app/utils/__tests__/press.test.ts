// One press for every control («Una sola Backstage»): the rule lives in brand.css, which no gate
// lints, so what it promises is pinned here, and no component may bring back one of its own.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { stripComments, syntaxFor } from "../../../scripts/lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => stripComments(readFileSync(path.join(ROOT, rel), "utf8"), { syntax: syntaxFor(rel) });
const css = read("app/brand.css");

it("sinks to 0.97, a row to 0.985, in fast and back in base", () => {
  expect(css).toMatch(/\.press-wide,\s*:is\(button, a, \[role="button"\]\)\.text-left \{\s*--press: 0\.985;/);
  expect(css).toMatch(/:active:not\([^{]*\.press-none\) \{\s*scale: var\(--press, 0\.97\);\s*transition-duration: var\(--motion-fast\) !important;/);
  // The way back is the LAST duration, `scale`'s.
  expect(css).toMatch(/box-shadow, transform, scale !important;\s*transition-duration: [^;]*, var\(--motion-base\) !important;/);
});

it("answers with a dim instead under reduced motion, where the rule above must not reach", () => {
  const rule = css.indexOf("scale: var(--press");
  expect(css.lastIndexOf("@media", rule)).toBe(css.lastIndexOf("@media (prefers-reduced-motion: no-preference)", rule));
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  expect(reduced.slice(0, reduced.indexOf("\n}"))).toMatch(/:is\(button, a, summary, \[role="button"\]\):active[^{]*\.press-none\) \{\s*opacity: 0\.8;/);
});

it("no component sinks its own way, and a control whose hit area covers its card opts out", () => {
  const own: string[] = [];
  const stretched: string[] = [];
  for (const rel of readdirSync(path.join(ROOT, "app"), { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(rel) || rel.includes("__tests__")) continue;
    const file = path.join("app", rel);
    const src = read(file);
    if (/active:!?-?(?:scale|translate)-/.test(src)) own.push(file);
    for (const cls of src.match(/"[^"\n]*after:inset-0[^"\n]*"/g) ?? []) if (!cls.includes("press-none")) stretched.push(file);
    // Or the control itself is the area: a dialog's backdrop, a grid cell's button. `className` is read up
    // to the end of its own string, wherever it stands in the tag.
    for (const [, tag] of src.matchAll(/<(?:m\.)?(?:button|a|summary|Link|Button)\b([\s\S]*?)(?=\n\s*<|\/>)/g)) {
      const cls = /className=\{?["`]([^"`]*)/.exec(tag)?.[1] ?? "";
      if (/(?:^|\s)inset-0(?:\s|$)/.test(cls) && !cls.includes("press-none")) stretched.push(file);
    }
  }
  expect(own).toEqual([]);
  expect(stretched).toEqual([]);
});
