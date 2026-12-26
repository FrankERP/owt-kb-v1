"use client";

// The five per-type email switches, shared by ProfilePanel (a member editing
// their own) and AdminPanel (a super-admin editing someone else's) so the copy
// and — more importantly — the RESOLUTION cannot drift between the two.
//
// One row is hidden rather than shown-and-inert: both emails "Propuestas" gates
// are addressed to `role in ["super-admin","admin"]`, so for a plain member that
// switch could never change anything they receive. The stored field is untouched
// — it is still resolved and still honoured — only the row is hidden.
//
// The switches must show the resolved preference, never the raw field. There was
// no data migration: a member who opted out of the legacy `notifPrefs.email`
// has all five fields unset, and an unset boolean renders as its `true` default.
// Since the legacy toggle is gone from both panels, rendering raw would show
// five switches ON to someone receiving nothing. `resolveEmailPrefs` runs the
// same `wantsNotification` every sender does.

import { wantsNotification } from "@/app/utils/notifyPrefs";
import Switch from "./Switch";
import { EMAIL_PREF_ROWS, type EmailPrefRow } from "@/app/utils/emailPrefRows";

// The rows live in a plain module (N-PE1 A3) so the native app's Personas door can read them on the
// server; re-exported here so every web importer keeps its import.
export { EMAIL_PREF_ROWS, type EmailPrefRow };

/** The roles the proposal emails are actually addressed to. */
const ADMIN_ROLES = new Set(["super-admin", "admin"]);


/**
 * The rows a member of this role may actually act on.
 *
 * `EMAIL_PREF_ROWS` stays the complete list — it is what `resolveEmailPrefs`
 * and `EmailPrefValues` are built from, and every one of the five fields is
 * still stored, resolved and honoured by the senders for every member. This
 * filters the RENDERED rows only.
 */
export function visibleEmailPrefRows(role: string | undefined): EmailPrefRow[] {
  return EMAIL_PREF_ROWS.filter((row) => !row.adminOnly || ADMIN_ROLES.has(role ?? ""));
}

// A complete map, one entry per row — deliberately NOT `Record<string, boolean>`.
// A partial bag is a type error here, not a silent default: the whole point of
// this module is that "absent" is resolved exactly once, in `wantsNotification`,
// before the value ever reaches a component.
export type EmailPrefValues = Record<(typeof EMAIL_PREF_ROWS)[number]["field"], boolean>;

/** Resolved value per field — the same fallback the senders apply. */
export function resolveEmailPrefs(prefs: unknown): EmailPrefValues {
  const out = {} as EmailPrefValues;
  for (const row of EMAIL_PREF_ROWS) out[row.field] = wantsNotification(prefs, row.kind);
  return out;
}

export default function EmailPrefToggles({
  values,
  onToggle,
  memberRole,
  showHints = true,
  busyField = null,
  disabled = false,
  layout = "compact",
}: {
  values: EmailPrefValues;
  onToggle: (field: string, next: boolean) => void;
  /**
   * The role of the member these switches belong to — required, so no caller can
   * forget it and silently show an admin-only row to everybody. In `AdminPanel`
   * it is the role currently selected in the form, so promoting someone to admin
   * reveals the row immediately.
   */
  memberRole: string;
  /** Second-person hint copy — on for the member's own panel, off when an admin edits someone else. */
  showHints?: boolean;
  /** Field whose save is in flight (that one switch is disabled). */
  busyField?: string | null;
  disabled?: boolean;
  /**
   * `compact` (the default) is the admin form's stack of small rows; `list` is the
   * member's own «Correos» section (the «millones» pass, 2026-10-26): hairline
   * rows, a 17 px label and a 14 px hint, the page's own list vocabulary
   * (`AccountList`). Same switches, same resolution — only the row changes.
   */
  layout?: "compact" | "list";
}) {
  const list = layout === "list";
  return (
    <div className={list ? "divide-y divide-ink/[0.10] border-y border-ink/[0.10]" : "space-y-3"}>
      {visibleEmailPrefRows(memberRole).map((row) => {
        // No fallback here: `values` is a complete EmailPrefValues, resolved once
        // by `wantsNotification` before it ever reaches this component.
        const on = values[row.field];
        return (
          // A label around it all: the words answer the finger too, not only the switch.
          <label key={row.field} className={`flex cursor-pointer items-center justify-between gap-4${list ? " py-4" : ""}`}>
            <span className="min-w-0">
              <span className={list ? "block font-body text-[17px] font-semibold text-ink" : "block font-body text-sm"}>{row.label}</span>
              {showHints && (
                <span className={list ? "block font-body text-sm leading-snug text-ink-muted" : "mt-0.5 block font-body text-xs text-mono-500"}>
                  {row.hint}
                </span>
              )}
            </span>
            <Switch
              aria-label={row.label}
              checked={on}
              disabled={disabled || busyField === row.field}
              onChange={(next) => onToggle(row.field, next)}
            />
          </label>
        );
      })}
    </div>
  );
}
