// N-N1 (spec 2026-12-11 D5): `memberNoticeCommit.ts` is the ONLY writer of `memberNotice` and
// `memberNoticeState` documents. Any other module under `app/`, `scripts/` or `sanity/` that names
// either type or its id prefix must not write (no transaction, create, patch or delete in the same
// file). The one exception is the consented rollback, `scripts/cleanup-member-notices.mjs`.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const REPO = path.resolve(__dirname, "../../..");
const WRITER = "app/utils/memberNoticeCommit.ts";
const ROLLBACK = "scripts/cleanup-member-notices.mjs";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__") continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|cjs|js)$/.test(name)) out.push(p);
  }
  return out;
}

const SOURCES = ["app", "scripts", "sanity"].flatMap((d) => walk(path.join(REPO, d)));

describe("memberNotice and memberNoticeState have one writer", () => {
  it("only the writer (and the rollback script) names the types or the id prefixes in a writing module", () => {
    const offenders: string[] = [];
    for (const f of SOURCES) {
      const rel = path.relative(REPO, f).split(path.sep).join("/");
      if (rel === WRITER || rel === ROLLBACK || rel === "app/appAuth/documentTypes.ts") continue;
      // Code only: comments may name the types.
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const names =
        /memberNotice(State)?\.|["'`]memberNotice(State)?["'`]|MEMBER_NOTICE_(STATE_)?(TYPE|ID_PREFIX)\b/.test(src);
      if (!names) continue;
      if (/\.(transaction|createOrReplace|createIfNotExists|create|patch|delete)\(/.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("only the writer and the schema import the type names", () => {
    const importers: string[] = [];
    for (const f of SOURCES) {
      const rel = path.relative(REPO, f).split(path.sep).join("/");
      if (/MEMBER_NOTICE_(STATE_)?(TYPE|ID_PREFIX)\b/.test(readFileSync(f, "utf8"))) importers.push(rel);
    }
    expect(importers.sort()).toEqual([
      "app/appAuth/documentTypes.ts",
      WRITER,
      "sanity/schemas/memberNotice.ts",
      "sanity/schemas/memberNoticeState.ts",
    ]);
  });

  it("the rollback script is a dry run unless --apply, and needs the write token", () => {
    const src = readFileSync(path.join(REPO, ROLLBACK), "utf8");
    expect(src).toContain('process.argv.includes("--apply")');
    expect(src).toContain("SANITY_WRITE_TOKEN");
    expect(src).toMatch(/if \(!apply\) \{[\s\S]*?process\.exit\(0\);/);
  });

  it("only `sendPush` records an aviso", () => {
    const callers: string[] = [];
    for (const f of SOURCES) {
      const rel = path.relative(REPO, f).split(path.sep).join("/");
      if (rel === WRITER) continue;
      if (/\brecordNotice\(/.test(readFileSync(f, "utf8"))) callers.push(rel);
    }
    expect(callers).toEqual(["app/utils/push.ts"]);
  });

  // AD1 D3 C.1/C.3: a member's read state is deleted only for a person who deleted their own account.
  it("only the account self-deletion calls `deleteMemberNoticeState`", () => {
    const callers: string[] = [];
    for (const f of SOURCES) {
      const rel = path.relative(REPO, f).split(path.sep).join("/");
      if (rel === WRITER) continue;
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (/\bdeleteMemberNoticeState\s*\(/.test(src)) callers.push(rel);
    }
    expect(callers.filter((c) => c !== "app/utils/memberSelfDeleteCommit.ts")).toEqual([]);
  });

  // MA2 D3: «Actividad» reads the avisos only through the writer's own `readNoticeDigests`, called by one module.
  it("only the activity read calls `readNoticeDigests`, and no other app module queries avisos", () => {
    const callers: string[] = [];
    const readers: string[] = [];
    for (const f of SOURCES) {
      const rel = path.relative(REPO, f).split(path.sep).join("/");
      if (!rel.startsWith("app/") || rel === WRITER || rel === "app/appAuth/documentTypes.ts") continue;
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (/\breadNoticeDigests\b/.test(src)) callers.push(rel);
      if (/memberNotice(State)?\.|["'`]memberNotice(State)?["'`]|_type\s*==\s*\\?["']memberNotice/.test(src)) readers.push(rel);
    }
    expect(callers).toEqual(["app/utils/memberActivityRead.ts"]);
    expect(readers).toEqual([]);
  });
});
