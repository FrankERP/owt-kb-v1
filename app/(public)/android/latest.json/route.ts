// What the Android app reads to tell whether a newer APK is out (ADR-0107, `AppUpdateChecker` in native/android core):
// `{versionCode, versionName, url}` of the latest GitHub release, or 204 with no body when there is none (or GitHub did
// not answer). Public like the /android page and made the same way: prerendered, made again at most every five
// minutes, no session, cookie, header, env or Sanity. The app compares versionCode and opens its own origin's page,
// never `url`; `url` is there for anyone else who reads this.

import { latestJson, readAndroidRelease } from "../androidRelease";

export const dynamic = "force-static";
// A literal, as Next requires for segment config; a test keeps it equal to RELEASE_REVALIDATE_SECONDS.
export const revalidate = 300;

const HEADERS = { "X-Robots-Tag": "noindex, nofollow" };

export async function GET(): Promise<Response> {
  const release = await readAndroidRelease();
  if (!release) return new Response(null, { status: 204, headers: HEADERS });
  return Response.json(latestJson(release), { headers: HEADERS });
}
