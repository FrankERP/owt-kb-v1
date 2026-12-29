// Inicio's big card on a weekend with two services (Frank, 2026-12-29: «verlos los dos al mismo
// tiempo se me hace muy apretado»): ONE service at a time, the Saturday and its Sunday taking
// turns behind two tabs. Which two share the card, which one it opens on, what is left for
// «Después», and when the other day counts as seen («Quién ya lo vio»).
//
// The same rule and the same tests as the iPhone app (`HomeHead` in `API/Services.swift`).
// NEUTRAL module, no React: the page (a Server Component) calls it (ADR-0028).

export type HeadKind = "saturday" | "sunday" | "special";

export type HeadService = {
  id: string;
  kind: HeadKind;
  /** `YYYY-MM-DD`. */
  date: string;
  time?: string | null;
  /** The person is seated in it. */
  mine: boolean;
};

/** What the person chose today: kept for the day only, never from one day to the next. */
export type HomePick = { today: string; id: string };

export type HomeHead<T extends HeadService> = {
  /** The Saturday and its Sunday, in that order; empty when there is nothing to choose. */
  days: T[];
  /** The one the card opens on. */
  opens: T | null;
};

/** Seconds the person stays on the day they changed to before it counts as seen. */
export const HOME_HEAD_STAY = 4;

const dayNumber = (date: string) => {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/**
 * `services` from the next one on, in order.
 *
 * The two share the card only when the Saturday is the next service of all. A special before
 * them is the next one, big and alone, and the weekend waits in «Después». A second service on
 * one of the two days stays in «Después» too: the card never holds more than two.
 */
export function homeHead<T extends HeadService>(services: T[]): HomeHead<T> {
  const next = services[0];
  if (!next) return { days: [], opens: null };
  const sunday = next.kind === "saturday"
    ? services.find((s) => s.kind === "sunday" && dayNumber(s.date) - dayNumber(next.date) === 1)
    : undefined;
  if (!sunday) return { days: [], opens: next };
  // The one that is the person's, so the card is the service the greeting speaks of. Both, or
  // neither: the nearest.
  return { days: [next, sunday], opens: !next.mine && sunday.mine ? sunday : next };
}

/** The service on the card: what the person chose today, while it is still one of the two. */
export function headShown<T extends HeadService>(head: HomeHead<T>, pick: HomePick | null | undefined, today: string): T | null {
  if (pick && pick.today === today) {
    const chosen = head.days.find((d) => d.id === pick.id);
    if (chosen) return chosen;
  }
  return head.opens;
}

/** Whether the card holds this service, showing or one touch away. */
export function headHolds<T extends HeadService>(head: HomeHead<T>, id: string | null | undefined): boolean {
  if (!id) return false;
  return head.days.length === 0 ? head.opens?.id === id : head.days.some((d) => d.id === id);
}

/** «Después»: everything the card does not hold. The other day is one touch away, so it is not said twice. */
export function headAfter<T extends HeadService>(head: HomeHead<T>, services: T[]): T[] {
  return services.filter((s) => !headHolds(head, s.id));
}

/** Seconds before the card showing this service counts as «abrió el servicio»: at once for the one
 *  it opened on by itself, `HOME_HEAD_STAY` for the other (changing day to look is not having seen it). */
export function headSeenAfter<T extends HeadService>(head: HomeHead<T>, id: string): number {
  return id === head.opens?.id ? 0 : HOME_HEAD_STAY;
}

const DOW = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** A tab's words: «SÁB 2». */
export function headTabLabel(day: Pick<HeadService, "date">): string {
  const [y, m, d] = day.date.slice(0, 10).split("-").map(Number);
  return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}`.toUpperCase();
}

/** What a screen reader says of one of the two days: «Sábado 2 de enero, 18:00, te toca». */
export function headSpoken(day: Pick<HeadService, "date" | "time" | "mine">): string {
  const long = new Date(`${day.date.slice(0, 10)}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
  return [long.charAt(0).toUpperCase() + long.slice(1), day.time || null, day.mine ? "te toca" : null].filter(Boolean).join(", ");
}
