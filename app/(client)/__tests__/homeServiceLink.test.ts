// `/?service=<id>` on the web: signed out it survives the sign-in, published it opens the calendar on that
// service, and anything else stays on Inicio.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { gate, readDay, fetchMock } = vi.hoisted(() => ({ gate: vi.fn(), readDay: vi.fn(), fetchMock: vi.fn() }));
vi.mock("@/app/utils/worshipPageGate", () => ({ requireWorshipPage: gate }));
vi.mock("@/app/utils/serviceLinkRead", () => ({ readServiceDay: readDay }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: fetchMock } }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/app/components/Navbar", () => ({ default: () => null }));
vi.mock("@/app/components/DayCard", () => ({ DayCard: () => null }));
vi.mock("@/app/components/DayCardDisclosure", () => ({ default: () => null }));

import Home from "../page";

const open = (service?: string) => Home({ searchParams: Promise.resolve(service ? { service } : {}) });

beforeEach(() => {
  gate.mockReset().mockResolvedValue({ user: { sanityId: "m1", role: "member", name: "Anel" } });
  readDay.mockReset().mockResolvedValue(null);
  fetchMock.mockReset().mockResolvedValue({ sunSongs: [], satSongs: [], sunRole: [], satRole: [], specials: [], viewer: null, pendingProposals: [], home: null, nextSeats: [] });
});

describe("/?service=", () => {
  it("sends a published service to the calendar, open on it", async () => {
    readDay.mockResolvedValue("2026-12-27");
    await expect(open("role-1")).rejects.toThrow("redirect /schedule?d=2026-12-27&s=role-1");
    expect(gate).toHaveBeenCalledWith("/?service=role-1");
  });
  it("says so on Inicio when the service is not published or not there", async () => {
    expect(JSON.stringify(await open("role-1"))).toContain("Ese servicio ya no está en el calendario.");
  });
  it("reads nothing for a draft's id, and says nothing on a plain Inicio", async () => {
    expect(JSON.stringify(await open("drafts.role-1"))).not.toContain("ya no está en el calendario");
    expect(JSON.stringify(await open())).not.toContain("ya no está en el calendario");
    expect(readDay).not.toHaveBeenCalled();
    expect(gate).toHaveBeenCalledWith("/");
  });
});
