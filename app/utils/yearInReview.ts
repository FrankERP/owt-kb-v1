// «Tu año en Alabanza» and «El equipo en el año»: the year-end summary (Frank, 2026-12-13/14).
// PURE: the counts both pages show, from the services and setlists `yearInReviewRead.ts` reads.
// No Sanity, no clock: the read passes the year and today, so the tests pin every number.
//
// What counts (spec `docs/superpowers/specs/2026-12-14-year-in-review-design.md`):
// - A SERVICE is one published role document (Sunday, Saturday or special) dated in the year and on
//   or before today. A person SERVED it when any of the five seats holds them; two seats on one
//   service are still one service.
// - A member's songs are the songs of the services they served. The team's songs are every
//   setlist of the year up to today (the weekend setlists go back to January, before the app kept
//   role documents), so the team's list is the whole year and a member's is their own services.
// - The month, the partners and the streak are counted over services, never seats.

import { serviceWeekKey } from "./computeParticipation";

export type YearSeat = "lead" | "voices" | "instruments" | "foh";

export const YEAR_SEAT_LABEL: Record<YearSeat, string> = {
  lead: "Lead",
  voices: "Voces",
  instruments: "Instrumentos",
  foh: "Cabina",
};

export const YEAR_SEATS: readonly YearSeat[] = ["lead", "voices", "instruments", "foh"];

export interface YearPerson {
  id: string;
  /** Alias when set, else the full name (the app's display name). */
  name: string;
  photoUrl: string | null;
}

export interface YearSong {
  id: string;
  title: string;
  /** The album art's asset URL (`songCoverUrl` sizes it), when the song has one. */
  cover?: string | null;
}

export interface YearService {
  id: string;
  type: "sunday_role" | "saturday_role" | "special_role";
  /** `YYYY-MM-DD`: the role's `week` (weekend) or `date` (special). */
  date: string;
  worshipNight: boolean;
  seats: { seat: YearSeat; person: YearPerson }[];
  songs: YearSong[];
}

export interface YearInput {
  year: number;
  /** CDMX today, `YYYY-MM-DD`. Services and setlists after it are not counted. */
  today: string;
  services: YearService[];
  /** Every setlist of the year (weekend setlists and specials' songs), one array per service. */
  setlists: { date: string; songs: YearSong[] }[];
}

export interface SongCount {
  id: string;
  title: string;
  cover: string | null;
  count: number;
}

export interface PersonCount {
  id: string;
  name: string;
  photoUrl: string | null;
  count: number;
}

export interface ServiceBreakdown {
  sundays: number;
  saturdays: number;
  specials: number;
  worshipNights: number;
}

export interface MemberYear {
  person: YearPerson;
  services: number;
  breakdown: ServiceBreakdown;
  /** Most played songs in their services, most first (at most 5). */
  topSongs: SongCount[];
  distinctSongs: number;
  /** Who shared the most services with them (at most 3). */
  partners: PersonCount[];
  /** 1–12, or null with no services. Ties go to the earlier month. */
  busiestMonth: { month: number; services: number } | null;
  /** The longest run of consecutive weeks they served (a Saturday counts toward its Sunday). */
  longestStreakWeeks: number;
}

export interface TeamYear {
  year: number;
  services: number;
  breakdown: ServiceBreakdown;
  peopleServed: number;
  distinctSongs: number;
  songPlays: number;
  /** The whole list, most first; the page shows the top and opens the rest. */
  songs: SongCount[];
  /** Per seat, the distinct people and each one's services in that seat, most first. */
  seats: { seat: YearSeat; people: PersonCount[] }[];
  /** Index 0 = January. */
  servicesByMonth: number[];
  /** The first counted service's date (role documents start in the app's first scheduled month). */
  firstServiceDate: string | null;
}

const MONTHS_ES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

export function monthName(month: number): string {
  return MONTHS_ES[month - 1] ?? "";
}

/** The services the summary counts: in the year, on or before today. */
export function countedServices(input: YearInput): YearService[] {
  const prefix = `${input.year}-`;
  return input.services.filter((s) => s.date.startsWith(prefix) && s.date <= input.today);
}

function breakdownOf(services: YearService[]): ServiceBreakdown {
  const out: ServiceBreakdown = { sundays: 0, saturdays: 0, specials: 0, worshipNights: 0 };
  for (const s of services) {
    if (s.type === "sunday_role") out.sundays++;
    else if (s.type === "saturday_role") out.saturdays++;
    else {
      out.specials++;
      if (s.worshipNight) out.worshipNights++;
    }
  }
  return out;
}

function tallySongs(lists: YearSong[][]): SongCount[] {
  const map = new Map<string, SongCount>();
  for (const songs of lists) {
    // A reprise in one setlist is still one time that song was sung that day.
    const seen = new Set<string>();
    for (const song of songs) {
      if (!song.id || seen.has(song.id)) continue;
      seen.add(song.id);
      const e = map.get(song.id);
      if (e) e.count++;
      else map.set(song.id, { id: song.id, title: song.title || "Sin título", cover: song.cover ?? null, count: 1 });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, "es"));
}

function byCountThenName(a: PersonCount, b: PersonCount): number {
  return b.count - a.count || a.name.localeCompare(b.name, "es");
}

/** The people on one service, once each. */
function peopleOn(service: YearService): YearPerson[] {
  const seen = new Map<string, YearPerson>();
  for (const { person } of service.seats) if (person.id && !seen.has(person.id)) seen.set(person.id, person);
  return [...seen.values()];
}

function monthOf(date: string): number {
  return Number(date.slice(5, 7));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The longest run of week keys (Sundays, `YYYY-MM-DD`) seven days apart. */
export function longestWeekStreak(weekKeys: Iterable<string>): number {
  const days = [...new Set(weekKeys)]
    .map((k) => Math.round(Date.parse(`${k}T12:00:00Z`) / DAY_MS))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] - days[i - 1] === 7 ? run + 1 : 1;
    if (run > best) best = run;
  }
  return best;
}

export function teamYear(input: YearInput): TeamYear {
  const services = countedServices(input);
  const prefix = `${input.year}-`;
  const lists = input.setlists
    .filter((l) => l.date.startsWith(prefix) && l.date <= input.today)
    .map((l) => l.songs);
  const songs = tallySongs(lists);

  const people = new Set<string>();
  const seatMaps = new Map<YearSeat, Map<string, PersonCount>>(YEAR_SEATS.map((s) => [s, new Map()]));
  const servicesByMonth = Array.from({ length: 12 }, () => 0);
  for (const service of services) {
    servicesByMonth[monthOf(service.date) - 1]++;
    for (const p of peopleOn(service)) people.add(p.id);
    // One count per person per seat category per service (a BGV who also sings chorus is one «Voces»).
    const counted = new Set<string>();
    for (const { seat, person } of service.seats) {
      if (!person.id) continue;
      const key = `${seat}:${person.id}`;
      if (counted.has(key)) continue;
      counted.add(key);
      const map = seatMaps.get(seat)!;
      const e = map.get(person.id);
      if (e) e.count++;
      else map.set(person.id, { id: person.id, name: person.name, photoUrl: person.photoUrl, count: 1 });
    }
  }

  const sortedDates = services.map((s) => s.date).sort();
  return {
    year: input.year,
    services: services.length,
    breakdown: breakdownOf(services),
    peopleServed: people.size,
    distinctSongs: songs.length,
    songPlays: songs.reduce((n, s) => n + s.count, 0),
    songs,
    seats: YEAR_SEATS.map((seat) => ({ seat, people: [...seatMaps.get(seat)!.values()].sort(byCountThenName) })),
    servicesByMonth,
    firstServiceDate: sortedDates[0] ?? null,
  };
}

/** Every person who served at least once, each with their own year, by name. */
export function memberYears(input: YearInput): MemberYear[] {
  const services = countedServices(input);
  const byPerson = new Map<string, { person: YearPerson; services: YearService[] }>();
  for (const service of services) {
    for (const person of peopleOn(service)) {
      const e = byPerson.get(person.id);
      if (e) e.services.push(service);
      else byPerson.set(person.id, { person, services: [service] });
    }
  }
  return [...byPerson.values()]
    .map(({ person, services: mine }) => memberYearOf(person, mine))
    .sort((a, b) => a.person.name.localeCompare(b.person.name, "es"));
}

/** One person's year (zero services gives an empty year, which the page words as such). */
export function memberYear(input: YearInput, person: YearPerson): MemberYear {
  const mine = countedServices(input).filter((s) => s.seats.some((x) => x.person.id === person.id));
  return memberYearOf(person, mine);
}

/** The service's week (a Saturday and a weekday special count toward their Sunday), one rule app-wide. */
function weekOf(s: YearService): string {
  return serviceWeekKey({ _type: s.type, date: s.date, leads: [], bgvs: [], chorus: [], instruments: [], foh: [] });
}

function memberYearOf(person: YearPerson, mine: YearService[]): MemberYear {
  const songs = tallySongs(mine.map((s) => s.songs));

  const partners = new Map<string, PersonCount>();
  for (const service of mine) {
    for (const other of peopleOn(service)) {
      if (other.id === person.id) continue;
      const e = partners.get(other.id);
      if (e) e.count++;
      else partners.set(other.id, { id: other.id, name: other.name, photoUrl: other.photoUrl, count: 1 });
    }
  }

  const perMonth = Array.from({ length: 12 }, () => 0);
  for (const s of mine) perMonth[monthOf(s.date) - 1]++;
  let busiest: MemberYear["busiestMonth"] = null;
  perMonth.forEach((n, i) => {
    if (n > 0 && (!busiest || n > busiest.services)) busiest = { month: i + 1, services: n };
  });

  return {
    person,
    services: mine.length,
    breakdown: breakdownOf(mine),
    topSongs: songs.slice(0, 5),
    distinctSongs: songs.length,
    partners: [...partners.values()].sort(byCountThenName).slice(0, 3),
    busiestMonth: busiest,
    longestStreakWeeks: longestWeekStreak(mine.map(weekOf)),
  };
}

/** «11 sábados, 12 domingos y 2 especiales» — the parts that are not zero, in Spanish. */
export function breakdownWords(b: ServiceBreakdown): string {
  const parts: string[] = [];
  if (b.sundays) parts.push(`${b.sundays} ${b.sundays === 1 ? "domingo" : "domingos"}`);
  if (b.saturdays) parts.push(`${b.saturdays} ${b.saturdays === 1 ? "sábado" : "sábados"}`);
  if (b.specials) {
    const nights = b.worshipNights
      ? b.worshipNights === b.specials
        ? b.specials === 1 ? " (noche de alabanza)" : " (noches de alabanza)"
        : ` (${b.worshipNights} de alabanza)`
      : "";
    parts.push(`${b.specials} ${b.specials === 1 ? "especial" : "especiales"}${nights}`);
  }
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

/** First name for the greeting: the alias as written, else the first word of the name. */
export function greetingName(person: YearPerson): string {
  return person.name.trim().split(/\s+/)[0] ?? "";
}

/** The text «Compartir mi año» sends (no link: the page shows only the viewer's own year). */
export function shareText(m: MemberYear, year: number): string {
  const lines = [`Mi ${year} en Alabanza: ${m.services} ${m.services === 1 ? "servicio" : "servicios"}.`];
  if (m.topSongs[0]) lines.push(`La canción que más sonó: ${m.topSongs[0].title}.`);
  if (m.busiestMonth) lines.push(`Mi mes más intenso: ${monthName(m.busiestMonth.month)}.`);
  return lines.join(" ");
}
