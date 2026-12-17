// AD1 D4: the browse lists leave a deleted account's «Exmiembro» placeholder out, AFTER the shared read
// (which still returns it, with `accountDeletedAt`). The placeholder keeps its ministries (D3), so the
// Kids lists would otherwise offer it. Queries run as real GROQ, in both storage shapes (ADR-0095).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evaluate, parse } from "groq-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SEAL_MODES, inMode, type SealMode } from "@/app/utils/__tests__/__fixtures__/sealMembers";

const h = vi.hoisted(() => ({ requireMinistryManager: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/app/utils/authGuards", () => ({ requireMinistryManager: (m: string) => h.requireMinistryManager(m) }));

const seal: { mode: SealMode } = { mode: "public" };
const DATASET = [
  { _id: "k-anel", _type: "teamMembers", member_name: "Anel", ministries: ["kids"], unavailableDates: [] },
  { _id: "k-beto", _type: "teamMembers", member_name: "Beto", ministries: ["kids", "worship"] },
  {
    _id: "k-gone",
    _type: "teamMembers",
    member_name: "Exmiembro",
    ministries: ["kids", "worship"],
    memberType: [],
    disabled: true,
    accountDeletedAt: "2026-12-15T10:00:00Z",
  },
  { _id: "kidsPair.p1", _type: "kidsPair", name: "Anel y Ex", room: "grandes", active: true, members: [{ _key: "k-anel", _ref: "k-anel" }, { _key: "k-gone", _ref: "k-gone" }] },
];
async function groq(query: string, params: Record<string, unknown> = {}) {
  const value = await evaluate(parse(query), { dataset: inMode(seal.mode, DATASET), params });
  return (await value.get()) as unknown;
}
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (q: string, p?: Record<string, unknown>) => groq(q, p ?? {}) } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: (q: string, p?: Record<string, unknown>) => groq(q, p ?? {}) }, writeClient: {} }));

import { GET as kidsMembersGET } from "@/app/api/kids/members/route";
import { loadKidsRoster } from "@/app/mcp/reads/kidsRoster";
import { loadPeople } from "@/app/mcp/reads/memberRoster";
import { memberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { plannerBody, type KidsPersonRow } from "@/app/utils/appKidsRead";

beforeEach(() => {
  h.requireMinistryManager.mockResolvedValue({ user: { sanityId: "boss", role: "member" } });
});

describe.each(SEAL_MODES)("%s members", (mode) => {
  beforeEach(() => {
    seal.mode = mode;
  });

  it("MCP: the people read marks the placeholder deleted, and only it", async () => {
    const people = await loadPeople();
    expect(people.filter((p) => p.deleted).map((p) => p.id)).toEqual(["k-gone"]);
    expect(people.map((p) => p.id).sort()).toEqual(["k-anel", "k-beto", "k-gone"]);
  });

  it("MCP Kids roster: the volunteers leave it out; the pair still names it", async () => {
    const roster = await loadKidsRoster();
    expect(roster.volunteers.map((v) => v._id)).toEqual(["k-anel", "k-beto"]);
    expect(JSON.stringify(roster.pairs)).toContain("k-gone");
  });

  it("GET /api/kids/members leaves it out", async () => {
    const body = (await (await kidsMembersGET()).json()) as Array<{ _id: string }>;
    expect(body.map((m) => m._id)).toEqual(["k-anel", "k-beto"]);
  });
});

describe("the app's Kids planner", () => {
  it("offers no placeholder to pick, while a pair still holding it keeps its slot", () => {
    const key = new TextEncoder().encode("k".repeat(48));
    const ids = ["k-anel", "k-beto", "k-gone"];
    const tokens = memberTokens(key, "app-kids", ids);
    const people: KidsPersonRow[] = [
      { _id: "k-anel", member_name: "Anel" },
      { _id: "k-beto", member_name: "Beto" },
      { _id: "k-gone", member_name: "Exmiembro", accountDeletedAt: "2026-12-15T10:00:00Z" },
    ] as KidsPersonRow[];
    const body = plannerBody({
      month: "2027-01",
      today: "2026-12-17",
      saved: [],
      rows: { pairs: [{ id: "kidsPair.p1", name: "Anel y Ex", room: "grandes", active: true, memberIds: ["k-anel", "k-gone"] }], people, history: [] },
      tokens,
      roster: new Set(ids),
    });
    expect(body.people.map((p) => p.name)).toEqual(["Anel", "Beto"]);
    expect(body.pairs[0].members).toEqual([tokens.tokenOf("k-anel"), tokens.tokenOf("k-gone")]);
  });
});

describe("the web Kids planner page", () => {
  // A server component; the filter is pinned on its source, where it follows the query.
  const source = readFileSync(resolve(__dirname, "../../(client)/kids/admin/page.tsx"), "utf8");
  it("reads accountDeletedAt and lists the members through withoutDeletedAccounts", () => {
    expect(source).toMatch(/memberFields\(\["member_name", "alias", "accountDeletedAt"\]\)/);
    expect(source).toMatch(/const members = withoutDeletedAccounts\(data\?\.members \?\? \[\]\)/);
  });
});
