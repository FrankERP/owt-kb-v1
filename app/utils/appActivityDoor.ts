import "server-only";

// The iPhone's «Actividad» (N-A1, spec `docs/superpowers/specs/2026-12-10-native-activity-design.md`
// D2, D4): the web tab's rows (`readMemberActivity`, the one read) presented with no member id, email,
// grant id or event id — keys are 16-hex SHA-256 digests (stable and linkable, not secret, as N-SV1's).
// Admins only, decided on a FRESH read (`freshAdminAccess`); `all` (every ministry) from the fresh role.

import { createHash } from "node:crypto";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import {
  instant,
  readMemberActivity,
  type ActivityNotices,
  type ActivityRow,
  type MemberActivityDeps,
} from "@/app/utils/memberActivityRead";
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
  /** MA1 D5 (optional in Swift, so an older server still decodes). */
  webDays30: number;
  appDays30: number;
  activeDays30: number;
  countingSince: string | null;
  availabilityChangedAt: string | null;
  history: AppActivityHistoryItem[];
  /** MA2 D3 (optional in Swift): worship rows only; null when the avisos read failed. Ids are 16-hex digests. */
  notices?: ActivityNotices | null;
  historyMissesNotices?: boolean;
}

export interface AppActivityHistoryItem {
  /** 16 hex, stable across reads (no Sanity id). */
  id: string;
  kind: string;
  at: string;
  text: string;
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

/** MA2 D3: the row's avisos with every instant strict ISO; an item without a readable arrival is dropped. */
function presentNotices(notices: ActivityNotices | null | undefined): { notices?: ActivityNotices | null } {
  if (notices === undefined) return {};
  if (notices === null || !notices.app) return { notices };
  return {
    notices: {
      ...notices,
      byKind: notices.byKind.map((k) => ({ kind: textOf(k.kind), total: k.total, read: k.read })),
      items: notices.items.flatMap((n) => {
        const createdAt = isoOf(n.createdAt);
        if (!createdAt) return [];
        const readAt = isoOf(n.readAt);
        return [{ id: n.id, kind: textOf(n.kind), title: textOf(n.title), body: textOf(n.body), createdAt, read: n.read, readAt, readBy: readAt ? n.readBy : null }];
      }),
    },
  };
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
          webDays30: row.webDays30,
          appDays30: row.appDays30,
          activeDays30: row.activeDays30,
          countingSince: isoOf(row.countingSince),
          availabilityChangedAt: isoOf(row.availabilityChangedAt),
          history: row.history.flatMap((h) => {
            const at = isoOf(h.at);
            return at ? [{ id: h.id, kind: h.kind, at, text: h.text }] : [];
          }),
          ...presentNotices(row.notices),
          ...(row.historyMissesNotices !== undefined ? { historyMissesNotices: row.historyMissesNotices } : {}),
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
