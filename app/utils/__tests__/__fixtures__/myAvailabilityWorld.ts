// A fictitious member document for the «Mi disponibilidad» door tests and contract (M-D1). The fake commit
// enforces revisions the way the Content Lake does: a stale revision writes NOTHING and answers the
// conflict with the stored state. `beforeCommit` runs inside the commit, BEFORE the revision check — the
// race window another writer lands in.
import { vi } from "vitest";

import type { MemberAccess } from "@/app/utils/memberAccess";
import type { MyAvailabilityDoorDeps } from "@/app/utils/myAvailabilityDoor";
import type { OwnAvailability } from "@/app/utils/memberAvailabilityCommit";

export const TODAY = "2026-12-08";
export const LIMIT = "2027-12-08";
export const NOW = Date.UTC(2026, 11, 8, 18, 0, 0);

export const WORSHIP: MemberAccess = { active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
export const PASTOR: MemberAccess = {
  active: true,
  role: "member",
  ministries: ["jovenes"],
  managesMinistries: [],
  ministryRoles: [{ ministry: "jovenes", level: "member", groups: ["otro-nivel"] }] as MemberAccess["ministryRoles"],
};

export interface World {
  doc: (OwnAvailability & { _rev: string }) | null;
  commits: Array<{ rev: string; dates: string[]; notes: Array<{ _key: string; date: string; note: string }> }>;
  beforeCommit: Array<() => void>;
  deps: MyAvailabilityDoorDeps;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function world(
  stored: { dates?: unknown[]; notes?: unknown[] } = {},
  over: Partial<MyAvailabilityDoorDeps> = {},
): World {
  let rev = 1;
  const w: World = {
    doc: {
      _rev: "r1",
      unavailableDates: (stored.dates ?? []) as string[],
      unavailabilityNotes: (stored.notes ?? []) as OwnAvailability["unavailabilityNotes"],
    },
    commits: [],
    beforeCommit: [],
    deps: undefined as unknown as MyAvailabilityDoorDeps,
  };
  w.deps = {
    read: vi.fn(async () => (w.doc ? clone(w.doc) : null)),
    commit: vi.fn(async ({ rev: asserted, dates, notes }) => {
      w.beforeCommit.shift()?.();
      if (!w.doc || w.doc._rev !== asserted) return { ok: false as const, conflict: w.doc ? clone(w.doc) : null };
      w.doc.unavailableDates = dates;
      w.doc.unavailabilityNotes = notes;
      w.doc._rev = `r${++rev}`;
      w.commits.push({ rev: asserted, dates, notes });
      return { ok: true as const, state: clone(w.doc) };
    }),
    freshAccess: vi.fn(async () => WORSHIP),
    services: vi.fn(async () => [
      { date: "2026-12-12", tone: "sat" },
      { date: "2026-12-13", tone: "sun" },
      { date: "2026-12-24", tone: "special" },
    ]),
    meetings: vi.fn(async () => [] as string[]),
    horizon: () => ({ today: TODAY, limit: LIMIT }),
    now: () => NOW,
    log: vi.fn(),
    ...over,
  };
  return w;
}

/** Another writer (a Kids manager, the web) changes the stored arrays and bumps the revision. */
export function otherWriter(w: World, dates: string[], notes: OwnAvailability["unavailabilityNotes"] = []) {
  return () => {
    w.doc!.unavailableDates = dates;
    w.doc!.unavailabilityNotes = notes;
    w.doc!._rev = `${w.doc!._rev}x`;
  };
}
