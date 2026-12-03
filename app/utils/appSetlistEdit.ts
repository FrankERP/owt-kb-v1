// The native app's «Editar setlist» (A-W5, spec `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md`):
// the door-side rules around `/admin`'s own live-setlist writer (`saveSetlist`). Pure: the door
// module (`appSetlistEditDoor.ts`) reads and writes, and calls these.
//
// D5 — the read. The phone gets the web editor's read, gated by the web editor's own
//   `canEditSetlistResponse`: a target the web would refuse to edit is answered `editable: false`
//   with its issue and NO rows and NO observation, so the phone cannot save over it.
// D6 — the body. The web editor's rows, plus the `date` the phone read (a moved weekend would
//   otherwise CREATE a setlist at a week the admin never saw). A key over 24 characters is refused
//   (the writer would store it blank); leaders only on a worship night, only people in its Lead.
// D7 — the answer. `{ ok, created }`, or `{ refused, code, detail?, position? }` with the writer's
//   status. The phone words every screen from the code (D10): no writer text, no `issues`, no
//   `details` beyond `detail` ever reach it. A throw is `outcome_unknown`: the commit may have landed.

import { z } from "zod";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { canEditSetlistResponse, type SetlistReadIssue } from "@/app/utils/setlistReadContract";
import { SETLIST_SONGS_MAX } from "@/app/utils/setlistWriteRequest";
import { SONG_LEADS_MAX } from "@/app/utils/songLeads";
import { SERVICE_ERROR_CODES, type ServiceErrorCode } from "@/app/utils/serviceMutation";
import type { SetlistEditorBody, SetlistEditorKind } from "@/app/utils/setlistEditorRead";

/** The writer stores a longer key blank (`parseSongRows`); the door refuses it instead (D6). */
export const SETLIST_PLAY_KEY_MAX = 24;
/** The writer's medley tag limit (`parseSongRows`). */
export const SETLIST_MEDLEY_TAG_MAX = 64;

// ── The save body (D6) ──────────────────────────────────────────────────────

const canonicalId = z.string().refine(isCanonicalDocumentId);

const OBSERVED = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }),
  z.strictObject({ state: z.literal("single"), id: z.string().min(1).max(200), rev: z.string().min(1).max(200) }),
]);

const ROW = z.strictObject({
  songId: canonicalId,
  // Any length here: a longer one is answered `key_too_long` with its row, not `invalid_request`.
  play_key: z.string().max(400),
  medley_tag: z.string().min(1).max(SETLIST_MEDLEY_TAG_MAX).nullable().optional(),
  leadIds: z
    .array(canonicalId)
    .max(SONG_LEADS_MAX)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
});

export const APP_SETLIST_SAVE_BODY = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  observed: OBSERVED,
  songs: z.array(ROW).max(SETLIST_SONGS_MAX),
});

export type AppSetlistSaveBody = z.infer<typeof APP_SETLIST_SAVE_BODY>;

/** The writer's own normalization of a key (`normalizeShortText` in `setlistWriteRequest.ts`). */
export function normalizePlayKey(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

/** The first row (1-based) whose key is over 24 characters as sent, or null. JavaScript counts UTF-16. */
export function keyTooLongPosition(body: AppSetlistSaveBody): number | null {
  const index = body.songs.findIndex((row) => row.play_key.length > SETLIST_PLAY_KEY_MAX);
  return index < 0 ? null : index + 1;
}

/** The web editor's body for `saveSetlist`: the identity from the ROLE, never from the phone (D4). */
export function setlistWriterBody(
  kind: SetlistEditorKind,
  week: string,
  roleId: string,
  body: AppSetlistSaveBody,
): Record<string, unknown> {
  return {
    week,
    type: kind,
    ...(kind === "special" ? { roleId } : {}),
    observed: body.observed,
    songs: body.songs.map((row) => ({
      songId: row.songId,
      play_key: row.play_key,
      medley_tag: row.medley_tag ?? null,
      leadIds: row.leadIds ?? [],
    })),
  };
}

// ── The answers (D7, D10) ───────────────────────────────────────────────────

/** The codes only the door answers. */
export const APP_SETLIST_DOOR_CODES = [
  "date_changed",
  "invalid_content",
  "unknown_song",
  "key_too_long",
  "leads_not_allowed",
  "lead_changed",
  "outcome_unknown",
  "unavailable",
] as const;

export type AppSetlistDoorCode = (typeof APP_SETLIST_DOOR_CODES)[number];
export type AppSetlistCode = ServiceErrorCode | AppSetlistDoorCode;

/** Every code a save can answer: the writer's union plus the door's own (the contract fixture pins it). */
export const APP_SETLIST_CODES: readonly AppSetlistCode[] = [...SERVICE_ERROR_CODES, ...APP_SETLIST_DOOR_CODES];

export interface AppSetlistAnswer {
  status: number;
  body: Record<string, unknown>;
}

export function setlistRefusal(
  status: number,
  code: AppSetlistCode,
  extra: { detail?: string; position?: number } = {},
): AppSetlistAnswer {
  return {
    status,
    body: {
      refused: true,
      code,
      ...(extra.detail !== undefined ? { detail: extra.detail } : {}),
      ...(extra.position !== undefined ? { position: extra.position } : {}),
    },
  };
}

const LEAD_ISSUE = /^songs\[(\d+)\]\.leadIds$/;

/**
 * The writer's outcome as the door answers it. A 400 naming a row's `leadIds` is a Lead that changed
 * between the door's check and the writer's own load (D6 step 6): `lead_changed`, so the phone reloads.
 */
export function appSetlistAnswer(outcome: { ok: boolean; status: number; body: unknown }): AppSetlistAnswer {
  const body = (outcome.body ?? {}) as Record<string, unknown>;
  if (outcome.ok) return { status: 200, body: { ok: true, created: body.created === true } };
  const code = typeof body.error === "string" && (SERVICE_ERROR_CODES as readonly string[]).includes(body.error)
    ? (body.error as ServiceErrorCode)
    : null;
  const details = (body.details ?? {}) as Record<string, unknown>;
  if (code === "invalid_request" && Array.isArray(details.issues)) {
    const lead = details.issues.map((i) => (typeof i === "string" ? LEAD_ISSUE.exec(i) : null)).find(Boolean);
    if (lead) return setlistRefusal(409, "lead_changed", { position: Number(lead[1]) + 1 });
  }
  // A code outside the union (never expected) is answered as what it most safely is: not written,
  // reload. 409 keeps the phone off the «maybe» path, which only a throw or a lost answer takes.
  if (!code) return setlistRefusal(409, "integrity_conflict");
  const detail = typeof details.detail === "string" ? details.detail : undefined;
  return setlistRefusal(outcome.status, code, detail !== undefined ? { detail } : {});
}

// ── The read (D5) ───────────────────────────────────────────────────────────

export interface AppSetlistLead {
  id: string;
  name: string | null;
  inLead: boolean;
}

export interface AppSetlistSong {
  songId: string;
  title: string;
  author: string | null;
  originalKey: string | null;
  playKey: string;
  medleyTag: string | null;
  leads: AppSetlistLead[];
}

export interface AppSetlistEditor {
  role: {
    id: string;
    kind: SetlistEditorKind;
    date: string;
    title: string;
    published: boolean;
    worshipNight: boolean;
  };
  editable: boolean;
  issue: SetlistReadIssue | null;
  observed?: { state: "none" } | { state: "single"; id: string; rev: string };
  songs: AppSetlistSong[];
  leadRoster: { id: string; name: string }[];
  recentSongs: Record<string, string>;
  previousKeys: Record<string, string[]>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v : null);

/** Distinct stored leader ids of one projected row (`"leadIds": leads[]._ref`, null when absent). */
export function projectedLeadIds(row: unknown): string[] {
  if (!isObj(row) || !Array.isArray(row.leadIds)) return [];
  const out: string[] = [];
  for (const id of row.leadIds) if (typeof id === "string" && id && !out.includes(id)) out.push(id);
  return out;
}

/** The song ids of an editable read's rows, in order, deduplicated (for «Tonos anteriores»). */
export function editorSongIds(read: SetlistEditorBody): string[] {
  const out: string[] = [];
  for (const row of read.songs) {
    const id = isObj(row) ? text(row.songRef) : null;
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The leader ids a worship night's rows name that are NOT in its Lead roster: their names need a read. */
export function leadersOutsideRoster(read: SetlistEditorBody): string[] {
  const roster = new Set((read.leadRoster ?? []).map((m) => m.id));
  const out: string[] = [];
  for (const row of read.songs) for (const id of projectedLeadIds(row)) if (!roster.has(id) && !out.includes(id)) out.push(id);
  return out;
}

/**
 * The phone's answer. `read` is EXACTLY the web GET's body (`readSetlistEditor`), and editability is
 * the web's gate over it. `names` names leaders outside the roster (`loadMemberNamesByIds`).
 */
export function buildAppSetlistEditor(input: {
  role: AppSetlistEditor["role"];
  read: SetlistEditorBody;
  names: ReadonlyMap<string, string>;
  previousKeys: ReadonlyMap<string, string[]>;
}): AppSetlistEditor {
  const { role, read, names, previousKeys } = input;
  const decision = canEditSetlistResponse(read);
  const leadRoster = role.worshipNight ? (read.leadRoster ?? []) : [];
  const recentSongs = isObj(read.recentSongs) ? (read.recentSongs as Record<string, string>) : {};
  if (!decision.editable) {
    return { role, editable: false, issue: decision.issue, songs: [], leadRoster, recentSongs, previousKeys: {} };
  }
  // The gate passed only a `none` or `single` target, both of which carry their observation.
  const editableRead = decision.read;
  const observed = "observed" in editableRead ? editableRead.observed : undefined;
  if (!observed) return { role, editable: false, issue: "malformed", songs: [], leadRoster, recentSongs, previousKeys: {} };
  const rosterNames = new Map(leadRoster.map((m) => [m.id, m.name]));
  const songs: AppSetlistSong[] = [];
  for (const row of read.songs) {
    // Editable means every row resolved (the gate's own definition): a row without its song is skipped
    // only defensively, never expected.
    if (!isObj(row) || !isObj(row.song)) continue;
    const songId = text(row.songRef);
    if (!songId) continue;
    songs.push({
      songId,
      title: text(row.song.title) ?? "Canción sin título",
      author: text(row.song.author),
      originalKey: text(row.song.key),
      playKey: typeof row.play_key === "string" ? row.play_key : "",
      medleyTag: text(row.medley_tag),
      leads: role.worshipNight
        ? projectedLeadIds(row).map((id) => {
            const inLead = rosterNames.has(id);
            return { id, name: (inLead ? rosterNames.get(id) : names.get(id)) ?? null, inLead };
          })
        : [],
    });
  }
  const keys: Record<string, string[]> = {};
  for (const song of songs) {
    const previous = previousKeys.get(song.songId);
    if (previous) keys[song.songId] = previous;
  }
  return {
    role,
    editable: true,
    issue: null,
    observed,
    songs,
    leadRoster,
    recentSongs,
    previousKeys: keys,
  };
}
