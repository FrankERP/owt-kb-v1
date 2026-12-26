// Who a Kids write tells, said before the click (Fable review 2026-12-23, point 5). It mirrors
// `kidsSundayPushes` (`app/utils/kidsSundayPush.ts`): publishing a Sunday tells everyone on it; changing a
// published one tells who enters, who leaves and who changes seat; a draft, an unpublish and a Sunday
// already past tell nobody. Push and aviso, never email. Pure; words only.

import { KIDS_SEATS, type KidsSeat } from "@/app/utils/kidsTypes";

type Seats = Partial<Record<KidsSeat, string>>;
type MembersOf = (pairId: string) => readonly string[];

/** Member id → their seats, in the seats' own order. */
function peopleOf(seats: Seats, membersOf: MembersOf): Map<string, string> {
  const out = new Map<string, string>();
  for (const seat of KIDS_SEATS) {
    const pair = seats[seat];
    if (!pair) continue;
    for (const id of membersOf(pair)) out.set(id, out.has(id) ? `${out.get(id)}|${seat}` : seat);
  }
  return out;
}

const joined = (names: readonly string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names.join("");

/** How many people publishing one Sunday tells: whoever is assigned, and nobody once the day has gone. */
export function kidsPublishTold(input: { date: string; seats: Seats; membersOf: MembersOf; today: string }): number {
  return input.date < input.today ? 0 : peopleOf(input.seats, input.membersOf).size;
}

/** «Publicar» one Sunday. */
export function kidsPublishNotice(input: { date: string; seats: Seats; membersOf: MembersOf; today: string }): string {
  if (input.date < input.today) return "Ese domingo ya pasó: no se avisa a nadie.";
  const n = peopleOf(input.seats, input.membersOf).size;
  if (n === 0) return "No hay nadie asignado: no se avisa a nadie.";
  return n === 1
    ? "Se le avisa a la persona asignada que le toca, si tiene prendidos los avisos de Kids."
    : `Se les avisa a las ${n} personas asignadas que les toca, a quien tenga prendidos los avisos de Kids.`;
}

/**
 * Saving a published Sunday whose pairs changed: «entran Anel y Beto; sale Caro». `null` when nobody on it is
 * told (the day passed, or no person changed).
 */
export function kidsSaveNotice(input: {
  date: string;
  before: Seats;
  after: Seats;
  membersOf: MembersOf;
  nameOf: (memberId: string) => string;
  today: string;
}): string | null {
  if (input.date < input.today) return null;
  const before = peopleOf(input.before, input.membersOf);
  const after = peopleOf(input.after, input.membersOf);
  const enters = [...after.keys()].filter((id) => !before.has(id));
  const leaves = [...before.keys()].filter((id) => !after.has(id));
  const changes = [...after.keys()].filter((id) => before.has(id) && before.get(id) !== after.get(id));
  const clause = (ids: string[], one: string, many: string) =>
    ids.length ? `${ids.length === 1 ? one : many} ${joined(ids.map(input.nameOf))}` : null;
  const parts = [
    clause(enters, "entra", "entran"),
    clause(leaves, "sale", "salen"),
    clause(changes, "cambia de lugar", "cambian de lugar"),
  ].filter((p): p is string => p !== null);
  return parts.length ? parts.join("; ") : null;
}
