// «Tu próxima fecha» on Inicio («Los momentos» B). Inicio reads this weekend only, so a member who serves
// later was told «Esta vez no te toca servir» and nothing else. This is `/me`'s own answer to «what is
// next» (the same published filter, five seats, `seatLabel` and `serviceStartTime`) over the few rows it
// needs, inside Inicio's one read.
//
// NEUTRAL module — no "use client" — because `app/(client)/page.tsx` is a Server Component and CALLS it
// (ADR-0028).

import { serviceStartTime } from "./calendarFeed";
import { seatLabel, type SeatAssignment, type SeatDoc } from "./myWeek";
import { serviceDayKey } from "./serviceReadSelect";
import { compareServiceTime } from "./serviceTime";

/**
 * The viewer's next published services, from today on. A handful, not one: the ones that share a day
 * are settled by the clock below, and a weekend's clock is not in the document. Params: `$today`, `$me`.
 */
export const HOME_NEXT_SEATS_GROQ = `*[_type in ["sunday_role", "saturday_role", "special_role"] && coalesce(week, date) >= $today && published != false && (
    $me in Lead[]._ref || $me in BGVs[]._ref || $me in Chorus[]._ref || $me in instruments[].person._ref || $me in foh_team[].person._ref
  )] | order(coalesce(week, date) asc)[0...6]{
    _type, "date": coalesce(week, date), time, service_name,
    "isLead": $me in Lead[]._ref, "isBGV": $me in BGVs[]._ref, "isChorus": $me in Chorus[]._ref,
    "myInstrument": instruments[person._ref == $me][0].instrument, "myFohRole": foh_team[person._ref == $me][0].role
  }`;

export type HomeNextSeatRow = SeatDoc & { _type: string; date?: string | null; time?: string | null; service_name?: string | null };

/** The earliest of them, or null: by date, then by the clock (a special with no time goes last). */
export function homeNextSeat(rows: HomeNextSeatRow[] | null | undefined): SeatAssignment | null {
  const seats = (rows ?? []).flatMap((row): SeatAssignment[] => {
    const dateKey = serviceDayKey(row.date);
    if (!dateKey) return [];
    const special = row._type === "special_role";
    const day = special ? row.service_name?.trim() || "Servicio Especial" : row._type === "saturday_role" ? "Sábado" : "Domingo";
    return [{ dateKey, day, seat: seatLabel(row), time: serviceStartTime(special ? "special" : "weekend", day, row.time) }];
  });
  return seats.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || compareServiceTime(a.time, b.time))[0] ?? null;
}

/** «Tu próxima fecha: domingo 10 de enero · Bajo · 11:00»; a special service adds its own name. */
export function homeNextSeatWords(next: SeatAssignment): string {
  // Local noon, never a bare `new Date(iso)` — the UTC day-flip invariant.
  const day = new Date(next.dateKey + "T12:00:00").toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
  const special = next.day !== "Domingo" && next.day !== "Sábado";
  return [`Tu próxima fecha: ${day.replace(",", "")}`, ...(special ? [next.day] : []), next.seat, next.time].filter(Boolean).join(" · ");
}
