import { WORSHIP_AUDIENCE_GROQ_FILTER } from "@/app/ministries";
import { priv } from "@/app/utils/memberPrivateGroq";

export type SetlistPref = "all" | "assigned" | "off";

// Every seat type on the role schemas (sunday_role / saturday_role /
// special_role) that references a teamMember. Keep in sync with those schemas.
// Two array-of-reference seats expose `_ref` directly; the object seats nest it
// under `person`.
const ASSIGNED_SEAT_PATHS = [
  "Lead[]._ref",
  "BGVs[]._ref",
  "Chorus[]._ref",
  "instruments[].person._ref",
  "foh_team[].person._ref",
] as const;

/**
 * Build a GROQ expression returning the unique teamMember ids assigned to any
 * seat in role docs matching `roleFilter`. `roleFilter` is a trusted, code-owned
 * predicate (it may reference bound params like $day/$week); never pass user
 * input into it. Centralised so every notification path covers the same seats.
 */
export function assignedMemberRefsQuery(roleFilter: string): string {
  const spreads = ASSIGNED_SEAT_PATHS.map((p) => `...*[${roleFilter}].${p}`).join(",\n    ");
  return `array::unique([\n    ${spreads}\n  ][defined(@)])`;
}

/**
 * Per role matching `roleFilter`: its id, its service day (`coalesce(week, date)` — weekend roles
 * store `week`, specials `date`) and the unique member ids in ANY seat, from the same five paths as
 * `assignedMemberRefsQuery`. The availability proposals' cheap pre-check (ADR-0079). `roleFilter`
 * is a trusted, code-owned predicate, as above.
 */
export function assignedSeatsByRoleQuery(roleFilter: string): string {
  const seats = ASSIGNED_SEAT_PATHS.map((p) => `...coalesce(${p}, [])`).join(", ");
  return `*[${roleFilter}]{ _id, "date": coalesce(week, date), "members": array::unique([${seats}][defined(@)]) }`;
}

/**
 * The setlist push audience's three reads (N-P1 D9.3, `setlistPushAudiences`):
 * every worship member's `setlist` preference; each PUBLISHED service on `$days`
 * with the members on its five seats; and the preferences of those assignees by id
 * (`$assigned`, without the audience filter). Exported so test fixtures answer the
 * very strings the writer sends.
 */
export const SETLIST_PUSH_WORSHIP_QUERY = `*[_type == "teamMembers" && ${WORSHIP_AUDIENCE_GROQ_FILTER}]{ _id, "setlist": ${priv("notifPrefs.setlist")} }`;
export const SETLIST_PUSH_ASSIGNED_QUERY = assignedSeatsByRoleQuery(
  `_type in ["sunday_role","saturday_role","special_role"] && coalesce(week, date) in $days && published != false`,
);
export const SETLIST_PUSH_PREFS_QUERY = `*[_type == "teamMembers" && _id in $assigned]{ _id, "setlist": ${priv("notifPrefs.setlist")} }`;

/** Member ids present in `next` but not `prev`. */
export function addedAssignees(prev: string[], next: string[]): string[] {
  const prevSet = new Set(prev);
  return [...new Set(next)].filter((id) => !prevSet.has(id));
}

/** Recipients for a published setlist: all "all" members + "assigned" members who are assigned. */
export function setlistRecipientIds(
  members: { _id: string; setlist?: SetlistPref }[],
  assignedIds: string[]
): string[] {
  const assigned = new Set(assignedIds);
  return members
    .filter((m) => {
      const pref = m.setlist ?? "all"; // unset = opted-in to all (spec default)
      return pref === "all" || (pref === "assigned" && assigned.has(m._id));
    })
    .map((m) => m._id);
}

/** Tomorrow's date as YYYY-MM-DD in the given IANA tz. */
export function tomorrowDateStr(tz: string, now: Date = new Date()): string {
  const t = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return t.toLocaleDateString("sv", { timeZone: tz }); // sv → ISO YYYY-MM-DD
}
