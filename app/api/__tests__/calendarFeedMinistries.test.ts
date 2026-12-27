// The calendar feed over the three ministries (docs/superpowers/specs/2026-12-26-calendar-feed-ministries-design.md,
// MF1-MF8), end to end: the REAL route, reads and GROQ, evaluated by groq-js over one small dataset, in both
// storage shapes of a member (ADR-0095). Who receives what is a hand-written list per person: derived from
// `feedMinistries` it would only repeat the code.
//
// Jóvenes' groups are a security boundary (ADR-0081). This route is public and its answer is copied to other
// companies' servers, so the same dataset also carries SENTINELS: strings the app may show and an event may not.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";
import type { NextRequest } from "next/server";
import { SEAL_MODES, inMode, type SealMode } from "@/app/utils/__tests__/__fixtures__/sealMembers";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  serverFetch: vi.fn(),
  operationalFetch: vi.fn(),
  requireActiveSession: vi.fn(),
  requireAppSession: vi.fn(),
}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: (...a: unknown[]) => h.serverFetch(...a) }, writeClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => h.operationalFetch(...a) } }));
vi.mock("@/app/utils/authGuards", () => ({ requireActiveSession: () => h.requireActiveSession() }));
vi.mock("@/app/appAuth/requireAppSession", () => ({ requireAppSession: (...a: unknown[]) => h.requireAppSession(...a) }));
vi.mock("@/app/utils/srVerificationRunContext", () => ({ withVerificationRunContext: <T,>(f: T) => f }));

const { GET } = await import("@/app/api/calendar/[memberId]/[generation]/[token]/route");
const { GET: APP_DOWNLOAD } = await import("@/app/api/app/v1/me/calendar.ics/route");
const { GET: WEB_DOWNLOAD } = await import("@/app/api/me/calendar.ics/route");
const { signFeedToken } = await import("@/app/utils/calendarFeedToken");
const { accessFromDoc, __clearMemberAccessCache } = await import("@/app/utils/memberAccess");

const SECRET = "s".repeat(40);
const NOW = new Date("2026-12-26T18:00:00Z");

// ── People ──────────────────────────────────────────────────────────────────

const J = (level: string, groups: string[], leaderOf?: string[]) => [{ ministry: "jovenes", level, groups, ...(leaderOf ? { leaderOf } : {}) }];
const person = (_id: string, fields: Record<string, unknown>) => ({ _id, _type: "teamMembers", _rev: `r-${_id}`, member_name: "Persona", ...fields });

const PEOPLE = [
  person("w1", { ministries: ["worship"], alias: "Ali" }),
  person("wLegacy", {}), // no `ministries` stored: a worship member
  person("wAdmin", { role: "admin", ministries: ["worship"] }),
  person("k1", { ministries: ["kids"], alias: "Kim" }),
  person("kManager", { ministries: ["worship"], managesMinistries: ["kids"] }), // managing is not membership
  person("jON", { ministries: ["jovenes"], ministryRoles: J("member", ["otro-nivel"]), alias: "Jo" }),
  person("jEM", { ministries: ["jovenes"], ministryRoles: J("member", ["emprendedores"]), alias: "Emi" }),
  person("jBoth", { ministries: ["jovenes"], ministryRoles: J("member", ["otro-nivel", "emprendedores"]) }),
  person("jNone", { ministries: ["jovenes"] }),
  person("jLeader", { ministries: ["jovenes"], ministryRoles: J("leader", ["otro-nivel"], ["otro-nivel"]) }),
  person("jAdmin", { ministries: ["jovenes"], ministryRoles: J("admin", []) }),
  person("all3", { ministries: ["worship", "kids", "jovenes"], ministryRoles: J("member", ["otro-nivel"]), alias: "Tri" }),
  person("super", { role: "super-admin", ministries: ["worship"] }),
  person("superJ", { role: "super-admin", ministries: ["jovenes"], ministryRoles: J("member", ["emprendedores"]) }),
  person("off", { ministries: ["worship", "kids", "jovenes"], disabled: true }),
  person("gone", { ministries: ["worship", "jovenes"], accountDeletedAt: "2026-12-01T00:00:00Z" }),
];

// ── The three ministries ────────────────────────────────────────────────────

const ref = (_ref: string) => ({ _type: "reference", _ref });
const meeting = (key: string, date: string, fields: Record<string, unknown>) => ({
  _id: `ministryEvent.${key}`, _type: "ministryEvent", ministry: "jovenes", published: true, date, time: "17:00", audience: { kind: "ministry" }, kind: "ministry", title: `Reunión ${key}`, ...fields,
});
const groups = (...g: string[]) => ({ kind: "groups", groups: g });

const DOCS = [
  ...PEOPLE,
  { _id: "song-1", _type: "post", title: "Gracia", key: "G" },
  { _id: "sun-1", _type: "sunday_role", week: "2027-01-03", Lead: [ref("w1")], instruments: [{ instrument: "Bajo", person: ref("all3") }] },
  { _id: "featured-1", _type: "featuredSongs", week: "2027-01-03", songs: [{ song: ref("song-1"), play_key: "A" }] },
  { _id: "sat-1", _type: "saturday_role", week: "2027-01-02", published: true, Lead: [ref("wLegacy")] },
  { _id: "sun-draft", _type: "sunday_role", week: "2027-01-10", published: false, Lead: [ref("w1")] },

  { _id: "pair-1", _type: "kidsPair", name: "Kim y Tri", members: [ref("k1"), ref("all3")], notes: "SECRETO-PAREJA" },
  { _id: "pair-2", _type: "kidsPair", name: "Eva y Leo", members: [] },
  { _id: "kidsSchedule-2027-01-03", _type: "kidsSchedule", date: "2027-01-03", published: true, ensenanza: ref("pair-2"), chiquitos: ref("pair-1") },
  { _id: "kidsSchedule-2027-01-10", _type: "kidsSchedule", date: "2027-01-10", published: true, grandes: ref("pair-2") },
  { _id: "kidsSchedule-2027-01-17", _type: "kidsSchedule", date: "2027-01-17", published: false, chiquitos: ref("pair-1") },
  { _id: "kidsSchedule-2027-01-24", _type: "kidsSchedule", date: "2027-01-24", chiquitos: ref("pair-1") }, // no `published`: a draft
  { _id: "kidsSchedule-2027-01-31", _type: "kidsSchedule", date: "2027-01-31", published: true }, // nobody in it
  { _id: "kidsSchedule-2028-01-09", _type: "kidsSchedule", date: "2028-01-09", published: true, chiquitos: ref("pair-1") }, // past the window
  { _id: "kids-dup-a", _type: "kidsSchedule", date: "2027-02-07", published: true, chiquitos: ref("pair-1") },
  { _id: "kids-dup-b", _type: "kidsSchedule", date: "2027-02-07", published: true, grandes: ref("pair-2") },

  meeting("sabado", "2027-01-02", {
    kind: "saturday", title: undefined, time: "18:00", arrival: "17:15", place: "Salón, planta 2; puerta azul", notes: "SECRETO-NOTAS",
    seats: [
      { _key: "s1", role: "encargado", member: ref("jON") },
      { _key: "s2", role: "comparte", name: "SECRETO-INVITADO" },
      { _key: "s3", role: "apoyo", member: ref("jEM") },
    ],
    program: [
      { _key: "p1", part: "dinamica1", member: ref("jLeader"), member2: ref("all3"), note: "SECRETO-DINAMICA", helpers: "SECRETO-JOVENES" },
      { _key: "p2", label: "SECRETO-LINEA", member: ref("jNone"), others: [{ _key: "o1", ...ref("jBoth") }] },
      { _key: "p3", part: "platica", note: "SECRETO-TEMA", music: "track" },
    ],
  }),
  meeting("on", "2027-01-05", { audience: groups("otro-nivel"), kind: "group", time: undefined }),
  meeting("em", "2027-01-06", { audience: groups("emprendedores"), kind: "group" }),
  meeting("junta", "2027-01-07", { audience: groups("otro-nivel", "invencibles"), kind: "joint" }),
  meeting("borradorON", "2027-01-08", { audience: groups("otro-nivel"), published: false, seats: [{ _key: "s", role: "encargado", member: ref("jLeader") }] }),
  meeting("borradorTodos", "2027-01-09", { published: false }),
  meeting("lejana", "2028-01-08", {}), // past the window
  meeting("sinAudiencia", "2027-01-11", { audience: undefined }),
  meeting("cancelada", "2027-01-12", { audience: groups("otro-nivel"), title: "No hubo clase", lesson: { series: "Libro", track: "sin_clase", done: false } }),
  meeting("clase", "2027-01-13", { audience: groups("otro-nivel"), title: "Capítulo 3", lesson: { series: "SECRETO-SERIE", track: "libro", done: false } }),
];

const W = ["sat-1", "sun-1"];
const K = ["kidsSchedule-2027-01-03", "kidsSchedule-2027-01-10"];
const ALL_J = ["ministryEvent.sabado"];
const ON = [...ALL_J, "ministryEvent.on", "ministryEvent.junta", "ministryEvent.clase"];
const EM = [...ALL_J, "ministryEvent.em"];

/** Every event each person's «Todos» carries, written out by hand. `null`: the link answers 404. */
const EXPECTED: Record<string, string[] | null> = {
  w1: W,
  wLegacy: W,
  wAdmin: W,
  k1: K,
  kManager: W,
  jON: ON,
  jEM: EM,
  jBoth: [...ON, "ministryEvent.em"],
  jNone: ALL_J,
  jLeader: ON, // no draft of the group they lead
  jAdmin: ALL_J, // an admin's own groups, as on the Calendario; the rest is the planner's
  all3: [...W, ...K, ...ON],
  super: [...W, ...K, ...ALL_J], // the Calendario's super-admin arm
  superJ: [...K, ...EM], // outside Alabanza: its services stay out, as before
  off: null,
  gone: null,
};

/** The «Solo los míos» of whoever serves somewhere. */
const MINE: Record<string, string[]> = {
  w1: ["sun-1"],
  k1: ["kidsSchedule-2027-01-03"],
  jON: ["ministryEvent.sabado"],
  jEM: ["ministryEvent.sabado"],
  jBoth: ["ministryEvent.sabado"], // a second person on a free line
  jNone: ["ministryEvent.sabado"], // the first one
  jLeader: ["ministryEvent.sabado"],
  all3: ["sun-1", "kidsSchedule-2027-01-03", "ministryEvent.sabado"],
  kManager: [],
  super: [],
};

// ── The harness ─────────────────────────────────────────────────────────────

let dataset: Array<{ _id: string }> = [];
async function engine(query: unknown, params?: unknown): Promise<unknown> {
  const p = (params ?? {}) as Record<string, unknown>;
  return (await evaluate(parse(query as string, { params: p }), { dataset, params: p })).get();
}
function load(mode: SealMode) {
  dataset = inMode(mode, DOCS) as Array<{ _id: string }>;
}
function call(member: string, search = "") {
  const token = `${signFeedToken(SECRET, member, 0)}.ics`;
  const url = `https://owt-backstage.vercel.app/api/calendar/${member}/0/${token}${search}`;
  return GET({ url, nextUrl: new URL(url) } as unknown as NextRequest, { params: Promise.resolve({ memberId: member, generation: "0", token }) });
}
const unfold = (ics: string) => ics.replace(/\r\n /g, "");
const uids = (ics: string) => [...unfold(ics).matchAll(/^UID:(.+)@([a-z-]+)$/gm)].map((m) => m[1]).sort();
function event(ics: string, uid: string): string[] {
  const block = unfold(ics).split("BEGIN:VEVENT").find((b) => b.includes(`UID:${uid}@`));
  return block ? block.split("\r\n") : [];
}
const line = (lines: string[], name: string) => lines.find((l) => l.startsWith(name));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("CALENDAR_FEED_SECRET", SECRET);
  vi.stubEnv("SANITY_API_READ_TOKEN", "read-token");
  vi.stubEnv("VERCEL_ENV", "production");
  h.serverFetch.mockReset().mockImplementation(engine);
  h.operationalFetch.mockReset().mockImplementation(engine);
  h.requireActiveSession.mockReset();
  h.requireAppSession.mockReset();
  __clearMemberAccessCache();
  load("public");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe.each(SEAL_MODES)("who receives what (%s members)", (mode) => {
  beforeEach(() => load(mode));

  it("names every person in the dataset", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(PEOPLE.map((p) => p._id).sort());
  });

  it.each(Object.entries(EXPECTED))("%s", async (who, expected) => {
    const res = await call(who);
    if (expected === null) {
      expect(res.status).toBe(404);
      expect(h.operationalFetch).not.toHaveBeenCalled();
      return;
    }
    expect(res.status).toBe(200);
    expect(uids(await res.text())).toEqual([...expected].sort());
  });

  it.each(Object.entries(MINE))("«Solo los míos» of %s", async (who, expected) => {
    const ics = await (await call(who, "?solo=mios")).text();
    expect(uids(ics)).toEqual([...expected].sort());
    // Every one of them is marked, and nothing unmarked came along.
    expect((unfold(ics).match(/^SUMMARY:⭐ /gm) ?? []).length).toBe(expected.length);
  });
});

describe("what leaves the app", () => {
  it.each(Object.keys(EXPECTED).filter((p) => EXPECTED[p]))("no note, topic, helper, guest, free label or id reaches %s's calendar", async (who) => {
    for (const search of ["", "?solo=mios"]) {
      const ics = unfold(await (await call(who, search)).text());
      expect(ics).not.toContain("SECRETO");
      for (const p of PEOPLE) expect(ics).not.toMatch(new RegExp(`\\b${p._id}\\b(?!@)`));
    }
  });

  it("a Jóvenes meeting: when, where, who it is for, who runs it, and the reader's places", async () => {
    const e = event(await (await call("jON")).text(), "ministryEvent.sabado");
    expect(line(e, "SUMMARY")).toBe("SUMMARY:⭐ Encargado · Jóvenes");
    expect(line(e, "DTSTART")).toBe("DTSTART;TZID=America/Mexico_City:20270102T180000");
    expect(line(e, "LOCATION")).toBe("LOCATION:Salón\\, planta 2\\; puerta azul");
    expect(line(e, "URL")).toBe("URL:https://owt-backstage.vercel.app/jovenes/reunion/sabado");
    expect(line(e, "DESCRIPTION")!.slice("DESCRIPTION:".length).split("\\n")).toEqual([
      "Tu lugar: Encargado",
      "",
      "Para: Todo Jóvenes",
      "Llegada: 17:15",
      "",
      "Equipo",
      "Encargado: Jo",
      "Comparte: ver en la app",
      "Apoyo: Emi",
      "",
      "Programa y detalles: https://owt-backstage.vercel.app/jovenes/reunion/sabado",
    ]);
  });

  it("names a part of the reader's, and calls a free line «Programa»", async () => {
    expect(line(event(await (await call("all3")).text(), "ministryEvent.sabado"), "SUMMARY")).toBe("SUMMARY:⭐ Dinámica 1 · Jóvenes");
    expect(line(event(await (await call("jBoth")).text(), "ministryEvent.sabado"), "SUMMARY")).toBe("SUMMARY:⭐ Programa · Jóvenes");
  });

  it("a titled meeting keeps its name, and one with no time is all day", async () => {
    const e = event(await (await call("jON")).text(), "ministryEvent.on");
    expect(line(e, "SUMMARY")).toBe("SUMMARY:Reunión on · Jóvenes");
    expect(line(e, "DTSTART")).toBe("DTSTART;VALUE=DATE:20270105");
    expect(line(e, "DESCRIPTION")).toContain("Para: Otro Nivel");
  });

  it("a Kids Sunday: the hour of the Sunday service and the pairs", async () => {
    const e = event(await (await call("k1")).text(), "kidsSchedule-2027-01-03");
    expect(line(e, "SUMMARY")).toBe("SUMMARY:⭐ Oasis Kids · RG Chiquitos");
    expect(line(e, "DTSTART")).toBe("DTSTART;TZID=America/Mexico_City:20270103T110000");
    expect(line(e, "DESCRIPTION")!.slice("DESCRIPTION:".length).split("\\n")).toEqual([
      "Tu lugar: RG Chiquitos",
      "",
      "Equipo",
      "Enseñanza: Eva y Leo",
      "RG Chiquitos: Kim y Tri",
      "",
      expect.stringMatching(/^Abrir en la app: https:\/\/owt-backstage\.vercel\.app\/kids/),
    ]);
  });

  it("is in date and time order across ministries", async () => {
    const ics = unfold(await (await call("all3")).text());
    const starts = [...ics.matchAll(/^DTSTART[^:]*:(\d{8})(?:T(\d{4}))?/gm)].map((m) => `${m[1]}${m[2] ?? ""}`);
    expect(starts).toEqual([...starts].sort());
  });

  it("is named for one ministry, or for the app when it carries several", async () => {
    const name = async (who: string, search = "") => unfold(await (await call(who, search)).text()).match(/^X-WR-CALNAME:(.+?)\r?$/m)?.[1];
    expect(await name("w1")).toBe("Oasis Worship");
    expect(await name("w1", "?solo=mios")).toBe("Oasis Worship · mis servicios");
    expect(await name("k1")).toBe("Oasis Kids");
    expect(await name("jON", "?solo=mios")).toBe("Jóvenes · mis servicios");
    expect(await name("all3")).toBe("Oasis Backstage");
  });
});

describe("a worship-only member's file did not change (MF6)", () => {
  it("is this text, byte for byte", async () => {
    const ics = (await (await call("w1")).text()).replace(/DTSTAMP:.*/g, "DTSTAMP:-");
    expect(ics).toMatchInlineSnapshot(`
      "BEGIN:VCALENDAR
      VERSION:2.0
      PRODID:-//OWT//Servicios//ES
      CALSCALE:GREGORIAN
      METHOD:PUBLISH
      X-WR-CALNAME:Oasis Worship
      X-WR-TIMEZONE:America/Mexico_City
      REFRESH-INTERVAL;VALUE=DURATION:PT3H
      X-PUBLISHED-TTL:PT3H
      BEGIN:VTIMEZONE
      TZID:America/Mexico_City
      BEGIN:STANDARD
      DTSTART:19700101T000000
      TZOFFSETFROM:-0600
      TZOFFSETTO:-0600
      TZNAME:CST
      END:STANDARD
      END:VTIMEZONE
      BEGIN:VEVENT
      UID:sat-1@owt-backstage
      DTSTAMP:-
      DTSTART;TZID=America/Mexico_City:20270102T180000
      DURATION:PT2H
      SUMMARY:Sábado · Oasis Worship
      DESCRIPTION:Canciones\\nSetlist pendiente\\n\\nEquipo\\nLead: Persona\\n\\nAbrir 
       en la app: https://owt-backstage.vercel.app/me
      URL:https://owt-backstage.vercel.app/me
      END:VEVENT
      BEGIN:VEVENT
      UID:sun-1@owt-backstage
      DTSTAMP:-
      DTSTART;TZID=America/Mexico_City:20270103T110000
      DURATION:PT2H
      SUMMARY:⭐ Domingo · Lead · Oasis Worship
      DESCRIPTION:Tu lugar: Lead\\n\\nCanciones\\n1. Gracia — Tono: A\\n\\nEquipo\\nL
       ead: Ali\\nBajo: Tri\\n\\nAbrir en la app: https://owt-backstage.vercel.app/m
       e
      URL:https://owt-backstage.vercel.app/me
      END:VEVENT
      END:VCALENDAR"
    `);
  });
});

describe("reads", () => {
  it.each([["w1", 1], ["k1", 1], ["jON", 1], ["all3", 3]] as const)("%s costs the gate and %i more", async (who, n) => {
    await call(who);
    expect(h.serverFetch).toHaveBeenCalledTimes(1);
    expect(h.operationalFetch).toHaveBeenCalledTimes(n);
  });

  // A 200 without a ministry would delete its events from every subscribed phone.
  it.each(["sunday_role", "kidsSchedule", "ministryEvent"])("a failed %s read is a 503, never a shorter calendar", async (type) => {
    h.operationalFetch.mockImplementation((q: string, p: unknown) => (q.includes(`_type == "${type}"`) ? Promise.reject(new Error("boom")) : engine(q, p)));
    const res = await call("all3");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("vercel-cdn-cache-control")).toBeNull();
  });
});

describe("the downloads", () => {
  const appSession = (who: string) => ({ ok: true, session: { sanityId: who, access: accessFromDoc(PEOPLE.find((p) => p._id === who)!) } });

  it.each(Object.entries(MINE))("the app's carries «Solo los míos» of %s", async (who, expected) => {
    h.requireAppSession.mockResolvedValue(appSession(who));
    const res = await APP_DOWNLOAD(new Request("https://x/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const ics = await res.text();
    expect(uids(ics)).toEqual([...expected].sort());
    if (expected.length) expect(ics).toContain("@owt-backstage"); // the subscription's own events
  });

  it.each(Object.entries(MINE))("the web's too, for %s", async (who, expected) => {
    h.requireActiveSession.mockResolvedValue({ user: { sanityId: who } });
    const res = await WEB_DOWNLOAD();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const ics = await res.text();
    expect(uids(ics)).toEqual([...expected].sort());
    // The domain its files always had: importing again updates the earlier import.
    expect(ics).not.toContain("@owt-backstage");
  });

  it("the web's starts today: what is over is not exported again", async () => {
    vi.setSystemTime(new Date("2027-01-04T18:00:00Z"));
    h.requireActiveSession.mockResolvedValue({ user: { sanityId: "all3" } });
    expect(uids(await (await WEB_DOWNLOAD()).text())).toEqual([]);
    expect(uids(await (await call("all3", "?solo=mios")).text())).toEqual([...MINE.all3].sort());
  });

  // As `/me` itself: the schedule of the member on screen. The private link stays refused (calendarFeedRoute.test.ts).
  it("the web's answers for the member being impersonated", async () => {
    h.requireActiveSession.mockResolvedValue({ user: { sanityId: "k1", isImpersonating: true } });
    expect(uids(await (await WEB_DOWNLOAD()).text())).toEqual(MINE.k1);
  });

  it("the web's refuses no session and a disabled person, and says 503 on a failed read", async () => {
    h.requireActiveSession.mockResolvedValue(null);
    expect((await WEB_DOWNLOAD()).status).toBe(401);
    h.requireActiveSession.mockResolvedValue({ user: { sanityId: "off" } });
    expect((await WEB_DOWNLOAD()).status).toBe(403);
    expect(h.operationalFetch).not.toHaveBeenCalled();
    h.requireActiveSession.mockResolvedValue({ user: { sanityId: "w1" } });
    h.operationalFetch.mockRejectedValue(new Error("boom"));
    const res = await WEB_DOWNLOAD();
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
