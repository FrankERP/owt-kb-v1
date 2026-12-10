// Who may ASK for the days a Jóvenes pastor marked, and which Jóvenes files may name the field
// (ADR-0090; plan `docs/superpowers/plans/2026-11-17-jovenes-away-in-planner.md` §3 R3).
//
// WHY THIS EXISTS. `readJovenesPeople()` feeds four pages. Three of them (`/jovenes`,
// `/jovenes/calendario`, `/jovenes/reunion/[token]`) hand its list to an editor that a plain pastor
// can hold (the encargado of a meeting), and must never receive anybody's days. The read is
// therefore opt-in (`awayFor`), and that option is a source scan, not a sentence:
//
//   (a) under `app/**`, only the roster read, the planner page and the native app's planner read
//       (`appJovenesPlannerRead.ts`, ADR-0090 J2a addendum: only for a Jóvenes admin) name `awayFor`;
//   (b) no file of the Jóvenes tree (its pages, components, API routes, `jovenes*` utils and the
//       meetings' data layer, `ministryEvent*`/`ministryParts`/`ministryLesson`) names the
//       availability fields, except the roster read, which may name the dates and never the notes.
//
// (a) is a scan for the option's NAME: a wrapper exported from the roster read that passed the
// option itself would let another page opt in without naming it. Nothing exports one; a review of
// that file is what holds it.
//
// SCOPE, said plainly: (b) covers the Jóvenes tree only. It does not stop a new reader of members'
// days elsewhere (worship's planner, Kids' and the MCP read them for their own audiences).
// It reads `git ls-files`: stage a new file before running it.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { stripComments } from "../../../scripts/lib/strip-comments.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const READ = "app/utils/jovenesPeople.ts";
const PLANNER_PAGE = "app/(client)/jovenes/admin/page.tsx";
/** The native app's planner read (ADR-0090 J2a addendum): the same gate, `awayFor` only for a Jóvenes admin. */
const APP_PLANNER_READ = "app/utils/appJovenesPlannerRead.ts";
/** The native app's classes read (ADR-0090 J2b addendum): the web page's audience, `awayVisibleTo` inside the read. */
const APP_CLASSES_READ = "app/utils/appJovenesClassesRead.ts";

const isTest = (f: string) => f.includes("/__tests__/") || /\.test\.[cm]?[jt]sx?$/.test(f);
const files = execFileSync("git", ["ls-files", "app"], { cwd: REPO_ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !isTest(f));
const code = (f: string) => stripComments(readFileSync(path.join(REPO_ROOT, f), "utf8"));

const JOVENES_TREE = [
  /^app\/\(client\)\/jovenes\//,
  /^app\/components\/jovenes\//,
  /^app\/api\/ministries\//,
  /^app\/utils\/jovenes[^/]*\.ts$/,
  // The meetings' data layer: its reader dereferences `member->`, the one other place a pastor's
  // days could ride to every page.
  /^app\/utils\/ministry(Event|Parts|Lesson)[^/]*\.ts$/,
  // The native app's Jóvenes doors (J1, J2a, J2b): its planner and classes reads also read the days.
  /^app\/api\/app\/v1\/jovenes\//,
  /^app\/utils\/appJovenes[^/]*\.ts$/,
];

describe("ADR-0090: who asks for a pastor's marked days", () => {
  it("scans a real tree", () => {
    expect(files).toContain(READ);
    expect(files).toContain(PLANNER_PAGE);
    expect(files).toContain("app/(client)/jovenes/page.tsx");
    expect(files).toContain("app/utils/ministryEventReads.ts");
  });

  it("(a) only the roster read, the planner page and the app's planner and classes reads name `awayFor`", () => {
    expect(files.filter((f) => /\bawayFor\b/.test(code(f))).sort()).toEqual([APP_CLASSES_READ, APP_PLANNER_READ, PLANNER_PAGE, READ].sort());
  });

  it("(b) no Jóvenes file names the availability fields, except the roster read (dates only)", () => {
    const tree = files.filter((f) => JOVENES_TREE.some((re) => re.test(f)));
    expect(tree.length).toBeGreaterThan(20);
    expect(tree.filter((f) => /\bunavailableDates\b/.test(code(f)))).toEqual([READ]);
    expect(tree.filter((f) => /\bunavailabilityNotes\b/.test(code(f)))).toEqual([]);
  });
});
