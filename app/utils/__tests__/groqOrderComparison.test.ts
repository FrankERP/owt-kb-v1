// A comparison inside GROQ's `order()` must be in parentheses.
//
// WHY THIS EXISTS. Sanity's Content Lake refuses `order(_id == "x" desc)` with a parse error
// («unexpected postfix operator "desc"»), but groq-js, which `groqParseCoverage.test.ts` parses
// with, accepts it. So the rules pick (`solverConfigPickGroq()`) passed every test and failed every
// read of the solver rules in production on 2026-12-17 (rules, Generar mes, «Agregar» in Personas,
// account deletion). `order((_id == "x") desc)` parses in both. This scans the source text of every
// git-tracked .ts/.tsx/.mjs under app/, lib/, scripts/ and auth.ts for an `order(` whose argument
// holds a bare comparison followed by asc/desc.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** `order(` then, with no parenthesis in between, a comparison operator, then asc/desc and `)`. */
export const BARE_ORDER_COMPARISON = /order\(\s*[^()]*?(==|!=|<=|>=|<|>)[^()]*?\s(asc|desc)\s*\)/;

describe("order() comparisons", () => {
  it("the pattern catches the broken form and lets the fixed one through", () => {
    expect(BARE_ORDER_COMPARISON.test('| order(_id == "solverConfig.rules" desc)[0]')).toBe(true);
    expect(BARE_ORDER_COMPARISON.test('| order((_id == "solverConfig.rules") desc)[0]')).toBe(false);
    expect(BARE_ORDER_COMPARISON.test("| order(coalesce(week, date) asc, time asc)")).toBe(false);
    expect(BARE_ORDER_COMPARISON.test("| order(month asc)")).toBe(false);
  });

  it("no source file writes a bare comparison inside order()", () => {
    const files = execFileSync("git", ["ls-files", "app", "lib", "scripts", "auth.ts"], { cwd: REPO_ROOT, encoding: "utf8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !f.includes("__tests__"));
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(path.join(REPO_ROOT, f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (BARE_ORDER_COMPARISON.test(line) && !line.trim().startsWith("//") && !line.trim().startsWith("*")) hits.push(`${f}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
