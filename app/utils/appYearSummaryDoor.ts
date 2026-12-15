import "server-only";

// The iPhone's «El equipo en el año» (Frank, 2026-12-15: «que esté también en iOS»): the web's
// `/admin/resumen` team summary, presented for the app. Same audience as the web page: an admin or the
// super-admin on a FRESH read (`freshAdminAccess`, never a content-editor), and only where the
// `yearInReviewTeam` rollout reaches them (404 otherwise, as the web page). Each member's own year is NOT
// sent: «dejemos lo de por miembro por ahora» (`yearInReviewMember` stays with the super-admin, and the web
// keeps its preview). No member or song id on the wire: keys are 16-hex SHA-256 digests (`activityKey`).
// The Spanish that depends on counts (the breakdown, the first-service line, the wait) is built here, from
// the web's own helpers, so the phone has no second copy of those rules.

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { activityKey } from "@/app/utils/appActivityDoor";
import { appAvatarUrl } from "@/app/utils/appServices";
import { readMemberActivity, type ActivityRow } from "@/app/utils/memberActivityRead";
import { rolloutAllows } from "@/app/utils/rollout";
import { songCoverUrl } from "@/app/utils/songCover";
import { breakdownWords, monthName, teamYear, YEAR_SEAT_LABEL, type TeamYear, type YearSeat } from "@/app/utils/yearInReview";
import { teamAppFacts, waitWords, type TeamAppFacts } from "@/app/utils/yearInReviewApp";
import { cdmxToday, readYearInput } from "@/app/utils/yearInReviewRead";

export interface AppYearSong {
  key: string;
  title: string;
  coverUrl: string | null;
  count: number;
}

export interface AppYearPerson {
  key: string;
  name: string;
  photoUrl: string | null;
  count: number;
}

export interface AppYearSummaryBody {
  year: number;
  services: number;
  distinctSongs: number;
  peopleServed: number;
  /** «12 domingos, 4 sábados y 2 especiales», or null with no services. */
  breakdown: string | null;
  /** «Los servicios y las personas cuentan desde el 3 de noviembre…», or null. */
  countingNote: string | null;
  /** The whole list, most first; the phone shows the top 5 and opens the rest. */
  songs: AppYearSong[];
  seats: { seat: YearSeat; label: string; people: AppYearPerson[] }[];
  /** 12 entries, index 0 = January. */
  servicesByMonth: number[];
  /** Null: «Actividad»'s read failed, and the phone says so rather than showing zeros. */
  app: {
    members: number;
    activeThisMonth: number;
    avisos: { total: number; read: number } | null;
    /** «2 h», or null with fewer than three taps. */
    medianReadWords: string | null;
  } | null;
}

function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return `${d.getDate()} de ${monthName(d.getMonth() + 1)}`;
}

/** Pure: the phone's body from the web's own computations. */
export function presentAppYearSummary(team: TeamYear, app: TeamAppFacts | null): AppYearSummaryBody {
  return {
    year: team.year,
    services: team.services,
    distinctSongs: team.distinctSongs,
    peopleServed: team.peopleServed,
    breakdown: breakdownWords(team.breakdown) || null,
    countingNote: team.firstServiceDate
      ? `Los servicios y las personas cuentan desde el ${longDate(team.firstServiceDate)}, el primer servicio armado en la app. Las canciones cuentan todo el año.`
      : null,
    songs: team.songs.map((s) => ({ key: activityKey(`song:${s.id}`), title: s.title, coverUrl: songCoverUrl(s.cover), count: s.count })),
    seats: team.seats.map(({ seat, people }) => ({
      seat,
      label: YEAR_SEAT_LABEL[seat],
      people: people.map((p) => ({ key: activityKey(p.id), name: p.name, photoUrl: appAvatarUrl(p.photoUrl), count: p.count })),
    })),
    servicesByMonth: team.servicesByMonth,
    app: app
      ? {
          members: app.members,
          activeThisMonth: app.activeThisMonth,
          avisos: app.avisos,
          medianReadWords: app.medianReadMinutes === null ? null : waitWords(app.medianReadMinutes),
        }
      : null,
  };
}

export interface AppYearSummaryDeps {
  readYear?: typeof readYearInput;
  readActivity?: () => Promise<ActivityRow[]>;
  now?: () => Date;
}

export async function readAppYearSummary(session: AppSession, deps: AppYearSummaryDeps = {}): Promise<Response> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  if (!rolloutAllows("yearInReviewTeam", fresh.access)) return jsonNoStore({ error: "not_found" }, 404);
  const { today, year } = cdmxToday(deps.now?.() ?? new Date());
  const [input, rows] = await Promise.allSettled([
    (deps.readYear ?? readYearInput)(year, today),
    // Worship scope for everyone, the super-admin included: this is Alabanza's year (as the web page).
    deps.readActivity ? deps.readActivity() : readMemberActivity({ all: false }),
  ]);
  if (input.status === "rejected") {
    console.error("[app year-summary] year read failed:", input.reason instanceof Error ? input.reason.message : input.reason);
    return appUnavailableResponse();
  }
  const app = rows.status === "fulfilled" ? teamAppFacts(rows.value, today) : null;
  return jsonNoStore(presentAppYearSummary(teamYear(input.value), app), 200);
}
