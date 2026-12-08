// A-M5 «Disponibilidad»: one fictitious world for the projection, hygiene, door and contract tests.
// Every member id and conflict record id carries «XID», so a test can prove none of them crosses the wire.
// Fictitious people only (the repository is public).
import { vi } from "vitest";

import type { AppAvailabilityDoorDeps, AvailabilityRoleRead } from "@/app/utils/appAvailabilityDoor";
import type { AvailabilityMemberRow, AvailabilityRoleRow } from "@/app/utils/appAvailability";
import type { PanelRead } from "@/app/utils/availabilityFixCommit";

export const KEY = new TextEncoder().encode("availability-key-".repeat(3));
export const TODAY = "2026-12-10";
export const READ_AT = "2026-12-10T16:00:00.000Z";

export const ID = {
  anel: "m-anel-XID",
  beto: "m-beto-XID",
  caro: "m-caro-XID",
  dani: "m-dani-XID",
  eva: "m-eva-XID",
  /** Seated on R1, in conflict, but no longer in Alabanza: outside a worship admin's roster. */
  left: "m-left-XID",
  /** A Jóvenes-only member: in a super-admin's roster only. */
  kids: "m-jov-XID",
} as const;

export const R1 = "role-sat-1212";
export const R2 = "role-sun-1213";
export const R3 = "role-sat-1219";

const photo = (n: string) => `https://cdn.sanity.io/images/p/d/${n}.jpg?w=10`;

export const WORSHIP_ROSTER: AvailabilityMemberRow[] = [
  { _id: ID.anel, member_name: "Anel Paz", alias: "Anel", photoUrl: photo("anel"), unavailableDates: ["2026-12-12", "2026-12-26", "2026-11-01"], unavailabilityNotes: [{ date: "2026-12-12", note: " Viaje " }] },
  { _id: ID.beto, member_name: "Beto Ruiz", unavailableDates: ["2026-12-19"], unavailabilityNotes: [] },
  { _id: ID.caro, member_name: "Carolina Dueñas", alias: "Caro", photoUrl: "https://lh3.googleusercontent.com/caro" },
  { _id: ID.dani, member_name: "Dani Luna", unavailableDates: ["2026-12-13"], unavailabilityNotes: [{ date: "2026-12-13", note: "Boda" }] },
  { _id: ID.eva, member_name: "Eva Sol", disabled: true },
];
export const ALL_ROSTER: AvailabilityMemberRow[] = [
  ...WORSHIP_ROSTER,
  { _id: ID.left, member_name: "Leo Ido", ministries: ["jovenes"], unavailableDates: ["2026-12-12"], unavailabilityNotes: [{ date: "2026-12-12", note: "Campamento" }] },
  { _id: ID.kids, member_name: "Kim Joven", ministries: ["jovenes"], unavailableDates: ["2026-12-20"] },
];
export const OUTSIDER_ROWS: AvailabilityMemberRow[] = [ALL_ROSTER[5]];

export const ROLES: AvailabilityRoleRow[] = [
  {
    _id: R1, _type: "saturday_role", date: "2026-12-12", published: true,
    lead: [ID.anel], bgv: [ID.beto], coro: [ID.left, null],
    instruments: [{ instrument: "Bass", person: ID.caro }, { instrument: "Drums", person: null }],
    foh: [{ role: "Audio", person: ID.dani }],
  },
  { _id: R2, _type: "sunday_role", date: "2026-12-13", published: false, lead: [ID.beto], bgv: [ID.anel], foh: [{ role: "Audio", person: ID.dani }] },
  { _id: R3, _type: "special_role", service_name: "Noche  de alabanza", time: "19:00", date: "2026-12-19", published: true, lead: [ID.caro] },
  { _id: "role-old", _type: "sunday_role", date: "2026-12-06", published: true, lead: [ID.anel] },
];

export const BREAK_S = `s:{"code":"twice","members":["${ID.caro}"]}`;
export const BREAK_M = `m:cap|${ID.caro}|2026-12|n`;

export const PANEL: PanelRead = {
  ok: true,
  blocked: null,
  open: [
    {
      recordId: "availabilityConflict.rec-anel-XID", recordRev: "rec-rev-1", roleId: R1, roleRev: "role-rev-1", memberId: ID.anel, date: "2026-12-12",
      serviceKind: "saturday_role", published: true, service: "Sábado 12 dic", person: "Anel",
      options: [
        { seats: [{ rowId: "lead", seat: "Lead", to: ID.beto, toName: "Beto Ruiz", movedFrom: "BGV" }, { rowId: "bgv", seat: "BGV", to: ID.caro, toName: "Caro" }] },
        { seats: [{ rowId: "lead", seat: "Lead", to: ID.dani, toName: "Dani Luna" }] },
      ],
    },
    {
      recordId: "availabilityConflict.rec-left-XID", recordRev: null, roleId: R1, roleRev: "role-rev-1", memberId: ID.left, date: "2026-12-12",
      serviceKind: "saturday_role", published: true, service: "Sábado 12 dic", person: "Leo Ido",
      options: [],
      none: { reason: "no_candidate", seats: [{ rowId: "coro", seat: "Coro" }] },
      fallbacks: [
        { seats: [{ rowId: "coro", seat: "Coro", to: ID.caro, toName: "Caro" }], breaks: [{ key: BREAK_S, line: "Caro cantaría dos veces el mismo fin." }, { key: BREAK_M, line: "Caro pasa su tope del mes." }] },
        // A11: a taker outside the roster and not seated on the role — the apply door could not reverse it.
        { seats: [{ rowId: "coro", seat: "Coro", to: ID.kids, toName: "Kim Joven" }], breaks: [{ key: `i:x|${ID.kids}`, line: "Kim no está en Alabanza." }] },
      ],
    },
  ],
  applied: [{ recordId: "availabilityConflict.rec-applied-XID", date: "2026-12-06", person: "Anel", service: "Domingo 6 dic", seats: [{ seat: "Bass", from: "Caro", to: null }, { seat: "Lead", from: "Anel", to: "Beto Ruiz" }] }],
  kept: [{ recordId: "availabilityConflict.rec-dani-XID", recordRev: "rec-rev-2", roleId: R2, memberId: ID.dani, date: "2026-12-13", serviceKind: "sunday_role", published: false, person: "Dani Luna", service: "Domingo 13 dic" }],
};

export const BLOCKED_PANEL: PanelRead = { ok: true, blocked: "incoherent", open: [], applied: [], kept: [] };

/** The role read the apply and keep doors make, per role. */
export const ROLE_READS: Record<string, AvailabilityRoleRead> = {
  [R1]: { seated: { _id: R1, date: "2026-12-12", members: [ID.anel, ID.beto, ID.left, ID.caro, ID.dani] }, meta: { _type: "saturday_role", published: true } },
  [R2]: { seated: { _id: R2, date: "2026-12-13", members: [ID.beto, ID.anel, ID.dani] }, meta: { _type: "sunday_role", published: true } },
};

/** Door deps over the world, every function a spy (the writers answer success unless overridden). */
export function worldDeps(over: Partial<AppAvailabilityDoorDeps> = {}) {
  let clock = Date.parse(READ_AT);
  const deps = {
    panel: vi.fn(async () => PANEL),
    roster: vi.fn(async (all: boolean) => (all ? ALL_ROSTER : WORSHIP_ROSTER)),
    roles: vi.fn(async () => ROLES),
    membersById: vi.fn(async (ids: string[]) => ALL_ROSTER.filter((m) => ids.includes(m._id))),
    role: vi.fn(async (roleId: string) => ROLE_READS[roleId] ?? { seated: null, meta: null }),
    apply: vi.fn(async () => ({ ok: true as const, status: 200, body: { ok: true, recorded: true } })),
    keep: vi.fn(async () => ({ ok: true as const, status: 200, body: { ok: true } })),
    sweep: vi.fn(async (o: { mode: "act" | "dry" }) => ({ ok: true, mode: o.mode, proposed: [], none: [], kept: [], gone: [], skipped: [], emailed: 0 })),
    acts: vi.fn(() => false),
    tokenKey: vi.fn(() => ({ ok: true as const, key: KEY })),
    todayIso: vi.fn(() => TODAY),
    now: vi.fn(() => clock++),
    log: vi.fn(),
    ...over,
  };
  return deps as typeof deps & AppAvailabilityDoorDeps;
}
