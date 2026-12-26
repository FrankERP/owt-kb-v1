// The nightly copy of the Sanity dataset (ADR-0098, docs/BACKUPS.md).
//
// WHY: Sanity's Free plan has no backups and keeps document history for days, so one bad script or
// one wrong delete was unrecoverable. This streams the whole dataset out of Sanity's export API and
// puts it in a PRIVATE Vercel Blob store, a different company from the one it protects against.
//
// WHAT IS IN IT: every document the read token sees, drafts and hidden (dotted) ones included, as the
// raw NDJSON `sanity datasets import --allow-assets-in-different-dataset` takes back. Member photos
// are bytes inside `memberPhoto` documents, so they are in it. Album covers (`sanity.imageAsset`) are
// copied once each, beside it. NOT in it: the rehearsal mixes' audio (~40 GB against 1 GB free); their
// source is Frank's SSD and `docs/REHEARSAL_MIXES.md` re-uploads them.
//
// WHAT MAKES IT A BACKUP AND NOT A FILE: after the upload the copy is read back from the store, unzipped
// and checked line by line against what was sent, and the number of documents is compared with what
// Sanity itself counts. A copy that fails any of it is an error, and old copies are pruned only after
// a good one. The answer holds counts only: the manual workflow prints it into public Actions logs.
//
// Pure of Next and of any SDK: every outside thing comes in through `BackupDeps`.

import { createHash, type Hash } from "node:crypto";
import { once } from "node:events";
import { createGunzip, createGzip } from "node:zlib";

/** How long a copy is kept. The privacy notice (`/privacidad`) promises this number: change both. */
export const KEEP_DAYS = 30;
/** However old, the newest copies are never deleted: a stopped cron must not empty the store. */
export const KEEP_AT_LEAST = 7;
/** Documents may be written while the export streams; more drift than this is a cut export. */
export const COUNT_TOLERANCE = 50;
/**
 * Hidden types a copy must hold. The count check cannot see a token that lost its access: Sanity then counts
 * and exports the same public documents. Without members it is not a backup, whatever the numbers say.
 */
export const REQUIRED_TYPES = ["teamMembers", "memberPrivate"] as const;
/** New covers copied per run. Each is one of Hobby's 2,000 monthly uploads; the rest wait a day. */
export const MAX_IMAGES_PER_RUN = 200;
const IMAGE_CONCURRENCY = 6;
/** Vercel Blob's free gigabyte. Past it Hobby BLOCKS the store for 30 days, so warn well before. */
export const STORE_LIMIT_BYTES = 1_000_000_000;
export const STORE_WARN_BYTES = 800_000_000;

export interface StoredBlob {
  pathname: string;
  size: number;
}

/** The slice of a private object store the backup uses (`sanityBackupStore.ts` is the real one). */
export interface BackupStore {
  put(pathname: string, body: Buffer, contentType: string): Promise<void>;
  /** The stored bytes, read from the origin and never from a cache. Null when absent. */
  get(pathname: string): Promise<ReadableStream<Uint8Array> | null>;
  list(prefix: string): Promise<StoredBlob[]>;
  del(pathnames: string[]): Promise<void>;
}

export interface BackupDeps {
  projectId: string;
  dataset: string;
  /** The export endpoint's answer, not yet read. */
  exportDataset: () => Promise<Response>;
  /** What Sanity counts, without system (`_.`) documents. */
  countDocuments: () => Promise<number>;
  fetchImage: (url: string) => Promise<Response>;
  store: BackupStore;
  now?: () => number;
  /** Copy no more covers after this moment (epoch ms). */
  imagesUntil: number;
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  projectId: string;
  dataset: string;
  file: string;
  documents: number;
  byType: Record<string, number>;
  /** Strong references to a document that is not in the copy. An import refuses these. */
  missingReferences: number;
  bytes: number;
  gzipBytes: number;
  sha256: string;
}

export interface BackupReport {
  ok: true;
  file: string;
  documents: number;
  missingReferences: number;
  gzipBytes: number;
  /** Covers and old copies; null when that part failed. The copy itself is good either way. */
  housekeeping: {
    images: { total: number; copied: number; pending: number; failed: number };
    kept: number;
    pruned: number;
    storedBytes: number;
    nearLimit: boolean;
  } | null;
  ms: number;
}

/** A failure with a short, publishable reason (no id, no text from a document). */
export class BackupError extends Error {
  constructor(readonly reason: string, detail?: string) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = "BackupError";
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every strong `_ref` under `value` (weak ones, and those into another dataset, block no import). */
export function strongRefs(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) strongRefs(v, out);
  else if (isRecord(value)) {
    if (typeof value._ref === "string" && value._weak !== true && value._dataset === undefined) out.add(value._ref);
    for (const v of Object.values(value)) strongRefs(v, out);
  }
  return out;
}

/** The lines of a byte stream, without their newline. Splits on bytes, so UTF-8 is never cut. */
export async function* ndjsonLines(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  let rest: Buffer[] = [];
  for await (const chunk of chunks) {
    let buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    for (let nl = buf.indexOf(10); nl !== -1; nl = buf.indexOf(10)) {
      const line = Buffer.concat([...rest, buf.subarray(0, nl)]).toString("utf8");
      rest = [];
      buf = buf.subarray(nl + 1);
      if (line.trim()) yield line;
    }
    if (buf.length) rest.push(Buffer.from(buf));
  }
  const last = Buffer.concat(rest).toString("utf8");
  if (last.trim()) yield last;
}

interface ImageAsset {
  id: string;
  url: string;
  extension: string;
}

interface Collected {
  gzip: Buffer;
  bytes: number;
  contentHash: string;
  documents: number;
  byType: Record<string, number>;
  missingReferences: number;
  /** Only images a song uses: these are kept for ever, so a person's photo must not be among them. */
  images: ImageAsset[];
}

/** Read the export to its end, checking each line, and return it compressed with what it holds. */
export async function collectExport(body: AsyncIterable<Uint8Array>): Promise<Collected> {
  const gzip = createGzip({ level: 9 });
  const out: Buffer[] = [];
  gzip.on("data", (c: Buffer) => out.push(c));
  const finished = once(gzip, "end");
  // Observed below by the `await`; this keeps an early throw from leaving it unhandled.
  finished.catch(() => {});

  const hash: Hash = createHash("sha256");
  const ids = new Set<string>();
  const refs = new Set<string>();
  const byType: Record<string, number> = {};
  const images: ImageAsset[] = [];
  const postRefs = new Set<string>();
  let bytes = 0;
  for await (const line of ndjsonLines(body)) {
    let doc: unknown;
    try {
      doc = JSON.parse(line);
    } catch {
      throw new BackupError("export_bad_line");
    }
    // The status is sent before the stream starts, so a failure half way is a 200 whose last line
    // is an error object (Sanity, Export API reference).
    if (isRecord(doc) && doc._id === undefined && doc.error !== undefined) throw new BackupError("export_error_line");
    if (!isRecord(doc) || typeof doc._id !== "string" || typeof doc._type !== "string") throw new BackupError("export_bad_line");
    // System documents (`_.groups.…`): made by Sanity, refused by an import, dropped by its own CLI too.
    if (doc._id.startsWith("_.")) continue;
    ids.add(doc._id);
    strongRefs(doc, refs);
    if (doc._type === "post") strongRefs(doc, postRefs);
    byType[doc._type] = (byType[doc._type] ?? 0) + 1;
    if (doc._type === "sanity.imageAsset" && typeof doc.url === "string" && typeof doc.extension === "string") {
      images.push({ id: doc._id, url: doc.url, extension: doc.extension });
    }
    const row = Buffer.from(line + "\n", "utf8");
    bytes += row.length;
    hash.update(row);
    if (!gzip.write(row)) await once(gzip, "drain");
  }
  gzip.end();
  await finished;
  let missingReferences = 0;
  for (const ref of refs) if (!ids.has(ref)) missingReferences++;
  return { gzip: Buffer.concat(out), bytes, contentHash: hash.digest("hex"), documents: ids.size, byType, missingReferences, images: images.filter((a) => postRefs.has(a.id)) };
}

/** Unzip a stored copy and return its documents' count and content hash: what a restore would read. */
export async function readBack(stream: AsyncIterable<Uint8Array>): Promise<{ documents: number; contentHash: string; sha256: string }> {
  const gunzip = createGunzip();
  const sha = createHash("sha256");
  const hash = createHash("sha256");
  const feed = (async () => {
    for await (const chunk of stream) {
      sha.update(chunk);
      if (!gunzip.write(chunk)) await once(gunzip, "drain");
    }
    gunzip.end();
  })().catch((err: unknown) => {
    gunzip.destroy(err instanceof Error ? err : new Error("read failed"));
  });
  let documents = 0;
  for await (const line of ndjsonLines(gunzip)) {
    const doc: unknown = JSON.parse(line);
    if (!isRecord(doc) || typeof doc._id !== "string") throw new BackupError("copy_bad_line");
    documents++;
    hash.update(line + "\n");
  }
  await feed;
  return { documents, contentHash: hash.digest("hex"), sha256: sha.digest("hex") };
}

/** `sanity/production/2026-12-26T080512Z` — sorts by time, and says it to a person. */
export function copyBase(dataset: string, at: Date): string {
  return `sanity/${dataset}/${at.toISOString().slice(0, 19).replace(/:/g, "")}Z`;
}

const COPY_NAME = /\/(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})Z\.ndjson\.gz$/;

/** When a copy was made, from its name; null for anything that is not a copy. */
export function copyTime(pathname: string): number | null {
  const m = COPY_NAME.exec(pathname);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return Number.isNaN(t) ? null : t;
}

/** The copies to delete: older than `KEEP_DAYS`, never one of the newest `KEEP_AT_LEAST`. */
export function copiesToPrune(pathnames: readonly string[], now: number): string[] {
  const copies = pathnames
    .map((p) => ({ p, t: copyTime(p) }))
    .filter((c): c is { p: string; t: number } => c.t !== null)
    .sort((a, b) => b.t - a.t);
  return copies.slice(KEEP_AT_LEAST).filter((c) => now - c.t > KEEP_DAYS * 86_400_000).map((c) => c.p);
}

export const latestPath = (dataset: string): string => `sanity/${dataset}/latest.json`;
const imagePath = (dataset: string, a: Pick<ImageAsset, "id" | "extension">): string => `sanity/${dataset}/images/${a.id}.${a.extension}`;

/** Copy the covers the store does not hold yet. A failed one is counted and retried tomorrow. */
async function copyImages(images: ImageAsset[], held: ReadonlySet<string>, deps: BackupDeps): Promise<{ copied: number; pending: number; failed: number; bytes: number }> {
  const now = deps.now ?? Date.now;
  // Only this dataset's own files on Sanity's CDN: the URL is a field anyone with the Studio can edit.
  const origin = `https://cdn.sanity.io/images/${deps.projectId}/${deps.dataset}/`;
  const missing = images.filter((a) => /^image-[A-Za-z0-9-]+$/.test(a.id) && /^[a-z0-9]{1,5}$/.test(a.extension) && a.url.startsWith(origin) && !held.has(imagePath(deps.dataset, a)));
  const queue = missing.slice(0, MAX_IMAGES_PER_RUN);
  let copied = 0;
  let failed = 0;
  let bytes = 0;
  const worker = async () => {
    for (let a = queue.shift(); a; a = queue.shift()) {
      if (now() >= deps.imagesUntil) return;
      try {
        const res = await deps.fetchImage(a.url);
        if (!res.ok) throw new Error(`status ${res.status}`);
        const body = Buffer.from(await res.arrayBuffer());
        await deps.store.put(imagePath(deps.dataset, a), body, res.headers.get("content-type") ?? "application/octet-stream");
        copied++;
        bytes += body.length;
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: IMAGE_CONCURRENCY }, worker));
  return { copied, failed, pending: missing.length - copied, bytes };
}

/** One backup, start to finish. Throws `BackupError` (or whatever the store threw) when there is no good copy. */
export async function runSanityBackup(deps: BackupDeps): Promise<BackupReport> {
  const now = deps.now ?? Date.now;
  const started = now();

  const before = await deps.countDocuments();
  const res = await deps.exportDataset();
  if (!res.ok || !res.body) throw new BackupError("export_http", String(res.status));
  const got = await collectExport(res.body as unknown as AsyncIterable<Uint8Array>);
  const after = await deps.countDocuments();
  // Without its token the export answers 200 with only the public documents, and a cut connection can
  // look like a clean end. The count, asked with the same token and failing closed, catches both.
  if (got.documents === 0 || got.documents < Math.min(before, after) - COUNT_TOLERANCE) {
    throw new BackupError("export_incomplete", `${got.documents} of ${after}`);
  }

  if (REQUIRED_TYPES.some((t) => !got.byType[t])) throw new BackupError("export_without_members");

  const base = copyBase(deps.dataset, new Date(started));
  const file = `${base}.ndjson.gz`;
  const sha256 = createHash("sha256").update(got.gzip).digest("hex");
  await deps.store.put(file, got.gzip, "application/gzip");

  const stored = await deps.store.get(file);
  if (!stored) throw new BackupError("copy_not_found");
  const check = await readBack(stored as unknown as AsyncIterable<Uint8Array>);
  if (check.sha256 !== sha256 || check.contentHash !== got.contentHash || check.documents !== got.documents) {
    throw new BackupError("copy_differs");
  }

  const manifest: BackupManifest = {
    version: 1,
    createdAt: new Date(started).toISOString(),
    projectId: deps.projectId,
    dataset: deps.dataset,
    file,
    documents: got.documents,
    byType: got.byType,
    missingReferences: got.missingReferences,
    bytes: got.bytes,
    gzipBytes: got.gzip.length,
    sha256,
  };
  const json = Buffer.from(JSON.stringify(manifest, null, 2));
  await deps.store.put(`${base}.json`, json, "application/json");
  // Last, so `/api/health/backup` only ever sees a copy that passed.
  await deps.store.put(latestPath(deps.dataset), json, "application/json");

  const done = {
    ok: true as const,
    file,
    documents: got.documents,
    missingReferences: got.missingReferences,
    gzipBytes: got.gzip.length,
  };
  // From here on there IS a good copy: covers and pruning are reported, they do not fail it.
  try {
    const held = await deps.store.list(`sanity/${deps.dataset}/`);
    const names = new Set(held.map((b) => b.pathname));
    const old = copiesToPrune([...names], now());
    const doomed = old.flatMap((p) => [p, p.replace(/\.ndjson\.gz$/, ".json")]).filter((p) => names.has(p));
    // Before the covers: this is the part `/privacidad` promises.
    if (doomed.length) await deps.store.del(doomed);
    const images = await copyImages(got.images, names, deps);
    const gone = new Set(doomed);
    const storedBytes = held.reduce((n, b) => n + (gone.has(b.pathname) ? 0 : b.size), 0) + images.bytes;
    return {
      ...done,
      housekeeping: {
        images: { total: got.images.length, copied: images.copied, pending: images.pending, failed: images.failed },
        kept: [...names].filter((p) => copyTime(p) !== null).length - old.length,
        pruned: old.length,
        storedBytes,
        nearLimit: storedBytes >= STORE_WARN_BYTES,
      },
      ms: now() - started,
    };
  } catch {
    return { ...done, housekeeping: null, ms: now() - started };
  }
}

/** Older than this, the last copy is a problem (one missed night plus Hobby's hour of slack). */
export const STALE_HOURS = 50;

/** Is the last good copy recent? Pure over the stored `latest.json`. */
export function backupIsFresh(manifest: unknown, now: number): boolean {
  if (!isRecord(manifest) || typeof manifest.createdAt !== "string") return false;
  const at = Date.parse(manifest.createdAt);
  return Number.isFinite(at) && now - at <= STALE_HOURS * 3_600_000;
}
