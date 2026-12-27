import "server-only";

// Oasis Kids' pushes (Frank 2026-12-21: «solo push y aviso»). Until now the Kids planner told nobody anything:
// a published month reached its volunteers only if they opened the app. Now a Kids Sunday write pushes (and so
// keeps a Kids aviso for) the people of its pairs:
//   · a Sunday that becomes published: everyone seated on it, «Te toca en Kids»;
//   · a Sunday already published whose pairs change: who the write ADDS hears «Te toca en Kids», who it
//     REMOVES hears «Ya no te toca en Kids», and who it MOVES to another room «Cambió tu lugar en Kids»; the last
//     two say the room it was, too (ADR-0106);
//   · nothing for a draft, an unpublish, a Sunday already past, or a save that changes no person.
// One push per Sunday write: a batch that publishes a whole month (the MCP tool) can buzz a person once per
// Sunday they hold — usually one. Accepted: the web publishes Sunday by Sunday too.
// Category `kidsAssigned`, on unless stored false. `before` is read by the writer PRE-COMMIT (the rule every
// notice here follows: live state after the commit is already the new state). Never throws.

import { after } from "next/server";
import { serverClient } from "@/sanity/lib/serverClient";
import { PUBLISHED_PERSPECTIVE } from "./kidsScheduleReads";
import { kidsSundayPath } from "./serviceLink";
import { KIDS_SEATS, KIDS_SEAT_LABELS, type KidsSeat } from "./kidsTypes";
import { listWords, ownSeatChange, upperFirst } from "./changeWords";
import { formatServiceDate } from "./emailServiceLabel";

// The sender is loaded only when a push is due, so the Kids writer never pulls Firebase into its module graph.
const cdmxToday = (now: Date = new Date()) => now.toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
/** «domingo 3 ene», as every push names a day (`pushDate` in `serviceMutationSideEffects.ts`). */
function pushDate(iso: string): string {
  const label = formatServiceDate(iso);
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export type KidsSundayState = { published: boolean; seats: Partial<Record<KidsSeat, string>> };
export type KidsPush = { memberIds: string[]; payload: { title: string; body: string; path: string } };

/** Who sits where, by person: member id → seats, from the pairs' members. Pure. */
function seatsByPerson(seats: KidsSundayState["seats"], members: ReadonlyMap<string, readonly string[]>): Map<string, KidsSeat[]> {
  const out = new Map<string, KidsSeat[]>();
  for (const seat of KIDS_SEATS) {
    const pair = seats[seat];
    if (!pair) continue;
    for (const id of members.get(pair) ?? []) out.set(id, [...(out.get(id) ?? []), seat]);
  }
  return out;
}

/** The pushes one Sunday write owes. `members`: pair id → its member ids. Pure. */
export function kidsSundayPushes(input: {
  date: string;
  before: KidsSundayState | null;
  after: KidsSundayState;
  members: ReadonlyMap<string, readonly string[]>;
  today?: string;
}): KidsPush[] {
  if (!input.after.published || input.date < (input.today ?? cdmxToday())) return [];
  const now = seatsByPerson(input.after.seats, input.members);
  const was = input.before?.published ? seatsByPerson(input.before.seats, input.members) : new Map<string, KidsSeat[]>();
  const day = pushDate(input.date);
  const added = new Map<string, string[]>();
  const moved = new Map<string, string[]>();
  const removed = new Map<string, string[]>();
  const labelOf = (seats: readonly KidsSeat[]) => listWords(seats.map((s) => KIDS_SEAT_LABELS[s]));
  const add = (list: Map<string, string[]>, label: string, id: string) => list.set(label, [...(list.get(label) ?? []), id]);
  for (const [id, seats] of now) {
    // Both lists are in `KIDS_SEATS` order, so the same seats read the same.
    const old = was.get(id);
    if (old?.join() === seats.join()) continue;
    if (old) add(moved, upperFirst(ownSeatChange(old.map((s) => KIDS_SEAT_LABELS[s]), seats.map((s) => KIDS_SEAT_LABELS[s]))), id);
    else add(added, labelOf(seats), id);
  }
  for (const [id, seats] of was) if (!now.has(id)) add(removed, labelOf(seats), id);
  const out: KidsPush[] = [...added].map(([label, memberIds]) => ({
    memberIds,
    payload: { title: "Te toca en Kids", body: `Te toca ${label} el ${day}.`, path: kidsSundayPath(input.date) },
  }));
  for (const [words, memberIds] of moved) {
    out.push({ memberIds, payload: { title: "Cambió tu lugar en Kids", body: `${words} el ${day}.`, path: kidsSundayPath(input.date) } });
  }
  for (const [label, memberIds] of removed) {
    out.push({ memberIds, payload: { title: "Ya no te toca en Kids", body: `Ya no te toca ${label} el ${day}.`, path: kidsSundayPath(input.date) } });
  }
  return out;
}

/** The stored Sunday as the writer reads it before its write. */
export const KIDS_SUNDAY_BEFORE_QUERY = `*[_id == $id][0]{ "published": published == true, "seats": {
  "ensenanza": ensenanza._ref, "chiquitos": chiquitos._ref, "medianos": medianos._ref, "grandes": grandes._ref } }`;

/** The read a Sunday's pushes need: each pair's members. */
export const KIDS_PAIR_MEMBERS_QUERY = `*[_type == "kidsPair" && _id in $ids]{ _id, "members": coalesce(members[]._ref, []) }`;

/** Clean a stored read into a state (`null` seats dropped). Pure. */
export function kidsSundayState(row: unknown): KidsSundayState | null {
  if (!row || typeof row !== "object") return null;
  const r = row as { published?: unknown; seats?: Record<string, unknown> };
  const seats: KidsSundayState["seats"] = {};
  for (const seat of KIDS_SEATS) {
    const v = r.seats?.[seat];
    if (typeof v === "string" && v) seats[seat] = v;
  }
  return { published: r.published === true, seats };
}

/** Register the Sunday's pushes after the response. Never throws. */
export function notifyKidsSunday(input: { date: string; before: KidsSundayState | null; after: KidsSundayState }): void {
  if (!input.after.published) return;
  try {
    const snapshot = structuredClone(input);
    after(async () => {
      try {
        const ids = [...new Set([...Object.values(snapshot.before?.seats ?? {}), ...Object.values(snapshot.after.seats)])].filter(Boolean);
        if (!ids.length) return;
        const rows = await serverClient.fetch<{ _id: string; members: string[] }[] | null>(KIDS_PAIR_MEMBERS_QUERY, { ids }, PUBLISHED_PERSPECTIVE);
        const members = new Map((rows ?? []).map((r) => [r._id, Array.isArray(r.members) ? r.members : []]));
        const pushes = kidsSundayPushes({ ...snapshot, members });
        if (!pushes.length) return;
        const { sendPush } = await import("./push");
        await Promise.allSettled(pushes.map((p) => sendPush(p.memberIds, "kidsAssigned", p.payload)));
      } catch (err) {
        console.error(JSON.stringify({ event: "kids_sunday_push_failed" }), err instanceof Error ? err.message : "error");
      }
    });
  } catch {
    // Outside a request (a script): nothing to schedule.
  }
}

// ── A pair's people change ───────────────────────────────────────────────────

/** Upcoming published Sundays that seat a pair, and in which seat. */
export const KIDS_PAIR_SUNDAYS_QUERY = `*[_type == "kidsSchedule" && published == true && date >= $today
  && $pair in [ensenanza._ref, chiquitos._ref, medianos._ref, grandes._ref]] | order(date asc){
  date, "seats": { "ensenanza": ensenanza._ref, "chiquitos": chiquitos._ref, "medianos": medianos._ref, "grandes": grandes._ref } }`;

/**
 * The pushes a swap of a pair's people owes, one per Sunday the pair holds (Fable review 2026-12-23).
 * Who joined hears «Te toca» with the seat; who left hears «Ya no te toca». Pure.
 */
export function kidsPairSwapPushes(input: {
  pairId: string;
  before: readonly string[];
  after: readonly string[];
  sundays: { date: string; seats: Partial<Record<KidsSeat, string | null>> }[];
  today?: string;
}): KidsPush[] {
  const joined = input.after.filter((id) => !input.before.includes(id));
  const left = input.before.filter((id) => !input.after.includes(id));
  if (!joined.length && !left.length) return [];
  const today = input.today ?? cdmxToday();
  const out: KidsPush[] = [];
  for (const sunday of input.sundays) {
    if (sunday.date < today) continue;
    const seats = KIDS_SEATS.filter((s) => sunday.seats[s] === input.pairId);
    if (!seats.length) continue;
    const day = pushDate(sunday.date);
    const label = listWords(seats.map((s) => KIDS_SEAT_LABELS[s]));
    if (joined.length) out.push({ memberIds: joined, payload: { title: "Te toca en Kids", body: `Te toca ${label} el ${day}.`, path: kidsSundayPath(sunday.date) } });
    if (left.length) out.push({ memberIds: left, payload: { title: "Ya no te toca en Kids", body: `Ya no te toca ${label} el ${day}.`, path: kidsSundayPath(sunday.date) } });
  }
  return out;
}

/** Register a pair swap's pushes after the response. Never throws. */
export function notifyKidsPairSwap(input: { pairId: string; before: string[]; after: string[] }): void {
  const joined = input.after.filter((id) => !input.before.includes(id));
  const left = input.before.filter((id) => !input.after.includes(id));
  if (!joined.length && !left.length) return;
  try {
    const snapshot = structuredClone(input);
    after(async () => {
      try {
        const today = cdmxToday();
        const sundays = await serverClient.fetch<{ date: string; seats: Partial<Record<KidsSeat, string | null>> }[] | null>(
          KIDS_PAIR_SUNDAYS_QUERY,
          { pair: snapshot.pairId, today },
          PUBLISHED_PERSPECTIVE,
        );
        const pushes = kidsPairSwapPushes({ ...snapshot, sundays: sundays ?? [], today });
        if (!pushes.length) return;
        const { sendPush } = await import("./push");
        await Promise.allSettled(pushes.map((p) => sendPush(p.memberIds, "kidsAssigned", p.payload)));
      } catch (err) {
        console.error(JSON.stringify({ event: "kids_pair_swap_push_failed" }), err instanceof Error ? err.message : "error");
      }
    });
  } catch {
    // Outside a request (a script): nothing to schedule.
  }
}
