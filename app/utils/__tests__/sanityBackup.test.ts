import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";

import {
  backupIsFresh, BackupError, copiesToPrune, copyTime, KEEP_AT_LEAST, latestPath, ndjsonLines, runSanityBackup, strongRefs,
  type BackupDeps, type BackupStore,
} from "../sanityBackup";

const NOW = Date.parse("2026-12-27T09:12:00.000Z");
const COVER = "https://cdn.sanity.io/images/p1/production/abc-10x10.jpg";
const DOCS = [
  { _id: "post1", _type: "post", title: "Canción ñandú 🎵", author: { _ref: "author1" }, cover: { asset: { _ref: "image-abc-10x10-jpg" } } },
  { _id: "author1", _type: "author" },
  { _id: "drafts.post1", _type: "post", title: "borrador" },
  { _id: "memberPrivate.m1", _type: "memberPrivate", email: "a@b.mx" },
  { _id: "m1", _type: "teamMembers", old: { asset: { _ref: "image-face-5x5-jpg" } } },
  { _id: "image-face-5x5-jpg", _type: "sanity.imageAsset", url: "https://cdn.sanity.io/images/p1/production/face-5x5.jpg", extension: "jpg" },
  { _id: "image-abc-10x10-jpg", _type: "sanity.imageAsset", url: COVER, extension: "jpg" },
  { _id: "_.groups.administrator", _type: "system.group" },
];
const lines = (docs: unknown[]) => docs.map((d) => JSON.stringify(d)).join("\n") + "\n";

/** The body cut into tiny pieces, so a multi-byte letter and a line always span chunks. */
function body(text: string, size = 7): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  }));
}

function memoryStore(files = new Map<string, Buffer>()): BackupStore & { files: Map<string, Buffer> } {
  return {
    files,
    async put(p, b) {
      files.set(p, Buffer.from(b));
    },
    async get(p) {
      const f = files.get(p);
      return f ? (new Response(new Uint8Array(f)).body as ReadableStream<Uint8Array>) : null;
    },
    async list(prefix) {
      return [...files].filter(([p]) => p.startsWith(prefix)).map(([pathname, b]) => ({ pathname, size: b.length }));
    },
    async del(ps) {
      for (const p of ps) files.delete(p);
    },
  };
}

function deps(over: Partial<BackupDeps> = {}): BackupDeps & { store: ReturnType<typeof memoryStore> } {
  return {
    projectId: "p1", dataset: "production",
    exportDataset: async () => body(lines(DOCS)),
    countDocuments: async () => 7,
    fetchImage: vi.fn(async () => new Response("jpeg", { headers: { "content-type": "image/jpeg" } })),
    store: memoryStore(), now: () => NOW, imagesUntil: NOW + 1000,
    ...over,
  } as BackupDeps & { store: ReturnType<typeof memoryStore> };
}

describe("runSanityBackup", () => {
  it("stores drafts and hidden documents, byte for byte, and drops Sanity's own", async () => {
    const d = deps();
    const r = await runSanityBackup(d);
    expect(r).toMatchObject({ documents: 7, missingReferences: 0, housekeeping: { images: { total: 1, copied: 1, pending: 0 }, kept: 1, pruned: 0 } });
    expect(gunzipSync(d.store.files.get(r.file)!).toString("utf8")).toBe(lines(DOCS.slice(0, 7)));
    expect(d.store.files.get("sanity/production/images/image-abc-10x10-jpg.jpg")!.toString()).toBe("jpeg");
    // Covers only: a member's photo must not be kept past the copies.
    expect([...d.store.files.keys()].filter((p) => p.includes("/images/"))).toHaveLength(1);
    const latest = JSON.parse(d.store.files.get(latestPath("production"))!.toString());
    expect(latest).toMatchObject({ file: r.file, documents: 7, byType: { post: 2, memberPrivate: 1 } });
    expect(backupIsFresh(latest, NOW)).toBe(true);
  });

  it("answers counts and a file name only, since the workflow prints it in public", async () => {
    const text = JSON.stringify(await runSanityBackup(deps()));
    for (const secret of ["a@b.mx", "post1", "\"m1", "Canción"]) expect(text).not.toContain(secret);
  });

  it("does not copy a cover twice, nor one from any other address", async () => {
    const d = deps();
    await runSanityBackup(d);
    const again = deps({ store: d.store, now: () => NOW + 86_400_000, imagesUntil: Infinity });
    await runSanityBackup(again);
    expect(again.fetchImage).not.toHaveBeenCalled();

    const evil = deps({ exportDataset: async () => body(lines(DOCS).replaceAll("https://cdn.sanity.io/", "https://evil.example/")) });
    await runSanityBackup(evil);
    expect(evil.fetchImage).not.toHaveBeenCalled();
  });

  const bad: Array<[string, string, Partial<BackupDeps>]> = [
    ["an HTTP error", "export_http", { exportDataset: async () => new Response("no", { status: 401 }) }],
    ["an error on the last line of a 200", "export_error_line", { exportDataset: async () => body(lines(DOCS) + '{"error":{"description":"boom"}}\n') }],
    ["a line cut in half", "export_bad_line", { exportDataset: async () => body(lines(DOCS).slice(0, -9)) }],
    ["only the public documents", "export_incomplete", { countDocuments: async () => 4000 }],
    ["a token that lost the hidden documents, and counts as little as it sees", "export_without_members", { exportDataset: async () => body(lines([DOCS[0], DOCS[1], DOCS[4], DOCS[5]])), countDocuments: async () => 4 }],
    ["nothing at all", "export_incomplete", { exportDataset: async () => body("\n"), countDocuments: async () => 0 }],
  ];
  it.each(bad)("refuses %s, and keeps every older copy", async (_n, reason, over) => {
    const old = "sanity/production/2026-01-01T090000Z.ndjson.gz";
    const d = deps({ ...over, store: memoryStore(new Map([[old, Buffer.from("x")]])) });
    await expect(runSanityBackup(d)).rejects.toMatchObject({ name: "BackupError", reason });
    expect([...d.store.files.keys()]).toEqual([old]);
  });

  it("refuses a stored copy that does not read back the same, before touching «latest»", async () => {
    const d = deps();
    const put = d.store.put;
    d.store.put = (p, b, t) => put(p, p.endsWith(".gz") ? b.subarray(0, b.length - 12) : b, t);
    await expect(runSanityBackup(d)).rejects.toBeInstanceOf(Error);
    expect(d.store.files.has(latestPath("production"))).toBe(false);
  });

  it("counts strong references whose target is missing", async () => {
    const r = await runSanityBackup(deps({ exportDataset: async () => body(lines([...DOCS, { _id: "a", _type: "post", author: { _ref: "gone" }, tag: { _ref: "alsoGone", _weak: true } }])) }));
    expect(r.missingReferences).toBe(1);
  });

  it("a cover that fails does not fail the backup", async () => {
    const r = await runSanityBackup(deps({ fetchImage: async () => new Response("", { status: 404 }) }));
    expect(r.housekeeping?.images).toEqual({ total: 1, copied: 0, pending: 1, failed: 1 });
  });

  it("a store that fails after the copy is good does not turn it into a failed night", async () => {
    const d = deps();
    d.store.list = async () => { throw new Error("blob down"); };
    const r = await runSanityBackup(d);
    expect(r).toMatchObject({ ok: true, housekeeping: null });
    expect(d.store.files.has(latestPath("production"))).toBe(true);
  });

  it("prunes a copy and its manifest together, after 30 days", async () => {
    const files = new Map<string, Buffer>();
    for (let i = 1; i <= 40; i++) {
      const stamp = new Date(NOW - i * 86_400_000).toISOString().slice(0, 19).replace(/:/g, "");
      files.set(`sanity/production/${stamp}Z.ndjson.gz`, Buffer.from("x"));
      files.set(`sanity/production/${stamp}Z.json`, Buffer.from("{}"));
    }
    const d = deps({ store: memoryStore(files) });
    const r = await runSanityBackup(d);
    expect(r).toMatchObject({ housekeeping: { pruned: 10, kept: 31 } });
    expect([...files.keys()].filter((p) => copyTime(p) !== null)).toHaveLength(31);
    expect([...files.keys()].filter((p) => /T\d{6}Z\.json$/.test(p))).toHaveLength(31);
  });
});

describe("copiesToPrune", () => {
  it("never deletes the newest copies, however old", () => {
    const names = Array.from({ length: 10 }, (_, i) => `sanity/production/2025-01-${String(i + 1).padStart(2, "0")}T090000Z.ndjson.gz`);
    const gone = copiesToPrune(names, NOW);
    expect(gone).toHaveLength(10 - KEEP_AT_LEAST);
    expect(gone).not.toContain(names[9]);
  });
  it("never names a cover, a manifest or «latest»", () => {
    expect(copiesToPrune(["sanity/production/latest.json", "sanity/production/images/image-a-1x1-jpg.jpg"], NOW)).toEqual([]);
  });
});

describe("helpers", () => {
  it("reads a last line without a newline", async () => {
    async function* one() { yield new TextEncoder().encode("a\n\nb"); }
    const got: string[] = [];
    for await (const l of ndjsonLines(one())) got.push(l);
    expect(got).toEqual(["a", "b"]);
  });
  it("finds nested strong references only", () => {
    expect([...strongRefs({ a: [{ _ref: "x" }, { b: { _ref: "y", _weak: true } }], c: { _ref: "z", _dataset: "other" } })]).toEqual(["x"]);
  });
  it("a missing, broken or old «latest» is not fresh", () => {
    expect(backupIsFresh(null, NOW)).toBe(false);
    expect(backupIsFresh({ createdAt: "nope" }, NOW)).toBe(false);
    expect(backupIsFresh({ createdAt: new Date(NOW - 51 * 3_600_000).toISOString() }, NOW)).toBe(false);
    expect(new BackupError("x").reason).toBe("x");
  });
});
