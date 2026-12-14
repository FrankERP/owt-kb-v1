// The origin key of a deployment (N-N1 D4): a Sanity id cannot hold a URL, so the avisos' read state and the
// activity record's notice fields (MA2 D2) name an origin by one of three words. Pure; shared by
// `memberNoticeCommit.ts` (which re-exports it) and the activity writer, so neither imports the other.

import { LOCAL_ORIGIN, PREVIEW_ORIGIN, PRODUCTION_ORIGIN } from "@/app/mcp/oauth/origin";

export type OriginKey = "production" | "preview" | "local";

export const ORIGIN_KEYS: readonly OriginKey[] = ["production", "preview", "local"];

/** The key of a canonical origin. Anything else, null included, has no key. */
export function originKey(origin: string | null | undefined): OriginKey | null {
  if (origin === PRODUCTION_ORIGIN) return "production";
  if (origin === PREVIEW_ORIGIN) return "preview";
  if (origin === LOCAL_ORIGIN) return "local";
  return null;
}
