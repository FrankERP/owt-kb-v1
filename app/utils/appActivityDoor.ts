import "server-only";

// The iPhone's «Actividad» (N-A1, spec `docs/superpowers/specs/2026-12-10-native-activity-design.md`
// D2, D4): the web tab's rows (`readMemberActivity`, the one read) presented with no member id, email,
// grant id or event id — keys are 16-hex SHA-256 digests (stable and linkable, not secret, as N-SV1's).
// Admins only, decided on a FRESH read (`freshAdminAccess`); `all` (every ministry) from the fresh role.

import { createHash } from "node:crypto";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { instant, readMemberActivity, type ActivityRow, type MemberActivityDeps } from "@/app/utils/memberActivityRead";
import { appAvatarUrl } from "@/app/utils/appServices";

export interface AppActivityEvent {
  key: string;
  at: string;
  /** The stored provider, raw: the phone names it («Google», «Email», …). */
  via: string;
}

export interface AppActivityPerson {
  key: string;
  /** The alias when there is one, else the full name. */
  name: string;
  /** The full name, only when `name` is an alias. */
  fullName: string | null;
  photoUrl: string | null;
  lastSeen: string | null;
  lastLogin: string | null;
  lastAppUse: string | null;
  lastActive: string | null;
  loginCount: number;
  events: AppActivityEvent[];
}

export interface AppActivityBody {
  people: AppActivityPerson[];
}

export function activityKey(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 16);
}

/** A stored instant as strict ISO-8601 (`toISOString`), or null: the phone parses strictly, the server leniently. */
function isoOf(value: unknown): string | null {
  const ms = instant(value);
  return ms === null ? null : new Date(ms).toISOString();
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * The phone's body. Every field the phone decodes as required is coerced here, so one malformed stored row
 * (a member with no name, an event with no provider or time) cannot fail the whole screen: a nameless member
 * is left out, an event without a readable time is dropped, a missing provider is an empty word.
 */
export function presentAppActivity(rows: ActivityRow[]): AppActivityBody {
  return {
    people: rows.flatMap((row) => {
      const alias = textOf(row.alias);
      const fullName = textOf(row.member_name);
      const name = alias || fullName;
      if (!name) return [];
      return [
        {
          key: activityKey(row._id),
          name,
          fullName: alias && fullName ? fullName : null,
          photoUrl: appAvatarUrl(row.photoUrl),
          lastSeen: isoOf(row.lastSeen),
          lastLogin: isoOf(row.lastLogin),
          lastAppUse: isoOf(row.lastAppUse),
          lastActive: isoOf(row.lastActive),
          loginCount: row.loginCount,
          events: row.events.flatMap((e) => {
            const at = isoOf(e.timestamp);
            return at ? [{ key: activityKey(e._id), at, via: textOf(e.provider) }] : [];
          }),
        },
      ];
    }),
  };
}

export async function readAppActivity(session: AppSession, deps?: MemberActivityDeps): Promise<Response> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  let rows: ActivityRow[];
  try {
    rows = await readMemberActivity({ all: fresh.access.role === "super-admin" }, deps);
  } catch {
    // A missing token on either side, a null origin, a failed or malformed read: nothing proven (D2).
    return appUnavailableResponse();
  }
  return jsonNoStore(presentAppActivity(rows), 200);
}
