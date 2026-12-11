// The song writer, after authorization: create a song, edit one, and the authors route's idempotent
// «create or return» (admin parity phase 3, S3:
// docs/superpowers/plans/2026-10-27-owt-mcp-admin-parity-f3b-song-save.md). `POST /api/content/posts`,
// `PATCH /api/content/posts/[id]` and `POST /api/content/authors` check `requireActiveManager`, parse
// JSON and call these; the MCP song tools call `createSong` / `patchSong` (never `ensureAuthors`), so
// both surfaces validate, key and serialize through one code path (ADR-0043).
//
// WHOLE FIELDS. Every array this writer touches is written whole: `body` (re-derived from the lyrics
// text by `textToBody`), `chords`, `tags`, `authors`, `referenceLinks`, `tutorials2`. A caller that sends
// one element deletes the others; the chat builds its input from the fresh document by parts
// (`songEdits.ts`) for exactly that reason.
//
// TWO CALLERS, ONE BODY. Without `opts` (the routes) the statements are the routes' own: last writer
// wins, a random id on create. With `opts` (the chat) the writer takes a deterministic id or an
// `ifRevisionId`, and the authors the chat names that do not exist yet (`newAuthors`): those are
// created in the SAME transaction as the song (`createIfNotExists` each), because the writer's own
// author read cannot see an author the transaction is about to create, and a separate write first
// could orphan one.
//
// Nobody is notified by a song write; the library and the song pages are revalidated.
//
// N-S1 (the iPhone's «Canciones», spec docs/superpowers/specs/2026-12-10-native-songs-design.md): the
// song DELETE's body (`deleteSong`) and the tags POST's (`ensureTag`) moved here too, so the web routes
// and the app's doors under `/api/app/v1/admin/songs` share them; the app's doors call `createSong` /
// `patchSong` with `opts` like the chat.

import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { textToBody } from "@/app/utils/lyrics";
import { revalidateSongViews } from "@/app/utils/revalidate";
import { normalizeChordCharts, type ChordChartWrite } from "@/app/utils/chordChartWrite";
import { isSafeHttpUrl, normalizeLinkRows, type LinkRowWrite } from "@/app/utils/linkRowWrite";
import { sanityConflictKind } from "@/app/utils/roleWriteRequest";
import { slugifyAuthor } from "@/app/utils/slugifyAuthor.mjs";
import type { CommitOutcome } from "@/app/utils/commitOutcome";
import { scheduleSongCoverLookup } from "@/app/utils/songCoverLookup";

function rng() { return Math.random().toString(36).slice(2, 9); }

/** What both editors (and the chat) send. Untrusted JSON: the routes never validated the types. */
export interface SongWriteInput {
  title?: string;
  author?: string;
  key?: string;
  bpm?: string;
  timeSig?: string;
  lyrics?: string;
  chords?: Array<{ _key?: string; key: string; content: string }>;
  referenceLinks?: Array<{ label: string; url: string }>;
  musicalReferenceUrl?: string;
  lyricsVideoUrl?: string;
  tutorials?: Array<{ title: string; url: string }>;
  tagIds?: string[];
  authorIds?: string[];
}

/** An author the chat names that does not exist yet: created with the song, never before it. */
export interface NewAuthor {
  _id: string;
  name: string;
  slug: string;
}

export interface AuthorRow {
  _id: string;
  name: string;
}

type Ref = { _type: "reference"; _ref: string; _key: string };

export const SONG_ERROR = {
  forbidden: "No tienes permiso para editar canciones.",
  titleRequired: "El título es obligatorio.",
  unsafeUrl: "Las URLs de referencia deben empezar con http:// o https://",
  charts: "No se pudieron guardar los acordes.",
  notFound: "No se encontró la canción.",
  notASong: "Ese documento no es una canción.",
  staleRevision: "stale_revision",
  alreadyExists: "already_exists",
} as const;

type Refusal = { ok: false; status: number; body: Record<string, unknown> };

function refuse(status: number, body: Record<string, unknown>): Refusal {
  return { ok: false, status, body };
}

/** Untrusted JSON as an object whose fields may be read; anything else reads as `{}`. */
function fields(raw: unknown): SongWriteInput {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as SongWriteInput) : {};
}

// ── Pure parts (the chat's before/after renders the same writes) ─────────────

/**
 * The song's authors as written: `authors[]` references in the order of `authorIds` (unknown ids
 * dropped) and the legacy `author` string rebuilt from their names. `found` is what the writer's
 * read returned; `newAuthors` count as found (the same transaction creates them).
 */
export function resolveSongAuthors(
  found: readonly AuthorRow[],
  newAuthors: readonly NewAuthor[],
  authorIds: readonly string[],
  mintKey: () => string = rng,
): { author: string; authors: Ref[] } {
  const byId = new Map<string, string>(found.map((n) => [n._id, n.name]));
  for (const a of newAuthors) if (!byId.has(a._id)) byId.set(a._id, a.name);
  return {
    author: authorIds.map((id) => byId.get(id)).filter(Boolean).join(", "),
    authors: authorIds.filter((id) => byId.has(id)).map((id) => ({ _type: "reference", _ref: id, _key: mintKey() })),
  };
}

/** The create slug: `${title}-${author}`, lowercased, spaces → `-`, everything outside `[a-z0-9-]` dropped, 96 chars. */
export function songSlug(title: string, authorStr: string): string {
  return `${title}-${authorStr}`.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 96);
}

/** The create's refusals that come before any read, in the route's order. */
function createEarlyRefusal(body: SongWriteInput): Refusal | null {
  if (!body.title?.trim()) return refuse(400, { error: SONG_ERROR.titleRequired });
  for (const u of [body.musicalReferenceUrl, body.lyricsVideoUrl]) {
    if (u != null && u !== "" && !isSafeHttpUrl(u)) return refuse(400, { error: SONG_ERROR.unsafeUrl });
  }
  return null;
}

export type SongCreateDoc = {
  _type: "post";
  title: string;
  author: string;
  authors: Ref[];
  slug: { _type: "slug"; current: string };
  key: string;
  bpm: number | undefined;
  timeSig: string;
  body: ReturnType<typeof textToBody>;
  chords: ChordChartWrite[];
  referenceLinks: LinkRowWrite[];
  musicalReferenceUrl: string | undefined;
  lyricsVideoUrl: string | undefined;
  tags: Ref[];
  publishDate: string;
};

/** The document a create writes, or the refusal — pure; `authorRows` is the writer's author read. */
export function buildSongCreate(
  raw: unknown,
  authorRows: readonly AuthorRow[],
  newAuthors: readonly NewAuthor[],
  nowIso: string,
  mintKey: () => string = rng,
): { ok: true; doc: SongCreateDoc } | Refusal {
  const body = fields(raw);
  const early = createEarlyRefusal(body);
  if (early) return early;

  let authorStr = body.author?.trim() ?? "";
  let authorRefs: Ref[] = [];
  if (body.authorIds != null) {
    const resolved = resolveSongAuthors(authorRows, newAuthors, body.authorIds, mintKey);
    authorStr = resolved.author;
    authorRefs = resolved.authors;
  }

  const slugBase = songSlug(body.title!, authorStr);

  const chords = normalizeChordCharts(body.chords ?? [], mintKey);
  if (!chords.ok) {
    // `chords.error` is developer-shaped («chords[0] has a duplicate _key») and
    // the editor now shows what this route says, so it is summarised for the
    // person reading it. The precise text stays in the server log.
    return refuse(400, { error: SONG_ERROR.charts, detail: chords.error });
  }

  // Drops the blank «Agregar» row instead of 400ing the whole save over it —
  // see `linkRowWrite.ts`. A row with a label but no URL still fails, by name.
  const links = normalizeLinkRows(body.referenceLinks, {
    type: "referenceLink", labelField: "label", humanName: "Links de referencia", mintKey,
  });
  if (!links.ok) return refuse(400, { error: links.error });

  return {
    ok: true,
    doc: {
      _type: "post",
      title: body.title!.trim(),
      author: authorStr,
      authors: authorRefs,
      slug: { _type: "slug", current: slugBase },
      key: body.key?.trim() ?? "",
      bpm: body.bpm ? Number(body.bpm) : undefined,
      timeSig: body.timeSig?.trim() ?? "",
      body: body.lyrics ? textToBody(body.lyrics) : [],
      chords: chords.charts,
      referenceLinks: links.rows,
      musicalReferenceUrl: body.musicalReferenceUrl?.trim() || undefined,
      lyricsVideoUrl: body.lyricsVideoUrl?.trim() || undefined,
      tags: (body.tagIds ?? []).map((id) => ({ _type: "reference", _ref: id, _key: mintKey() })),
      publishDate: nowIso,
    },
  };
}

/** The edit's refusals that come before any read, in the route's order. */
function patchEarlyRefusal(body: SongWriteInput): Refusal | null {
  // Both lists drop their blank «Agregar» row rather than 400ing the whole
  // PATCH over it — see `linkRowWrite.ts`. A row with a label but no URL still
  // fails, and the error names it.
  const links = normalizeLinkRows(body.referenceLinks, {
    type: "referenceLink", labelField: "label", humanName: "Links de referencia", mintKey: rng,
  });
  if (!links.ok) return refuse(400, { error: links.error });
  const tutorials = normalizeLinkRows(body.tutorials, {
    type: "tutorial", labelField: "title", humanName: "Tutoriales", mintKey: rng,
  });
  if (!tutorials.ok) return refuse(400, { error: tutorials.error });
  for (const u of [body.musicalReferenceUrl, body.lyricsVideoUrl]) {
    if (u != null && u !== "" && !isSafeHttpUrl(u)) return refuse(400, { error: SONG_ERROR.unsafeUrl });
  }
  return null;
}

/** The two URL fields: an empty value CLEARS the field (an `unset`), never a `set` of `undefined`. */
export const SONG_URL_FIELDS = ["musicalReferenceUrl", "lyricsVideoUrl"] as const;

/**
 * What an edit writes — `set` and `unset` — or the refusal; pure. A field is written only when its
 * raw value is present (`!= null`). `authorRows` is the writer's author read.
 */
export function buildSongPatch(
  raw: unknown,
  authorRows: readonly AuthorRow[],
  newAuthors: readonly NewAuthor[],
  mintKey: () => string = rng,
): { ok: true; set: Record<string, unknown>; unset: string[] } | Refusal {
  const body = fields(raw);
  const early = patchEarlyRefusal(body);
  if (early) return early;

  const patch: Record<string, unknown> = {};
  const unset: string[] = [];
  if (body.title?.trim()) patch.title = body.title.trim();
  if (body.authorIds != null) {
    const resolved = resolveSongAuthors(authorRows, newAuthors, body.authorIds, mintKey);
    patch.author = resolved.author;
    patch.authors = resolved.authors;
  } else if (body.author != null) {
    patch.author = body.author.trim();
  }
  if (body.key != null) patch.key = body.key.trim();
  if (body.bpm != null) patch.bpm = body.bpm ? Number(body.bpm) : null;
  if (body.timeSig != null) patch.timeSig = body.timeSig.trim();
  if (body.lyrics != null) patch.body = textToBody(body.lyrics);
  if (body.chords != null) {
    const normalized = normalizeChordCharts(body.chords, mintKey);
    if (!normalized.ok) {
      // `normalized.error` is developer-shaped («chords[0] has a duplicate _key») and
      // the editor now shows what this route says, so it is summarised for the
      // person reading it. The precise text stays in the server log.
      return refuse(400, { error: SONG_ERROR.charts, detail: normalized.error });
    }
    patch.chords = normalized.charts;
  }
  if (body.referenceLinks != null) {
    const links = normalizeLinkRows(body.referenceLinks, {
      type: "referenceLink", labelField: "label", humanName: "Links de referencia", mintKey,
    });
    if (links.ok) patch.referenceLinks = links.rows;
  }
  // A cleared URL is an `unset`. It used to be `set({ field: undefined })`, which the client
  // serializes as JSON and so drops: clearing a URL in «Editar canción» left the old one in place.
  for (const field of SONG_URL_FIELDS) {
    const value = body[field];
    if (value == null) continue;
    if (value) patch[field] = value;
    else unset.push(field);
  }
  if (body.tutorials != null) {
    const tutorials = normalizeLinkRows(body.tutorials, {
      type: "tutorial", labelField: "title", humanName: "Tutoriales", mintKey,
    });
    if (tutorials.ok) patch.tutorials2 = tutorials.rows;
  }
  if (body.tagIds != null) {
    patch.tags = body.tagIds.map((id) => ({ _type: "reference", _ref: id, _key: mintKey() }));
  }
  return { ok: true, set: patch, unset };
}

// ── The writers ──────────────────────────────────────────────────────────────

/** The chat's create: a deterministic id (a retry never duplicates) and the authors it creates. */
export interface CreateSongOptions {
  id: string;
  newAuthors: readonly NewAuthor[];
}

/** The chat's edit: the revision it checked, and the authors it creates. */
export interface PatchSongOptions {
  ifRevisionId: string;
  newAuthors: readonly NewAuthor[];
}

export interface SongWriteEffects {
  id: string;
  /** The song's revision after the write, when the write's answer carried it. */
  rev: string | null;
  /** The chat's create only: `false` when the id already existed (nothing was written). */
  created?: boolean;
}

function authorDoc(a: NewAuthor) {
  return { _id: a._id, _type: "author" as const, name: a.name, slug: { _type: "slug" as const, current: a.slug } };
}

async function readAuthors(ids: readonly string[]): Promise<AuthorRow[]> {
  return writeClient.fetch(`*[_type=="author" && _id in $ids]{ _id, name }`, { ids });
}

/** `results[].operation` of a transaction answer, read defensively: never decides wording alone. */
function operationOf(result: unknown, id: string): string | null {
  if (!result || typeof result !== "object") return null;
  const rows = (result as { results?: unknown }).results;
  if (!Array.isArray(rows)) return null;
  const row = rows.find((r) => r && typeof r === "object" && (r as { id?: unknown }).id === id) as { operation?: unknown } | undefined;
  return typeof row?.operation === "string" ? row.operation : null;
}

function transactionIdOf(result: unknown): string | null {
  const id = result && typeof result === "object" ? (result as { transactionId?: unknown }).transactionId : null;
  return typeof id === "string" && id ? id : null;
}

/** Create a song. Answers 201 with the created document (the route) or the id (the chat). */
export async function createSong(raw: unknown, opts?: CreateSongOptions): Promise<CommitOutcome<SongWriteEffects, 201>> {
  const body = fields(raw);
  const early = createEarlyRefusal(body);
  if (early) return early;

  const authorRows = body.authorIds != null ? await readAuthors(body.authorIds) : [];
  const built = buildSongCreate(raw, authorRows, opts?.newAuthors ?? [], new Date().toISOString());
  if (!built.ok) return built;

  if (!opts) {
    const doc = await writeClient.create(built.doc);
    revalidateSongViews();
    scheduleSongCoverLookup(doc._id);
    return { ok: true, status: 201, body: doc as unknown as Record<string, unknown>, effects: { id: doc._id, rev: doc._rev ?? null } };
  }

  let tx = writeClient.transaction();
  for (const a of opts.newAuthors) tx = tx.createIfNotExists(authorDoc(a));
  tx = tx.createIfNotExists({ ...built.doc, _id: opts.id });
  const result = await tx.commit();
  revalidateSongViews();
  const operation = operationOf(result, opts.id);
  // A create that wrote nothing (the id already existed) has nothing new to find a cover for.
  if (operation !== "none") scheduleSongCoverLookup(opts.id);
  return {
    ok: true,
    status: 201,
    body: { _id: opts.id },
    effects: { id: opts.id, rev: transactionIdOf(result), created: operation === "create" ? true : operation === "none" ? false : undefined },
  };
}

/** Edit a song: only the fields the request carries. */
export async function patchSong(id: string, raw: unknown, opts?: PatchSongOptions): Promise<CommitOutcome<SongWriteEffects>> {
  const body = fields(raw);
  const early = patchEarlyRefusal(body);
  if (early) return early;

  // Ownership/type guard: this is the song-content editor endpoint, so the
  // target MUST be a `post`. Without this, a manager (incl. content-editor)
  // could PATCH any doc by _id — overwriting a teamMembers / role /
  // setlistProposal doc's title/author/body/tags.
  const target = await writeClient.fetch<{ _type: string } | null>(`*[_id == $id][0]{ _type }`, { id });
  if (!target) return refuse(404, { error: SONG_ERROR.notFound });
  if (target._type !== "post") return refuse(400, { error: SONG_ERROR.notASong });

  const authorRows = body.authorIds != null ? await readAuthors(body.authorIds) : [];
  const built = buildSongPatch(raw, authorRows, opts?.newAuthors ?? []);
  if (!built.ok) return built;

  if (!opts) {
    let patch = writeClient.patch(id).set(built.set);
    if (built.unset.length) patch = patch.unset(built.unset);
    const doc = await patch.commit();
    revalidateSongViews();
    return { ok: true, status: 200, body: doc as unknown as Record<string, unknown>, effects: { id, rev: (doc as { _rev?: string })._rev ?? null } };
  }

  let tx = writeClient.transaction();
  for (const a of opts.newAuthors) tx = tx.createIfNotExists(authorDoc(a));
  const rev = opts.ifRevisionId;
  tx = tx.patch(id, (p) => {
    let q = p.ifRevisionId(rev).set(built.set);
    if (built.unset.length) q = q.unset(built.unset);
    return q;
  });
  let result: unknown;
  try {
    result = await tx.commit();
  } catch (err) {
    // Only a genuine Content Lake 409 is a lost race; anything else surfaces as itself.
    if (!sanityConflictKind(err)) throw err;
    return refuse(409, { error: SONG_ERROR.staleRevision });
  }
  revalidateSongViews();
  return { ok: true, status: 200, body: { _id: id }, effects: { id, rev: transactionIdOf(result) } };
}

/**
 * `POST /api/content/authors`: idempotent by slug — the existing author, or a new one (201). Only the
 * route calls it: the chat creates authors inside the song's own transaction (`newAuthors`).
 */
export async function ensureAuthors(raw: unknown): Promise<CommitOutcome<{ id: string | null }, 200 | 201>> {
  const { name } = (raw && typeof raw === "object" ? raw : {}) as { name?: string };
  if (!name?.trim()) return refuse(400, { error: "name required" });
  const slug = slugifyAuthor(name.trim());
  // Idempotent by slug: return the existing author instead of creating a
  // duplicate (or slug-colliding) doc that would fragment the taxonomy.
  const existing = await serverClient.fetch(`*[_type == "author" && slug.current == $slug][0]{ _id, name, slug }`, { slug });
  if (existing) return { ok: true, status: 200, body: existing, effects: { id: existing._id ?? null } };

  const author = await writeClient.create({ _type: "author", name: name.trim(), slug: { _type: "slug", current: slug } });
  return { ok: true, status: 201, body: author as unknown as Record<string, unknown>, effects: { id: author._id } };
}

// ── Delete (moved from `DELETE /api/content/posts/[id]`, N-S1 D6) ──────────────

export const SONG_DELETE_ERROR = {
  notFound: "Canción no encontrada.",
  changed: "Alguien más cambió esta canción; recarga.",
  inUse: "No se puede borrar: un servicio o una propuesta todavía la usa. Quítala de ahí primero.",
} as const;

export type SongDeleteCode = "not_found" | "stale_revision" | "in_use";

/** The web route's caller passes nothing; the app's door passes the revision the phone showed. */
export interface DeleteSongOptions {
  ifRevisionId?: string;
}

function deleteRefusal(status: number, code: SongDeleteCode, error: string): Refusal {
  // `error` is the sentence the web prints (`writeErrorMessage`); `code` is what the app maps on.
  return refuse(status, { error, code });
}

/** Whether any document (drafts and private ones included: a tokened, raw read) references the song. */
async function isReferenced(id: string): Promise<boolean> {
  // Raw perspective said out loud (A1), so drafts and private documents count whatever the client's default.
  const n = await serverClient.fetch<number>(`count(*[references($id)])`, { id }, { perspective: "raw" });
  return typeof n === "number" && n > 0;
}

/**
 * Delete a song. W9: songs ONLY — any other id answers 404 without saying whether it exists — and the
 * delete is pinned to the revision read, so the document judged to be a song is the one deleted. With
 * `opts.ifRevisionId`, a stored revision that differs refuses before writing. A delete Content Lake
 * refuses for any reason but a moved revision is confirmed by one references read: referenced →
 * 409 `in_use`; otherwise (or when that read fails) the original error is re-thrown, as before.
 */
export async function deleteSong(id: string, opts?: DeleteSongOptions): Promise<CommitOutcome<{ id: string }>> {
  const stored = await serverClient.fetch<{ _rev?: unknown; title?: unknown } | null>(
    `*[_type == "post" && _id == $id][0]{ _rev, title }`,
    { id },
  );
  if (!stored || typeof stored._rev !== "string") return deleteRefusal(404, "not_found", SONG_DELETE_ERROR.notFound);
  const rev = stored._rev;
  if (opts?.ifRevisionId !== undefined && opts.ifRevisionId !== rev) {
    return deleteRefusal(409, "stale_revision", SONG_DELETE_ERROR.changed);
  }
  try {
    await writeClient
      .transaction()
      // A revision-asserting no-op (the field set to its stored value), then the delete, in ONE
      // transaction — `delete` takes no revision precondition (the roles DELETE precedent).
      .patch(id, (p) => {
        const guarded = p.ifRevisionId(rev);
        return typeof stored.title === "string" ? guarded.set({ title: stored.title }) : guarded.unset(["title"]);
      })
      .delete(id)
      .commit();
  } catch (err) {
    if (sanityConflictKind(err) === "revision_mismatch") return deleteRefusal(409, "stale_revision", SONG_DELETE_ERROR.changed);
    // A song a setlist, proposal or special still references (143 of 148 in production on
    // 2026-12-10): Content Lake refuses the delete. Confirmed by a read, never inferred from the
    // error's shape alone; anything unconfirmed surfaces as itself.
    let referenced = false;
    try {
      referenced = await isReferenced(id);
    } catch {
      referenced = false;
    }
    if (referenced) return deleteRefusal(409, "in_use", SONG_DELETE_ERROR.inUse);
    throw err;
  }
  revalidateSongViews();
  return { ok: true, status: 200, body: { ok: true }, effects: { id } };
}

// ── Tags (moved from `POST /api/content/tags`, N-S1 D8) ─────────────────────────

export const TAG_ERROR = {
  nameRequired: "name required",
  tooLong: "El nombre de la etiqueta es demasiado largo (máximo 60 caracteres).",
  emptySlug: "Ese nombre no da una etiqueta válida; usa letras o números.",
  unknown: "No se pudo confirmar la etiqueta; vuelve a intentarlo.",
} as const;

export const TAG_NAME_MAX = 60;

/** The tag slug the web has always made: lower-case, spaces → «-», anything outside [a-z0-9-] dropped. */
export function tagSlug(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}

type TagRow = { _id: string; name: string | null; slug: { current?: string } | null };

/**
 * Create a tag, or return the one with the same slug (idempotent by slug). A new tag's id is
 * `tag-<slug>` through `createIfNotExists`, so two taps of «+ Crear» from two devices make one tag;
 * the answer is always the row read back by id, never the request's name. `code` beside `error`:
 * `tag_invalid` (400) or `tag_taken` (409, the id held by another slug or another type).
 */
export async function ensureTag(raw: unknown): Promise<CommitOutcome<{ id: string }, 200 | 201>> {
  const { name } = (raw && typeof raw === "object" ? raw : {}) as { name?: unknown };
  if (typeof name !== "string" || !name.trim()) return refuse(400, { error: TAG_ERROR.nameRequired, code: "tag_invalid" });
  const clean = name.trim();
  if (clean.length > TAG_NAME_MAX) return refuse(400, { error: TAG_ERROR.tooLong, code: "tag_invalid" });
  const slug = tagSlug(clean);
  if (!slug) return refuse(400, { error: TAG_ERROR.emptySlug, code: "tag_invalid" });

  // Published tags only: the raw read could otherwise answer a `drafts.*` copy.
  const existing = await serverClient.fetch<TagRow | null>(
    `*[_type == "tag" && slug.current == $slug && !(_id in path("drafts.**"))][0]{ _id, name, slug }`,
    { slug },
  );
  if (existing) return { ok: true, status: 200, body: existing as unknown as Record<string, unknown>, effects: { id: existing._id } };

  const id = `tag-${slug}`;
  await writeClient.createIfNotExists({ _id: id, _type: "tag", name: clean, slug: { _type: "slug", current: slug } });
  const stored = await serverClient.fetch<(TagRow & { _type?: string }) | null>(`*[_id == $id][0]{ _id, _type, name, slug }`, { id });
  if (!stored) return refuse(503, { error: TAG_ERROR.unknown, code: "outcome_unknown" });
  if (stored._type !== "tag" || stored.slug?.current !== slug) {
    const other = typeof stored.name === "string" && stored.name ? stored.name : "otra";
    return refuse(409, { error: `Esa etiqueta chocaría con «${other}»; usa ese nombre.`, code: "tag_taken" });
  }
  const { _type: _ignored, ...row } = stored;
  void _ignored;
  // 201 when this call's name is what is stored (it created it, or a twin tap created the same);
  // either way the tag now exists with this slug.
  return { ok: true, status: 201, body: row as unknown as Record<string, unknown>, effects: { id } };
}
