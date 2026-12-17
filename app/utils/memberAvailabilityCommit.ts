// The member's OWN days (`unavailableDates` + `unavailabilityNotes` on their `teamMembers` doc): the one
// writer, shared by the web's `PATCH /api/me/availability` and the native app's
// `POST /api/app/v1/me/availability` (`myAvailabilityDoor.ts`). Spec:
// `docs/superpowers/specs/2026-12-08-native-my-availability-design.md` D1.
//
// Moved out of the web route VERBATIM: the route keeps its order, statuses and bodies, and its lost-update
// tests (`meAvailabilityConflict.test.ts`) run unchanged against it. The two arrays are replaced WHOLE by
// every writer (this one, the Kids manager's `setKidsAvailability`, and publish-ready's rev-asserted
// rewrite), so every commit here runs under `ifRevisionId`, and only a genuine Content Lake 409 is a race.
//
// What stays in each ROUTE: the guard, the `after(memberTick(...))` trigger (it needs the request scope;
// ADR-0079), and the answer's shape. This module computes no delta on its own; `availabilityDelta` is the
// route's lines, named.

import "server-only";

import { serverClient } from "@/sanity/lib/serverClient";
import { priv } from "@/app/utils/memberPrivateGroq";
import { commitMemberGuarded } from "@/app/utils/memberPrivateWrite";

/**
 * The member's stored arrays, coalesced to `[]`, with the DATA revision they were read at: through
 * priv() (ADR-0095), so the revision is the hidden profile's once the person moved.
 */
export const OWN_AVAILABILITY_QUERY = `*[_type == "teamMembers" && _id == $id][0] {
    "_rev": ${priv("_rev")},
    "unavailableDates": coalesce(${priv("unavailableDates")}, []),
    "unavailabilityNotes": coalesce(${priv("unavailabilityNotes")}, [])
  }`;

export interface OwnAvailability {
  _rev?: string;
  unavailableDates: string[];
  unavailabilityNotes: { date: string; note: string }[];
}

/** What the commit returns: the patched document's fields (absent when Sanity omits them). */
export interface CommittedAvailability {
  _rev?: string;
  unavailableDates?: string[];
  unavailabilityNotes?: { date: string; note: string }[];
}

export interface AvailabilityNote {
  _key: string;
  date: string;
  note: string;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function readOwnAvailability(id: string): Promise<OwnAvailability | null> {
  return serverClient.fetch<OwnAvailability | null>(OWN_AVAILABILITY_QUERY, { id });
}

/**
 * The web's validation, unchanged and pure: dates kept only if `YYYY-MM-DD` (in the input's order, NOT
 * deduplicated, so the web's written arrays stay byte for byte); a note kept only for a kept date, with a
 * non-empty trimmed string, the first per date, `_key = date` (Sanity needs a key per array item, and the
 * date is unique per note).
 *
 * One hardening (spec D1): a `null` or non-object note entry is skipped instead of throwing. `ISO_RE.test`
 * coerces a non-string, as the route always did (A11); the app door filters non-strings itself first.
 */
export function normalizeOwnAvailability(
  dates: string[],
  notes: ReadonlyArray<{ date: string; note: string } | null | undefined> | null | undefined,
): { dates: string[]; notes: AvailabilityNote[] } {
  const valid = dates.filter((d) => ISO_RE.test(d));
  const validSet = new Set(valid);
  const seenDates = new Set<string>();
  const validNotes = (notes ?? [])
    .filter((n): n is { date: string; note: string } =>
      !!n && typeof n === "object" && ISO_RE.test(n.date) && validSet.has(n.date) && typeof n.note === "string" && !!n.note.trim(),
    )
    .filter((n) => (seenDates.has(n.date) ? false : (seenDates.add(n.date), true)))
    .map((n) => ({ _key: n.date, date: n.date, note: n.note.trim() }));
  return { dates: valid, notes: validNotes };
}

export type OwnAvailabilityCommit =
  | { ok: true; state: CommittedAvailability }
  | { ok: false; conflict: OwnAvailability | null };

/**
 * The `ifRevisionId` commit of both arrays. A Content Lake 409 re-reads and returns that state as
 * `conflict` (its `_rev` and the RAW stored arrays; `null` when the member is gone). ONLY a genuine 409 is
 * a lost race: a missing write token, a network fault or a schema complaint propagates as itself, so a
 * caller never reports those as «someone else changed it».
 */
export async function commitOwnAvailability(input: {
  memberId: string;
  rev: string;
  dates: string[];
  notes: AvailabilityNote[];
}): Promise<OwnAvailabilityCommit> {
  // On whichever document holds the data, pinned to the data revision (ADR-0095). Only a genuine 409
  // (or the member gone) comes back as not ok; anything else throws from the helper as itself.
  const res = await commitMemberGuarded(input.memberId, input.rev, {
    set: { unavailableDates: input.dates, unavailabilityNotes: input.notes },
  });
  if (res.ok) return { ok: true, state: res.doc as CommittedAvailability };
  return { ok: false, conflict: await readOwnAvailability(input.memberId) };
}

/**
 * The trigger's delta (ADR-0079): `before` is the RAW stored `unavailableDates` of the read whose revision
 * the successful commit ran under; `written` the dates written. Exactly the web route's lines.
 */
export function availabilityDelta(before: readonly string[], written: readonly string[]): { added: string[]; removed: string[] } {
  const beforeSet = new Set(before);
  const writtenSet = new Set(written);
  return {
    added: written.filter((d) => !beforeSet.has(d)),
    removed: [...beforeSet].filter((d) => !writtenSet.has(d)),
  };
}
