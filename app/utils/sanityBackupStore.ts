// The private Vercel Blob store behind the nightly backup (`sanityBackup.ts`, ADR-0098).
//
// On Vercel the SDK signs in by itself (OIDC plus the `BLOB_STORE_ID` that connecting the store to the
// project adds), so no long-lived key is stored anywhere. `access: "private"` on every write: the store
// is private too, and a private store refuses a public write, so a mistake here fails instead of leaking.
import "server-only";

import { del, get, list, put } from "@vercel/blob";

import type { BackupStore, StoredBlob } from "./sanityBackup";

/** Is a store connected to this deployment? */
export function backupStoreConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN);
}

/**
 * `abortSignal` bounds every call. The SDK repeats a failing request ten times with growing waits, about
 * 17 minutes in all: without a deadline a Blob outage kills the function before it can mail anybody.
 */
export const blobBackupStore = (abortSignal: AbortSignal): BackupStore => ({
  async put(pathname, body, contentType) {
    // Overwriting is for the SDK's own retry, when the first answer was lost: names carry the second.
    await put(pathname, body, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true, abortSignal });
  },
  async get(pathname) {
    // `useCache: false`: the check after an upload, and `latest.json`, must see the origin's bytes.
    const found = await get(pathname, { access: "private", useCache: false, abortSignal });
    return found?.statusCode === 200 ? found.stream : null;
  },
  async list(prefix) {
    const all: StoredBlob[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000, abortSignal });
      for (const b of page.blobs) all.push({ pathname: b.pathname, size: b.size });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return all;
  },
  async del(pathnames) {
    await del(pathnames, { abortSignal });
  },
});
