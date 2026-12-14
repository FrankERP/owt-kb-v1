// A-M5 spec D3: no member id and no conflict record id (which embeds one) leaves the «Disponibilidad»
// doors — not in the GET answer for either scope or a blocked read, not in any door's other answer. Every
// id in the world carries «XID»; the only revision strings that cross are `roleRev` and `recordRev`.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/utils/memberAccess")>()),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

import { projectAvailability } from "../appAvailability";
import { applyAvailability, getAvailability, keepAvailability, sweepAvailability } from "../appAvailabilityDoor";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { ALL_ROSTER, BLOCKED_PANEL, KEY, OUTSIDER_ROWS, PANEL, READ_AT, ROLES, TODAY, WORSHIP_ROSTER, worldDeps } from "./__fixtures__/availabilityWorld";

const SESSION = { sanityId: "m-admin-XID", access: { role: "admin" } } as unknown as AppSession;

function keysOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keysOf(x, out); }
  return out;
}

function clean(json: string) {
  expect(json).not.toContain("XID");
  expect(json).not.toContain("availabilityConflict.");
  const revKeys = [...keysOf(JSON.parse(json))].filter((k) => /rev/i.test(k));
  expect(new Set(revKeys).size <= 2 && revKeys.every((k) => k === "roleRev" || k === "recordRev")).toBe(true);
}

beforeEach(() => {
  fetchMemberAccessFresh.mockReset().mockResolvedValue({ active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("no member id or record id on the wire", () => {
  it("the projection, for a worship admin, a super-admin and a blocked read", () => {
    for (const [panel, roster, outsiders] of [[PANEL, WORSHIP_ROSTER, OUTSIDER_ROWS], [PANEL, ALL_ROSTER, []], [BLOCKED_PANEL, WORSHIP_ROSTER, []]] as const) {
      const { answer } = projectAvailability({ panel, roster, outsiders, roles: ROLES, key: KEY, todayIso: TODAY, readAt: READ_AT });
      clean(JSON.stringify(answer));
    }
  });

  it("every door answer, including refusals", async () => {
    const deps = worldDeps();
    const read = await (await getAvailability(SESSION, deps)).json();
    clean(JSON.stringify(read));
    const opt = read.open[0];
    const fb = read.open[1].fallbacks[0];
    const post = (b: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    const answers = [
      await applyAvailability(SESSION, post({ key: opt.key, rev: opt.roleRev, replacements: opt.options[0].replacements }), deps),
      await applyAvailability(SESSION, post({ key: read.open[1].key, rev: read.open[1].roleRev, replacements: fb.replacements, waive: fb.waive }), worldDeps({
        apply: vi.fn(async () => ({ ok: false as const, status: 422, body: { error: "seat_clash", details: { seatClashes: [{ sentence: "Caro ya está en Bass." }] } } })),
      })),
      await keepAvailability(SESSION, post({ key: opt.key, serviceKind: opt.serviceKind, published: opt.published, kept: true, rev: opt.recordRev }), deps),
      await sweepAvailability(SESSION, Date.now(), deps),
    ];
    for (const res of answers) clean(await res.text());
  });
});
