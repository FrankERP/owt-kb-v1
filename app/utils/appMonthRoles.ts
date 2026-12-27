// The native app's «Roles del mes» (Frank 2026-12-26): one month's services with everyone who serves, so an
// admin reads the whole month on one screen instead of opening each service. The web's «Pantalla completa»
// (`servicesOverviewModel.ts`) is the same view on a computer.
//
// NEUTRAL module (no client, no I/O): the route fetches `monthRolesQuery` and hands the rows here. Published and
// unpublished alike, each saying which it is, which is why only the admin door may answer it. Names only.

import { serviceHeadOf, seatNames, type AppDraftService } from "./appServiceMessages";
import { compareServiceTime } from "./serviceTime";
import { DEFAULT_INSTRUMENT_SEATS, normalizeSeatName } from "@/app/components/admin/seatModel";

type SeatRow = { seat?: unknown; name?: unknown } | null;

/** A row of `monthRolesQuery`. */
export type MonthRoleRow = {
  _id?: unknown;
  _type?: unknown;
  service_name?: unknown;
  time?: unknown;
  date?: unknown;
  published?: unknown;
  leads?: Array<{ name?: unknown } | null> | null;
  bgvs?: Array<{ name?: unknown } | null> | null;
  chorus?: Array<{ name?: unknown } | null> | null;
  band?: SeatRow[] | null;
  booth?: SeatRow[] | null;
};

export type AppMonthSeat = { seat: string; name: string };

export type AppMonthRoles = AppDraftService & {
  published: boolean;
  band: AppMonthSeat[];
  booth: AppMonthSeat[];
};

/** The planner's row order; a seat it does not know follows, as stored. */
const rank = (seat: string) => {
  const at = DEFAULT_INSTRUMENT_SEATS.indexOf(seat);
  return at < 0 ? DEFAULT_INSTRUMENT_SEATS.length : at;
};

function seatsOf(rows: SeatRow[] | null | undefined): AppMonthSeat[] {
  return (Array.isArray(rows) ? rows : [])
    .flatMap((row) => {
      const [name] = seatNames([row]);
      return name ? [{ seat: normalizeSeatName(typeof row?.seat === "string" ? row.seat : ""), name }] : [];
    })
    .sort((a, b) => rank(a.seat) - rank(b.seat));
}

const KIND_ORDER = { saturday: 0, sunday: 1, special: 2 } as const;

/** The month's services in the board's order: date, then Saturday, Sunday and the specials by time. */
export function buildAppMonthRoles(rows: MonthRoleRow[] | null | undefined): AppMonthRoles[] {
  return (Array.isArray(rows) ? rows : [])
    .flatMap((row) => {
      const head = serviceHeadOf(row);
      if (!head) return [];
      return [
        {
          ...head,
          published: row.published !== false,
          leads: seatNames(row.leads),
          bgvs: seatNames(row.bgvs),
          chorus: seatNames(row.chorus),
          band: seatsOf(row.band),
          booth: seatsOf(row.booth),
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
