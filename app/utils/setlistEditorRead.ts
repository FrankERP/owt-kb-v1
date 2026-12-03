// The live-setlist editor's read — the body of `GET /api/admin/setlists` after its identity checks,
// moved here VERBATIM so the native app's door (`GET /api/app/v1/admin/setlists/[roleId]`, A-W5,
// spec `2026-12-03-native-setlist-edit-design.md` D5) answers from the very same read and the very
// same editability gate (`canEditSetlistResponse` over this body). A route cannot export helpers
// (ADR-0043), so the shared body lives here.
//
// Two steps, in the web route's order (its tests pin the order of the fetches):
//   1. `readSpecialRoleForEditor`: for a special service, the role document IS the setlist target,
//      so resolving it both validates the request identity (type + date) and carries the content.
//   2. `readSetlistEditor`: recent history (8 weeks), the canonical target(s) and the raw drafts,
//      assembled by `buildSetlistRead` — plus, for a special, its `format` and `leadRoster`.
// Both throw on a failed read; the caller answers it.

import "server-only";

import { operationalClient, rawIntegrityClient } from "@/sanity/lib/operationalClient";
import { isValidServiceDate } from "@/app/utils/serviceReadModel";
import { pickUnique } from "@/app/utils/serviceReadSelect";
import {
  editorRecentSetlistsQuery,
  editorSpecialRoleQuery,
  editorWeekendSetlistQuery,
  rawRoleDraftForBaseQuery,
  rawSetlistDraftsForWeekQuery,
} from "@/app/utils/serviceReadQueries";
import { buildSetlistRead, type CanonicalSetlistRecord, type SetlistRead } from "@/app/utils/setlistReadContract";
import { leadRosterOf } from "@/app/utils/songLeads";
import { recentSongUses, weeksAgoIso } from "@/app/utils/setlistRecentSongs";

export type SetlistEditorKind = "sunday" | "saturday" | "special";

/** The special role as the editor query projects it (`editorSpecialRoleQuery`). */
export interface EditorSetlistDoc {
  _id?: string;
  _rev?: string;
  _type?: string;
  date?: string;
  hasSongs?: boolean;
  songs?: unknown;
  format?: string;
  leadRoster?: unknown;
}

/** The web GET's answer body: the canonical read, plus a special's `format` and `leadRoster`. */
export type SetlistEditorBody = SetlistRead & { format?: string | null; leadRoster?: { id: string; name: string }[] };

function draftIdsOf(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  const out: string[] = [];
  for (const row of rows) {
    const id = (row as { _id?: unknown } | null)?._id;
    if (typeof id === "string" && id) out.push(id);
  }
  return out;
}

/** Editor-projected songs; an absent stored field is an empty list, not malformed content. */
function songsOf(doc: EditorSetlistDoc): unknown {
  if (doc.hasSongs === false) return [];
  return doc.songs ?? [];
}

export type SpecialRoleForEditor =
  | { ok: true; role: EditorSetlistDoc }
  | { ok: false; code: "special_role_unresolved" | "special_role_date_mismatch" };

/**
 * The special role, resolved exactly as the web GET resolves it: one canonical `special_role` with
 * that id, whose `date` is `serviceDate`. Throws on a failed read.
 */
export async function readSpecialRoleForEditor(roleId: string, serviceDate: string): Promise<SpecialRoleForEditor> {
  const roleQ = editorSpecialRoleQuery(roleId);
  const rows = await operationalClient.fetch<EditorSetlistDoc[]>(roleQ.query, roleQ.params);
  const specialRole = pickUnique(rows);
  if (!specialRole || specialRole._type !== "special_role") return { ok: false, code: "special_role_unresolved" };
  if (!isValidServiceDate(specialRole.date) || specialRole.date !== serviceDate) {
    return { ok: false, code: "special_role_date_mismatch" };
  }
  return { ok: true, role: specialRole };
}

/**
 * The editor's read of one service's live setlist. `specialRole` is `readSpecialRoleForEditor`'s
 * role for a special, and null for a weekend. Throws on a failed read.
 */
export async function readSetlistEditor(input: {
  type: SetlistEditorKind;
  week: string;
  specialRole: EditorSetlistDoc | null;
}): Promise<SetlistEditorBody> {
  const { type, week: serviceDate, specialRole } = input;

  // ── Repeat-song history (past 8 weeks, all three service kinds) ───────────
  const recentQ = editorRecentSetlistsQuery(weeksAgoIso(8));
  const setlistType = type === "sunday" ? "featuredSongs" : "saturdarSongs";

  let recentRaw: Record<string, { week?: string; songs?: unknown }[]>;
  let records: CanonicalSetlistRecord[];
  let draftIds: string[];

  if (type === "special" && specialRole) {
    const draftQ = rawRoleDraftForBaseQuery(specialRole._id ?? "");
    const [recent, drafts] = await Promise.all([
      operationalClient.fetch<Record<string, { week?: string; songs?: unknown }[]>>(recentQ.query, recentQ.params),
      rawIntegrityClient.fetch<unknown[]>(draftQ.query, draftQ.params),
    ]);
    recentRaw = recent;
    draftIds = draftIdsOf(drafts);
    // A special role with no stored `songs` field is zero setlist targets.
    records =
      specialRole.hasSongs === false
        ? []
        : [{ id: specialRole._id ?? "", rev: specialRole._rev ?? "", songs: songsOf(specialRole) }];
  } else {
    const setlistQ = editorWeekendSetlistQuery(setlistType, serviceDate);
    const draftQ = rawSetlistDraftsForWeekQuery(setlistType, serviceDate);
    const [recent, canonical, drafts] = await Promise.all([
      operationalClient.fetch<Record<string, { week?: string; songs?: unknown }[]>>(recentQ.query, recentQ.params),
      operationalClient.fetch<EditorSetlistDoc[]>(setlistQ.query, setlistQ.params),
      rawIntegrityClient.fetch<unknown[]>(draftQ.query, draftQ.params),
    ]);
    recentRaw = recent;
    draftIds = draftIdsOf(drafts);
    records = (canonical ?? []).map((doc) => ({
      id: doc._id ?? "",
      rev: doc._rev ?? "",
      songs: songsOf(doc),
    }));
  }

  // Map songId → most recent past use, excluding this service's own date so a
  // setlist never warns about itself.
  const recentSongs = recentSongUses(recentRaw, serviceDate);

  const read = buildSetlistRead(records, draftIds, recentSongs);
  // A special also tells the editor whether it is a worship night and who is
  // in its Lead — the only people a song may name as leader (spec §6).
  return type === "special" && specialRole
    ? { ...read, format: specialRole.format ?? null, leadRoster: leadRosterOf(specialRole.leadRoster) }
    : read;
}
