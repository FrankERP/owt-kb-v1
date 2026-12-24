// AD1 (account self-deletion, spec 2026-12-15 D3 C.1): the runtime writers of `loginEvent` are pinned.
// `createLoginEvent` (`srVerificationLoginEvent.ts`, called by `auth.ts`) is the only creator and
// `loginEventCommit.ts` the only deleter: `deleteMemberLoginEvents`, called only by
// `app/utils/memberSelfDeleteCommit.ts`, and `addMemberLoginEventsDelete`, which only `deleteMember`
// (`app/utils/memberCommit.ts`) queues, in the transaction that deletes the member. Any other module under `app/` (or `auth.ts`) that names the type must not write
// (no transaction, create, patch or delete in the same file). Operator tooling under `scripts/` (the
// Service Readiness verification reset, which deletes its own run-owned events by `_id`) is out of scope.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const CREATOR = "app/utils/srVerificationLoginEvent.ts";
const DELETER = "app/utils/loginEventCommit.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__") continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

const SOURCES = [...walk(path.join(REPO, "app")), path.join(REPO, "auth.ts")];
const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const rel = (f: string) => path.relative(REPO, f).split(path.sep).join("/");

describe("loginEvent has one creator and one deleter", () => {
  it("no other module that names the type writes", () => {
    const offenders: string[] = [];
    for (const f of SOURCES) {
      const r = rel(f);
      if (r === CREATOR || r === DELETER) continue;
      const src = code(f);
      if (!/loginEvent\.|["'`]loginEvent["'`]/.test(src)) continue;
      if (/\.(transaction|createOrReplace|createIfNotExists|create|patch|delete)\(/.test(src)) offenders.push(r);
    }
    expect(offenders).toEqual([]);
  });

  it("the deleter only deletes, by id, in a transaction (never a create or a patch)", () => {
    const src = code(path.join(REPO, DELETER));
    expect(src).toMatch(/\.transaction\(\)/);
    expect(src).toMatch(/\.delete\(id\)/);
    expect(src).not.toMatch(/\.(createOrReplace|createIfNotExists|create|patch)\(/);
  });

  it("only `auth.ts` creates a login event, and only the two member deletions delete them", () => {
    const creators: string[] = [];
    const deleters: string[] = [];
    const queuers: string[] = [];
    for (const f of SOURCES) {
      const r = rel(f);
      const src = code(f);
      if (r !== CREATOR && /\bcreateLoginEvent\s*\(/.test(src)) creators.push(r);
      if (r !== DELETER && /\bdeleteMemberLoginEvents\s*\(/.test(src)) deleters.push(r);
      if (r !== DELETER && /\baddMemberLoginEventsDelete\s*\(/.test(src)) queuers.push(r);
    }
    expect(creators).toEqual(["auth.ts"]);
    expect(queuers).toEqual(["app/utils/memberCommit.ts"]);
    // Subset: the orchestrator may not exist yet in a working tree that is being built.
    expect(deleters.filter((r) => r !== "app/utils/memberSelfDeleteCommit.ts")).toEqual([]);
  });
});
