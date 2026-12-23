import "server-only";

// The year-end summary's ONE read (spec `docs/superpowers/specs/2026-12-14-year-in-review-design.md`):
// the published services of the year up to today, each with the people in its five seats and its
// songs, plus the year's weekend setlists. The counting is `yearInReview.ts`'s; this file only reads
// and reshapes. Member-facing worship read, so `published != false` (absent = visible), and the
// published perspective (`operationalClient`) so a draft never shows.

import { operationalClient } from "@/sanity/lib/operationalClient";
import { SONG_COVER_GROQ } from "./songCover";
import type { YearInput, YearPerson, YearSeat, YearService, YearSong } from "./yearInReview";
import { MEMBER_PHOTO_VALUE, memberFields } from "./memberPrivateGroq";
import { resolveMemberPhotos } from "./memberPhotoUrl";

// Through priv() (ADR-0095); `readYearInput` resolves the photo marker.
const PERSON = `{ _id, ${memberFields(["member_name", "alias"])}, "photoUrl": ${MEMBER_PHOTO_VALUE} }`;
const SONGS = `songs[defined(song->_id)]{ "id": song->_id, "title": song->title, "cover": ${SONG_COVER_GROQ} }`;

export const YEAR_IN_REVIEW_QUERY = `{
  "roles": *[_type in ["sunday_role", "saturday_role", "special_role"] && published != false
      && coalesce(date, week) >= $from && coalesce(date, week) <= $to] {
    _id, _type, "date": coalesce(date, week), format,
    "lead": Lead[]->${PERSON},
    "bgvs": BGVs[]->${PERSON},
    "chorus": Chorus[]->${PERSON},
    "instruments": instruments[].person->${PERSON},
    "foh": foh_team[].person->${PERSON},
    "songs": select(
      _type == "special_role" => ${SONGS},
      _type == "sunday_role" => *[_type == "featuredSongs" && week == ^.week] | order(_updatedAt desc)[0].${SONGS},
      *[_type == "saturdarSongs" && week == ^.week] | order(_updatedAt desc)[0].${SONGS}
    )
  },
  "weekendSetlists": *[_type in ["featuredSongs", "saturdarSongs"] && week >= $from && week <= $to]
    | order(_updatedAt desc) { _type, week, ${SONGS} }
}`;

interface RawPerson {
  _id?: string;
  member_name?: string;
  alias?: string;
  photoUrl?: string | null;
}

interface RawRole {
  _id: string;
  _type: YearService["type"];
  date?: string;
  format?: string;
  lead?: (RawPerson | null)[] | null;
  bgvs?: (RawPerson | null)[] | null;
  chorus?: (RawPerson | null)[] | null;
  instruments?: (RawPerson | null)[] | null;
  foh?: (RawPerson | null)[] | null;
  songs?: (Partial<YearSong> | null)[] | null;
}

interface RawSetlist {
  _type: "featuredSongs" | "saturdarSongs";
  week?: string;
  songs?: (Partial<YearSong> | null)[] | null;
}

function personOf(raw: RawPerson | null | undefined): YearPerson | null {
  if (!raw?._id) return null;
  const name = raw.alias?.trim() || raw.member_name?.trim() || "";
  return { id: raw._id, name: name || "Sin nombre", photoUrl: raw.photoUrl ?? null };
}

function songsOf(raw: RawRole["songs"]): YearSong[] {
  return (raw ?? []).flatMap((s) => (s?.id ? [{ id: s.id, title: s.title ?? "", cover: s.cover ?? null }] : []));
}

/** Pure reshaping, exported for the tests. */
export function yearInputFrom(raw: { roles?: RawRole[] | null; weekendSetlists?: RawSetlist[] | null }, year: number, today: string): YearInput {
  const services: YearService[] = [];
  for (const r of raw.roles ?? []) {
    if (!r?._id || !r.date) continue;
    const seats: YearService["seats"] = [];
    const add = (seat: YearSeat, list: (RawPerson | null)[] | null | undefined) => {
      for (const p of list ?? []) {
        const person = personOf(p);
        if (person) seats.push({ seat, person });
      }
    };
    add("lead", r.lead);
    add("voices", r.bgvs);
    add("voices", r.chorus);
    add("instruments", r.instruments);
    add("foh", r.foh);
    services.push({
      id: r._id,
      type: r._type,
      date: r.date.slice(0, 10),
      worshipNight: r._type === "special_role" && r.format === "worship_night",
      seats,
      songs: songsOf(r.songs),
    });
  }

  // The year's setlists: one per weekend day (the newest, if a week ever has two) plus each counted
  // special's songs, which live on the special itself. Once the app keeps that day's role documents,
  // a setlist counts only beside a PUBLISHED role (the roles above are published-only), so a draft or
  // a deleted service adds no songs; before the first role of its type, every setlist counts.
  const roleType = { featuredSongs: "sunday_role", saturdarSongs: "saturday_role" } as const;
  const roleDays = new Map<string, Set<string>>();
  const firstRole = new Map<string, string>();
  for (const s of services) {
    if (!roleDays.has(s.type)) roleDays.set(s.type, new Set());
    roleDays.get(s.type)!.add(s.date);
    const first = firstRole.get(s.type);
    if (!first || s.date < first) firstRole.set(s.type, s.date);
  }
  const setlists: YearInput["setlists"] = [];
  const seenWeeks = new Set<string>();
  for (const l of raw.weekendSetlists ?? []) {
    if (!l?.week) continue;
    const key = `${l._type}:${l.week}`;
    if (seenWeeks.has(key)) continue;
    seenWeeks.add(key);
    const type = roleType[l._type as keyof typeof roleType];
    const day = l.week.slice(0, 10);
    const first = type ? firstRole.get(type) : undefined;
    if (type && first && day >= first && !roleDays.get(type)?.has(day)) continue;
    setlists.push({ date: day, songs: songsOf(l.songs) });
  }
  for (const s of services) if (s.type === "special_role") setlists.push({ date: s.date, songs: s.songs });

  return { year, today, services, setlists };
}

/**
 * CDMX today and the year the summary is about. Through January it is still the year that just
 * ended: on 1 January the new year has no services yet, so «El equipo en 2027» would be a page of
 * zeros and the year everyone wants to look back on would be unreachable. From 1 February it is
 * the current year. Services after `today` are never counted, so passing the real today with the
 * previous year counts all of that year.
 */
export function cdmxToday(now: Date = new Date()): { today: string; year: number } {
  const today = now.toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  const current = Number(today.slice(0, 4));
  const january = today.slice(5, 7) === "01";
  return { today, year: january ? current - 1 : current };
}

/** Throws on a failed read: the pages show their error state rather than a year of zeros. */
export async function readYearInput(year: number, today: string): Promise<YearInput> {
  const raw = await operationalClient.fetch<{ roles?: RawRole[]; weekendSetlists?: RawSetlist[] }>(
    YEAR_IN_REVIEW_QUERY,
    { from: `${year}-01-01`, to: `${year}-12-31` },
  );
  return yearInputFrom(resolveMemberPhotos(raw ?? {}), year, today);
}
