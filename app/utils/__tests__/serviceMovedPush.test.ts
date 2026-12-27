// A published service that moves day, or a special whose time or name changes, pushes whoever stays seated.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("../push", () => ({ sendPush: vi.fn() }));

import { serviceMovedPush } from "../serviceMutationSideEffects";

const base = {
  roleId: "r1",
  roleType: "special_role" as const,
  published: true,
  oldDate: "2027-01-09",
  newDate: "2027-01-09",
  oldName: "Bautizos",
  newName: "Bautizos",
  oldTime: "18:00",
  newTime: "18:00",
  beforeAssignees: ["a", "b", "actor"],
  afterAssignees: ["a", "b", "actor", "new"],
  actorId: "actor",
  today: "2026-12-21",
};

describe("serviceMovedPush", () => {
  it("a moved day tells who stays seated, never the actor or someone the same edit added", () => {
    const out = serviceMovedPush({ ...base, newDate: "2027-01-10" });
    expect(out?.recipients).toEqual(["a", "b"]);
    expect(out?.payload.title).toBe("Cambió tu servicio");
    expect(out?.payload.body).toMatch(/^Tu servicio del sábado .* ahora es el domingo /);
    expect(out?.payload.path).toBe("/?service=r1");
  });

  it("a special's new time or name, with what it was (ADR-0106)", () => {
    const body = (over: Partial<Parameters<typeof serviceMovedPush>[0]>) => serviceMovedPush({ ...base, ...over })?.payload.body;
    expect(body({ newTime: "19:30" })).toBe("Tu servicio del sábado 9 ene cambió de hora: de 18:00 a 19:30.");
    expect(body({ newTime: null })).toBe("Tu servicio del sábado 9 ene ya no tiene hora marcada (era a las 18:00).");
    expect(body({ oldTime: null })).toBe("Tu servicio del sábado 9 ene ahora tiene hora: 18:00.");
    expect(body({ newName: "Noche de bautizos" })).toBe("Tu servicio del sábado 9 ene ahora se llama «Noche de bautizos» (antes «Bautizos»).");
    expect(body({ newDate: "2027-01-10", newTime: "19:30" })).toBe(
      "Tu servicio del sábado 9 ene ahora es el domingo 10 ene; cambió de hora: de 18:00 a 19:30.",
    );
  });

  it("nothing for a draft, a past service, an edit that moves nothing, or a weekend role's name", () => {
    expect(serviceMovedPush({ ...base, newDate: "2027-01-10", published: false })).toBeNull();
    expect(serviceMovedPush({ ...base, oldDate: "2026-12-01", newDate: "2026-12-02" })).toBeNull();
    expect(serviceMovedPush(base)).toBeNull();
    expect(serviceMovedPush({ ...base, roleType: "sunday_role", newTime: "19:30", newName: "Otro" })).toBeNull();
  });
});

import { publishedMessagePushes, storedMessageKinds } from "../serviceThreadNotify";

describe("A13: a message written on a draft is announced at publish", () => {
  const role = { Lead: [{ _ref: "lead" }], BGVs: [{ _ref: "v1" }], Chorus: [], instruments: [], foh_team: [] };
  it("one push to every participant, leads included, naming both messages; nothing for a past service", () => {
    expect(storedMessageKinds({ pastor: " ", team: "" })).toEqual([]);
    const out = publishedMessagePushes([{ _id: "r1", date: "2027-01-10", role, pastor: "Oremos", team: "Lleguen 7:30" }], "2026-12-21");
    expect(out.map((p) => [p.payload.title, [...p.recipients].sort()])).toEqual([["Mensaje del pastor", ["lead", "v1"]]]);
    expect(out[0].payload.body).toContain("y otro para el equipo");
    expect(out[0].payload.path).toBe("/?service=r1");
    expect(publishedMessagePushes([{ _id: "r1", date: "2026-12-01", role, pastor: "Oremos" }], "2026-12-21")).toEqual([]);
  });
});
