// Oasis Kids' pushes: a Sunday published, or changed while published, tells its people.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("../push", () => ({ sendPush: vi.fn() }));

import { kidsPairSwapPushes, kidsSundayPushes, kidsSundayState } from "../kidsSundayPush";
import { categoryMinistry, resolvedPushPrefs } from "../pushPrefs";

const members = new Map([
  ["p1", ["anel", "beto"]],
  ["p2", ["caro", "dani"]],
  ["p3", ["eli", "feli"]],
]);
const base = { date: "2027-01-03", members, today: "2026-12-21" };

describe("kidsSundayPushes", () => {
  it("a Sunday published: everyone seated, grouped by seat", () => {
    const out = kidsSundayPushes({ ...base, before: { published: false, seats: { chiquitos: "p1" } }, after: { published: true, seats: { chiquitos: "p1", ensenanza: "p2" } } });
    expect(out.map((p) => [p.payload.title, p.memberIds, p.payload.body])).toEqual([
      ["Te toca en Kids", ["caro", "dani"], expect.stringMatching(/^Te toca Enseñanza el domingo /)],
      ["Te toca en Kids", ["anel", "beto"], expect.stringMatching(/^Te toca RG Chiquitos el domingo /)],
    ]);
    expect(out[0].payload.path).toBe("/kids?d=2027-01-03");
  });

  it("a published Sunday changed: who is added and who is removed; nobody who stays", () => {
    const out = kidsSundayPushes({ ...base, before: { published: true, seats: { chiquitos: "p1", medianos: "p2" } }, after: { published: true, seats: { chiquitos: "p1", medianos: "p3" } } });
    expect(out.map((p) => [p.payload.title, p.memberIds])).toEqual([
      ["Te toca en Kids", ["eli", "feli"]],
      ["Ya no te toca en Kids", ["caro", "dani"]],
    ]);
  });

  it("a published Sunday that moves someone to another room tells them the new one", () => {
    const pairs = new Map([...members, ["p4", ["anel", "gus"]]]);
    const out = kidsSundayPushes({ ...base, members: pairs, before: { published: true, seats: { chiquitos: "p1" } }, after: { published: true, seats: { grandes: "p4" } } });
    expect(out).toEqual([
      { memberIds: ["gus"], payload: { title: "Te toca en Kids", body: "Te toca RG Grandes el domingo 3 ene.", path: "/kids?d=2027-01-03" } },
      { memberIds: ["anel"], payload: { title: "Cambió tu lugar en Kids", body: "Pasaste de RG Chiquitos a RG Grandes el domingo 3 ene.", path: "/kids?d=2027-01-03" } },
      { memberIds: ["beto"], payload: { title: "Ya no te toca en Kids", body: "Ya no te toca RG Chiquitos el domingo 3 ene.", path: "/kids?d=2027-01-03" } },
    ]);
  });

  it("someone who keeps one room hears only about the other", () => {
    const pairs = new Map([["p1", ["anel"]], ["p2", ["anel"]]]);
    const move = (before: object, after: object) =>
      kidsSundayPushes({ ...base, members: pairs, before: { published: true, seats: before }, after: { published: true, seats: after } }).map((p) => p.payload.body);
    expect(move({ chiquitos: "p1", ensenanza: "p2" }, { chiquitos: "p1" })).toEqual(["Ya no estás en Enseñanza y sigues en RG Chiquitos el domingo 3 ene."]);
    expect(move({ chiquitos: "p1" }, { chiquitos: "p1", ensenanza: "p2" })).toEqual(["Ahora también estás en Enseñanza el domingo 3 ene."]);
  });

  it("nothing for a draft, an unpublish, a past Sunday or a save that moves nobody", () => {
    const s = { chiquitos: "p1" };
    expect(kidsSundayPushes({ ...base, before: null, after: { published: false, seats: s } })).toEqual([]);
    expect(kidsSundayPushes({ ...base, before: { published: true, seats: s }, after: { published: false, seats: s } })).toEqual([]);
    expect(kidsSundayPushes({ ...base, date: "2026-12-13", before: null, after: { published: true, seats: s } })).toEqual([]);
    expect(kidsSundayPushes({ ...base, before: { published: true, seats: s }, after: { published: true, seats: s } })).toEqual([]);
  });

  it("the stored read cleans into a state; the category is Kids'", () => {
    expect(kidsSundayState({ published: true, seats: { chiquitos: "p1", medianos: null } })).toEqual({ published: true, seats: { chiquitos: "p1" } });
    expect(kidsSundayState(null)).toBeNull();
    expect(categoryMinistry("kidsAssigned")).toBe("kids");
    expect(resolvedPushPrefs({ kidsAssigned: false }).kidsAssigned).toBe(false);
  });
});

describe("kidsPairSwapPushes (Fable review 2026-12-23)", () => {
  const sundays = [
    { date: "2027-01-03", seats: { chiquitos: "p1", grandes: "p2" } },
    { date: "2027-01-10", seats: { ensenanza: "p1" } },
    { date: "2027-01-17", seats: { grandes: "p2" } },
  ];
  it("tells who joined and who left, once per Sunday the pair holds", () => {
    const out = kidsPairSwapPushes({ pairId: "p1", before: ["anel", "luis"], after: ["anel", "eva"], sundays, today: "2027-01-01" });
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({ memberIds: ["eva"], payload: { title: "Te toca en Kids" } });
    expect(out[0].payload.body).toContain("Chiquitos");
    expect(out[1]).toMatchObject({ memberIds: ["luis"], payload: { title: "Ya no te toca en Kids" } });
  });
  it("says nothing when the people did not change, or for a past Sunday", () => {
    expect(kidsPairSwapPushes({ pairId: "p1", before: ["anel", "luis"], after: ["luis", "anel"], sundays, today: "2027-01-01" })).toEqual([]);
    expect(kidsPairSwapPushes({ pairId: "p1", before: ["anel"], after: ["eva"], sundays, today: "2027-02-01" })).toEqual([]);
  });
});
