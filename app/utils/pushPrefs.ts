// The push switches as the server reads them (N-P1 D5; N-N1 D9; N-N2). Pure: no imports, so a route can
// resolve them without pulling the push sender (and Firebase) into its module graph.
//
// ONE reading, used everywhere a push switch is decided or shown: `sendPush`'s preference filter
// (`optedIn`, through `push.ts`), `setOwnNotifPrefs`' echo, `GET /api/app/v1/me/settings`' `pushPrefs`
// and the `push-prefs` door's answer. Unset is on. `assignments`, `proposals` and `reminders` are off only
// when stored `false`; `setlist` is off only when stored `"off"` (the legacy `"assigned"` reads as on).
//
// N-N2 (Frank 2026-12-11: «Quiero que los avisos puedan ser push para todo, pero completamente configurables.
// Por default que estén encendidos»): Jóvenes' five categories, each off only when stored `false`, exactly as
// the first three. Their aviso is kept with `ministry: "jovenes"` (`categoryMinistry`). Oasis Kids' one category,
// `kidsAssigned` (a Sunday published or changed, Frank 2026-12-21: «solo push y aviso»), likewise, as Kids'.

export type WorshipCategory = "assignments" | "setlist" | "proposals" | "reminders";
export type JovenesCategory = "jovenesAssigned" | "jovenesDates" | "jovenesClasses" | "jovenesReminders" | "jovenesMusic";
export type KidsCategory = "kidsAssigned";
export type NotifCategory = WorshipCategory | JovenesCategory | KidsCategory;

/** Jóvenes' push categories (N-N2), in the order a client shows them. */
export const JOVENES_PUSH_FIELDS = [
  "jovenesAssigned",
  "jovenesDates",
  "jovenesClasses",
  "jovenesReminders",
  "jovenesMusic",
] as const satisfies readonly JovenesCategory[];

/** Every push category, in the order a client shows them (Alabanza's four, then Jóvenes'). */
export const PUSH_PREF_FIELDS = [
  "assignments",
  "proposals",
  "reminders",
  "setlist",
  ...JOVENES_PUSH_FIELDS,
  "kidsAssigned",
] as const satisfies readonly NotifCategory[];

export type PushPrefs = Record<NotifCategory, boolean>;

/** The ministry an aviso of this category is kept under (ADR-0093: it only tags and counts). */
export function categoryMinistry(category: NotifCategory): "worship" | "jovenes" | "kids" {
  if (category === "kidsAssigned") return "kids";
  return (JOVENES_PUSH_FIELDS as readonly string[]).includes(category) ? "jovenes" : "worship";
}

/** Every switch resolved from a stored `notifPrefs` (anything else reads as all on). */
export function resolvedPushPrefs(prefs: unknown): PushPrefs {
  const p = (prefs && typeof prefs === "object" && !Array.isArray(prefs) ? prefs : {}) as Record<string, unknown>;
  return {
    assignments: p.assignments !== false,
    proposals: p.proposals !== false,
    reminders: p.reminders !== false,
    setlist: (p.setlist ?? "all") !== "off",
    jovenesAssigned: p.jovenesAssigned !== false,
    jovenesDates: p.jovenesDates !== false,
    jovenesClasses: p.jovenesClasses !== false,
    jovenesReminders: p.jovenesReminders !== false,
    jovenesMusic: p.jovenesMusic !== false,
    kidsAssigned: p.kidsAssigned !== false,
  };
}

/** Whether a member with these stored preferences gets a push of this category. */
export function optedIn(prefs: unknown, category: NotifCategory): boolean {
  return resolvedPushPrefs(prefs)[category];
}
