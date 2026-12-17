// N-P1 (spec 2026-12-09 D3): `appPushDeviceCommit.ts` is the ONLY writer of `appPushDevice`
// documents. Any other module under `app/` that names the type or its id prefix must not
// write (no transaction, create, patch or delete in the same file).

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const REPO = path.resolve(__dirname, "../../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__") continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe("appPushDevice has one writer", () => {
  it("only the writer names the type or the id prefix in a writing module", () => {
    const offenders: string[] = [];
    for (const f of walk(path.join(REPO, "app"))) {
      const rel = path.relative(REPO, f);
      if (rel === "app/utils/appPushDeviceCommit.ts" || rel === "app/appAuth/documentTypes.ts") continue;
      // Code only: comments may name the type.
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      const names = /appPushDevice\.|["'`]appPushDevice["'`]|APP_PUSH_DEVICE_(TYPE|ID_PREFIX)/.test(src);
      if (!names) continue;
      if (/\.(transaction|createOrReplace|createIfNotExists|create|patch|delete)\(/.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("the writer is the only module that imports the type names", () => {
    const importers: string[] = [];
    for (const f of walk(path.join(REPO, "app"))) {
      const rel = path.relative(REPO, f);
      if (/APP_PUSH_DEVICE_(TYPE|ID_PREFIX)/.test(readFileSync(f, "utf8"))) importers.push(rel);
    }
    expect(importers.sort()).toEqual(["app/appAuth/documentTypes.ts", "app/utils/appPushDeviceCommit.ts"]);
  });

  // AD1 D3 C.1/C.3: the writer's member-wide delete runs only for a person who deleted their own account.
  it("only the account self-deletion calls `forgetMemberDevices`", () => {
    const callers: string[] = [];
    for (const f of walk(path.join(REPO, "app"))) {
      const rel = path.relative(REPO, f);
      if (rel === "app/utils/appPushDeviceCommit.ts") continue;
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (/\bforgetMemberDevices\s*\(/.test(src)) callers.push(rel);
    }
    expect(callers.filter((c) => c !== "app/utils/memberSelfDeleteCommit.ts")).toEqual([]);
  });
});
