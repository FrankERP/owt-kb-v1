// ADR-0092 (C1 §3.3): every read of the shared rules document goes through the rule-person translation.
//
// WHY THIS EXISTS. Once the rules store member ids, a reader that parses the raw document and prints a
// rule person shows an id to a person or to the chat, and a writer that skips the core stores a name
// where an id belongs. The design answers that with ONE read boundary (`solverConfigGetBody` →
// `rulePeopleToNames`) and ONE write core (`solverConfigWrite.ts`). This scan is what keeps it one:
// every file under `app/**` and `scripts/**` that names the document or its raw reader must be in the
// allowlist below, with the reason it reads raw or how it translates. A new reader fails here until
// someone decides how it reads.
//
// WHAT IT DOES NOT CLAIM. A source scan of identifiers (comments blanked). A literal GROQ for the
// document is invisible to it; the two known ones are named in the plan and the ADR:
// `scripts/fix-vane-sandoval-rule.mjs` (refuses an id-mode document) and the private ADR-0056 restore.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripComments } from "../../../scripts/lib/strip-comments.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// ADR-0095: the rules may live under `solverConfig.rules` or the legacy `solverConfig`; the pick, the new id
// and the write-target helper name the document as surely as the legacy id does.
const READ_SYMBOLS =
  /\b(SOLVER_CONFIG_DOC_ID|SOLVER_CONFIG_RULES_ID|SOLVER_CONFIG_IDS|solverConfigPickGroq|solverConfigDocId|solverConfigQuery|loadStoredSolverConfig|loadSolverConfigWithRoster|solverConfigFromDocument)\b/;

/** Every reader of the rules document, and why it may. */
const READERS: Record<string, string> = {
  "app/utils/solverConfigWriteRequest.ts": "defines the id and the reader; `rulePeopleToNames` wraps `solverConfigFromDocument`",
  "app/utils/solverConfigRead.ts": "the raw read; `solverConfigGetBody` returns names through `rulePeopleToNames`",
  "app/utils/serviceReadQueries.ts": "defines `solverConfigQuery`",
  "app/utils/solverConfigWrite.ts": "the one write core: patches the document at the `_id` the read returned (`solverConfigDocId`)",
  "app/utils/solverConfigCommit.ts": "the rules POST and the chat: judge `rulePeopleToNames`, write through the core",
  "app/api/admin/solver-config/route.ts": "the GET: `solverConfigGetBody(doc, roster)`",
  "app/utils/v3MonthPlanReads.ts": "`readRules`: `solverConfigGetBody(doc, roster)`",
  "app/components/admin/solverConfigSource.ts": "normalises the GET/POST body, which is already names",
  "app/utils/memberRuleRename.ts": "RAW by design: plans text rewrites on a names document; returns nothing in id mode",
  "app/utils/memberCommit.ts":
    "reads the raw document for `memberRuleRename` and patches its paths in names mode only; `deleteMember`'s pool cleanup and `deletedMemberPoolIds` (N-PE1 D12, A9): pools were always ids",
  "app/utils/memberSelfDeleteCommit.ts":
    "RAW by design (AD1 B.1/C.0): `memberRuleCleanupPatch` removes only the deleted person's items and patches the stored arrays under the `_rev` at `solverConfigDocId`, a targeted writer like `deleteMember`'s pool cleanup",
  "scripts/lib/reconstructRun.ts": "reads through `rulePeopleToNames` with its own roster read",
  "scripts/seed-solver-config.ts": "creates `solverConfig.rules` only when neither id exists, as names, with no marker",
  "scripts/lib/rekeySolverRulePeople.ts": "the consented migration: reads raw, writes through the core",
  "app/utils/memberPrivateMigration.ts":
    "the member private data migration (ADR-0095, plan §7): moves the stored document between its two ids, never reads a rule; its two writers are RAW_MOVERS below",
};

/**
 * The only writers of the rules document outside the write core (ADR-0095, plan §5 R1 step 3): the
 * migration route's MOVE (`copy` with `everyone`: `solverConfig` → `solverConfig.rules`) and its
 * RESTORE (`restore` with `confirm: "all"`: back, because code below R1 reads only the old id). Each
 * creates the stored document byte for byte under the other id and deletes the old one under its
 * `_rev` in one transaction, so no rule value is read, judged or translated, and a rules writer
 * holding the old revision fails and re-reads. R2 removes both with the route's write modes.
 */
const RAW_MOVERS: Record<string, { writers: readonly string[]; reader: string }> = {
  // `loadRootDocs` reads both ids for the movers and for `plan`/`verify`, which report only whether each exists.
  "app/utils/memberPrivateMigration.ts": { writers: ["moveRootDocsForward", "moveRootDocsBack"], reader: "loadRootDocs" },
};

/** Only these may import the write core. */
const WRITERS = new Set(["app/utils/solverConfigCommit.ts", "scripts/lib/rekeySolverRulePeople.ts"]);

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(full);
  }
  return out;
}

const sources = ["app", "scripts"].flatMap((d) => files(path.join(REPO_ROOT, d))).map((full) => ({
  rel: path.relative(REPO_ROOT, full).split(path.sep).join("/"),
  code: stripComments(readFileSync(full, "utf8")) as string,
}));

describe("every reader of the rules document is a known site (ADR-0092)", () => {
  it("finds the sites it lists (the scan is not blind)", () => {
    const found = sources.filter((s) => READ_SYMBOLS.test(s.code)).map((s) => s.rel);
    for (const rel of Object.keys(READERS)) expect(found, rel).toContain(rel);
  });

  it("no unlisted file reads the document", () => {
    const unlisted = sources.filter((s) => READ_SYMBOLS.test(s.code) && !(s.rel in READERS)).map((s) => s.rel);
    expect(unlisted).toEqual([]);
  });

  it("only the rules writer and the migration import the write core", () => {
    const importers = sources.filter((s) => /from\s+["'][^"']*solverConfigWrite["']/.test(s.code)).map((s) => s.rel);
    expect(importers.filter((rel) => !WRITERS.has(rel))).toEqual([]);
    expect(importers.sort()).toEqual([...WRITERS].sort());
  });
});

describe("the migration's move and restore are the rules document's only raw writers (ADR-0095)", () => {
  /** The source span of a top-level function: from its declaration to the next top-level declaration. */
  function span(code: string, name: string): [number, number] | null {
    const start = code.search(new RegExp(`\\n(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`));
    if (start < 0) return null;
    const rest = code.slice(start + 1);
    const next = rest.search(/\n(?:export\s+)?(?:async\s+)?(?:function|const|let|class|interface|type)\s/);
    return [start, next < 0 ? code.length : start + 1 + next];
  }

  it("each mover file names the rules ids only inside its two named writers", () => {
    for (const [rel, { writers, reader }] of Object.entries(RAW_MOVERS)) {
      const names = [...writers, reader];
      const src = sources.find((s) => s.rel === rel);
      expect(src, rel).toBeDefined();
      const code = src!.code;
      const spans = names.map((n) => span(code, n));
      for (const [i, sp] of spans.entries()) expect(sp, `${rel}: ${names[i]}`).not.toBeNull();
      const stray: number[] = [];
      for (const m of code.matchAll(/\bSOLVER_CONFIG_(?:DOC|RULES)_ID\b/g)) {
        const at = m.index ?? 0;
        const inImport = /import\s*\{[^}]*$/.test(code.slice(Math.max(0, at - 300), at));
        if (inImport) continue;
        if (!spans.some((sp) => sp && at >= sp[0] && at < sp[1])) stray.push(at);
      }
      expect(stray, `${rel} names a rules id outside ${names.join(", ")}`).toEqual([]);
      // The writers write only through what the reader returned: the ids appear in the writers as targets.
      for (const w of writers) {
        const sp = span(code, w)!;
        expect(/\.create\(/.test(code.slice(sp[0], sp[1])), `${rel}: ${w} creates the moved copy`).toBe(true);
      }
    }
  });

  it("no mover imports the write core (they move the document, they never set a rule)", () => {
    for (const rel of Object.keys(RAW_MOVERS)) {
      const src = sources.find((s) => s.rel === rel)!;
      expect(/from\s+["'][^"']*solverConfigWrite["']/.test(src.code), rel).toBe(false);
    }
  });
});
