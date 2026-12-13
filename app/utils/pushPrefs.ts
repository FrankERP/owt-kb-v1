// The four push switches as the server reads them (N-P1 D5; N-N1 D9). Pure: no imports, so a route can
// resolve them without pulling the push sender (and Firebase) into its module graph.
//
// ONE reading, used everywhere a push switch is decided or shown: `sendPush`'s preference filter
// (`optedIn`, through `push.ts`), `setOwnNotifPrefs`' echo, `GET /api/app/v1/me/settings`' `pushPrefs`
// and the `push-prefs` door's answer. Unset is on. `assignments`, `proposals` and `reminders` are off only
// when stored `false`; `setlist` is off only when stored `"off"` (the legacy `"assigned"` reads as on).

export type NotifCategory = "assignments" | "setlist" | "proposals" | "reminders";

/** The four push categories, in the order a client shows them. */
export const PUSH_PREF_FIELDS = ["assignments", "proposals", "reminders", "setlist"] as const satisfies readonly NotifCategory[];

export type PushPrefs = Record<NotifCategory, boolean>;

/** The four switches resolved from a stored `notifPrefs` (anything else reads as all on). */
export function resolvedPushPrefs(prefs: unknown): PushPrefs {
  const p = (prefs && typeof prefs === "object" && !Array.isArray(prefs) ? prefs : {}) as Record<string, unknown>;
  return {
    assignments: p.assignments !== false,
    proposals: p.proposals !== false,
    reminders: p.reminders !== false,
    setlist: (p.setlist ?? "all") !== "off",
  };
}

/** Whether a member with these stored preferences gets a push of this category. */
export function optedIn(prefs: unknown, category: NotifCategory): boolean {
  return resolvedPushPrefs(prefs)[category];
}
