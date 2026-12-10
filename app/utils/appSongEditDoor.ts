// The iPhone's «Canciones» doors (N-S1, spec docs/superpowers/specs/2026-12-10-native-songs-design.md):
// everything after each route's own guard (`requireAppSession(request, { needs: "manager" })`) for
//
//   GET    /api/app/v1/admin/songs/catalog      every tag and artist, and the songs without lyrics
//   GET    /api/app/v1/admin/songs/[songId]     the editor (D7)
//   PATCH  /api/app/v1/admin/songs/[songId]     a save under the revision the phone showed (D4)
//   DELETE /api/app/v1/admin/songs/[songId]?rev= a delete pinned to that revision, admins only (D6)
//   POST   /api/app/v1/admin/songs              a create keyed by the form's `createKey` (D5)
//   POST   /api/app/v1/admin/songs/tags         «+ Crear» a tag (D8)
//
// D2 — a door that names a song checks the id first (404 before any read), then ONE fresh access read
//   (`freshManagerAccess`; the delete uses `freshAdminAccess`, which also refuses a content-editor).
// The writes go through the song library's ONE writer (`songSaveCommit.ts`), with `opts` as the chat:
//   the revision pinned, new artists created in the song's own transaction, the create keyed by id.
// A throw from the writer is `outcome_unknown` (the commit may have landed): the phone re-reads and
//   rebases, never guesses.
//
// LOGGING: none here. The chat tools' rule holds — never an id, a title, a lyric, a name or a key.
//
// This module imports `songSaveCommit`, so it is a delivery-capable import for the SR-verification scan
// and one of the writer's pinned callers (`serviceCommitCallers.test.ts`).

import "server-only";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess, freshManagerAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { operationalClient, rawIntegrityClient } from "@/sanity/lib/operationalClient";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import {
  buildSongCreate,
  buildSongPatch,
  createSong,
  deleteSong,
  ensureTag,
  patchSong,
  type AuthorRow,
  type SongWriteInput,
} from "@/app/utils/songSaveCommit";
import {
  applySongEdits,
  cleanEdits,
  newSongWriteInput,
  takenSlug,
  takenSlugMessage,
  type SongCatalog,
} from "@/app/utils/songEdits";
import { hasStudioDraft, loadSongCatalog, loadSongForEdit, loadSongTitleIndex, songIdExists } from "@/app/mcp/reads/songEditReads";
import {
  APP_SONG_BODY_MAX_BYTES,
  APP_SONG_COPY as COPY,
  APP_SONG_CREATE_BODY,
  APP_SONG_PATCH_BODY,
  APP_TAG_BODY,
  EMPTY_SONG,
  appSongCreateId,
  buildAppSongCatalog,
  buildAppSongEditor,
  normalizeAppEdits,
  songRefusal,
  unchangedAgainstStored,
  type AppSongAnswer,
} from "@/app/utils/appSongEdit";

const send = (answer: AppSongAnswer) => jsonNoStore(answer.body, answer.status);
const notFound = () => send(songRefusal(404, "not_found", COPY.notFound));

// ── Reads the edit projection does not carry ─────────────────────────────────

/** The song's slug, and whether it carries rehearsal mixes or audio tracks (published). */
async function readSongMeta(id: string): Promise<{ slug: string; rehearsal: boolean }> {
  const row = await operationalClient.fetch<{ slug?: unknown; rehearsal?: unknown } | null>(
    `*[_type == "post" && _id == $id][0]{ "slug": slug.current, "rehearsal": coalesce(count(rehearsalMixes), 0) > 0 || coalesce(count(audioTracks), 0) > 0 }`,
    { id },
  );
  return { slug: typeof row?.slug === "string" ? row.slug : "", rehearsal: row?.rehearsal === true };
}

/** How many documents reference the song — drafts and private ones too (a tokened, raw read). A1. */
async function readUsedBy(id: string): Promise<number> {
  const n = await rawIntegrityClient.fetch<number>(`count(*[references($id)])`, { id });
  return typeof n === "number" ? n : 0;
}

/** The songs with no lyrics and no charts (`hasSongLyrics`' rule, computed in the query). */
async function readWithoutLyrics(): Promise<string[]> {
  const ids = await operationalClient.fetch<unknown[] | null>(
    `*[_type == "post" && coalesce(count(body), 0) == 0 && coalesce(count(chords), 0) == 0]._id`,
  );
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

async function slugOrEmpty(id: string): Promise<string> {
  try {
    return (await readSongMeta(id)).slug;
  } catch {
    return "";
  }
}

// ── Body ─────────────────────────────────────────────────────────────────────

type Parsed<T> = { ok: true; value: T } | { ok: false; response: Response };

/** Read the body as text, refuse it above the cap before parsing, then the schema. */
async function readBody<T>(request: Request, schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }): Promise<Parsed<T>> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: send(songRefusal(400, "invalid_request", COPY.badBody)) };
  }
  if (Buffer.byteLength(text, "utf8") > APP_SONG_BODY_MAX_BYTES) {
    return { ok: false, response: send(songRefusal(413, "invalid_request", COPY.tooLarge)) };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, response: send(songRefusal(400, "invalid_request", COPY.badBody)) };
  }
  const parsed = schema.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, response: send(songRefusal(400, "invalid_request", COPY.badBody)) };
}

/** The writer's own author rows for the ids an edit names (the chat's `authorRowsFor`). */
function authorRowsFor(raw: SongWriteInput, catalog: SongCatalog): AuthorRow[] {
  const ids = new Set(raw.authorIds ?? []);
  return catalog.authors.filter((a) => ids.has(a._id)).map((a) => ({ _id: a._id, name: a.name ?? "" }));
}

function writerError(body: Record<string, unknown>): string {
  return typeof body.error === "string" && body.error && body.error !== "stale_revision" ? body.error : COPY.badBody;
}

// ── GET catalog ──────────────────────────────────────────────────────────────

export async function readAppSongCatalog(session: AppSession): Promise<Response> {
  const fresh = await freshManagerAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  try {
    const [catalog, withoutLyrics] = await Promise.all([loadSongCatalog(), readWithoutLyrics()]);
    return jsonNoStore(buildAppSongCatalog(catalog, withoutLyrics));
  } catch {
    return appUnavailableResponse();
  }
}

// ── GET editor ───────────────────────────────────────────────────────────────

export async function readAppSongEditor(session: AppSession, params: Promise<{ songId: string }>): Promise<Response> {
  const { songId } = await params;
  if (!isCanonicalDocumentId(songId)) return notFound();
  const fresh = await freshManagerAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  try {
    const [song, catalog, studioDraft, meta, usedBy] = await Promise.all([
      loadSongForEdit(songId),
      loadSongCatalog(),
      hasStudioDraft(songId),
      readSongMeta(songId),
      readUsedBy(songId),
    ]);
    if (!song) return notFound();
    const canDelete = fresh.access.role === "admin" || fresh.access.role === "super-admin";
    return jsonNoStore(
      buildAppSongEditor({ song, catalog, slug: meta.slug, studioDraft, canDelete, rehearsal: meta.rehearsal, usedBy }),
    );
  } catch {
    return appUnavailableResponse();
  }
}

// ── PATCH (D4) ───────────────────────────────────────────────────────────────

export async function saveAppSongEdit(request: Request, session: AppSession, params: Promise<{ songId: string }>): Promise<Response> {
  const { songId } = await params;
  if (!isCanonicalDocumentId(songId)) return notFound();
  const fresh = await freshManagerAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  const body = await readBody(request, APP_SONG_PATCH_BODY);
  if (!body.ok) return body.response;
  const { rev } = body.value;

  let song: Awaited<ReturnType<typeof loadSongForEdit>>;
  let catalog: SongCatalog;
  try {
    [song, catalog] = await Promise.all([loadSongForEdit(songId), loadSongCatalog()]);
  } catch {
    return appUnavailableResponse();
  }
  if (!song) return notFound();
  if (song._rev !== rev) return send(songRefusal(409, "stale_revision", COPY.stale));

  const applied = applySongEdits(song, cleanEdits(normalizeAppEdits(body.value.edits)), catalog);
  if (!applied.ok) return send(songRefusal(400, applied.code ?? "invalid_request", applied.message));
  const built = buildSongPatch(applied.raw, authorRowsFor(applied.raw, catalog), applied.newAuthors);
  if (!built.ok) return send(songRefusal(400, "invalid_request", writerError(built.body)));
  if (unchangedAgainstStored(song, built.set, built.unset)) {
    return jsonNoStore({ songId, slug: await slugOrEmpty(songId), rev, unchanged: true });
  }

  let outcome: Awaited<ReturnType<typeof patchSong>>;
  try {
    outcome = await patchSong(songId, applied.raw, { ifRevisionId: rev, newAuthors: applied.newAuthors });
  } catch {
    return send(songRefusal(503, "outcome_unknown", COPY.unknown));
  }
  if (!outcome.ok) {
    if (outcome.status === 409) return send(songRefusal(409, "stale_revision", COPY.stale));
    if (outcome.status === 404) return notFound();
    return send(songRefusal(400, "invalid_request", writerError(outcome.body as Record<string, unknown>)));
  }
  return jsonNoStore({ songId, slug: await slugOrEmpty(songId), rev: outcome.effects.rev });
}

// ── POST create (D5) ─────────────────────────────────────────────────────────

export async function createAppSong(request: Request, session: AppSession): Promise<Response> {
  const fresh = await freshManagerAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  const body = await readBody(request, APP_SONG_CREATE_BODY);
  if (!body.ok) return body.response;
  if (body.value.edits.some((e) => e.op === "tutorials")) {
    return send(songRefusal(400, "invalid_request", COPY.noTutorialsOnCreate));
  }
  const id = appSongCreateId(session.sanityId, body.value.createKey);

  let exists: boolean;
  try {
    exists = await songIdExists(id);
  } catch {
    return appUnavailableResponse();
  }
  if (exists) return jsonNoStore({ songId: id, slug: await slugOrEmpty(id), created: false });

  let catalog: SongCatalog;
  let index: Awaited<ReturnType<typeof loadSongTitleIndex>>;
  try {
    [catalog, index] = await Promise.all([loadSongCatalog(), loadSongTitleIndex()]);
  } catch {
    return appUnavailableResponse();
  }
  const applied = applySongEdits(EMPTY_SONG, cleanEdits(normalizeAppEdits(body.value.edits)), catalog);
  if (!applied.ok) return send(songRefusal(400, applied.code ?? "invalid_request", applied.message));
  if (!applied.raw.title?.trim()) return send(songRefusal(400, "invalid_request", COPY.titleRequired));
  const raw = newSongWriteInput(applied.raw);
  const built = buildSongCreate(raw, authorRowsFor(raw, catalog), applied.newAuthors, new Date(0).toISOString());
  if (!built.ok) return send(songRefusal(400, "invalid_request", writerError(built.body)));
  const slug = built.doc.slug.current;
  // A5: a slug with no letter or digit («-» from «¡¿?!» and no artist) is no slug.
  if (!/[a-z0-9]/.test(slug)) return send(songRefusal(400, "invalid_request", COPY.emptySlug));
  const taken = takenSlug(index, slug, id);
  if (taken) return send(songRefusal(409, "slug_taken", takenSlugMessage(taken)));

  let outcome: Awaited<ReturnType<typeof createSong>>;
  try {
    outcome = await createSong(raw, { id, newAuthors: applied.newAuthors });
  } catch {
    return send(songRefusal(503, "outcome_unknown", COPY.unknown));
  }
  if (!outcome.ok) return send(songRefusal(400, "invalid_request", writerError(outcome.body as Record<string, unknown>)));
  // `created: undefined` (the answer carried no readable operation) counts as created, as the chat.
  if (outcome.effects.created === false) return jsonNoStore({ songId: id, slug: await slugOrEmpty(id), created: false });
  return jsonNoStore({ songId: id, slug, created: true }, 201);
}

// ── DELETE (D6) ──────────────────────────────────────────────────────────────

export async function deleteAppSong(request: Request, session: AppSession, params: Promise<{ songId: string }>): Promise<Response> {
  const { songId } = await params;
  if (!isCanonicalDocumentId(songId)) return notFound();
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  const rev = new URL(request.url).searchParams.get("rev");
  if (!rev || rev.length > 100) return send(songRefusal(400, "invalid_request", COPY.revRequired));

  let outcome: Awaited<ReturnType<typeof deleteSong>>;
  try {
    outcome = await deleteSong(songId, { ifRevisionId: rev });
  } catch {
    return send(songRefusal(503, "outcome_unknown", COPY.unknown));
  }
  if (!outcome.ok) {
    const b = outcome.body as { code?: unknown; error?: unknown };
    const message = typeof b.error === "string" ? b.error : COPY.unknown;
    if (b.code === "not_found") return notFound();
    if (b.code === "in_use") return send(songRefusal(409, "in_use", message));
    if (b.code === "stale_revision") return send(songRefusal(409, "stale_revision", COPY.stale));
    return send(songRefusal(503, "outcome_unknown", COPY.unknown));
  }
  return jsonNoStore({ ok: true });
}

// ── POST tags (D8) ───────────────────────────────────────────────────────────

export async function createAppTag(request: Request, session: AppSession): Promise<Response> {
  const fresh = await freshManagerAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  const body = await readBody(request, APP_TAG_BODY);
  if (!body.ok) return body.response;
  let outcome: Awaited<ReturnType<typeof ensureTag>>;
  try {
    outcome = await ensureTag({ name: body.value.name });
  } catch {
    return send(songRefusal(503, "outcome_unknown", COPY.unknown));
  }
  if (!outcome.ok) {
    const b = outcome.body as { code?: unknown; error?: unknown };
    const message = typeof b.error === "string" ? b.error : COPY.unknown;
    if (b.code === "tag_taken") return send(songRefusal(409, "tag_taken", message));
    if (b.code === "tag_invalid") return send(songRefusal(400, "tag_invalid", message === "name required" ? "Escribe un nombre." : message));
    return send(songRefusal(503, "outcome_unknown", COPY.unknown));
  }
  const row = outcome.body as { _id?: unknown; name?: unknown; slug?: { current?: unknown } | null };
  return jsonNoStore(
    { tag: { id: String(row._id ?? ""), name: typeof row.name === "string" ? row.name : "", slug: typeof row.slug?.current === "string" ? row.slug.current : "" } },
    outcome.status,
  );
}
