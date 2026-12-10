// The iPhone's «Canciones» (N-S1, spec docs/superpowers/specs/2026-12-10-native-songs-design.md): the
// PURE half of the song doors under `/api/app/v1/admin/songs` — wire schemas, the create id, the
// editor and catalog bodies, the structural «nothing would change» comparison and the answers. The
// door module (`appSongEditDoor.ts`) does the reads and calls the writer (`songSaveCommit.ts`).
//
// D3 — the phone sends ONE whole-field op per field the person changed (`set` once per field, every
// other op once), so a PATCH carries 1…12 edits and a create 1…11 (no `tutorials`: the writer's
// create writes none, as the web's «Nueva canción» form has none).

import { createHash } from "node:crypto";
import { z } from "zod";

import { bodyToLyrics } from "@/app/utils/lyrics";
import { lyricsGate, SET_FIELDS, type NamedDoc, type SongCatalog, type SongEdit, type StoredSong } from "@/app/utils/songEdits";

// ── Wire ─────────────────────────────────────────────────────────────────────

const ID = z.string().min(1).max(200);
const URL_MAX = 2_000;
const LONG = z.string().max(20_000);

/** Per-field caps of a `set` value (D4): title 200, key and compás 40, bpm 10, the two URLs 2 000. */
export const SET_CAPS: Record<(typeof SET_FIELDS)[number], number> = {
  title: 200,
  key: 40,
  timeSig: 40,
  bpm: 10,
  musicalReferenceUrl: URL_MAX,
  lyricsVideoUrl: URL_MAX,
};

const SET = z
  .object({ op: z.literal("set"), field: z.enum(SET_FIELDS), value: z.string().max(URL_MAX) })
  .strict()
  .refine((e) => e.value.length <= SET_CAPS[e.field], { message: "value too long" });

const LYRICS_ALL = z.object({ op: z.literal("lyricsAll"), text: LONG }).strict();
const CHARTS = z
  .object({
    op: z.literal("charts"),
    list: z.array(z.object({ chartKey: ID.optional(), key: z.string().max(40), content: LONG }).strict()).max(12),
  })
  .strict();
const ARTISTS = z
  .object({
    op: z.literal("artists"),
    list: z.array(z.union([z.object({ id: ID }).strict(), z.object({ name: z.string().min(1).max(200) }).strict()])).max(10),
  })
  .strict();
const TAGS = z.object({ op: z.literal("tags"), ids: z.array(ID).max(30) }).strict();
const LINKS = z
  .object({ op: z.literal("links"), rows: z.array(z.object({ label: z.string().max(200), url: z.string().max(URL_MAX) }).strict()).max(20) })
  .strict();
const TUTORIALS = z
  .object({ op: z.literal("tutorials"), rows: z.array(z.object({ title: z.string().max(200), url: z.string().max(URL_MAX) }).strict()).max(20) })
  .strict();

export const APP_SONG_EDIT = z.union([SET, LYRICS_ALL, CHARTS, ARTISTS, TAGS, LINKS, TUTORIALS]);
export type AppSongEdit = z.infer<typeof APP_SONG_EDIT>;

/** Which field an op writes: `set` once per field, every other op once (D3). */
export function editSlot(edit: AppSongEdit): string {
  return edit.op === "set" ? `set:${edit.field}` : edit.op;
}

function onePerField(edits: readonly AppSongEdit[]): boolean {
  const slots = edits.map(editSlot);
  return new Set(slots).size === slots.length;
}

export const APP_SONG_PATCH_BODY = z
  .object({ rev: z.string().min(1).max(100), edits: z.array(APP_SONG_EDIT).min(1).max(12) })
  .strict()
  .refine((b) => onePerField(b.edits), { message: "one op per field" });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const APP_SONG_CREATE_BODY = z
  .object({ createKey: z.string().regex(UUID), edits: z.array(APP_SONG_EDIT).min(1).max(11) })
  .strict()
  .refine((b) => onePerField(b.edits), { message: "one op per field" });

export const APP_TAG_BODY = z.object({ name: z.string().max(200) }).strict();

/** The body cap, before parsing (D4): the field caps count UTF-16 units, so ~1 MB as UTF-8 is valid. */
export const APP_SONG_BODY_MAX_BYTES = 2 * 1024 * 1024;

/** A whitespace-only lyric is sent as no lyric, so the song still counts as «sin letra» (the chat's create does the same). */
export function normalizeAppEdits(edits: readonly AppSongEdit[]): SongEdit[] {
  return edits.map((e): SongEdit => (e.op === "lyricsAll" && !e.text.trim() ? { op: "lyricsAll", text: "" } : (e as SongEdit)));
}

// ── The create id (D5) ───────────────────────────────────────────────────────

/** `post-app-` + 24 hex of sha256(member id + ":" + createKey): one id per opened form, per person. */
export function appSongCreateId(memberId: string, createKey: string): string {
  const hex = createHash("sha256").update(`${memberId}:${createKey.toLowerCase()}`).digest("hex");
  return `post-app-${hex.slice(0, 24)}`;
}

/** A create applies its edits to this: every field null, an empty body (the gate is structural for it). */
export const EMPTY_SONG: StoredSong = {
  _id: "",
  _rev: "",
  title: null,
  key: null,
  bpm: null,
  timeSig: null,
  body: [],
  chords: null,
  tagRefs: null,
  authorRefs: null,
  referenceLinks: null,
  tutorials2: null,
  musicalReferenceUrl: null,
  lyricsVideoUrl: null,
};

// ── «Nothing would change» (D4): a STRUCTURAL comparison, never the chat's rendered lines ────────────

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function bpmNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

const refs = (v: unknown): string[] => list(v).map((r) => (isObj(r) ? str(r._ref) : typeof r === "string" ? r : ""));
const pairs = (v: unknown, a: string, b: string) => list(v).filter(isObj).map((r) => [str(r[a]), str(r[b])]);

/** The stored song with its legacy artist text: what `songChange` / the door read. */
export type StoredSongForCompare = StoredSong & { author?: string | null };

/**
 * Whether writing `set`/`unset` would leave the stored song as it is. Each field in `set` against the
 * stored one — `body` by its editor text, `chords` as ordered {key, content}, `authors`/`tags` as
 * ordered refs, the link lists as ordered pairs, `bpm` as a number, strings with null = "" — `_key`s
 * ignored everywhere. Each `unset` field counts as a change when the stored field is present.
 */
export function unchangedAgainstStored(song: StoredSongForCompare, set: Record<string, unknown>, unset: readonly string[]): boolean {
  const stored = song as unknown as Record<string, unknown>;
  for (const field of unset) {
    if (str(stored[field]) !== "") return false;
  }
  for (const [field, value] of Object.entries(set)) {
    switch (field) {
      case "body": {
        const gate = lyricsGate(song.body);
        if (!gate.structural) return false;
        if (bodyToLyrics(list(value) as never) !== gate.text) return false;
        break;
      }
      case "chords":
        if (!same(pairs(value, "key", "content"), pairs(song.chords, "key", "content"))) return false;
        break;
      case "authors":
        if (!same(refs(value), (song.authorRefs ?? []).map(str))) return false;
        break;
      case "tags":
        if (!same(refs(value), (song.tagRefs ?? []).map(str))) return false;
        break;
      case "referenceLinks":
        if (!same(pairs(value, "label", "url"), pairs(song.referenceLinks, "label", "url"))) return false;
        break;
      case "tutorials2":
        if (!same(pairs(value, "title", "url"), pairs(song.tutorials2, "title", "url"))) return false;
        break;
      case "bpm":
        if (bpmNumber(value) !== bpmNumber(song.bpm)) return false;
        break;
      default:
        if (str(value) !== str(stored[field])) return false;
    }
  }
  return true;
}

// ── The editor read (D7) ─────────────────────────────────────────────────────

export interface AppSongEditor {
  song: {
    id: string;
    rev: string;
    slug: string;
    title: string;
    artists: { id: string; name: string }[];
    /** The legacy free-text artist, shown as a hint when the song names no author reference. */
    legacyArtist: string;
    key: string;
    bpm: string;
    timeSig: string;
    lyrics: string;
    lyricsEditable: boolean;
    charts: { chartKey: string | null; key: string; content: string }[];
    links: { label: string; url: string }[];
    tutorials: { title: string; url: string }[];
    musicalReferenceUrl: string;
    lyricsVideoUrl: string;
    tagIds: string[];
  };
  studioDraft: boolean;
  canDelete: boolean;
  rehearsal: boolean;
  /** How many documents reference the song (A1): above 0, Content Lake refuses the delete. */
  usedBy: number;
}

function bpmText(v: unknown): string {
  const n = bpmNumber(v);
  return n === null ? "" : String(n);
}

export function buildAppSongEditor(input: {
  song: StoredSongForCompare;
  catalog: SongCatalog;
  slug: string;
  studioDraft: boolean;
  canDelete: boolean;
  rehearsal: boolean;
  usedBy: number;
}): AppSongEditor {
  const { song, catalog } = input;
  const authorOf = new Map(catalog.authors.map((a) => [a._id, a] as const));
  const tagIds = new Set(catalog.tags.map((t) => t._id));
  const artists = (song.authorRefs ?? [])
    .map((id) => (typeof id === "string" ? authorOf.get(id) : undefined))
    .filter((a): a is NamedDoc => !!a)
    .map((a) => ({ id: a._id, name: a.name ?? "" }));
  const gate = lyricsGate(song.body);
  return {
    song: {
      id: song._id,
      rev: song._rev,
      slug: input.slug,
      title: song.title ?? "",
      artists,
      legacyArtist: (song.authorRefs ?? []).length === 0 ? (song.author ?? "").trim() : "",
      key: song.key ?? "",
      bpm: bpmText(song.bpm),
      timeSig: song.timeSig ?? "",
      lyrics: gate.text,
      lyricsEditable: gate.structural,
      charts: (song.chords ?? []).filter(isObj).map((c) => ({ chartKey: c._key || null, key: c.key ?? "", content: c.content ?? "" })),
      links: (song.referenceLinks ?? []).filter(isObj).map((l) => ({ label: l.label ?? "", url: l.url ?? "" })),
      tutorials: (song.tutorials2 ?? []).filter(isObj).map((t) => ({ title: t.title ?? "", url: t.url ?? "" })),
      musicalReferenceUrl: song.musicalReferenceUrl ?? "",
      lyricsVideoUrl: song.lyricsVideoUrl ?? "",
      tagIds: (song.tagRefs ?? []).filter((id): id is string => typeof id === "string" && tagIds.has(id)),
    },
    studioDraft: input.studioDraft,
    canDelete: input.canDelete,
    rehearsal: input.rehearsal,
    usedBy: input.usedBy,
  };
}

// ── The catalog read (D7) ────────────────────────────────────────────────────

export interface AppSongCatalog {
  tags: { id: string; name: string; slug: string }[];
  authors: { id: string; name: string }[];
  withoutLyrics: string[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "es");

export function buildAppSongCatalog(catalog: SongCatalog, withoutLyrics: readonly string[]): AppSongCatalog {
  return {
    tags: catalog.tags
      .filter((t) => !t._id.startsWith("drafts.") && (t.name ?? "").trim())
      .map((t) => ({ id: t._id, name: (t.name ?? "").trim(), slug: t.slug ?? "" }))
      .sort(byName),
    authors: catalog.authors
      .filter((a) => !a._id.startsWith("drafts.") && (a.name ?? "").trim())
      .map((a) => ({ id: a._id, name: (a.name ?? "").trim() }))
      .sort(byName),
    withoutLyrics: [...withoutLyrics],
  };
}

// ── Answers ──────────────────────────────────────────────────────────────────

export type AppSongErrorCode =
  | "invalid_request"
  | "not_found"
  | "stale_revision"
  | "slug_taken"
  | "in_use"
  | "catalog_changed"
  | "tag_invalid"
  | "tag_taken"
  | "outcome_unknown";

export interface AppSongAnswer {
  status: number;
  body: Record<string, unknown>;
}

/** A refusal: the code the phone decides on, and the Spanish it shows. */
export function songRefusal(status: number, error: AppSongErrorCode, message: string): AppSongAnswer {
  return { status, body: { error, message } };
}

export const APP_SONG_COPY = {
  notFound: "Esta canción ya no existe.",
  stale: "Alguien más cambió esta canción mientras la editabas.",
  unknown: "No se pudo confirmar si se guardó. Vuelve a abrir la canción.",
  badBody: "La solicitud no es válida. Actualiza la app e inténtalo de nuevo.",
  tooLarge: "La canción es demasiado grande para guardarla desde el teléfono.",
  revRequired: "Falta la versión de la canción; vuelve a abrirla.",
  titleRequired: "El título es obligatorio.",
  emptySlug: "El título necesita letras o números.",
  noTutorialsOnCreate: "Los tutoriales se agregan después de crear la canción.",
} as const;
