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

export const blobBackupStore: BackupStore = {
  async put(pathname, body, contentType, opts) {
    await put(pathname, body, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: opts?.overwrite ?? false });
  },
  async get(pathname) {
    // `useCache: false`: the check after an upload, and `latest.json`, must see the origin's bytes.
    const found = await get(pathname, { access: "private", useCache: false });
    return found?.statusCode === 200 ? found.stream : null;
  },
  async list(prefix) {
    const all: StoredBlob[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      for (const b of page.blobs) all.push({ pathname: b.pathname, size: b.size });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return all;
  },
  async del(pathnames) {
    await del(pathnames);
  },
};
