// «Roles del mes» on the Servicios board: the services the month filter is showing,
// as the month editor's grid (dates across, seats down), READ ONLY; the cards read
// the same columns and rows. This module decides the shape; `ServicesOverview.tsx` only paints it.
//
// Why a separate read model rather than `PlannerGrid` in a read-only mode:
// `PlannerGrid` is the month EDITOR — controlled by `MonthGenerator`, one month
// per mount, and every cell is a write affordance. The board's filter spans any
// number of months, and this view must not be able to write anything at all.
// What it does share with the editor is the part that has to agree: the seat
// rows (`buildRows`, `instrumentSeatDef`/`fohSeatDef`) and which rows a service
// type has at all (`rowAppliesTo` — a Saturday has no Coro).

import { compareServiceTime } from "@/app/utils/serviceTime";
import { isWorshipNight } from "@/app/utils/serviceFormat";
import { displayMemberName } from "@/app/utils/memberRuleNames";
import { buildRows, rowAppliesTo, type GridRow } from "./plannerModel";
import { fohSeatDef, instrumentSeatDef } from "./seatModel";
import { SERVICE_LABEL, type ServiceRole, type ServiceType } from "./serviceCardModel";

export interface OverviewColumn {
  id: string;
  /** `YYYY-MM-DD` — render at local noon, never `new Date(date)`. */
  date: string;
  type: ServiceType;
  /** «Domingo» / «Sábado» / «Especial» / «Noche de alabanza». */
  typeLabel: string;
  /** Specials only. */
  serviceName?: string;
  /** Specials only, `HH:mm` — display and order, never identity. */
  time?: string;
  /** `published === false` — the board's «Borrador». */
  draft: boolean;
}

export interface OverviewMonth {
  /** `YYYY-MM` */
  month: string;
  /** How many consecutive columns belong to it. */
  span: number;
}

/** One person in a seat of «Roles del mes». */
export interface OverviewPerson {
  name: string;
  /** The admin reading it. */
  mine: boolean;
  /** They marked that day as one they cannot serve; never said of a past day. */
  away: boolean;
}

/** What the marks need; without it nobody is marked (`members` not read yet: the board says so itself). */
export interface OverviewReader {
  viewerId?: string;
  members: readonly { _id: string; unavailableDates?: string[] }[];
  todayIso: string;
}

export interface ServicesOverviewModel {
  columns: OverviewColumn[];
  rows: GridRow[];
  months: OverviewMonth[];
  /** Names seated in one cell, in stored order; `null` = the row does not exist on that service type. */
  names: (columnId: string, rowId: string) => string[] | null;
  /** The same seats with who is «tú» and who marked that they cannot. */
  people: (columnId: string, rowId: string) => OverviewPerson[] | null;
}

const TYPE_ORDER: Record<ServiceType, number> = { saturday_role: 0, sunday_role: 1, special_role: 2 };

function compareRoles(a: ServiceRole, b: ServiceRole): number {
  return (
    a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) ||
    TYPE_ORDER[a._type] - TYPE_ORDER[b._type] ||
    compareServiceTime(a.time, b.time) ||
    (a.service_name ?? "").localeCompare(b.service_name ?? "") ||
    a._id.localeCompare(b._id)
  );
}

const key = (columnId: string, rowId: string) => `${columnId}|${rowId}`;

export function buildServicesOverview(roles: readonly ServiceRole[], reader?: OverviewReader): ServicesOverviewModel {
  const sorted = [...roles].sort(compareRoles);
  const rows: GridRow[] = buildRows();
  const rowIds = new Set(rows.map((row) => row.id));
  const cells = new Map<string, OverviewPerson[]>();
  const away = new Map((reader?.members ?? []).map((m) => [m._id, new Set(m.unavailableDates ?? [])]));

  const seat = (role: ServiceRole, rowId: string, member: ServiceRole["leads"][number]) => {
    const name = displayMemberName(member);
    if (!name) return;
    const date = role.date.slice(0, 10);
    const list = cells.get(key(role._id, rowId)) ?? [];
    list.push({
      name,
      mine: !!reader?.viewerId && member._id === reader.viewerId,
      away: !!reader && date >= reader.todayIso && !!away.get(member._id)?.has(date),
    });
    cells.set(key(role._id, rowId), list);
  };
  // A stored instrument/FOH label the default rows do not carry (a "Sax", a
  // second console role) gets its own row, as in the month editor. One
  // difference, harmless for reading: labels go through `normalizeSeatName`, so
  // a stored "bass" lands on the «Bass» row, where the editor (exact
  // `normalizeLabel`) would show a second «bass» row. And a Saturday keeps no
  // Coro row even if a stray `Chorus` was stored on one — `rowAppliesTo`.
  const extraRow = (def: { id: string; label: string; category: GridRow["category"] }) => {
    if (rowIds.has(def.id)) return;
    rows.push({ id: def.id, label: def.label, category: def.category, target: 1 });
    rowIds.add(def.id);
  };

  const columns: OverviewColumn[] = sorted.map((role) => {
    const id = role._id;
    for (const m of role.leads ?? []) seat(role, "lead", m);
    for (const m of role.bgvs ?? []) seat(role, "bgv", m);
    for (const m of role.chorus ?? []) seat(role, "coro", m);
    for (const item of role.instruments ?? []) {
      if (!item.person || !item.instrument?.trim()) continue;
      const def = instrumentSeatDef(item.instrument);
      extraRow(def);
      seat(role, def.id, item.person);
    }
    for (const item of role.foh ?? []) {
      if (!item.person || !item.role?.trim()) continue;
      const def = fohSeatDef(item.role);
      extraRow(def);
      seat(role, def.id, item.person);
    }
    const special = role._type === "special_role";
    return {
      id,
      date: role.date.slice(0, 10),
      type: role._type,
      typeLabel: isWorshipNight(role) ? "Noche de alabanza" : SERVICE_LABEL[role._type],
      ...(special && role.service_name?.trim() ? { serviceName: role.service_name.trim() } : {}),
      ...(special && role.time ? { time: role.time } : {}),
      draft: role.published === false,
    };
  });

  const months: OverviewMonth[] = [];
  for (const column of columns) {
    const month = column.date.slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.month === month) last.span += 1;
    else months.push({ month, span: 1 });
  }

  const typeById = new Map(columns.map((c) => [c.id, c.type]));
  const people = (columnId: string, rowId: string): OverviewPerson[] | null => {
    const type = typeById.get(columnId);
    const row = rows.find((r) => r.id === rowId);
    if (!type || !row || !rowAppliesTo(row, { type })) return null;
    return cells.get(key(columnId, rowId)) ?? [];
  };
  return {
    columns,
    rows,
    months,
    people,
    names: (columnId, rowId) => people(columnId, rowId)?.map((p) => p.name) ?? null,
  };
}
