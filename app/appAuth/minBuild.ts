// «Actualiza la app» (Fable review 2026-12-23, finding 7). The apps sent no version, so the server had
// no way to tell an old build that it can no longer read what the server sends: one new service kind
// and every phone still on App Store 1.0 would show «Backstage no responde». Now each request carries
// `X-App-Build`, and when a build is below the minimum for its platform `requireAppSession` answers
// 426 `upgrade_required`, which the apps turn into an «Actualiza Backstage» screen.
//
// The minimum is an env var per platform (docs/SECRETS.md). Unset, empty or unparseable: no minimum,
// so nothing changes until Frank sets one. A request WITHOUT the header (every build from before this)
// is never refused: an old build cannot show the screen anyway, and refusing it would only look like
// an outage. Set the minimum once most phones send the header.

export const UPGRADE_REQUIRED = {
  error: "Hay una versión nueva de Backstage. Actualízala para seguir usándola.",
  code: "upgrade_required",
} as const;

/** «68.1» → [68, 1]; anything else → null. */
export function parseBuild(raw: string | null | undefined): number[] | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!/^\d+(\.\d+){0,3}$/.test(t)) return null;
  return t.split(".").map((n) => Number(n));
}

/** Pure: is `build` lower than `min`, segment by segment (a missing segment is 0)? */
export function buildBelow(build: number[], min: number[]): boolean {
  const len = Math.max(build.length, min.length);
  for (let i = 0; i < len; i++) {
    const a = build[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

/**
 * Pure: should this request be told to update? The Mac Catalyst app signs in as the iPhone client but
 * numbers its builds on its own (Mac build 3.1 beside iPhone 68.1), so it sends `X-App-Platform: mac`
 * and is held to `APP_MIN_BUILD_MAC` instead; without that header an iPhone minimum would lock every Mac out.
 */
export function needsUpgrade(
  platform: "ios" | "android",
  header: string | null,
  env: Record<string, string | undefined> = process.env,
  platformHint: string | null = null,
): boolean {
  const mac = platform === "ios" && platformHint?.trim().toLowerCase() === "mac";
  const min = parseBuild(mac ? env.APP_MIN_BUILD_MAC : platform === "ios" ? env.APP_MIN_BUILD_IOS : env.APP_MIN_BUILD_ANDROID);
  if (!min) return false;
  const build = parseBuild(header);
  if (!build) return false;
  return buildBelow(build, min);
}
