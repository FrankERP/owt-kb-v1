// MA1 D6. Also writes the contract fixture the XCTests decode, `native/contract/service-views-bodies.json`
// (regenerate after a deliberate change with `UPDATE_SERVICE_VIEWS_CONTRACT=1 npx vitest run app/utils/__tests__/serviceViewsRead.test.ts`).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import {
  parseServiceViewIds,
  readServiceViewPeople,
  readServiceViews,
  SERVICE_VIEW_RECORDS_QUERY,
  SERVICE_VIEW_ROLE_QUERY,
  SERVICE_VIEW_SEATS_QUERY,
  serviceViewKey,
  ServiceViewsUnavailable,
  type ServiceViewsDeps,
} from "@/app/utils/serviceViewsRead";

const records = [
  { member: "m-anel", v: [{ role: "role-1", lastAt: "2026-12-12T10:00:00.000Z" }, { role: "role-2", lastAt: "2026-12-11T10:00:00.000Z" }] },
  // seated on role-2 only: their view of role-1 must not count there
  { member: "m-bea", v: [{ role: "role-1", lastAt: "2026-12-12T11:00:00.000Z" }, { role: "role-2", lastAt: "2026-12-12T12:00:00.000Z" }] },
  { member: "m-cid", v: [{ role: "role-1", lastAt: "not a date" }] },
];
const seats = [
  { _id: "role-1", date: "2026-12-20", members: ["m-anel", "m-cid", "m-dan"] },
  { _id: "role-2", date: "2026-12-19", members: ["m-anel", "m-bea"] },
];

function deps(over: Partial<ServiceViewsDeps> = {}): ServiceViewsDeps & { calls: Array<{ q: string; p: Record<string, unknown> }> } {
  const calls: Array<{ q: string; p: Record<string, unknown> }> = [];
  const role = {
    _id: "role-1",
    Lead: [{ id: "m-anel", name: "Anel" }],
    BGVs: [{ id: "m-cid", name: "Cid" }],
    Chorus: [],
    instruments: [{ instrument: "Bajo", id: "m-dan", name: "Dan" }, { instrument: "Teclado", id: null, name: null }],
    foh_team: [{ role: "Console", id: "m-anel", name: "Anel" }],
  };
  return {
    calls,
    readToken: () => "t",
    records: { fetch: async (q, p) => (calls.push({ q, p }), records) },
    roles: {
      fetch: async (q, p) => {
        calls.push({ q, p });
        if (q === SERVICE_VIEW_SEATS_QUERY) return seats.filter((s) => (p.ids as string[]).includes(s._id));
        if (q === SERVICE_VIEW_ROLE_QUERY) return p.role === "role-1" ? role : null;
        throw new Error(`unexpected ${q}`);
      },
    },
    ...over,
  };
}

describe("parseServiceViewIds", () => {
  it("accepts a clean list and dedupes", () => {
    expect(parseServiceViewIds("a,b, a")).toEqual(["a", "b"]);
  });
  it("refuses empty, too many, or ids outside the rule", () => {
    expect(parseServiceViewIds(null)).toBeNull();
    expect(parseServiceViewIds("")).toBeNull();
    expect(parseServiceViewIds(Array.from({ length: 41 }, (_, i) => `r${i}`).join(","))).toBeNull();
    expect(parseServiceViewIds('a,b"]|*')).toBeNull();
    expect(parseServiceViewIds("drafts.abc")).toBeNull();
  });
});

describe("readServiceViews (web)", () => {
  it("names only the people seated on each service, ids as params only", async () => {
    const d = deps();
    const answer = await readServiceViews(["role-1", "role-2", "role-gone"], d);
    expect(answer).toEqual({
      views: {
        "role-1": { "m-anel": { lastAt: "2026-12-12T10:00:00.000Z" } },
        "role-2": { "m-anel": { lastAt: "2026-12-11T10:00:00.000Z" }, "m-bea": { lastAt: "2026-12-12T12:00:00.000Z" } },
      },
    });
    expect(d.calls.map((c) => c.q)).toEqual([SERVICE_VIEW_RECORDS_QUERY, SERVICE_VIEW_SEATS_QUERY]);
    for (const c of d.calls) expect(c.q).not.toContain("role-1");
  });

  it("fails closed without the read token, before any read", async () => {
    const d = deps({ readToken: () => undefined });
    await expect(readServiceViews(["role-1"], d)).rejects.toBeInstanceOf(ServiceViewsUnavailable);
    expect(d.calls).toEqual([]);
  });

  it("fails closed on a throwing or non-list read", async () => {
    await expect(readServiceViews(["role-1"], deps({ records: { fetch: async () => { throw new Error("x"); } } }))).rejects.toBeInstanceOf(ServiceViewsUnavailable);
    await expect(readServiceViews(["role-1"], deps({ records: { fetch: async () => null } }))).rejects.toBeInstanceOf(ServiceViewsUnavailable);
  });
});

describe("readServiceViewPeople (iPhone)", () => {
  it("lists the seat holders once each, with their seats and when they opened it, never an id", async () => {
    const people = await readServiceViewPeople("role-1", deps());
    expect(people).toEqual([
      { key: serviceViewKey("role-1", "m-anel"), name: "Anel", seat: "Lead · FOH: Console", seenAt: "2026-12-12T10:00:00.000Z" },
      { key: serviceViewKey("role-1", "m-dan"), name: "Dan", seat: "Bajo", seenAt: null },
      { key: serviceViewKey("role-1", "m-cid"), name: "Cid", seat: "BGV", seenAt: null },
    ]);
    expect(JSON.stringify(people)).not.toMatch(/m-anel|m-dan|m-cid/);
    expect(people![0].key).toMatch(/^[0-9a-f]{16}$/);
  });

  it("answers null for an id that is not a service, or not an id", async () => {
    expect(await readServiceViewPeople("role-x", deps())).toBeNull();
    expect(await readServiceViewPeople("bad id", deps())).toBeNull();
  });

  it("fails closed without the token or on a failed read", async () => {
    await expect(readServiceViewPeople("role-1", deps({ readToken: () => "" }))).rejects.toBeInstanceOf(ServiceViewsUnavailable);
    await expect(readServiceViewPeople("role-1", deps({ records: { fetch: async () => "x" } }))).rejects.toBeInstanceOf(ServiceViewsUnavailable);
  });
});

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/service-views-bodies.json");

describe("contract fixture", () => {
  it("matches native/contract/service-views-bodies.json", async () => {
    const people = await readServiceViewPeople("role-1", deps());
    const built = `${JSON.stringify(
      {
        _comment:
          "MA1 spec D6. GET /api/app/v1/admin/service-views/{roleId}. Built by app/utils/__tests__/serviceViewsRead.test.ts from readServiceViewPeople. Regenerate with UPDATE_SERVICE_VIEWS_CONTRACT=1.",
        answer: { people },
        empty: { people: [] },
        errors: { forbidden: { error: "forbidden" }, notFound: { error: "not_found" }, unavailable: { error: "temporarily_unavailable" } },
      },
      null,
      2,
    )}\n`;
    if (process.env.UPDATE_SERVICE_VIEWS_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
    expect(built.split('"answer"')[1]).not.toMatch(/m-anel|m-dan|m-cid|role-1/);
  });
});
