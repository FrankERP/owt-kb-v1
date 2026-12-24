import { describe, expect, it } from "vitest";
import { parse, evaluate } from "groq-js";

import {
  ANON_FILENAME,
  mergeForHidden,
  parseMixMigrationBody,
  restoreOntoPost,
  runMixMigration,
  type MixMigrationDeps,
  type MixPatch,
  type MixTransaction,
} from "../mixAudioMigration";

type Doc = Record<string, unknown> & { _id: string; _rev?: string };

/** An in-memory dataset: reads through groq-js, writes applied like Sanity's (revision checked). */
function fakeSanity(docs: Doc[]) {
  const store = new Map<string, Doc>(docs.map((d) => [d._id, { _rev: "r0", ...structuredClone(d) }]));
  let rev = 0;
  const deps: MixMigrationDeps = {
    read: {
      async fetch<T>(query: string, params: Record<string, unknown> = {}) {
        return (await evaluate(parse(query, { params }), { dataset: [...store.values()], params })).get() as T;
      },
    },
    write: {
      transaction() {
        const ops: Array<() => void> = [];
        const checks: Array<() => void> = [];
        const tx: MixTransaction = {
          createIfNotExists(doc) {
            ops.push(() => { if (!store.has(doc._id as string)) store.set(doc._id as string, { ...(doc as Doc), _rev: `n${++rev}` }); });
            return tx;
          },
          patch(id, build) {
            const p = { sets: {} as Record<string, unknown>, unsets: [] as string[], rev: undefined as string | undefined };
            const api: MixPatch = {
              set(v) { Object.assign(p.sets, v); return api; },
              unset(paths) { p.unsets.push(...paths); return api; },
              ifRevisionId(r) { p.rev = r; return api; },
            };
            build(api);
            checks.push(() => { if (p.rev && store.get(id)?._rev !== p.rev) throw new Error("revision mismatch"); });
            ops.push(() => {
              const d = store.get(id);
              if (!d) throw new Error("missing");
              Object.assign(d, structuredClone(p.sets));
              for (const k of p.unsets) delete d[k];
              d._rev = `n${++rev}`;
            });
            return tx;
          },
          async commit() { checks.forEach((c) => c()); ops.forEach((o) => o()); },
        };
        return tx;
      },
    },
  };
  return { deps, store };
}

const file = (ref: string) => ({ _type: "file", asset: { _type: "reference", _ref: ref } });
const seed = (): Doc[] => [
  { _id: "p1", _type: "post", rehearsalMixes: [
      { _key: "a", kind: "up", track: "Keys", peaks: [1, 2], audioFile: file("file-a") },
      { _key: "b", kind: "full", audioFile: file("file-b") },
    ], audioTracks: [{ _key: "t", title: "Old", audioFile: file("file-t") }] },
  { _id: "p2", _type: "post", rehearsalMixes: [{ _key: "c", kind: "up", audioFile: file("file-c") }] },
  { _id: "p3", _type: "post", title: "No mixes" },
  { _id: "file-a", _type: "sanity.fileAsset", originalFilename: "Song A - Keys UP.mp3", title: "x" },
  { _id: "file-b", _type: "sanity.fileAsset", originalFilename: "Song A - Full.mp3" },
  { _id: "file-c", _type: "sanity.fileAsset", originalFilename: "Song C - Bass UP.mp3" },
  { _id: "file-t", _type: "sanity.fileAsset", originalFilename: "Old track.mp3" },
  { _id: "file-pdf", _type: "sanity.fileAsset", originalFilename: "chords.pdf" },
];

describe("parseMixMigrationBody", () => {
  it("accepts the modes, apply only on writing modes, and a bounded limit", () => {
    expect(parseMixMigrationBody({ mode: "plan" })).toEqual({ ok: true, body: { mode: "plan", apply: false, limit: undefined } });
    expect(parseMixMigrationBody({ mode: "move", apply: true, limit: 5 })).toMatchObject({ ok: true });
    expect(parseMixMigrationBody({ mode: "plan", apply: true })).toEqual({ ok: false, error: "apply_not_used" });
    expect(parseMixMigrationBody({ mode: "move", limit: 26 })).toEqual({ ok: false, error: "bad_limit" });
    expect(parseMixMigrationBody({ mode: "names", limit: 200 })).toMatchObject({ ok: true });
    expect(parseMixMigrationBody({ mode: "drop" })).toEqual({ ok: false, error: "bad_mode" });
    expect(parseMixMigrationBody({ mode: "plan", id: "p1" })).toEqual({ ok: false, error: "unknown_field" });
  });
});

describe("mergeForHidden / restoreOntoPost", () => {
  it("lays post items with a file over the hidden ones, keeping a name already kept for the same file", () => {
    const names = new Map([["file-a", "A.mp3"]]);
    const merged = mergeForHidden(
      [{ _key: "a", audioFile: file("file-a") }, { _key: "z" }],
      [{ _key: "a", filename: "kept.mp3", audioFile: file("old") }, { _key: "y", audioFile: file("file-y") }],
      names,
    );
    // The hidden item pointed to another file: its kept name is not this file's.
    expect(merged).toEqual([
      { _key: "a", filename: "A.mp3", audioFile: file("file-a") },
      { _key: "y", audioFile: file("file-y") },
    ]);
    const same = mergeForHidden([{ _key: "a", audioFile: file("file-a") }], [{ _key: "a", filename: "kept.mp3", audioFile: file("file-a") }], names);
    expect(same).toEqual([{ _key: "a", filename: "kept.mp3", audioFile: file("file-a") }]);
  });
  it("puts each file back on its post item, and leaves an item that has one", () => {
    expect(restoreOntoPost([{ _key: "a" }, { _key: "b", audioFile: file("x") }], [{ _key: "a", audioFile: file("file-a") }]))
      .toEqual([{ _key: "a", audioFile: file("file-a") }, { _key: "b", audioFile: file("x") }]);
  });
});

describe("runMixMigration on an in-memory dataset", () => {
  it("plan counts; a dry move writes nothing", async () => {
    const { deps, store } = fakeSanity(seed());
    const plan = await runMixMigration({ mode: "plan", apply: false }, deps);
    expect(plan.body).toMatchObject({ postsWithFiles: 2, postFiles: 4, hiddenDocs: 0, mixesWithoutAudio: 0, unsafeSongs: 0 });
    const dry = await runMixMigration({ mode: "move", apply: false }, deps);
    expect(dry.body).toMatchObject({ songs: 2, files: 4, songsLeft: null });
    expect(store.has("rehearsalMixAudio.p1")).toBe(false);
  });

  it("move, then names, then verify: no file on any post, no name on any mix asset, every mix playable", async () => {
    const { deps, store } = fakeSanity(seed());
    const moved = await runMixMigration({ mode: "move", apply: true }, deps);
    expect(moved).toMatchObject({ status: 200, body: { songs: 2, failed: 0, songsLeft: 0 } });
    const p1 = store.get("p1")!;
    expect(p1.rehearsalMixes).toEqual([{ _key: "a", kind: "up", track: "Keys", peaks: [1, 2] }, { _key: "b", kind: "full" }]);
    expect(p1.audioTracks).toEqual([{ _key: "t", title: "Old" }]);
    const h1 = store.get("rehearsalMixAudio.p1")!;
    expect(h1).toMatchObject({ _type: "rehearsalMixAudio", post: { _ref: "p1", _weak: true } });
    expect(h1.mixes).toEqual([
      { _key: "a", kind: "up", track: "Keys", peaks: [1, 2], audioFile: file("file-a"), filename: "Song A - Keys UP.mp3" },
      { _key: "b", kind: "full", audioFile: file("file-b"), filename: "Song A - Full.mp3" },
    ]);
    expect((h1.audioTracks as unknown[])[0]).toMatchObject({ _key: "t", filename: "Old track.mp3" });

    const again = await runMixMigration({ mode: "move", apply: true }, deps);
    expect(again.body).toMatchObject({ songs: 0 });

    const names = await runMixMigration({ mode: "names", apply: true }, deps);
    expect(names).toMatchObject({ status: 200, body: { assets: 4, withoutKeptName: 0, assetsLeft: 0 } });
    expect(store.get("file-a")).toMatchObject({ originalFilename: ANON_FILENAME });
    // `title` is kept nowhere, so `names` leaves it; `plan` counts it instead.
    expect(store.get("file-a")!.title).toBe("x");
    expect(store.get("file-pdf")).toMatchObject({ originalFilename: "chords.pdf" });

    const verify = await runMixMigration({ mode: "verify", apply: false }, deps);
    expect(verify.body).toMatchObject({ ok: true, clean: true, postFiles: 0, hiddenFiles: 4, namedAssets: 0, missingAssets: 0, mixesWithoutAudio: 0, tracksWithoutAudio: 0, assetsWithTitle: 1 });
  });

  it("unnames and restore undo names and move, from the hidden documents alone", async () => {
    const { deps, store } = fakeSanity(seed());
    await runMixMigration({ mode: "move", apply: true }, deps);
    await runMixMigration({ mode: "names", apply: true }, deps);
    expect((await runMixMigration({ mode: "unnames", apply: true }, deps)).body).toMatchObject({ assets: 4, withoutKeptName: 0 });
    expect(store.get("file-c")).toMatchObject({ originalFilename: "Song C - Bass UP.mp3" });
    expect((await runMixMigration({ mode: "restore", apply: true }, deps)).body).toMatchObject({ songs: 2, failed: 0 });
    expect(store.get("p2")!.rehearsalMixes).toEqual([{ _key: "c", kind: "up", audioFile: file("file-c") }]);
    expect((await runMixMigration({ mode: "restore", apply: true }, deps)).body).toMatchObject({ songs: 0 });
  });

  it("a song edited between read and write fails alone; the rest move", async () => {
    const { deps, store } = fakeSanity(seed());
    const realFetch = deps.read.fetch.bind(deps.read);
    let first = true;
    deps.read.fetch = async <T,>(q: string, p?: Record<string, unknown>) => {
      const out = await realFetch<T>(q, p);
      if (first && q.includes("order(_id asc)[0...$limit]")) { first = false; store.get("p1")!._rev = "edited"; }
      return out;
    };
    const moved = await runMixMigration({ mode: "move", apply: true }, deps);
    expect(moved).toMatchObject({ status: 500, body: { ok: false, songs: 1, failed: 1, songsLeft: 1 } });
    expect(store.get("p1")!.rehearsalMixes).toEqual(seed()[0].rehearsalMixes);
    expect(store.has("rehearsalMixAudio.p1")).toBe(false);
  });

  it("names refuses an asset whose real name no hidden item kept", async () => {
    const { deps, store } = fakeSanity(seed());
    await runMixMigration({ mode: "move", apply: true }, deps);
    const h = store.get("rehearsalMixAudio.p2")!;
    h.mixes = [{ _key: "c", kind: "up", audioFile: file("file-c") }];
    const names = await runMixMigration({ mode: "names", apply: true }, deps);
    expect(names).toMatchObject({ status: 409, body: { withoutKeptName: 1 } });
    expect(store.get("file-c")).toMatchObject({ originalFilename: "Song C - Bass UP.mp3" });
  });

  it("a song with a file on an unkeyed or duplicated item is refused whole, and plan counts it", async () => {
    const docs = seed();
    docs[1].rehearsalMixes = [{ kind: "up", audioFile: file("file-c") }];
    docs.push({ _id: "p4", _type: "post", audioTracks: [{ _key: "d", audioFile: file("file-t") }, { _key: "d", audioFile: file("file-b") }] });
    const { deps, store } = fakeSanity(docs);
    expect((await runMixMigration({ mode: "plan", apply: false }, deps)).body).toMatchObject({ unsafeSongs: 2 });
    const moved = await runMixMigration({ mode: "move", apply: true }, deps);
    expect(moved).toMatchObject({ status: 500, body: { songs: 1, refused: 2 } });
    expect(store.get("p2")!.rehearsalMixes).toEqual([{ kind: "up", audioFile: file("file-c") }]);
    expect(store.has("rehearsalMixAudio.p2")).toBe(false);
    expect(store.has("rehearsalMixAudio.p4")).toBe(false);
  });

  it("a duplicated asset is counted once: nothing reads as missing", async () => {
    const docs = seed();
    docs[1].rehearsalMixes = [{ _key: "c", kind: "up", audioFile: file("file-a") }];
    const { deps } = fakeSanity(docs);
    await runMixMigration({ mode: "move", apply: true }, deps);
    expect((await runMixMigration({ mode: "verify", apply: false }, deps)).body).toMatchObject({ ok: true, hiddenFiles: 3, missingAssets: 0 });
  });
});
