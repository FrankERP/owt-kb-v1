// The iPhone's «El equipo en el año» (2026-12-15): the door's audience, its failures and its body. Also writes
// the contract fixture the XCTests decode, `native/contract/year-summary-bodies.json` (regenerate after a
// deliberate change with `UPDATE_YEAR_SUMMARY_CONTRACT=1 npx vitest run app/utils/__tests__/appYearSummaryDoor.test.ts`).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: { fetch: vi.fn() } }));
const fresh = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/app/appAuth/freshAdmin", () => ({ freshAdminAccess: async () => fresh.answer }));

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { presentAppYearSummary, readAppYearSummary } from "../appYearSummaryDoor";
import { ROLLOUT } from "../rollout";
import type { TeamYear, YearInput } from "../yearInReview";

const session = { sanityId: "m-admin" } as AppSession;
const admin = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };

const team: TeamYear = {
  year: 2026,
  services: 3,
  breakdown: { sundays: 2, saturdays: 0, specials: 1, worshipNights: 1 },
  peopleServed: 2,
  distinctSongs: 2,
  songPlays: 4,
  songs: [
    { id: "song-a", title: "Gracia sublime", cover: "https://cdn.sanity.io/images/p/d/a.jpg?x=1", count: 3 },
    { id: "song-b", title: "Way Maker", cover: null, count: 1 },
  ],
  seats: [
    { seat: "lead", people: [{ id: "m-anel", name: "Anel Luján", photoUrl: "https://cdn.sanity.io/images/p/d/anel.jpg", count: 2 }] },
    { seat: "voices", people: [] },
    { seat: "instruments", people: [{ id: "m-beto", name: "Beto", photoUrl: null, count: 3 }] },
    { seat: "foh", people: [] },
  ],
  servicesByMonth: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2],
  firstServiceDate: "2026-11-01",
};

function contract() {
  return {
    _comment:
      "GET /api/app/v1/admin/year-summary (2026-12-15). Built by app/utils/__tests__/appYearSummaryDoor.test.ts from presentAppYearSummary. Regenerate with UPDATE_YEAR_SUMMARY_CONTRACT=1.",
    answer: presentAppYearSummary(team, { members: 20, activeThisMonth: 12, avisos: { total: 40, read: 30 }, medianReadMinutes: 130 }),
    answerWithoutApp: presentAppYearSummary({ ...team, firstServiceDate: null, songs: [] }, null),
    errors: { forbidden: { error: "forbidden" }, notFound: { error: "not_found" }, unavailable: { error: "temporarily_unavailable" } },
  };
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURE = path.join(ROOT, "native/contract/year-summary-bodies.json");

describe("presentAppYearSummary", () => {
  it("carries the web's words, covers and faces, and no member or song id", () => {
    const body = contract().answer;
    expect(body.breakdown).toBe("2 domingos y 1 especial (noche de alabanza)");
    expect(body.countingNote).toContain("desde el 1 de noviembre");
    expect(body.songs[0]!.coverUrl).toBe("https://cdn.sanity.io/images/p/d/a.jpg?w=160&h=160&fit=crop&fm=jpg");
    expect(body.seats[0]).toMatchObject({ seat: "lead", label: "Lead" });
    expect(body.seats[0]!.people[0]!.photoUrl).toBe("https://cdn.sanity.io/images/p/d/anel.jpg?w=144&h=144&fit=crop&fm=jpg");
    expect(body.app).toEqual({ members: 20, activeThisMonth: 12, avisos: { total: 40, read: 30 }, medianReadWords: "2 h" });
    const text = JSON.stringify(body);
    for (const id of ["m-anel", "m-beto", "song-a", "song-b"]) expect(text).not.toContain(`"${id}"`);
  });

  it("matches native/contract/year-summary-bodies.json", () => {
    const built = `${JSON.stringify(contract(), null, 2)}\n`;
    if (process.env.UPDATE_YEAR_SUMMARY_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });
});

describe("readAppYearSummary", () => {
  const input: YearInput = { year: 2026, today: "2026-12-15", services: [], setlists: [] };
  const now = () => new Date("2026-12-15T18:00:00Z");

  it("passes on the fresh admin read's refusal", async () => {
    fresh.answer = { ok: false, response: new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }) };
    const readYear = vi.fn(async () => input);
    expect((await readAppYearSummary(session, { readYear, readActivity: async () => [], now })).status).toBe(403);
    expect(readYear).not.toHaveBeenCalled();
  });

  it("answers 404 where the rollout does not reach the admin, reading nothing", async () => {
    fresh.answer = { ok: true, access: admin };
    const entry = ROLLOUT.yearInReviewTeam;
    const was = entry.stage;
    const readYear = vi.fn(async () => input);
    try {
      entry.stage = "superAdmin";
      const res = await readAppYearSummary(session, { readYear, readActivity: async () => [], now });
      expect(res.status).toBe(404);
      expect(readYear).not.toHaveBeenCalled();
    } finally {
      entry.stage = was;
    }
  });

  it("503 on a failed year read; app null on a failed activity read", async () => {
    fresh.answer = { ok: true, access: admin };
    const failed = await readAppYearSummary(session, { readYear: async () => Promise.reject(new Error("x")), readActivity: async () => [], now });
    expect(failed.status).toBe(503);
    const res = await readAppYearSummary(session, { readYear: async () => input, readActivity: async () => Promise.reject(new Error("x")), now });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.app).toBeNull();
    expect(body.year).toBe(2026);
    expect(body.servicesByMonth).toHaveLength(12);
  });
});
