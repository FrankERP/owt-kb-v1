// What publishing SAYS it will send must be what the server sends: each row here is also run
// through the writer's own notice modules, so the words cannot drift from them.
import { describe, expect, it } from "vitest";
import type { MinistryEventLine, MinistryEventSeat, MinistryEventView } from "@/app/utils/ministryEventReads";
import { meetingNotices, snapshotOf } from "@/app/utils/ministryEventNotices";
import { classNotices, classSnapOf } from "@/app/utils/ministryLessonNotices";
import { publishAsk, publishedTold, publishNotifies, publishTells, savedWords } from "../publishWords";

const TODAY = "2026-12-23";
const ME = "me";
const seat = (memberId: string | null, role = "encargado"): MinistryEventSeat => ({ _key: `k-${memberId}`, role, memberId, name: "x", photo: null, mine: memberId === ME });
const line = (memberId: string | null): MinistryEventLine => ({ ...seat(memberId), label: "Bienvenida", note: null, part: null, music: null, helpers: null, second: null });
const ev = (over: Partial<MinistryEventView>): MinistryEventView => ({
  _id: "ministryEvent.a", rev: "r", ministry: "jovenes", audience: { kind: "ministry" }, kind: "saturday", date: "2026-12-26", time: null, arrival: null,
  title: null, notes: null, place: null, lesson: null, published: false, seats: [], program: [], createdById: null, createdByName: null, ...over,
});
const GROUP = { kind: "groups" as const, groups: ["otro-nivel"] };
const LESSON = { series: "Libro", track: "libro" as const, done: false };

/** Whom the server's own code owes a notice when this draft is published by ME. */
function serverTells(e: MinistryEventView): Set<string> {
  const ref = (p: { memberId: string | null } | null | undefined) => (p?.memberId ? { member: { _ref: p.memberId } } : {});
  const row = (published: boolean) => ({
    ...e,
    published,
    seats: e.seats.map((s) => ({ role: s.role, ...ref(s) })),
    program: e.program.map((l) => ({ _key: l._key, label: l.label, ...ref(l) })),
  });
  const ctx = { actorId: ME, today: TODAY };
  return new Set([
    ...meetingNotices(snapshotOf(row(false)), snapshotOf(row(true)), ctx).assigned.map((n) => n.memberId),
    ...classNotices([classSnapOf(row(false))], [classSnapOf(row(true))], ctx).map((n) => n.memberId),
  ]);
}

describe("publishNotifies", () => {
  it.each<[string, MinistryEventView, boolean]>([
    ["a meeting with somebody on it", ev({ seats: [seat("anel")] }), true],
    ["a meeting with somebody only in its program", ev({ program: [line("anel")] }), true],
    ["a meeting where one person holds two things", ev({ seats: [seat("anel"), seat("beto", "predica"), seat(ME, "apoyo")], program: [line("anel")] }), true],
    ["a meeting nobody holds anything on", ev({}), false],
    ["a meeting where the only one is me", ev({ seats: [seat(ME)] }), false],
    ["a typed name", ev({ seats: [seat(null)] }), false],
    ["a meeting already past", ev({ date: "2026-12-19", seats: [seat("anel")] }), false],
    ["a group's meeting", ev({ audience: GROUP, kind: "group", seats: [seat("anel")] }), false],
    ["a class", ev({ audience: GROUP, kind: "group", lesson: LESSON, seats: [seat("anel")] }), true],
    ["a class with no responsable", ev({ audience: GROUP, kind: "group", lesson: LESSON }), false],
  ])("%s", (_name, e, expected) => {
    // The count the result shows is of these very people.
    expect([...publishTells(e, TODAY)].sort()).toEqual([...serverTells(e)].sort());
    expect(publishTells(e, TODAY).size > 0).toBe(expected);
    expect(publishNotifies(e, TODAY)).toBe(expected);
    expect(publishAsk(e, TODAY).includes("No se manda ningún aviso")).toBe(!expected);
  });
});

describe("publishedTold", () => {
  it("counts people, not seats", () => {
    expect(publishedTold(ev({ seats: [seat("anel"), seat("beto", "predica")], program: [line("anel")] }), TODAY)).toBe(2);
    expect(publishedTold(ev({}), TODAY)).toBe(0);
  });

  it("a meeting that asks Alabanza for music tells whoever arranges it, so it is never «a nadie»", () => {
    const asks = ev({ program: [{ ...line(null), part: "oracion", music: "alabanza" }] });
    const row = (published: boolean) => snapshotOf({ ...asks, published, program: [{ _key: "a", label: "Oración", part: "oracion", music: "alabanza" }] });
    expect(meetingNotices(row(false), row(true), { actorId: ME, today: TODAY }).music).toHaveLength(1);
    expect(publishedTold(asks, TODAY)).toBeNull();
    expect(publishAsk(asks, TODAY)).toContain("se le avisa a quien organiza al equipo de alabanza");
    // A day already past, or a track, asks nobody.
    expect(publishedTold({ ...asks, date: "2026-12-19" }, TODAY)).toBe(0);
    expect(publishedTold(ev({ program: [{ ...line(null), part: "oracion", music: "track" }] }), TODAY)).toBe(0);
  });
});

describe("savedWords", () => {
  it("never calls a draft done", () => {
    expect(savedWords("Reunión", { published: false, before: null })).toBe("Guardada como borrador: todavía no la ve nadie");
    expect(savedWords("Reunión", { published: false, before: null, on: " para el sábado 5 de diciembre" })).toBe(
      "Guardada como borrador para el sábado 5 de diciembre: todavía no la ve nadie",
    );
    expect(savedWords("Clase", { published: false, before: { published: true } })).toBe("Clase guardada como borrador: ya no la ven los pastores");
  });

  it("says when a save is what published it", () => {
    expect(savedWords("Clase", { published: true, before: null })).toBe("Clase creada y publicada");
    expect(savedWords("Clase", { published: true, before: { published: false } })).toBe("Clase publicada");
    expect(savedWords("Clase", { published: true, before: { published: true } })).toBe("Clase guardada");
  });
});
