"use client";

// «Visto por servicio» (MA1 D4): the web tells the server that this member opened a service —
// the hero card on mount, a folded card on its first open. Fire and forget: the server decides
// whether it counts (a worship member, a published worship service, not impersonating) and
// answers 204 either way, so nothing here reads the answer; who SERVES on it is decided when an
// admin reads the list. One call per role per 30 minutes per browser session, as the day ping
// does (`ActivityPing`), so scrolling back and forth costs no extra reads.

const KEY_PREFIX = "owt_seen_";
const TTL_MS = 30 * 60 * 1000;
/** Set by `scripts/dev-verify.ts` (read-only runner): any value turns these calls off for the tab. */
export const SERVICE_VIEW_OFF_KEY = "owt_seen_off";

export function recordServiceView(roleId: string | null | undefined): void {
  if (!roleId) return;
  const key = KEY_PREFIX + roleId;
  try {
    if (sessionStorage.getItem(SERVICE_VIEW_OFF_KEY)) return;
    const last = sessionStorage.getItem(key);
    if (last && Date.now() - Number(last) < TTL_MS) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // sessionStorage unavailable: send anyway, the server keeps one view per role.
  }
  fetch("/api/activity/service-view", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roleId }),
  }).catch(() => {
    // A lost view is not worth a retry or a message: the next open records it.
  });
}
