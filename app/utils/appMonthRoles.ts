// The native app's «Roles del mes» (Frank 2026-12-26): one month's services with everyone who serves, so an
// admin reads the whole month on one screen instead of opening each service. The web's own
// (`servicesOverviewModel.ts`) shows the same cards from what the board already read.
//
// NEUTRAL module (no client, no I/O): the route fetches `monthRolesQuery` and hands the rows here. Published and
// unpublished alike, each saying which it is, which is why only the admin door may answer it. Names and two marks per
// person («tú», «marcó que no puede»), never an id.

import { serviceHeadOf, seatNames, type AppDraftService } from "./appServiceMessages";
import { compareServiceTime } from "./serviceTime";
import { DEFAULT_INSTRUMENT_SEATS, normalizeSeatName } from "@/app/components/admin/seatModel";

type PersonRow = { _id?: unknown; name?: unknown; days?: unknown } | null;
type SeatRow = { seat?: unknown; _id?: unknown; name?: unknown; days?: unknown } | null;

/** A row of `monthRolesQuery`. */
export type MonthRoleRow = {
  _id?: unknown;
  _type?: unknown;
  service_name?: unknown;
  time?: unknown;
  date?: unknown;
  published?: unknown;
  leads?: PersonRow[] | null;
  bgvs?: PersonRow[] | null;
  chorus?: PersonRow[] | null;
  band?: SeatRow[] | null;
  booth?: SeatRow[] | null;
};

/** `mine`: the admin reading it. `away`: they marked that day as one they cannot serve (never said of a past day). */
export type AppMonthPerson = { name: string; mine: boolean; away: boolean };
export type AppMonthSeat = AppMonthPerson & { seat: string };

export type AppMonthRoles = AppDraftService & {
  published: boolean;
  /** The voices again, each with its marks. `leads`, `bgvs` and `chorus` stay for the 1.2.0 apps, which read only names. */
  voices: { lead: AppMonthPerson[]; bgv: AppMonthPerson[]; coro: AppMonthPerson[] };
  band: AppMonthSeat[];
  booth: AppMonthSeat[];
};

/** The planner's row order; a seat it does not know follows, as stored. */
const rank = (seat: string) => {
  const at = DEFAULT_INSTRUMENT_SEATS.indexOf(seat);
  return at < 0 ? DEFAULT_INSTRUMENT_SEATS.length : at;
};

/** Who is reading, and from which day a mark still matters. */
export type MonthRolesReader = { viewerId: string | null; today: string };

function person(row: PersonRow, date: string, reader: MonthRolesReader): AppMonthPerson | null {
  const [name] = seatNames([row]);
  if (!row || !name) return null;
  return {
    name,
    mine: reader.viewerId !== null && row._id === reader.viewerId,
    away: date >= reader.today && Array.isArray(row.days) && row.days.includes(date),
  };
}

const peopleOf = (rows: PersonRow[] | null | undefined, date: string, reader: MonthRolesReader): AppMonthPerson[] =>
  (Array.isArray(rows) ? rows : []).flatMap((row) => person(row, date, reader) ?? []);

function seatsOf(rows: SeatRow[] | null | undefined, date: string, reader: MonthRolesReader): AppMonthSeat[] {
  return (Array.isArray(rows) ? rows : [])
    .flatMap((row) => {
      const who = person(row, date, reader);
      return who ? [{ seat: normalizeSeatName(typeof row?.seat === "string" ? row.seat : ""), ...who }] : [];
    })
    .sort((a, b) => rank(a.seat) - rank(b.seat));
}

const KIND_ORDER = { saturday: 0, sunday: 1, special: 2 } as const;

/** The month's services in the board's order: date, then Saturday, Sunday and the specials by time. */
export function buildAppMonthRoles(rows: MonthRoleRow[] | null | undefined, reader: MonthRolesReader): AppMonthRoles[] {
  return (Array.isArray(rows) ? rows : [])
    .flatMap((row) => {
      const head = serviceHeadOf(row);
      if (!head) return [];
      const voices = {
        lead: peopleOf(row.leads, head.date, reader),
        bgv: peopleOf(row.bgvs, head.date, reader),
        coro: peopleOf(row.chorus, head.date, reader),
      };
      return [
        {
          ...head,
          published: row.published !== false,
          leads: voices.lead.map((p) => p.name),
          bgvs: voices.bgv.map((p) => p.name),
          chorus: voices.coro.map((p) => p.name),
          voices,
          band: seatsOf(row.band, head.date, reader),
          booth: seatsOf(row.booth, head.date, reader),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        compareServiceTime(a.time, b.time) ||
        a.title.localeCompare(b.title),
    );
}
