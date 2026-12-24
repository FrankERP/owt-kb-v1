import { joinNames } from "./homeGreeting";

// The long Spanish day of a song's history row — «11 de octubre de 2026» —
// spelled ONCE for the song page and the song sheet (ADR-0070's Biblioteca
// pass), so the two surfaces can never disagree on locale or form. Neutral.
const HISTORY_DATE = new Intl.DateTimeFormat("es-ES", { year: "numeric", month: "long", day: "numeric" });

/** `week` is a Sanity `date` (YYYY-MM-DD), pinned to local noon so the day never flips in UTC. */
export function formatHistoryDate(week: string): string {
  return HISTORY_DATE.format(new Date(week.slice(0, 10) + "T12:00:00"));
}

/** Who led a past service, as each row says it. */
export const ledVerb = (count: number): string => (count === 1 ? "Dirigió" : "Dirigieron");

/** «Dirigió Gaby», «Dirigieron Gaby y Hugo», or null when nobody is recorded (the row then says only its date). */
export function ledByLine(leaders: ReadonlyArray<string | null | undefined> | null | undefined): string | null {
  const names = [...new Set((leaders ?? []).map((n) => n?.trim()).filter((n): n is string => !!n))];
  return names.length ? `${ledVerb(names.length)} ${joinNames(names)}` : null;
}
