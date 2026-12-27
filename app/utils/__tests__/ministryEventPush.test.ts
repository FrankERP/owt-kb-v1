// N-N2: Jóvenes' moments go out as pushes too, kept as Jóvenes avisos. The planners run on rows read through
// the real people query (groq-js), as `ministryEventNotify.test.ts` does, so the audience is Sanity's answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";

vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({ fetch: vi.fn(), sendEmail: vi.fn(), sendPush: vi.fn() }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: h.fetch } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("../email", () => ({ sendEmail: h.sendEmail, SEND_CONCURRENCY: 8, SEND_TIMEOUT_MS: 20_000 }));
vi.mock("../push", () => ({ sendPush: h.sendPush }));

import { NOTICE_PEOPLE_QUERY, sendClassNotices, sendMinistryEventNotices, type ClassNoticeEffects, type EventNoticeEffects } from "../ministryEventNotify";
import { classChangeWords,
  planClassPushes, planEventPushes, pushRecipient, sendJovenesPushes } from "../ministryEventPush";
import { pushTargets } from "../jovenesPushTargets";
import { planReminderPushes, planClassReminderPushes } from "../ministryEventReminder";
import { categoryMinistry, resolvedPushPrefs, JOVENES_PUSH_FIELDS, PUSH_PREF_FIELDS } from "../pushPrefs";
import type { ClassLine } from "../ministryLessonNotices";

type Doc = Record<string, unknown> & { _id: string };
const J = (level = "member", groups: string[] = ["otro-nivel"]) => ({
  ministries: ["jovenes"],
  ministryRoles: [{ _key: "jovenes", ministry: "jovenes", level, groups }],
});
const person = (id: string, over: Record<string, unknown> = {}): Doc => ({
  _id: id,
  _type: "teamMembers",
  member_name: id[0].toUpperCase() + id.slice(1),
  email: `${id}@example.com`,
  ...J(),
  ...over,
});
const PEOPLE: Doc[] = [
  person("jacinto"),
  person("ange"),
  // No email, and every email switch off: still pushed (an email preference never silences a push).
  person("gali", { email: null, notifPrefs: { email: false, emailAssigned: false } }),
  person("frank", { role: "super-admin", ministries: ["worship", "jovenes"] }),
  person("anel", { ministries: ["worship"], ministryRoles: [] }),
  person("off", { disabled: true }),
  { _id: "service-account-claude", _type: "teamMembers", member_name: "Claude", role: "super-admin", email: "bot@example.com" },
];

async function groq(dataset: Doc[], query: string, params: Record<string, unknown> = {}) {
  const value = await evaluate(parse(query), { dataset, params });
  return (await value.get()) as Doc[];
}
const read = (docs: Doc[] = PEOPLE) => groq(docs, NOTICE_PEOPLE_QUERY, { ids: docs.map((d) => d._id) });

const MEETING = {
  id: "ministryEvent.00000000-0000-4000-8000-000000000001",
  date: "2027-01-30",
  time: "18:00",
  arrival: "17:45",
  place: "Oasis Tlalpan",
  title: "Reunión general",
  kind: "saturday",
};
const PATH = "/jovenes/reunion/00000000-0000-4000-8000-000000000001";
const effects = (over: Partial<EventNoticeEffects> = {}): EventNoticeEffects => ({
  ministry: "jovenes",
  actorId: "nidia",
  meeting: MEETING,
  moved: false,
  assigned: [{ memberId: "jacinto", roles: [{ kind: "part", id: "oracion", label: "Oración", partners: [] }] }],
  music: [],
  ...over,
});

describe("pushPrefs (N-N2)", () => {
  it("Jóvenes' five switches are on unless stored false, and tag their aviso as Jóvenes'", () => {
    expect(PUSH_PREF_FIELDS).toEqual(["assignments", "proposals", "reminders", "setlist", ...JOVENES_PUSH_FIELDS, "kidsAssigned"]);
    const all = resolvedPushPrefs(undefined);
    for (const f of JOVENES_PUSH_FIELDS) expect(all[f]).toBe(true);
    expect(resolvedPushPrefs({ jovenesMusic: false, jovenesDates: "no" }).jovenesMusic).toBe(false);
    expect(resolvedPushPrefs({ jovenesDates: "no" }).jovenesDates).toBe(true);
    for (const f of JOVENES_PUSH_FIELDS) expect(categoryMinistry(f)).toBe("jovenes");
    for (const f of ["assignments", "proposals", "reminders", "setlist"] as const) expect(categoryMinistry(f)).toBe("worship");
  });
});

describe("pushRecipient", () => {
  it("an active member of Jóvenes, read now; email and its switches do not matter", async () => {
    const rows = await read();
    const ok = (id: string) => pushRecipient(rows.find((r) => r._id === id));
    expect(ok("jacinto")).toBe(true);
    expect(ok("gali")).toBe(true);
    expect(ok("anel")).toBe(false);
    expect(ok("off")).toBe(false);
    expect(ok("nobody")).toBe(false);
  });
});

describe("planEventPushes", () => {
  it("«Te toca» as the email's subject, where and when in the body, to the meeting's page", async () => {
    const out = planEventPushes(effects(), await read(), []);
    expect(out).toEqual([
      {
        memberId: "jacinto",
        category: "jovenesAssigned",
        title: "Te toca: Oración — sábado 30 de enero",
        body: "Reunión general · 18:00 · llegada 17:45 · Oasis Tlalpan",
        path: PATH,
      },
    ]);
  });

  it("a moved meeting is «Cambió de fecha» under its own switch", async () => {
    const out = planEventPushes(effects({ moved: true, movedFrom: "2027-01-23", assigned: [{ memberId: "jacinto", moved: true, roles: [{ kind: "part", id: "oracion", label: "Oración", partners: [] }] }] }), await read(), []);
    expect(out[0]).toMatchObject({ category: "jovenesDates", title: "Cambió de fecha: Oración — sábado 30 de enero" });
    expect(out[0].body).toBe("Pasó del sábado 23 de enero al sábado 30 de enero. Reunión general · 18:00 · llegada 17:45 · Oasis Tlalpan");
  });

  it("someone with no email is still pushed; the actor, a non-member and a disabled member are not", async () => {
    const roles = [{ kind: "part" as const, id: "oracion", label: "Oración", partners: [] }];
    const out = planEventPushes(
      effects({ actorId: "jacinto", assigned: ["jacinto", "gali", "anel", "off"].map((memberId) => ({ memberId, roles })) }),
      await read(),
      [],
    );
    expect(out.map((p) => p.memberId)).toEqual(["gali"]);
  });

  it("the music request to the super-admins who are people, minus the actor, naming who asks", async () => {
    const audience = await read([PEOPLE[3], PEOPLE[6]]);
    const music = [{ part: "oracion" as const, asks: true, note: null, members: ["jacinto"], names: [] }];
    const out = planEventPushes(effects({ assigned: [], music }), await read(), audience);
    expect(out).toEqual([
      { memberId: "frank", category: "jovenesMusic", title: "Piden música de alabanza — Oración, sábado 30 de enero", body: "Lo pide Jacinto.", path: PATH },
    ]);
    expect(planEventPushes(effects({ assigned: [], music, actorId: "frank" }), await read(), audience)).toEqual([]);
  });
});

describe("planClassPushes", () => {
  const line = (over: Partial<ClassLine> = {}): ClassLine => ({
    id: "ministryEvent.00000000-0000-4000-8000-0000000000c6",
    group: "otro-nivel",
    series: "Serie",
    label: "Cap 6",
    date: "2026-11-29",
    time: "11:40",
    place: "Oasis Tepepan",
    ...over,
  });
  const classEffects = (notices: ClassNoticeEffects["notices"], actorId = "frank"): ClassNoticeEffects => ({ ministry: "jovenes", actorId, notices });

  it("one push per person, only for a group they are in; a class taken away opens the calendar", async () => {
    const rows = await read();
    expect(planClassPushes(classEffects([{ memberId: "jacinto", changes: [{ kind: "added", now: line() }] }]), rows)).toEqual([
      {
        memberId: "jacinto",
        category: "jovenesClasses",
        title: "Te toca dar la clase — domingo 29 de noviembre",
        body: "Te toca «Cap 6» el domingo 29 de noviembre · 11:40 · Oasis Tepepan.",
        path: "/jovenes/reunion/00000000-0000-4000-8000-0000000000c6",
      },
    ]);
    expect(planClassPushes(classEffects([{ memberId: "jacinto", changes: [{ kind: "removed", was: line() }] }]), rows)[0].path).toBe("/jovenes/calendario");
    expect(planClassPushes(classEffects([{ memberId: "jacinto", changes: [{ kind: "added", now: line({ group: "invencibles" }) }] }]), rows)).toEqual([]);
    expect(planClassPushes(classEffects([{ memberId: "jacinto", changes: [{ kind: "added", now: line() }] }], "jacinto"), rows)).toEqual([]);
  });

  it("says what changed in the class, with what it was (ADR-0106)", async () => {
    const changed = (was: Partial<ClassLine>, now: Partial<ClassLine>) => classChangeWords({ kind: "changed", was: line(was), now: line(now) });
    expect(changed({}, { date: "2026-12-06" })).toBe("«Cap 6» pasó del domingo 29 de noviembre al domingo 6 de diciembre");
    expect(changed({}, { time: "12:00" })).toBe("«Cap 6» del domingo 29 de noviembre cambió de hora: de 11:40 a 12:00");
    expect(changed({}, { time: null, place: "Oasis Tlalpan", label: "Cap 7" })).toBe(
      "«Cap 6» del domingo 29 de noviembre ya no tiene hora (era 11:40), cambió de lugar: de Oasis Tepepan a Oasis Tlalpan y ahora es «Cap 7»",
    );
    const [push] = planClassPushes(
      classEffects([{ memberId: "jacinto", changes: [{ kind: "changed", was: line(), now: line({ date: "2026-12-06" }) }, { kind: "removed", was: line({ label: "Cap 7", date: "2026-12-06" }) }] }]),
      await read(),
    );
    expect(push.detail).toBe(
      "Otro Nivel, 2 cambios:\n• «Cap 6» pasó del domingo 29 de noviembre al domingo 6 de diciembre\n• Ya no te toca «Cap 7» el domingo 6 de diciembre",
    );
  });
});

describe("the reminders' pushes", () => {
  it("a meeting reminder goes to whoever owes the part, as a Jóvenes reminder", async () => {
    const meeting = {
      _id: MEETING.id,
      date: MEETING.date,
      time: MEETING.time,
      arrival: MEETING.arrival,
      place: MEETING.place,
      title: MEETING.title,
      kind: "saturday",
      audience: { kind: "ministry" },
      published: true,
      seats: [],
      program: [{ part: "oracion", memberId: "gali", note: null, music: null }],
    } as unknown as Parameters<typeof planReminderPushes>[0][number]["meeting"];
    const out = planReminderPushes([{ meeting, days: 7 }], await read());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ memberId: "gali", category: "jovenesReminders", path: PATH });
    expect(out[0].title).toMatch(/^Recordatorio: falta llenar Oración/);
  });

  it("a class reminder to whoever gives it, with its hour and place", async () => {
    const rows = await read();
    const gali = rows.find((r) => r._id === "gali")!;
    const event = {
      _id: "ministryEvent.00000000-0000-4000-8000-0000000000c7",
      date: "2026-12-28",
      time: "11:00",
      place: "Oasis Tepepan",
      title: null,
      notes: null,
      published: true,
      audience: { kind: "groups", groups: ["otro-nivel"] },
      lesson: { track: "libro", series: "Serie" },
      seats: [{ role: "clase", memberId: "gali", name: "Gali" }],
    } as unknown as Parameters<typeof planClassReminderPushes>[0][number]["events"][number];
    const out = planClassReminderPushes([{ person: gali, events: [event] }], new Map([["2026-12-28", 7 as const]]));
    expect(out).toEqual([
      expect.objectContaining({ memberId: "gali", category: "jovenesReminders", body: "11:00 · Oasis Tepepan", path: "/jovenes/reunion/00000000-0000-4000-8000-0000000000c7" }),
    ]);
  });
});

describe("pushTargets and sendJovenesPushes", () => {
  it("one sendPush per distinct payload; skipped under 2 s; a rejected send never throws", async () => {
    const p = { category: "jovenesAssigned" as const, title: "t", body: "b", path: "/x" };
    const planned = [{ memberId: "a", ...p }, { memberId: "b", ...p }, { memberId: "a", ...p }, { memberId: "c", ...p, title: "u" }];
    expect(pushTargets(planned).map((t) => t.memberIds)).toEqual([["a", "b"], ["c"]]);
    const send = vi.fn().mockRejectedValueOnce(new Error("fcm")).mockResolvedValue({});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(sendJovenesPushes(planned, 8_000, send, "t")).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    send.mockClear();
    await sendJovenesPushes(planned, 1_999, send, "t");
    expect(send).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("the senders push after their emails", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    h.fetch.mockReset();
    h.sendEmail.mockReset();
    h.sendPush.mockReset();
    h.sendEmail.mockResolvedValue({ ok: true });
    h.sendPush.mockResolvedValue({ sent: 1 });
    h.fetch.mockImplementation((query: string, params?: Record<string, unknown>) => groq(PEOPLE, query, params));
    delete process.env.EMAIL_REDIRECT_TO;
    process.env.EMAIL_ALLOWLIST = "*";
    process.env.NEXTAUTH_URL = "https://app.example";
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.restoreAllMocks();
  });

  it("«Te toca»: the email first, then the push to the same person (and to one with no email)", async () => {
    const roles = [{ kind: "part" as const, id: "oracion", label: "Oración", partners: [] }];
    await sendMinistryEventNotices(effects({ assigned: [{ memberId: "jacinto", roles }, { memberId: "gali", roles }] }));
    expect(h.sendEmail.mock.calls.map((c) => c[0].to)).toEqual(["jacinto@example.com"]);
    expect(h.sendPush).toHaveBeenCalledTimes(1);
    expect(h.sendPush.mock.calls[0][0]).toEqual(["jacinto", "gali"]);
    expect(h.sendPush.mock.calls[0][1]).toBe("jovenesAssigned");
    expect(h.sendEmail.mock.invocationCallOrder[0]).toBeLessThan(h.sendPush.mock.invocationCallOrder[0]);
  });

  it("a class change pushes its holder", async () => {
    await sendClassNotices({
      ministry: "jovenes",
      actorId: "frank",
      notices: [
        {
          memberId: "jacinto",
          changes: [{ kind: "added", now: { id: "ministryEvent.c", group: "otro-nivel", series: "S", label: "Cap", date: "2026-11-29", time: "11:40", place: null } }],
        },
      ],
    });
    expect(h.sendPush.mock.calls.map((c) => [c[0], c[1]])).toEqual([[["jacinto"], "jovenesClasses"]]);
  });
});
