// MA1 D2 — one writer of `memberActivity` (spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md`).
//
// WHY THIS EXISTS. The records are a private audit trail fed by member requests: a second writer (a route that
// patches a record by hand, an MCP tool) could forge or erase what admins read as fact. The rule is a source
// scan, inverted over `app/**`, `sanity/**` and the root-level sources (tests exempt):
//
//   1. Only `memberActivityCommit.ts` (and the pure model that defines them) may use the id builder or the id
//      prefix, so nobody else can address one record.
//   2. Only the files in NAMERS may name the type at all: the writer, its model, the two readers, the Studio
//      registration and its protection lists.
//   3. The two readers import no write client.
//
// It reads `git ls-files`: stage a new file before running it.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { stripComments } from "../../../scripts/lib/strip-comments.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const WRITER = "app/utils/memberActivityCommit.ts";
const MODEL = "app/utils/memberActivityModel.ts";
const READERS = ["app/utils/memberActivityRead.ts", "app/utils/serviceViewsRead.ts"];
const NAMERS = [WRITER, MODEL, ...READERS, "app/utils/studioProtection.ts", "sanity/schemas/memberActivity.ts"];

const isTest = (f: string) => f.includes("/__tests__/") || /\.test\.[cm]?[jt]sx?$/.test(f);

function sources(): string[] {
  const out = execFileSync("git", ["ls-files", "app", "sanity", "*.ts", "*.tsx", "*.mjs", "*.js"], { cwd: REPO_ROOT, encoding: "utf8" });
  return out
    .split("\n")
    .filter((f) => /^(app|sanity)\//.test(f) || !f.includes("/"))
    .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !isTest(f));
}

const SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'`])([^"'`\n]+)\2/g;
const load = (f: string) => stripComments(readFileSync(path.join(REPO_ROOT, f), "utf8"));
const blank = (code: string) => code.replace(SPECIFIER, (_a, lead: string, q: string, spec: string) => `${lead}${q}${" ".repeat(spec.length)}${q}`);

describe("MA1 D2: memberActivity has one writer", () => {
  const files = sources();

  it("scans a real tree", () => {
    for (const f of [WRITER, MODEL, ...READERS]) expect(files).toContain(f);
  });

  it("only the writer and its model address a record by id", () => {
    const offenders = files.filter((f) => f !== WRITER && f !== MODEL && /\bmemberActivityId\b|\bMEMBER_ACTIVITY_ID_PREFIX\b/.test(blank(load(f))));
    expect(offenders).toEqual([]);
  });

  it("only the allowed files name the type", () => {
    const naming = files.filter((f) => /["'`]memberActivity\b|\bMEMBER_ACTIVITY_TYPE\b/.test(blank(load(f))));
    expect(naming.filter((f) => !NAMERS.includes(f))).toEqual([]);
  });

  it("the readers hold no write client", () => {
    for (const f of READERS) expect(load(f)).not.toMatch(/\bwriteClient\b/);
  });
});
