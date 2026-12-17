// N-PF1 D3 + A5 — every native door that reaches a writer of the login email or the password hash asks
// for a recent sign-in. A route under `app/api/app/v1` that imports `memberCommit` or
// `memberPasswordCommit` — directly, or through an `app*Door.ts` module it imports — must call
// `requireRecentSignIn` (the refusing helper; `recentSignInState` only reports, so it does not count) in that
// route or that module. So a later slice (Personas,
// `patchMember`) cannot reach the email from a phone without the step-up.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const APP_ROUTES = join(ROOT, "app/api/app/v1");
// AD1: the account self-deletion erases the email and the password hash, so it is an identity writer too.
const IDENTITY_WRITERS = ["memberCommit", "memberPasswordCommit", "memberSelfDeleteCommit"];
const STEP_UP = /\brequireRecentSignIn\s*\(/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : name === "route.ts" ? [full] : [];
  });
}

const importsOf = (src: string): string[] => [...src.matchAll(/from\s+["']@\/app\/([^"']+)["']/g)].map((m) => m[1]!);
const reachesWriter = (mods: string[]) => mods.some((m) => IDENTITY_WRITERS.some((w) => m === `utils/${w}`));

/** The routes (or door modules) that reach an identity writer without the step-up. Exported shape for the fixture test. */
function violations(read: (path: string) => string, routes: string[]): string[] {
  const bad: string[] = [];
  for (const route of routes) {
    const src = read(route);
    const mods = importsOf(src);
    if (reachesWriter(mods) && !STEP_UP.test(src)) bad.push(relative(ROOT, route));
    for (const door of mods.filter((m) => /^utils\/app[A-Z][A-Za-z]*Door$/.test(m))) {
      const doorPath = join(ROOT, "app", `${door}.ts`);
      const doorSrc = read(doorPath);
      if (reachesWriter(importsOf(doorSrc)) && !STEP_UP.test(doorSrc) && !STEP_UP.test(src)) bad.push(relative(ROOT, doorPath));
    }
  }
  return bad;
}

describe("recent sign-in coverage (N-PF1 D3)", () => {
  const routes = walk(APP_ROUTES);

  it("reads a real inventory", () => {
    expect(routes.length).toBeGreaterThan(30);
  });

  it("every app door reaching the email or password writer calls the step-up", () => {
    expect(violations((p) => readFileSync(p, "utf8"), routes)).toEqual([]);
  });

  it("the identity doors are among those checked (the guard is not vacuous)", () => {
    const reaching = routes.filter((r) => reachesWriter(importsOf(readFileSync(r, "utf8")))).map((r) => relative(ROOT, r)).sort();
    // N-PE1 A1: Personas' four route files (create, edit + delete, access, password) import their writer
    // directly; `[token]/route.ts`'s DELETE steps up unconditionally, proven by peopleDoors.test.ts.
    expect(reaching).toEqual([
      "app/api/app/v1/admin/people/[token]/access/route.ts",
      "app/api/app/v1/admin/people/[token]/password/route.ts",
      "app/api/app/v1/admin/people/[token]/route.ts",
      "app/api/app/v1/admin/people/route.ts",
      "app/api/app/v1/me/delete-account/route.ts",
      "app/api/app/v1/me/password/route.ts",
      "app/api/app/v1/me/profile/route.ts",
    ]);
  });

  it("catches a door that reaches the writer without the step-up, directly or through a door module", () => {
    const files: Record<string, string> = {
      [join(ROOT, "a/route.ts")]: `import { patchOwnProfile } from "@/app/utils/memberCommit";\npatchOwnProfile();`,
      [join(ROOT, "b/route.ts")]: `import { x } from "@/app/utils/appPeopleDoor";`,
      [join(ROOT, "app/utils/appPeopleDoor.ts")]: `import { patchMember } from "@/app/utils/memberCommit";`,
      [join(ROOT, "c/route.ts")]: `import { setOwnPassword } from "@/app/utils/memberPasswordCommit";\nawait requireRecentSignIn(s);`,
      [join(ROOT, "d/route.ts")]: `import { patchOwnProfile } from "@/app/utils/memberCommit";\nawait recentSignInState(s);`,
    };
    const found = violations((p) => files[p] ?? "", Object.keys(files).filter((p) => p.endsWith("route.ts")));
    // The reporting twin never refuses, so a door that only calls it is a violation.
    expect(found).toEqual(["a/route.ts", "app/utils/appPeopleDoor.ts", "d/route.ts"]);
  });
});
