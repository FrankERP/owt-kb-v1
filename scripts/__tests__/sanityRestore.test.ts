// The nightly copy goes back in through Sanity's OWN importer (the code behind `sanity datasets import`)
// and comes out the same (ADR-0098). The Content Lake here is a small local server that behaves as the
// real one does where it matters: it refuses a transaction that leaves a strong reference to a missing
// document, so the test fails if the copy could only be restored in a lucky order.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@sanity/client";
import { sanityImport } from "@sanity/import";

import { collectExport } from "../../app/utils/sanityBackup";
import { compareDocuments, readDocuments } from "../lib/backup-compare.mjs";

type Doc = Record<string, unknown> & { _id: string };
const strong = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach((x) => strong(x, out));
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o._ref === "string" && !o._weak) out.push(o._ref);
    Object.values(o).forEach((x) => strong(x, out));
  }
  return out;
};

const lake = new Map<string, Doc>();
let server: Server;
let url = "";

/** Remove what a `…_weak` unset path names. Paths look like `songs[_key=="a"].post._weak`. */
function unset(doc: Doc, path: string): void {
  const steps = [...path.matchAll(/\[_key=="([^"]+)"\]|\[(\d+)\]|\["([^"]+)"\]|([A-Za-z_][\w]*)/g)];
  let at: unknown = doc;
  for (const [i, m] of steps.entries()) {
    if (at === undefined || at === null) return;
    const key = m[3] ?? m[4];
    if (i === steps.length - 1) return void delete (at as Record<string, unknown>)[key];
    at = m[1] !== undefined ? (at as { _key?: string }[]).find((x) => x._key === m[1]) : m[2] !== undefined ? (at as unknown[])[Number(m[2])] : (at as Record<string, unknown>)[key];
  }
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const { mutations } = JSON.parse(raw) as { mutations: Record<string, never>[] };
      const next = new Map(lake);
      for (const m of mutations as unknown as { create?: Doc; createOrReplace?: Doc; patch?: { id: string; unset: string[] } }[]) {
        const doc = m.create ?? m.createOrReplace;
        if (doc) next.set(doc._id, { ...doc, _rev: "new", _updatedAt: "now" });
        else if (m.patch) {
          const d = structuredClone(next.get(m.patch.id)!);
          m.patch.unset.forEach((p) => unset(d, p));
          next.set(d._id, d);
        }
      }
      const broken = [...next.values()].flatMap((d) => strong(d)).find((id) => !next.has(id));
      res.setHeader("content-type", "application/json");
      if (broken) {
        res.statusCode = 409;
        return res.end(JSON.stringify({ error: { description: `references non-existent document "${broken}"` } }));
      }
      lake.clear();
      next.forEach((d, id) => lake.set(id, d));
      res.end(JSON.stringify({ transactionId: "t", results: mutations.map(() => ({ id: "x", operation: "create" })) }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

const DOCS: Doc[] = [
  // Points forward: its targets come later in the file.
  { _id: "set1", _type: "featuredSongs", _rev: "a", _updatedAt: "then", _createdAt: "2026-01-01T00:00:00Z", songs: [{ _key: "k1", post: { _type: "reference", _ref: "post1" } }, { _key: "k2", post: { _type: "reference", _ref: "post2" } }] },
  { _id: "post1", _type: "post", title: "Ñandú 🎵", author: { _ref: "author1" }, cover: { _type: "image", asset: { _type: "reference", _ref: "image-abc-10x10-jpg" } } },
  { _id: "post2", _type: "post", author: { _type: "reference", _ref: "author1" }, related: { _type: "reference", _ref: "gone", _weak: true } },
  { _id: "author1", _type: "author" },
  { _id: "drafts.post2", _type: "post", author: { _type: "reference", _ref: "author1" } },
  { _id: "memberPrivate.m1", _type: "memberPrivate", passwordHash: "$2a$10$x", notes: ["uno", "dos"] },
  { _id: "rehearsalMixAudio.post1", _type: "rehearsalMixAudio", items: [{ _key: "m", audioFile: { _type: "file", asset: { _type: "reference", _ref: "file-def-mp3" } } }] },
  { _id: "image-abc-10x10-jpg", _type: "sanity.imageAsset", assetId: "abc", extension: "jpg", mimeType: "image/jpeg", path: "images/ebb8vcnk/production/abc-10x10.jpg", sha1hash: "abc", size: 3, url: "https://cdn.sanity.io/images/ebb8vcnk/production/abc-10x10.jpg", metadata: { dimensions: { _type: "sanity.imageDimensions", width: 10, height: 10, aspectRatio: 1 } } },
  { _id: "file-def-mp3", _type: "sanity.fileAsset", assetId: "def", extension: "mp3", mimeType: "audio/mpeg", path: "files/ebb8vcnk/production/def.mp3", sha1hash: "def", size: 3, url: "https://cdn.sanity.io/files/ebb8vcnk/production/def.mp3" },
];

describe("a nightly copy", () => {
  it("restores through Sanity's importer, hidden documents, drafts and assets included", async () => {
    async function* source() { yield new TextEncoder().encode(DOCS.map((d) => JSON.stringify(d)).join("\n") + "\n"); }
    const copy = (await collectExport(source())).gzip;

    const client = createClient({ projectId: "scbxomq9", dataset: "restore-drill-test", apiVersion: "2025-02-19", token: "t", useCdn: false, apiHost: url, useProjectHostname: false });
    const done = await sanityImport(Readable.from([copy]), { client, operation: "create", allowAssetsInDifferentDataset: true, allowFailingAssets: true } as never);
    expect(done).toMatchObject({ numDocs: DOCS.length });

    const restored = new Map([...lake].map(([id, d]) => [id, d]));
    expect(compareDocuments(readDocuments(copy), restored)).toEqual({ same: DOCS.length, missing: [], different: [], extra: [] });
  });
});

describe("compareDocuments", () => {
  const as = (...docs: Doc[]) => new Map(docs.map((d) => [d._id, d]));
  it("sees a lost, a changed and an extra document", () => {
    const r = compareDocuments(as({ _id: "a", n: 1 }, { _id: "b", n: 1 }, { _id: "c", ref: { _ref: "a", _weak: true } }), as({ _id: "b", n: 2 }, { _id: "c", ref: { _ref: "a" } }, { _id: "z" }));
    expect(r).toEqual({ same: 0, missing: ["a"], different: ["b", "c"], extra: ["z"] });
  });
  it("forgives only what the importer adds", () => {
    expect(compareDocuments(as({ _id: "a", _rev: "1", l: [{ x: { _ref: "q" } }] }), as({ _id: "a", _rev: "2", l: [{ _key: "k", x: { _ref: "q", _type: "reference" } }] })).same).toBe(1);
    expect(compareDocuments(as({ _id: "a", l: [{ _key: "old" }] }), as({ _id: "a", l: [{ _key: "new" }] })).different).toEqual(["a"]);
  });
});
