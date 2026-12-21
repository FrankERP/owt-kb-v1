import "server-only";

// When someone deletes their own account (AD1, ADR-0096), every upcoming service they were seated on keeps the
// seat as «Exmiembro», and nobody was told (spec 2026-12-15-account-deletion-design.md D4, a follow-up). This is
// that notice: ONE push (and so one aviso) to the worship admins, under «Propuestas y conversaciones», listing
// the days. It never names the person: the account is gone, and the seat already shows «Exmiembro».
// Push and aviso only (Frank 2026-12-21). Called in the delete door's `after()`; never throws.

import { operationalClient } from "@/sanity/lib/operationalClient";
import { assignedSeatsByRoleQuery } from "./notifyTargets";
import { ADMIN_RECIPIENTS_QUERY } from "./proposalNotifyQueries";
import { sendPush } from "./push";
import { cdmxToday, pushDate } from "./serviceMutationSideEffects";

const UPCOMING_FILTER =
  `_type in ["sunday_role","saturday_role","special_role"] && !(_id in path("drafts.**")) && published != false` +
  ` && coalesce(week, date) >= $today`;

/** The upcoming services a deleted account held a seat on. */
export const DELETED_SEATS_QUERY = assignedSeatsByRoleQuery(UPCOMING_FILTER);

/** The push for the days a deleted account left, or null when they held none. Pure. */
export function deletedSeatsPush(
  rows: ReadonlyArray<{ _id: string; date?: unknown; members?: unknown }>,
  memberId: string,
): { title: string; body: string; path: string } | null {
  const days = [
    ...new Set(
      rows
        .filter((r) => Array.isArray(r.members) && (r.members as unknown[]).includes(memberId) && typeof r.date === "string")
        .map((r) => (r.date as string).slice(0, 10)),
    ),
  ].sort();
  if (!days.length) return null;
  const list = days.length <= 3 ? days.map(pushDate).join(", ") : `${days.slice(0, 3).map(pushDate).join(", ")} y ${days.length - 3} más`;
  const body =
    days.length === 1
      ? `Alguien borró su cuenta y su lugar del ${list} quedó como «Exmiembro». Asigna a otra persona.`
      : `Alguien borró su cuenta y sus lugares en ${days.length} servicios quedaron como «Exmiembro»: ${list}. Asigna a otras personas.`;
  return { title: "Un lugar quedó libre", body, path: "/admin" };
}

export async function notifyAdminsOfDeletedSeats(memberId: string): Promise<void> {
  try {
    const [rows, admins] = await Promise.all([
      operationalClient.fetch<{ _id: string; date?: unknown; members?: unknown }[] | null>(DELETED_SEATS_QUERY, { today: cdmxToday() }),
      operationalClient.fetch<string[] | null>(ADMIN_RECIPIENTS_QUERY),
    ]);
    const payload = deletedSeatsPush(rows ?? [], memberId);
    const to = (admins ?? []).filter((id) => typeof id === "string" && id !== memberId);
    if (!payload || !to.length) return;
    await sendPush(to, "proposals", payload);
  } catch (err) {
    console.error(JSON.stringify({ event: "deleted_seats_notice_failed" }), err instanceof Error ? err.message : "error");
  }
}
