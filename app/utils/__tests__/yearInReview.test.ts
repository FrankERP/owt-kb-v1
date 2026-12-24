import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import {
  breakdownWords,
  countedServices,
  greetingName,
  longestWeekStreak,
  memberYear,
  memberYears,
  shareText,
  teamYear,
  type YearInput,
  type YearPerson,
  type YearService,
} from "../yearInReview";
import { cdmxToday, yearInputFrom } from "../yearInReviewRead";
import { teamAppFacts, waitWords } from "../yearInReviewApp";
import type { ActivityRow } from "../memberActivityRead";

const anel: YearPerson = { id: "anel", name: "Anel Luján", photoUrl: null };
const beto: YearPerson = { id: "beto", name: "Beto", photoUrl: "https://x/beto.jpg" };
const carla: YearPerson = { id: "carla", name: "Carla", photoUrl: null };
const song = (id: string) => ({ id, title: id.toUpperCase(), cover: null });

function service(id: string, type: YearService["type"], date: string, seats: YearService["seats"], songs: string[], worshipNight = false): YearService {
  return { id, type, date, worshipNight, seats, songs: songs.map(song) };
}

const services: YearService[] = [
  // Anel in two seats on one Sunday: still one service.
  service("s1", "sunday_role", "2026-04-26", [
    { seat: "lead", person: anel },
    { seat: "voices", person: anel },
    { seat: "instruments", person: beto },
  ], ["a", "b"]),
  service("s2", "saturday_role", "2026-05-02", [
    { seat: "voices", person: anel },
    { seat: "instruments", person: beto },
  ], ["a"]),
  service("s3", "sunday_role", "2026-05-03", [
    { seat: "voices", person: anel },
    { seat: "foh", person: carla },
  ], ["a", "c"]),
  service("s4", "special_role", "2026-10-02", [
    { seat: "lead", person: anel },
    { seat: "instruments", person: beto },
  ], ["c"], true),
  // After today: never counted.
  service("s5", "sunday_role", "2026-12-20", [{ seat: "lead", person: anel }], ["z"]),
  // Another year: never counted.
  service("s0", "sunday_role", "2025-12-28", [{ seat: "lead", person: anel }], ["z"]),
];

const input: YearInput = {
  year: 2026,
  today: "2026-12-14",
  services,
  setlists: [
    { date: "2026-01-04", songs: [song("a"), song("d")] },
    { date: "2026-04-26", songs: [song("a"), song("b")] },
    { date: "2026-05-02", songs: [song("a")] },
    { date: "2026-05-03", songs: [song("a"), song("c")] },
    { date: "2026-10-02", songs: [song("c")] },
    { date: "2026-12-20", songs: [song("z")] },
  ],
};

describe("teamYear", () => {
  const team = teamYear(input);

  it("counts the year's services up to today, by kind", () => {
    expect(team.services).toBe(4);
    expect(team.breakdown).toEqual({ sundays: 2, saturdays: 1, specials: 1, worshipNights: 1 });
    expect(team.peopleServed).toBe(3);
    expect(team.firstServiceDate).toBe("2026-04-26");
    expect(team.servicesByMonth[3]).toBe(1);
    expect(team.servicesByMonth[4]).toBe(2);
    expect(team.servicesByMonth[9]).toBe(1);
    expect(team.servicesByMonth.reduce((a, b) => a + b, 0)).toBe(4);
  });

  it("counts the songs of every setlist of the year up to today, January included", () => {
    expect(team.songs.map((s) => [s.id, s.count])).toEqual([["a", 4], ["c", 2], ["b", 1], ["d", 1]]);
    expect(team.distinctSongs).toBe(4);
    expect(team.songPlays).toBe(8);
  });

  it("counts each person once per seat category per service", () => {
    const voices = team.seats.find((s) => s.seat === "voices")!;
    expect(voices.people).toEqual([{ id: "anel", name: "Anel Luján", photoUrl: null, count: 3 }]);
    const instruments = team.seats.find((s) => s.seat === "instruments")!;
    expect(instruments.people.map((p) => [p.id, p.count])).toEqual([["beto", 3]]);
    expect(team.seats.map((s) => s.seat)).toEqual(["lead", "voices", "instruments", "foh"]);
  });
});

describe("memberYear", () => {
  it("is one person's services, songs, partners and busiest month", () => {
    const m = memberYear(input, anel);
    expect(m.services).toBe(4);
    expect(m.breakdown).toEqual({ sundays: 2, saturdays: 1, specials: 1, worshipNights: 1 });
    expect(m.topSongs.map((s) => [s.id, s.count])).toEqual([["a", 3], ["c", 2], ["b", 1]]);
    expect(m.distinctSongs).toBe(3);
    expect(m.partners.map((p) => [p.id, p.count])).toEqual([["beto", 3], ["carla", 1]]);
    expect(m.busiestMonth).toEqual({ month: 5, services: 2 });
    // Weeks of Apr 26, May 3 (Saturday May 2 counts toward it), then Oct 4: a run of two.
    expect(m.longestStreakWeeks).toBe(2);
  });

  it("gives someone with no services an empty year", () => {
    const m = memberYear(input, { id: "nadie", name: "Nadie", photoUrl: null });
    expect(m.services).toBe(0);
    expect(m.busiestMonth).toBeNull();
    expect(m.topSongs).toEqual([]);
    expect(m.longestStreakWeeks).toBe(0);
  });

  it("memberYears lists everyone who served, by name, matching memberYear", () => {
    const all = memberYears(input);
    expect(all.map((m) => m.person.id)).toEqual(["anel", "beto", "carla"]);
    expect(all[0]).toEqual(memberYear(input, anel));
  });

  it("breaks a busiest-month tie toward the earlier month", () => {
    const m = memberYear(input, beto);
    expect(m.busiestMonth).toEqual({ month: 4, services: 1 });
  });
});

describe("songs", () => {
  it("counts a reprise once per service", () => {
    const one = service("r1", "sunday_role", "2026-06-07", [{ seat: "lead", person: anel }], ["a", "b", "a"]);
    const y = memberYear({ year: 2026, today: "2026-12-14", services: [one], setlists: [{ date: "2026-06-07", songs: ["a", "b", "a"].map(song) }] }, anel);
    expect(y.topSongs.find((x) => x.id === "a")?.count).toBe(1);
    const t = teamYear({ year: 2026, today: "2026-12-14", services: [one], setlists: [{ date: "2026-06-07", songs: ["a", "b", "a"].map(song) }] });
    expect(t.songs.find((x) => x.id === "a")?.count).toBe(1);
  });
});

describe("words", () => {
  it("names the parts that are not zero", () => {
    expect(breakdownWords({ sundays: 12, saturdays: 11, specials: 2, worshipNights: 1 })).toBe("12 domingos, 11 sábados y 2 especiales (1 de alabanza)");
    expect(breakdownWords({ sundays: 1, saturdays: 0, specials: 1, worshipNights: 1 })).toBe("1 domingo y 1 especial (noche de alabanza)");
    expect(breakdownWords({ sundays: 3, saturdays: 0, specials: 0, worshipNights: 0 })).toBe("3 domingos");
    expect(breakdownWords({ sundays: 0, saturdays: 0, specials: 0, worshipNights: 0 })).toBe("");
  });

  it("greets by the first word and shares no link", () => {
    expect(greetingName(anel)).toBe("Anel");
    const text = shareText(memberYear(input, anel), 2026);
    expect(text).toBe("Mi 2026 en Alabanza: 4 servicios. La canción que más sonó: A. Mi mes más intenso: mayo.");
    expect(text).not.toMatch(/https?:/);
  });

  it("finds the longest run of Sundays seven days apart", () => {
    expect(longestWeekStreak(["2026-01-04", "2026-01-11", "2026-01-18", "2026-02-01", "2026-01-11"])).toBe(3);
    expect(longestWeekStreak([])).toBe(0);
  });
});

describe("yearInputFrom", () => {
  it("maps the five seats, drops dangling people and keeps one setlist per weekend day", () => {
    const out = yearInputFrom(
      {
        roles: [
          {
            _id: "r1",
            _type: "special_role",
            date: "2026-10-02",
            format: "worship_night",
            lead: [{ _id: "anel", member_name: "Anel Luján", alias: " " }, null],
            bgvs: [{ _id: "beto", member_name: "Roberto", alias: "Beto", photoUrl: "u" }],
            chorus: [{ member_name: "sin id" }],
            instruments: [{ _id: "carla", member_name: "Carla" }],
            foh: [null],
            songs: [{ id: "x", title: "X" }, { title: "sin id" }, null],
          },
        ],
        weekendSetlists: [
          { _type: "featuredSongs", week: "2026-05-03", songs: [{ id: "new", title: "Nueva" }] },
          { _type: "featuredSongs", week: "2026-05-03", songs: [{ id: "old", title: "Vieja" }] },
          { _type: "saturdarSongs", week: "2026-05-03", songs: [{ id: "sat", title: "Sábado" }] },
        ],
      },
      2026,
      "2026-12-14",
    );
    expect(out.services).toHaveLength(1);
    const s = out.services[0];
    expect(s.worshipNight).toBe(true);
    expect(s.seats.map((x) => [x.seat, x.person.id, x.person.name])).toEqual([
      ["lead", "anel", "Anel Luján"],
      ["voices", "beto", "Beto"],
      ["instruments", "carla", "Carla"],
    ]);
    expect(s.songs).toEqual([{ id: "x", title: "X", cover: null }]);
    expect(out.setlists.map((l) => l.songs[0].id)).toEqual(["new", "sat", "x"]);
  });

  it("counts a setlist from the first role of its type on only beside a published role", () => {
    const sunday = (id: string, week: string) => ({ _id: id, _type: "sunday_role" as const, date: week });
    const out = yearInputFrom(
      {
        roles: [sunday("r1", "2026-04-26"), sunday("r2", "2026-05-10")],
        weekendSetlists: [
          { _type: "featuredSongs", week: "2026-01-04", songs: [{ id: "jan", title: "Enero" }] },
          { _type: "featuredSongs", week: "2026-04-26", songs: [{ id: "a", title: "A" }] },
          // A draft or deleted service on 2026-05-03: no published role, no songs.
          { _type: "featuredSongs", week: "2026-05-03", songs: [{ id: "draft", title: "Borrador" }] },
          { _type: "featuredSongs", week: "2026-05-10", songs: [{ id: "b", title: "B" }] },
          // No Saturday role yet: every Saturday setlist counts.
          { _type: "saturdarSongs", week: "2026-05-02", songs: [{ id: "sat", title: "Sábado" }] },
        ],
      },
      2026,
      "2026-12-14",
    );
    expect(out.setlists.map((l) => l.songs[0].id)).toEqual(["jan", "a", "b", "sat"]);
  });

  it("reads today and the year in Mexico City", () => {
    // 2027-01-01 03:00 UTC is still 31 Dec 2026 in CDMX.
    expect(cdmxToday(new Date("2027-01-01T03:00:00Z"))).toEqual({ today: "2026-12-31", year: 2026 });
  });

  it("keeps looking back at the year that ended through January, and moves on in February", () => {
    // 1 Jan 2027 at noon CDMX: the summary is still 2026's.
    expect(cdmxToday(new Date("2027-01-01T18:00:00Z"))).toEqual({ today: "2027-01-01", year: 2026 });
    // 31 Jan 2027 at 23:00 CDMX (05:00Z on 1 Feb): still 2026.
    expect(cdmxToday(new Date("2027-02-01T05:00:00Z"))).toEqual({ today: "2027-01-31", year: 2026 });
    // 1 Feb 2027 CDMX: 2027.
    expect(cdmxToday(new Date("2027-02-01T18:00:00Z"))).toEqual({ today: "2027-02-01", year: 2027 });
  });

  it("counts every service of the previous year when today is in January", () => {
    const out = yearInputFrom(
      { roles: [{ _id: "r1", _type: "sunday_role", date: "2026-12-27", lead: [{ _id: "m1", member_name: "Anel" }] }], weekendSetlists: [] },
      2026,
      "2027-01-05",
    );
    expect(countedServices(out).map((s) => s.id)).toEqual(["r1"]);
  });
});

describe("teamAppFacts", () => {
  const row = (over: Partial<ActivityRow>): ActivityRow =>
    ({
      _id: "x",
      member_name: "X",
      photoUrl: null,
      lastSeen: null,
      lastLogin: null,
      lastAppUse: null,
      lastActive: null,
      loginCount: 0,
      events: [],
      webDays30: 0,
      appDays30: 0,
      activeDays30: 0,
      countingSince: null,
      availabilityChangedAt: null,
      history: [],
      ...over,
    }) as ActivityRow;

  const item = (createdAt: string, readAt: string | null, readBy: "tap" | "mark" | null) => ({
    id: "i",
    kind: "assignments",
    title: "t",
    body: "b",
    createdAt,
    read: readAt !== null,
    readAt,
    readBy,
  });

  it("counts this CDMX month's visitors, the avisos read and the median wait to a tap", () => {
    const facts = teamAppFacts(
      [
        // 1 Dec 05:00 UTC is still 30 Nov in CDMX: not this month.
        row({ lastActive: "2026-12-01T05:00:00Z" }),
        row({
          lastActive: "2026-12-10T18:00:00Z",
          notices: {
            app: true,
            total: 4,
            read: 3,
            byKind: [],
            items: [
              item("2026-12-10T10:00:00Z", "2026-12-10T10:10:00Z", "tap"),
              item("2026-12-10T10:00:00Z", "2026-12-10T12:00:00Z", "tap"),
              item("2026-12-10T10:00:00Z", "2026-12-10T10:30:00Z", "tap"),
              item("2026-12-10T10:00:00Z", "2026-12-11T10:00:00Z", "mark"),
            ],
          },
        }),
        row({ lastActive: null, notices: { app: false } }),
      ],
      "2026-12-14",
    );
    expect(facts).toEqual({ members: 3, activeThisMonth: 1, avisos: { total: 4, read: 3 }, medianReadMinutes: 30 });
  });

  it("has no avisos with nobody on the app, and no median under three taps", () => {
    expect(teamAppFacts([row({})], "2026-12-14")).toEqual({ members: 1, activeThisMonth: 0, avisos: null, medianReadMinutes: null });
  });

  it("words the wait", () => {
    expect(waitWords(12)).toBe("12 min");
    expect(waitWords(180)).toBe("3 h");
    expect(waitWords(60 * 72)).toBe("3 días");
  });
});
