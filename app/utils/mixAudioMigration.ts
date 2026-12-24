// Moves rehearsal-mix audio references off the public `post` documents (ADR-0097), called only by
// `/api/cron/mix-audio-migration` from `.github/workflows/mix-audio-migration.yml`.
//
// Modes (every writing mode is a DRY RUN unless `apply`, CLAUDE.md):
//   plan     counts only: what is still on the posts, what already moved, which file names still show.
//   move     per song, in ONE transaction: the full items (with `audioFile` and the file's real name)
//            land on `rehearsalMixAudio.<postId>`, and the post keeps them without the file. The post
//            patch carries `ifRevisionID`, so an edit in between fails that song and nothing else.
//   names    clears `originalFilename` on the asset documents the hidden
//            documents reference, after making sure each hidden item kept the real name. The asset
//            list stays public on Sanity Free; this only stops it saying which song a file is.
//   verify   counts what would be wrong: a mix with audio in neither place, a post still holding a
//            file, a hidden reference to a missing asset, a file name still showing.
//   restore  the way back for `move`: puts each file back on its post item from the hidden document.
//   unnames  the way back for `names`: puts each asset's real name back from the hidden items.
//
// The answer holds counts only, never an id, a title or a file name: Actions logs are public.
// The hidden documents are the backup: they keep every item whole, real names included, so both
// ways back read only from them.

import { MIX_AUDIO_PREFIX, MIX_AUDIO_TYPE } from "./mixAudioPrivate";

export const MIX_MIGRATION_MODES = ["plan", "move", "names", "verify", "restore", "unnames"] as const;
export type MixMigrationMode = (typeof MIX_MIGRATION_MODES)[number];
const WRITING = new Set<MixMigrationMode>(["move", "names", "restore", "unnames"]);

/** The name every scrubbed asset carries. */
export const ANON_FILENAME = "mix.mp3";

const DEFAULT_LIMIT = { move: 10, restore: 10, names: 100, unnames: 100 } as const;
const MAX_LIMIT = { move: 25, restore: 25, names: 200, unnames: 200 } as const;

export type MixMigrationBody = { mode: MixMigrationMode; apply: boolean; limit?: number };

export function parseMixMigrationBody(raw: unknown): { ok: true; body: MixMigrationBody } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "body_not_object" };
  const b = raw as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!["mode", "apply", "limit"].includes(k)) return { ok: false, error: "unknown_field" };
  if (typeof b.mode !== "string" || !(MIX_MIGRATION_MODES as readonly string[]).includes(b.mode)) return { ok: false, error: "bad_mode" };
  const mode = b.mode as MixMigrationMode;
  if (b.apply !== undefined && typeof b.apply !== "boolean") return { ok: false, error: "bad_apply" };
  if (b.apply !== undefined && !WRITING.has(mode)) return { ok: false, error: "apply_not_used" };
  if (b.limit !== undefined) {
    if (!WRITING.has(mode)) return { ok: false, error: "limit_not_used" };
    const max = MAX_LIMIT[mode as keyof typeof MAX_LIMIT];
    if (typeof b.limit !== "number" || !Number.isInteger(b.limit) || b.limit < 1 || b.limit > max) return { ok: false, error: "bad_limit" };
  }
  return { ok: true, body: { mode, apply: b.apply === true, limit: b.limit as number | undefined } };
}

// ─── Ports ──────────────────────────────────────────────────────────────────────

export type MixReader = { fetch<T>(query: string, params?: Record<string, unknown>): Promise<T> };
export type MixTransaction = {
  createIfNotExists(doc: Record<string, unknown>): MixTransaction;
  patch(id: string, build: (p: MixPatch) => MixPatch): MixTransaction;
  commit(): Promise<unknown>;
};
export type MixPatch = {
  set(v: Record<string, unknown>): MixPatch;
  unset(paths: string[]): MixPatch;
  ifRevisionId(rev: string): MixPatch;
};
export type MixWriter = { transaction(): MixTransaction };
export type MixMigrationDeps = { read: MixReader; write: MixWriter };

// ─── Shapes ─────────────────────────────────────────────────────────────────────

type FileValue = { _type?: string; asset?: { _ref?: string } } & Record<string, unknown>;
type Item = { _key?: string; audioFile?: FileValue | null; filename?: string | null } & Record<string, unknown>;
type PostRow = {
  _id: string;
  _rev: string;
  mixes: Item[] | null;
  tracks: Item[] | null;
  /** The file names of the assets the post's items reference, by asset id. */
  names: Array<{ id: string; name: string | null }> | null;
  hidden: { mixes: Item[] | null; audioTracks: Item[] | null } | null;
};

const hasFile = (i: Item | null | undefined): boolean => typeof i?.audioFile?.asset?._ref === "string";
/** An upload name that says nothing: the anonymous name, or the ingest's `mix.<ext>`. */
const isAnon = (name: string): boolean => /^mix\.[a-z0-9]+$/i.test(name);

/**
 * Items whose file could be lost by a move: a file with no `_key`, or two items sharing one. `move`
 * refuses such a song (a file on an unkeyed item could not be found again on the hidden document).
 */
export function unsafeKeys(items: Item[] | null | undefined): number {
  const seen = new Set<string>();
  let bad = 0;
  for (const i of items ?? []) {
    if (!i) continue;
    if (!i._key) { if (hasFile(i)) bad += 1; continue; }
    if (seen.has(i._key)) bad += 1;
    seen.add(i._key);
  }
  return bad;
}
const strip = (items: Item[]): Item[] => items.map(({ audioFile, filename, ...rest }) => rest);

/**
 * The hidden array after a move: what was there, with every post item that still holds a file laid
 * over it whole (file and real name). A post item without a file never erases a hidden one.
 */
export function mergeForHidden(post: Item[], hidden: Item[], names: Map<string, string | null>): Item[] {
  const out = new Map<string, Item>();
  for (const h of hidden) if (h?._key) out.set(h._key, h);
  for (const p of post) {
    if (!p?._key || !hasFile(p)) continue;
    const name = names.get(p.audioFile!.asset!._ref!) ?? null;
    const prior = out.get(p._key);
    // A name already kept is reused only for the SAME file: a file replaced since must not inherit it.
    const keptName = prior?.audioFile?.asset?._ref === p.audioFile!.asset!._ref ? prior?.filename : null;
    out.set(p._key, { ...p, filename: keptName ?? (name && !isAnon(name) ? name : null) });
  }
  return [...out.values()];
}

/** The post array after a restore: each item with its file back from the hidden document. */
export function restoreOntoPost(post: Item[], hidden: Item[]): Item[] {
  const byKey = new Map(hidden.filter((h) => h?._key && hasFile(h)).map((h) => [h._key!, h]));
  return post.map((p) => {
    if (!p?._key || hasFile(p)) return p;
    const h = byKey.get(p._key);
    return h ? { ...p, audioFile: h.audioFile } : p;
  });
}

// ─── Reads ──────────────────────────────────────────────────────────────────────

const POSTS_WITH_FILES = `*[_type == "post" && (count(rehearsalMixes[defined(audioFile.asset)]) > 0 || count(audioTracks[defined(audioFile.asset)]) > 0)]`;
const HIDDEN_DOCS = `*[_type == "${MIX_AUDIO_TYPE}"]`;
const HIDDEN_ASSET_REFS = `${HIDDEN_DOCS}{ "r": [...coalesce(mixes, [])[defined(audioFile.asset)].audioFile.asset._ref, ...coalesce(audioTracks, [])[defined(audioFile.asset)].audioFile.asset._ref] }.r[]`;

const POST_ROW = `{
  _id, _rev,
  "mixes": rehearsalMixes,
  "tracks": audioTracks,
  "names": [...coalesce(rehearsalMixes, [])[defined(audioFile.asset)], ...coalesce(audioTracks, [])[defined(audioFile.asset)]]{ "id": audioFile.asset._ref, "name": audioFile.asset->originalFilename },
  "hidden": *[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0]{ mixes, audioTracks }
}`;

async function hiddenAssetIds(read: MixReader): Promise<string[]> {
  const refs = await read.fetch<Array<string | null> | null>(HIDDEN_ASSET_REFS);
  return [...new Set((refs ?? []).filter((r): r is string => typeof r === "string"))];
}

async function counts(read: MixReader) {
  const ids = await hiddenAssetIds(read);
  const c = await read.fetch<{
    postsWithFiles: number;
    postFiles: number;
    hiddenDocs: number;
    namedAssets: number;
    assetsWithTitle: number;
    foundAssets: number;
    mixesWithoutAudio: number;
    tracksWithoutAudio: number;
  }>(`{
    "postsWithFiles": count(${POSTS_WITH_FILES}),
    "postFiles": coalesce(math::sum(*[_type == "post"]{ "n": coalesce(count(rehearsalMixes[defined(audioFile.asset)]), 0) + coalesce(count(audioTracks[defined(audioFile.asset)]), 0) }.n), 0),
    "hiddenDocs": count(${HIDDEN_DOCS}),
    "namedAssets": count(*[_type == "sanity.fileAsset" && _id in $ids && originalFilename != "${ANON_FILENAME}"]),
    "assetsWithTitle": count(*[_type == "sanity.fileAsset" && _id in $ids && (defined(title) || defined(description))]),
    "foundAssets": count(*[_type == "sanity.fileAsset" && _id in $ids]),
    "mixesWithoutAudio": count(*[_type == "post" && count(rehearsalMixes) > 0]{
      "k": rehearsalMixes[!defined(audioFile.asset)]._key,
      "h": *[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0].mixes[defined(audioFile.asset)]._key
    }{ "m": k[!(@ in coalesce(^.h, []))] }.m[]),
    "tracksWithoutAudio": count(*[_type == "post" && count(audioTracks) > 0]{
      "k": audioTracks[!defined(audioFile.asset)]._key,
      "h": *[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0].audioTracks[defined(audioFile.asset)]._key
    }{ "m": k[!(@ in coalesce(^.h, []))] }.m[])
  }`, { ids });
  // Songs `move` would refuse, counted with the same rule it uses (`unsafeKeys`), from keys alone.
  const keys = await read.fetch<Array<{ m: Item[] | null; t: Item[] | null }>>(
    `${POSTS_WITH_FILES}{ "m": rehearsalMixes[]{ _key, "audioFile": audioFile{ asset } }, "t": audioTracks[]{ _key, "audioFile": audioFile{ asset } } }`,
  );
  const unsafeSongs = (keys ?? []).filter((r) => unsafeKeys(r.m) + unsafeKeys(r.t) > 0).length;
  const { foundAssets, ...rest } = c;
  return { ...rest, unsafeSongs, hiddenFiles: ids.length, missingAssets: ids.length - foundAssets };
}

// ─── Run ────────────────────────────────────────────────────────────────────────

export type MixMigrationAnswer = { status: number; body: Record<string, unknown> };

export async function runMixMigration(body: MixMigrationBody, deps: MixMigrationDeps): Promise<MixMigrationAnswer> {
  const { mode, apply } = body;
  const base = { ok: true, mode, apply };

  if (mode === "plan") return { status: 200, body: { ...base, ...(await counts(deps.read)) } };

  if (mode === "verify") {
    const c = await counts(deps.read);
    const problems = c.postFiles + c.mixesWithoutAudio + c.tracksWithoutAudio + c.missingAssets + c.namedAssets;
    return { status: 200, body: { ...base, ...c, clean: problems === 0, ok: c.mixesWithoutAudio === 0 && c.tracksWithoutAudio === 0 && c.missingAssets === 0 } };
  }

  const limit = body.limit ?? DEFAULT_LIMIT[mode as keyof typeof DEFAULT_LIMIT];

  if (mode === "move") {
    const rows = await deps.read.fetch<PostRow[]>(`${POSTS_WITH_FILES} | order(_id asc)[0...$limit]${POST_ROW}`, { limit });
    let moved = 0, failed = 0, files = 0;
    let refused = 0;
    for (const row of rows ?? []) {
      if (unsafeKeys(row.mixes) + unsafeKeys(row.tracks) > 0) { refused += 1; continue; }
      const names = new Map((row.names ?? []).map((n) => [n.id, n.name]));
      const mixes = mergeForHidden(row.mixes ?? [], row.hidden?.mixes ?? [], names);
      const tracks = mergeForHidden(row.tracks ?? [], row.hidden?.audioTracks ?? [], names);
      files += (row.mixes ?? []).filter(hasFile).length + (row.tracks ?? []).filter(hasFile).length;
      if (!apply) { moved += 1; continue; }
      const hiddenId = `${MIX_AUDIO_PREFIX}${row._id}`;
      const postSet: Record<string, unknown> = {};
      if (row.mixes) postSet.rehearsalMixes = strip(row.mixes);
      if (row.tracks) postSet.audioTracks = strip(row.tracks);
      try {
        await deps.write
          .transaction()
          .createIfNotExists({ _id: hiddenId, _type: MIX_AUDIO_TYPE, post: { _type: "reference", _ref: row._id, _weak: true } })
          .patch(hiddenId, (p) => p.set({ mixes, audioTracks: tracks }))
          .patch(row._id, (p) => p.set(postSet).ifRevisionId(row._rev))
          .commit();
        moved += 1;
      } catch {
        failed += 1;
      }
    }
    const after = apply ? await deps.read.fetch<number>(`count(${POSTS_WITH_FILES})`) : null;
    // A refused song stays at the head of every page: the job stops red instead of looping on it.
    return { status: failed || refused ? 500 : 200, body: { ...base, ok: failed === 0 && refused === 0, songs: moved, files, failed, refused, songsLeft: after } };
  }

  if (mode === "restore") {
    // Which songs need it is decided here, from keys alone (no nested `^.^` in a filter): every post
    // with a hidden document, the post's keys without a file and the hidden keys with one.
    const light = await deps.read.fetch<Array<{ _id: string; pm: string[] | null; pt: string[] | null; hm: string[] | null; ht: string[] | null }>>(
      `*[_type == "post" && defined(*[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0]._id)] | order(_id asc){
        _id,
        "pm": rehearsalMixes[!defined(audioFile.asset)]._key,
        "pt": audioTracks[!defined(audioFile.asset)]._key,
        "hm": *[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0].mixes[defined(audioFile.asset)]._key,
        "ht": *[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0].audioTracks[defined(audioFile.asset)]._key
      }`,
    );
    const needs = (missing: string[] | null, have: string[] | null) => (missing ?? []).some((k) => (have ?? []).includes(k));
    const ids = (light ?? []).filter((r) => needs(r.pm, r.hm) || needs(r.pt, r.ht)).map((r) => r._id).slice(0, limit);
    const rows = ids.length
      ? await deps.read.fetch<PostRow[]>(`*[_type == "post" && _id in $ids] | order(_id asc)${POST_ROW}`, { ids })
      : [];
    let restored = 0, failed = 0;
    for (const row of rows ?? []) {
      if (!apply) { restored += 1; continue; }
      const set: Record<string, unknown> = {};
      if (row.mixes) set.rehearsalMixes = restoreOntoPost(row.mixes, row.hidden?.mixes ?? []);
      if (row.tracks) set.audioTracks = restoreOntoPost(row.tracks, row.hidden?.audioTracks ?? []);
      try {
        await deps.write.transaction().patch(row._id, (p) => p.set(set).ifRevisionId(row._rev)).commit();
        restored += 1;
      } catch {
        failed += 1;
      }
    }
    return { status: failed ? 500 : 200, body: { ...base, ok: failed === 0, songs: restored, failed } };
  }

  // names / unnames: one asset patch each, in one transaction per call.
  const items = await deps.read.fetch<Array<{ id: string; filename: string | null }>>(
    `${HIDDEN_DOCS}{ "i": [...coalesce(mixes, [])[defined(audioFile.asset)], ...coalesce(audioTracks, [])[defined(audioFile.asset)]]{ "id": audioFile.asset._ref, filename } }.i[]`,
  );
  const realName = new Map<string, string>();
  for (const i of items ?? []) if (i?.id && i.filename && !isAnon(i.filename) && !realName.has(i.id)) realName.set(i.id, i.filename);
  const ids = [...new Set((items ?? []).map((i) => i?.id).filter((v): v is string => typeof v === "string"))];

  if (mode === "names") {
    // Only `originalFilename`: `title` and `description` are kept nowhere, so `plan` counts them
    // (`assetsWithTitle`) instead of this clearing what could not be put back.
    const named = await deps.read.fetch<Array<{ _id: string; originalFilename: string | null }>>(
      `*[_type == "sanity.fileAsset" && _id in $ids && originalFilename != "${ANON_FILENAME}"] | order(_id asc)[0...$limit]{ _id, originalFilename }`,
      { ids, limit },
    );
    // Never scrub a name the hidden documents did not keep: that would lose it for good.
    const safe = (named ?? []).filter((a) => !a.originalFilename || isAnon(a.originalFilename) || realName.has(a._id));
    const unsafe = (named ?? []).length - safe.length;
    if (apply && safe.length) {
      let tx = deps.write.transaction();
      for (const a of safe) tx = tx.patch(a._id, (p) => p.set({ originalFilename: ANON_FILENAME }));
      await tx.commit();
    }
    const left = await deps.read.fetch<number>(
      `count(*[_type == "sanity.fileAsset" && _id in $ids && originalFilename != "${ANON_FILENAME}"])`,
      { ids },
    );
    return { status: unsafe ? 409 : 200, body: { ...base, ok: unsafe === 0, assets: safe.length, withoutKeptName: unsafe, assetsLeft: left } };
  }

  // unnames: only the assets whose real name a hidden item kept, so the page never fills with ones
  // that cannot be restored.
  const restorable = [...realName.keys()];
  const scrubbed = await deps.read.fetch<Array<{ _id: string }>>(
    `*[_type == "sanity.fileAsset" && _id in $ids && originalFilename == "${ANON_FILENAME}"] | order(_id asc)[0...$limit]{ _id }`,
    { ids: restorable, limit },
  );
  if (apply && (scrubbed ?? []).length) {
    let tx = deps.write.transaction();
    for (const a of scrubbed ?? []) tx = tx.patch(a._id, (p) => p.set({ originalFilename: realName.get(a._id)! }));
    await tx.commit();
  }
  const unrestorable = await deps.read.fetch<number>(
    `count(*[_type == "sanity.fileAsset" && _id in $ids && !(_id in $restorable) && originalFilename == "${ANON_FILENAME}"])`,
    { ids, restorable },
  );
  return { status: 200, body: { ...base, assets: (scrubbed ?? []).length, withoutKeptName: unrestorable } };
}
