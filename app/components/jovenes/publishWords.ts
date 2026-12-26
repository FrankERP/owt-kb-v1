// What saving and publishing a Jóvenes meeting says it did, and to whom (Fable review 2026-12-23:
// «Reunión creada» on a draft read as done, and the team never saw the meeting).
//
// The sentences about notices follow what the server really sends (`ministryEventNotices.ts`,
// `ministryLessonNotices.ts`): a meeting for all of Jóvenes tells whoever holds something on it, a
// class tells its responsable, a group's meeting tells nobody, and a day already past tells nobody.
// If one of those changes, its words change here.
//
// Neutral module: no React.

import type { MinistryEventView } from "@/app/utils/ministryEventReads";

const TZ = "America/Mexico_City";
export const todayInMexico = (): string => new Date().toLocaleDateString("sv", { timeZone: TZ });

/** The toast after a save. `on`: « para el sábado 5 de diciembre» when it landed on another month. */
export function savedWords(
  noun: "Reunión" | "Clase",
  { published, before, on = "" }: { published: boolean; before: { published: boolean } | null; on?: string },
): string {
  if (!published) {
    return before?.published
      ? `${noun} guardada como borrador${on}: ya no la ven los pastores`
      : `Guardada como borrador${on}: todavía no la ve nadie`;
  }
  if (!before) return `${noun} creada y publicada${on}`;
  return `${noun} ${before.published ? "guardada" : "publicada"}${on}`;
}

export const DRAFT_HINT = "Borrador: todavía no la ve nadie";

type Told = Pick<MinistryEventView, "audience" | "lesson" | "date" | "seats" | "program">;

/** The people publishing this meeting tells, by member id; never the person who publishes it. */
export function publishTells(e: Told, today: string): ReadonlySet<string> {
  if (e.date < today) return new Set();
  if (e.audience?.kind !== "ministry" && !e.lesson) return new Set();
  const people = [
    ...e.seats,
    // A class only tells its seats; a meeting also tells the people of its program.
    ...(e.lesson ? [] : e.program.flatMap((l) => [l, l.second, ...(l.others ?? [])])),
  ];
  return new Set(people.flatMap((p) => (p?.memberId && !p.mine ? [p.memberId] : [])));
}

/** Does publishing this meeting send a notice to anyone but the person who publishes it? */
export function publishNotifies(e: Told, today: string): boolean {
  return publishTells(e, today).size > 0;
}

/** Who is told, once it is published. Each one's own switches still apply, and it says so. */
export function publishedNotice(e: Told, today: string): string {
  const n = publishTells(e, today).size;
  if (n === 0) return "No se manda ningún aviso.";
  return `${n === 1 ? "Se le avisa a la persona asignada" : `Se les avisa a las ${n} personas asignadas`}, según los avisos que tenga prendidos cada quien.`;
}

/** What the confirmation says before publishing. */
export function publishAsk(e: Told, today: string): string {
  const groups = e.audience?.kind === "groups" ? e.audience.groups.length : 0;
  const seen = `La van a ver ${groups > 1 ? "los pastores de sus grupos" : groups === 1 ? "los pastores del grupo" : "todos los pastores de Jóvenes"}`;
  if (!publishNotifies(e, today)) return `${seen}. No se manda ningún aviso.`;
  return e.lesson
    ? `${seen}, y se le avisa a su responsable.`
    : `${seen}, y se le avisa a cada quien que tenga algo asignado.`;
}
