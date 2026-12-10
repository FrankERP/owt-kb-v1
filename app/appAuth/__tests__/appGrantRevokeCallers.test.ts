// N-PF1 D1 — `revokeOwnGrant` (`app/appAuth/appGrantRevoke.ts`) closes a person's own native session; it is
// not a `*Commit` module (it reaches only the grant store), so it is pinned here instead of in
// `serviceCommitCallers.test.ts`: the web's «Apps conectadas» route and the app's «Dispositivos» door.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("appGrantRevoke callers", () => {
  it("is imported only by its two routes", () => {
    const files = execFileSync("git", ["ls-files", "app"], { encoding: "utf8" }).split("\n").filter((f) => /\.(ts|tsx)$/.test(f));
    const importers = files
      .filter((f) => !f.includes("__tests__"))
      .filter((f) => /from\s+["']@\/app\/appAuth\/appGrantRevoke["']/.test(readFileSync(f, "utf8")))
      .sort();
    expect(importers).toEqual([
      "app/api/app/v1/me/app-sessions/[grantId]/revoke/route.ts",
      "app/api/me/app-sessions/[grantId]/revoke/route.ts",
    ]);
  });
});
