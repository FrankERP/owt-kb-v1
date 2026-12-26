import { unstable_cache } from "next/cache";
import { NextResponse } from "next/server";

import { backupIsFresh, latestPath } from "@/app/utils/sanityBackup";
import { backupStoreConfigured, blobBackupStore } from "@/app/utils/sanityBackupStore";
import { dataset } from "@/sanity/env";

// «Did a good backup happen lately?» for an outside monitor (ADR-0098, ADR-0100). The backup route mails
// when a night FAILS; only something outside notices a night that never RAN.
//
// The store is read once an hour for everybody (`unstable_cache` is shared by all instances), and each
// instance asks that cache once every ten minutes, whatever it answers. The second part matters when the store
// fails: Next then serves the old value and retries on EVERY request. Each read is one of Hobby's 10,000 free monthly operations, and running out blocks the store for 30 days.
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const readLatest = unstable_cache(
  async (): Promise<string> => {
    const stream = await blobBackupStore(AbortSignal.timeout(10_000)).get(latestPath(dataset));
    // Thrown, not returned: an absent copy must not be remembered for an hour.
    if (!stream) throw new Error("no backup yet");
    return new Response(stream).text();
  },
  ["sanity-backup-latest"],
  { revalidate: 3600 },
);

export async function handleBackupHealth(read: () => Promise<string>, now: number = Date.now()): Promise<NextResponse> {
  let ok = false;
  try {
    ok = backupIsFresh(JSON.parse(await read()), now);
  } catch {
    ok = false;
  }
  return NextResponse.json(ok ? { ok: true } : { ok: false, failed: "backup" }, {
    status: ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

/** One answer for `ms`, good or bad, shared by whoever asks meanwhile. */
export function atMostEvery(ms: number, read: () => Promise<string>, now: () => number = Date.now): () => Promise<string> {
  let last: { at: number; answer: Promise<string> } | null = null;
  return () => {
    if (!last || now() - last.at >= ms) last = { at: now(), answer: read() };
    return last.answer;
  };
}

const read = atMostEvery(10 * 60_000, () => (backupStoreConfigured() ? readLatest() : Promise.reject(new Error("no store"))));
export const GET = () => handleBackupHealth(read);
