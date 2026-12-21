import "server-only";

import { commitMemberUnguarded } from "@/app/utils/memberPrivateWrite";
import { NOTIFY_PREF_FIELD, resolvedEmailPrefs, type NotifyKind } from "@/app/utils/notifyPrefs";
import { JOVENES_PUSH_FIELDS, resolvedPushPrefs } from "@/app/utils/pushPrefs";

/**
 * A member's own notification preferences — the ONE writer of `notifPrefs` from the member's side
 * (N-PF1 D1). Moved verbatim out of `PATCH /api/me/notif-prefs`; called by that route and by the
 * native app's `POST /api/app/v1/me/email-prefs` and `POST /api/app/v1/me/push-prefs` (N-N1 D9). The caller authenticates and passes the member id
 * from its own session; this module never reads a session.
 *
 * It sends nothing. It is a `*Commit` module, so it is listed in `DELIVERY_CAPABLE_IMPORTS` (F5) and
 * its routes take the wrapped form.
 */

const EMAIL_KINDS = Object.keys(NOTIFY_PREF_FIELD) as NotifyKind[];

/** The five per-kind field names, in `NOTIFY_PREF_FIELD` order. */
export const EMAIL_PREF_FIELDS = EMAIL_KINDS.map((kind) => NOTIFY_PREF_FIELD[kind]);

export interface PrefsOutcome {
  status: number;
  body: Record<string, unknown>;
}

export async function setOwnNotifPrefs(memberId: string, raw: unknown): Promise<PrefsOutcome> {
  const body = (raw && typeof raw === "object" ? raw : {}) as {
    email?: unknown;
    assignments?: unknown;
    proposals?: unknown;
    reminders?: unknown;
    setlist?: unknown;
  } & Record<string, unknown>;

  const patch: Record<string, unknown> = {};
  if (typeof body.email === "boolean")       patch["notifPrefs.email"]       = body.email;
  if (typeof body.assignments === "boolean") patch["notifPrefs.assignments"] = body.assignments;
  if (typeof body.proposals === "boolean")   patch["notifPrefs.proposals"]   = body.proposals;
  if (typeof body.reminders === "boolean")   patch["notifPrefs.reminders"]   = body.reminders;
  if (typeof body.setlist === "boolean")     patch["notifPrefs.setlist"]     = body.setlist ? "all" : "off";
  // N-N2: Jóvenes' five push switches, each a plain boolean (off only when stored `false`).
  for (const field of [...JOVENES_PUSH_FIELDS, "kidsAssigned"] as const) {
    const value = body[field];
    if (typeof value === "boolean") patch[`notifPrefs.${field}`] = value;
  }
  for (const kind of EMAIL_KINDS) {
    const field = NOTIFY_PREF_FIELD[kind];
    const value = body[field];
    if (typeof value === "boolean") patch[`notifPrefs.${field}`] = value;
  }

  if (Object.keys(patch).length === 0) {
    return { status: 400, body: { error: "no valid preference fields" } };
  }

  // On whichever document holds the person's data (ADR-0095); last write wins, as it always did.
  const res = await commitMemberUnguarded(memberId, () => ({ setIfMissing: { notifPrefs: {} }, set: patch }));
  if (!res.ok && res.reason === "not_found") return { status: 404, body: { error: "Not found" } };
  if (!res.ok) return { status: 409, body: { error: "conflict" } };
  const doc = res.doc ?? {};

  const p = (doc as { notifPrefs?: Record<string, unknown> }).notifPrefs ?? {};
  // The email values are RESOLVED through the shared resolver, never echoed raw:
  // with no data migration the five fields are unset for anyone who opted out of
  // the legacy `email`, and an unset boolean would render as its `true` default —
  // five switches ON for a member receiving nothing.
  const emailPrefs = resolvedEmailPrefs(p);

  return {
    status: 200,
    body: {
      // `email` is the RAW legacy fallback, echoed for whoever writes it — it is not
      // "does this member get mail". That question is only ever answered per type,
      // by `wantsNotification`, in `emailPrefs` below.
      email:       p.email !== false,
      // Every push switch through the one reader `sendPush` filters by (N-N1 D9).
      ...resolvedPushPrefs(p),
      ...emailPrefs,
    },
  };
}
