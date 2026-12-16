// The service-eve reminder: what tomorrow's servers are told, and the real queries behind it
// (evaluated with groq-js). The query cases run on the fixture as is and on its sealed twin
// (ADR-0095: each member a bare stub plus a hidden profile), with the same answers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";
import { SEAL_MODES, inMode } from "./__fixtures__/sealMembers";

vi.mock("server-only", () => ({}));
const opFetch = vi.fn();
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => opFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: { transaction: vi.fn(), patch: vi.fn() },
}));
const sendEmail = vi.fn();
vi.mock("../email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../email")>()),
  sendEmail: (...a: unknown[]) => sendEmail(...a),
}));

import { assignedMemberRefsQuery } from "../notifyTargets";
import {
  buildServiceEveEmail,
  EVE_PEOPLE_QUERY,
  eveMemberIds,
  planServiceEveEmails,
  seatBodyOf,
  SERVICE_EVE_QUERY,
  sendServiceEveReminders,
  songsOf,
  startTimeOf,
  type EvePersonRow,
  type EveServiceRow,
} from "../serviceEveReminder";

const ref = (id: string) => ({ _key: id, _type: "reference", _ref: id });
const slot = (field: "instrument" | "role", label: string, id: string) => ({ _key: `${label}-${id}`, [field]: label, person: ref(id) });

const ENV = { baseUrl: "https://app.test", allow: ["*"] };

function sunday(over: Partial<EveServiceRow> = {}): EveServiceRow {
  return {
    _id: "sun22",
    _type: "sunday_role",
    date: "2026-11-22",
    Lead: [ref("anel")],
    BGVs: [ref("beto")],
    Chorus: [],
    instruments: [slot("instrument", "Guitarra", "caro")],
    foh_team: [slot("role", "Audio", "dani")],
    setlists: [{ songs: [{ title: "Grande y fuerte", key: "Bb" }, { title: "Santo", key: null }] }],
    ...over,
  };
}

const PEOPLE: EvePersonRow[] = [
  { _id: "anel", name: "Anel Luján", email: "Anel@example.org" },
  { _id: "beto", name: "Beto", email: "beto@example.org" },
  { _id: "caro", name: "Caro", email: "caro@example.org" },
  { _id: "dani", name: "Dani", email: "dani@example.org" },
];

describe("seatBodyOf", () => {
  it("reads all five seats, keeps a person whose slot has no label, drops rows with no person", () => {
    const body = seatBodyOf(sunday({
      Chorus: [ref("eva"), null, { _ref: 7 } as never],
      instruments: [slot("instrument", "Guitarra", "caro"), { person: ref("x") }, { instrument: "Bajo" }],
      foh_team: [slot("role", "  Audio ", "dani"), { role: "", person: ref("y") }],
    }));
    expect(body).toEqual({
      leads: ["anel"],
      bgvs: ["beto"],
      chorus: ["eva"],
      instruments: [{ instrument: "Guitarra", personId: "caro" }, { instrument: "Instrumento", personId: "x" }],
      foh: [{ role: "Audio", personId: "dani" }, { role: "Cabina", personId: "y" }],
    });
  });

  it("names every seated member once", () => {
    expect(eveMemberIds([sunday(), sunday({ _id: "sp", Lead: [ref("anel"), ref("feli")] })])).toEqual(["anel", "beto", "caro", "dani", "feli"]);
  });
});

describe("startTimeOf / songsOf", () => {
  it("uses the team's standing weekend times and a special's own time", () => {
    expect(startTimeOf({ _type: "saturday_role" })).toBe("18:00");
    expect(startTimeOf({ _type: "sunday_role" })).toBe("11:00");
    expect(startTimeOf({ _type: "special_role", time: "09:30" })).toBe("09:30");
    expect(startTimeOf({ _type: "special_role", time: "9am" })).toBeNull();
  });

  it("shows no songs when the week has two setlist documents (ambiguous)", () => {
    expect(songsOf(sunday({ setlists: [{ songs: [{ title: "A" }] }, { songs: [{ title: "B" }] }] }))).toEqual([]);
    expect(songsOf(sunday({ setlists: [] }))).toEqual([]);
  });

  it("keeps titled rows and trims keys", () => {
    expect(songsOf(sunday({ setlists: [{ songs: [{ title: " A ", key: " G " }, { title: "", key: "C" }, null as never] }] }))).toEqual([
      { title: "A", key: "G" },
    ]);
    expect(songsOf({ _id: "sp", _type: "special_role", date: "2026-11-22", songs: [{ title: "S", key: "D" }] })).toEqual([
      { title: "S", key: "D" },
    ]);
  });
});

describe("planServiceEveEmails", () => {
  it("sends one email per seated person, with their seat", () => {
    const planned = planServiceEveEmails([sunday()], PEOPLE, ENV);
    expect(planned.map((p) => [p.memberId, p.email])).toEqual([
      ["anel", "anel@example.org"],
      ["beto", "beto@example.org"],
      ["caro", "caro@example.org"],
      ["dani", "dani@example.org"],
    ]);
    expect(planned[0].subject).toBe("Sirves mañana — Domingo 22 nov");
    expect(planned[0].html).toContain("Líder");
    expect(planned[2].html).toContain("Guitarra");
    expect(planned[3].html).toContain("Audio");
  });

  it("leaves out no email, no app access, outside the allowlist and «Nuevas asignaciones» off", () => {
    const people: EvePersonRow[] = [
      { _id: "anel", name: "Anel", email: "" },
      { _id: "beto", name: "Beto", email: "beto@example.org", disabled: true },
      { _id: "caro", name: "Caro", email: "caro@example.org", notifPrefs: { emailAssigned: false } },
      { _id: "dani", name: "Dani", email: "dani@example.org", notifPrefs: { email: false } },
    ];
    expect(planServiceEveEmails([sunday()], people, ENV)).toEqual([]);
    expect(planServiceEveEmails([sunday()], PEOPLE, { ...ENV, allow: ["beto@example.org"] }).map((p) => p.memberId)).toEqual(["beto"]);
  });

  it("gives someone on two services ONE email naming both, in start-time order", () => {
    const special: EveServiceRow = {
      _id: "sp22", _type: "special_role", date: "2026-11-22", service_name: "Bautizos", time: "09:00",
      Lead: [], BGVs: [ref("anel")], Chorus: [], instruments: [], foh_team: [], songs: [],
    };
    const planned = planServiceEveEmails([sunday(), special], PEOPLE, ENV);
    const anel = planned.filter((p) => p.memberId === "anel");
    expect(anel).toHaveLength(1);
    expect(anel[0].subject).toBe("Sirves mañana — 2 servicios");
    const html = anel[0].html;
    expect(html.indexOf("Bautizos")).toBeGreaterThan(-1);
    expect(html.indexOf("Bautizos")).toBeLessThan(html.indexOf("11:00"));
  });

  it("names a service once when two published role documents duplicate it", () => {
    const planned = planServiceEveEmails([sunday(), sunday({ _id: "sun22-dup", Lead: [], BGVs: [ref("anel")] })], PEOPLE, ENV);
    const anel = planned.filter((p) => p.memberId === "anel");
    expect(anel).toHaveLength(1);
    expect(anel[0].subject).toBe("Sirves mañana — Domingo 22 nov");
    expect(anel[0].html).toContain("Líder y BGV");
  });

  it("names a person in two seats of one service once, with both seats", () => {
    const planned = planServiceEveEmails([sunday({ BGVs: [ref("anel")] })], PEOPLE, ENV);
    const anel = planned.filter((p) => p.memberId === "anel");
    expect(anel).toHaveLength(1);
    expect(anel[0].html).toContain("Líder y BGV");
  });
});

describe("buildServiceEveEmail", () => {
  it("escapes stored text and lists the songs with their key", () => {
    const { subject, html } = buildServiceEveEmail({
      name: "<b>Anel</b> López",
      items: [{ label: "Sábado 21 nov", time: "18:00", roles: ["Coro"], songs: [{ title: "Dios <3", key: "Bb" }] }],
      link: "https://app.test/",
      settingsLink: "https://app.test/me/ajustes",
    });
    expect(subject).toBe("Sirves mañana — Sábado 21 nov");
    expect(html).toContain("Hola, &lt;b&gt;Anel&lt;/b&gt;.");
    expect(html).toContain("Dios &lt;3");
    expect(html).toContain("· Bb");
    expect(html).toContain("Sábado 21 nov · 18:00");
    expect(html).toContain("Ensayar el setlist");
    expect(html).toContain("https://app.test/me/ajustes");
  });

  it("says the setlist is not ready when it has no songs", () => {
    const { html } = buildServiceEveEmail({
      name: "Anel",
      items: [{ label: "Sábado 21 nov", time: "18:00", roles: ["Coro"], songs: [] }],
      link: "https://app.test/",
      settingsLink: "https://app.test/me/ajustes",
    });
    expect(html).toContain("Todavía no hay canciones en el setlist.");
    expect(html).toContain("Ver el servicio");
  });
});

describe.each(SEAL_MODES)("SERVICE_EVE_QUERY (%s)", (mode) => {
  const DATASET = inMode(mode, [
    { _id: "sun22", _type: "sunday_role", week: "2026-11-22", Lead: [ref("anel")], BGVs: [], Chorus: [], instruments: [slot("instrument", "Bajo", "caro")], foh_team: [] },
    { _id: "sat21", _type: "saturday_role", week: "2026-11-21", Lead: [ref("beto")] },
    { _id: "hidden", _type: "sunday_role", week: "2026-11-22", published: false, Lead: [ref("dani")] },
    { _id: "sp22", _type: "special_role", date: "2026-11-22", service_name: "Bautizos", time: "09:00", Lead: [ref("eva")], songs: [{ _key: "s1", song: ref("p2"), play_key: "D" }] },
    { _id: "set22", _type: "featuredSongs", week: "2026-11-22", songs: [{ _key: "s1", song: ref("p1"), play_key: "Bb" }] },
    { _id: "satset22", _type: "saturdarSongs", week: "2026-11-22", songs: [{ _key: "s1", song: ref("p2") }] },
    { _id: "p1", _type: "post", title: "Grande y fuerte" },
    { _id: "p2", _type: "post", title: "Santo" },
    { _id: "anel", _type: "teamMembers", member_name: "Anel María", alias: "Anel", email: "anel@example.org", notifPrefs: { emailAssigned: true } },
    { _id: "caro", _type: "teamMembers", member_name: "Caro", alias: "", email: "caro@example.org", disabled: true },
  ]);

  it("reads tomorrow's published services with their seats and songs", async () => {
    const rows = (await (await evaluate(parse(SERVICE_EVE_QUERY), { dataset: DATASET, params: { day: "2026-11-22" } })).get()) as EveServiceRow[];
    const byId = Object.fromEntries(rows.map((r) => [r._id, r]));
    expect(Object.keys(byId).sort()).toEqual(["sp22", "sun22"]);
    expect(byId.sun22.date).toBe("2026-11-22");
    expect(songsOf(byId.sun22)).toEqual([{ title: "Grande y fuerte", key: "Bb" }]);
    expect(songsOf(byId.sp22)).toEqual([{ title: "Santo", key: "D" }]);
    expect(eveMemberIds(rows).sort()).toEqual(["anel", "caro", "eva"]);
  });

  it("reaches exactly the people the push reaches (assignedMemberRefsQuery), unlabelled slots included", async () => {
    const dataset = [
      ...DATASET,
      { _id: "sat22", _type: "saturday_role", week: "2026-11-22", BGVs: [ref("feli")], Chorus: [ref("gil")],
        instruments: [{ _key: "i1", person: ref("hans") }], foh_team: [{ _key: "f1", role: "", person: ref("ivan") }] },
    ];
    const eve = (await (await evaluate(parse(SERVICE_EVE_QUERY), { dataset, params: { day: "2026-11-22" } })).get()) as EveServiceRow[];
    const roleFilter = `_type in ["sunday_role","saturday_role","special_role"] && (week == $day || date == $day) && published != false`;
    const push = (await (await evaluate(parse(assignedMemberRefsQuery(roleFilter)), { dataset, params: { day: "2026-11-22" } })).get()) as string[];
    expect(eveMemberIds(eve).sort()).toEqual([...push].sort());
    expect(push).toEqual(expect.arrayContaining(["hans", "ivan"]));
  });

  it("reads the people with their gates", async () => {
    const people = (await (await evaluate(parse(EVE_PEOPLE_QUERY), { dataset: DATASET, params: { ids: ["anel", "caro"] } })).get()) as EvePersonRow[];
    expect(people).toEqual([
      { _id: "anel", name: "Anel", email: "anel@example.org", disabled: null, notifPrefs: { emailAssigned: true } },
      { _id: "caro", name: "Caro", email: "caro@example.org", disabled: true, notifPrefs: null },
    ]);
  });
});

describe("sendServiceEveReminders", () => {
  beforeEach(() => {
    opFetch.mockReset();
    sendEmail.mockReset();
    delete process.env.EMAIL_REDIRECT_TO;
  });

  it("reads, plans and sends, and reports what happened", async () => {
    opFetch.mockImplementation(async (query: string) => (query === SERVICE_EVE_QUERY ? [sunday()] : PEOPLE));
    sendEmail.mockImplementation(async (o: { to: string }) => (o.to === "dani@example.org" ? { ok: false, error: "smtp" } : { ok: true }));
    const report = await sendServiceEveReminders("2026-11-22");
    expect(opFetch).toHaveBeenCalledWith(SERVICE_EVE_QUERY, { day: "2026-11-22" });
    expect(report).toMatchObject({ services: 1, planned: 4, emailed: 3, failed: 1, skipped: 0 });
  });

  it("does not read people or send when nobody serves tomorrow", async () => {
    opFetch.mockResolvedValue([]);
    const report = await sendServiceEveReminders("2026-11-23");
    expect(opFetch).toHaveBeenCalledTimes(1);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(report).toMatchObject({ services: 0, planned: 0, emailed: 0 });
  });

  it("starts no wave once the route has no time left", async () => {
    opFetch.mockImplementation(async (query: string) => (query === SERVICE_EVE_QUERY ? [sunday()] : PEOPLE));
    const report = await sendServiceEveReminders("2026-11-22", { spentMs: 30_000 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(report).toMatchObject({ planned: 4, emailed: 0, skipped: 4 });
  });

  it("never throws", async () => {
    opFetch.mockRejectedValue(new Error("sanity down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendServiceEveReminders("2026-11-22")).resolves.toMatchObject({ error: "service_eve_failed" });
    spy.mockRestore();
  });

  it("redirects preview mail to one address", async () => {
    process.env.EMAIL_REDIRECT_TO = "frank@test";
    opFetch.mockImplementation(async (query: string) => (query === SERVICE_EVE_QUERY ? [sunday({ BGVs: [], instruments: [], foh_team: [] })] : PEOPLE));
    sendEmail.mockResolvedValue({ ok: true });
    await sendServiceEveReminders("2026-11-22");
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "frank@test", subject: "[→ anel@example.org] Sirves mañana — Domingo 22 nov" }));
  });
});
