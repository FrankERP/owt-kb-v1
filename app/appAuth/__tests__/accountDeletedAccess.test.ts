// AD1 D2 (spec 2026-12-15-account-deletion-design.md): after a self-deletion every app door answers
// 401 `account_deleted` where it used to say `account_disabled`, so the phone can show «Tu cuenta se
// eliminó.». One helper, `inactiveAppResponse`, builds both answers; a guard keeps the two account
// codes from being hand-written anywhere else in app/.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const fetchMemberAccessFresh = vi.fn();
vi.mock("@/app/utils/memberAccess", () => ({
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

import { freshAdminAccess, freshManagerAccess } from "../freshAdmin";
import { appUnauthorizedResponse, inactiveAppResponse } from "../responses";

const ADMIN = { active: true, deleted: false, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };

beforeEach(() => fetchMemberAccessFresh.mockReset());

describe("inactiveAppResponse", () => {
  it("answers account_deleted for a deleted account, with the same 401 shape as account_disabled", async () => {
    const deleted = inactiveAppResponse({ deleted: true });
    const disabled = appUnauthorizedResponse("account_disabled");
    expect(deleted.status).toBe(401);
    expect(await deleted.json()).toEqual({ error: "account_deleted" });
    expect(deleted.headers.get("www-authenticate")).toBe(disabled.headers.get("www-authenticate"));
    expect(deleted.headers.get("cache-control")).toBe(disabled.headers.get("cache-control"));
  });

  it("answers account_disabled for a plain inactive member (deleted false or absent)", async () => {
    for (const access of [{ deleted: false }, {}]) {
      const res = inactiveAppResponse(access);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "account_disabled" });
    }
  });
});

describe("the fresh access doors (freshAdmin.ts)", () => {
  for (const [name, door] of [["freshAdminAccess", freshAdminAccess], ["freshManagerAccess", freshManagerAccess]] as const) {
    it(`${name}: a self-deleted member is 401 account_deleted`, async () => {
      fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false, deleted: true, role: "member" });
      const out = await door("m1");
      expect(out.ok).toBe(false);
      if (!out.ok) {
        expect(out.response.status).toBe(401);
        expect(await out.response.json()).toEqual({ error: "account_deleted" });
      }
    });

    it(`${name}: a plain disabled member stays 401 account_disabled`, async () => {
      fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false, deleted: false });
      const out = await door("m1");
      expect(out.ok).toBe(false);
      if (!out.ok) expect(await out.response.json()).toEqual({ error: "account_disabled" });
    });

    it(`${name}: an active admin passes`, async () => {
      fetchMemberAccessFresh.mockResolvedValueOnce(ADMIN);
      expect((await door("m1")).ok).toBe(true);
    });
  }
});

// The guard: nobody hand-writes an inactive member's 401. Test files are excluded (they build answers
// to compare against); responses.ts is the helper's own home.
const APP_DIR = path.resolve(__dirname, "../..");
const HELPER = path.join(APP_DIR, "appAuth", "responses.ts");
const FORBIDDEN = /appUnauthorizedResponse\(\s*["'`]account_(disabled|deleted)["'`]\s*\)/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      sourceFiles(full, out);
    } else if (/\.(ts|tsx|mts|mjs)$/.test(name) && !/\.test\.(ts|tsx|mts|mjs)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe("guard: an inactive member's 401 is built only by inactiveAppResponse", () => {
  it("no file in app/ outside responses.ts calls appUnauthorizedResponse with an account code", () => {
    const offenders = sourceFiles(APP_DIR)
      .filter((f) => f !== HELPER)
      .filter((f) => FORBIDDEN.test(readFileSync(f, "utf8")))
      .map((f) => path.relative(APP_DIR, f));
    expect(offenders).toEqual([]);
  });

  it("the guard's pattern catches the forms it means to (self-check)", () => {
    expect(FORBIDDEN.test(`return appUnauthorizedResponse("account_disabled");`)).toBe(true);
    expect(FORBIDDEN.test(`appUnauthorizedResponse( 'account_deleted' )`)).toBe(true);
    expect(FORBIDDEN.test(`appUnauthorizedResponse("invalid_token")`)).toBe(false);
  });

  it("the helper is used by requireAppSession and freshAdmin (the two doors every route goes through)", () => {
    for (const f of ["appAuth/requireAppSession.ts", "appAuth/freshAdmin.ts"]) {
      expect(readFileSync(path.join(APP_DIR, f), "utf8"), f).toMatch(/inactiveAppResponse\(/);
    }
  });
});
