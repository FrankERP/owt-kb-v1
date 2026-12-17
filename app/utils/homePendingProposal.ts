// Inicio's «Propuesta de setlist por revisar» (Frank, 2026-12-16: «Como admin, en la tarjeta del
// servicio actual, me gustaría que saliera algún indicador si ese servicio ya tiene una propuesta
// de setlist pendiente»).
//
// NEUTRAL module (no React, no I/O) so the home page, a Server Component, may call it (ADR-0028).
// The page reads the pending proposals only for an admin (`HOME_PENDING_PROPOSALS_GROQ` under
// `select($isAdmin => …)`), and this picks the one whose `service_ref` is the hero card's service.
//
// "Pending" is the stored `status == "pending"`: a Lead sent it and it waits on an admin. A draft
// waits on the Lead and `changes_requested` waits on the Lead too, so neither is an admin's to do.
// The match is by the role document id, never by date: a proposal moved to another day by a
// `reconcile_target` keeps its `service_ref`, and two specials can share a date.

import { priv } from "./memberPrivateGroq";

/** What the card says about the proposal: who sent it and how many songs it carries. */
export interface HomePendingProposal {
  lead: string | null;
  songs: number;
}

/** The projection the page reads, one row per pending proposal (a short queue). */
export const HOME_PENDING_PROPOSALS_GROQ = `*[_type == "setlistProposal" && status == "pending"]{
    "service": service_ref._ref,
    "lead": lead->{ "n": coalesce(${priv("alias")}, ${priv("member_name")}) }.n,
    "songs": count(songs)
  }`;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/**
 * The pending proposal of the service `serviceId`, or null. A malformed answer, a missing id or
 * no match is null: the card simply shows nothing. Two pending rows on one service cannot happen
 * through the shared writer (one deterministic proposal per service); if a legacy pair existed,
 * the first is shown and «Propuestas» is where the admin sorts it out.
 */
export function pendingProposalFor(rows: unknown, serviceId: string | null | undefined): HomePendingProposal | null {
  if (!serviceId || !Array.isArray(rows)) return null;
  for (const r of rows) {
    const row = (r ?? {}) as { service?: unknown; lead?: unknown; songs?: unknown };
    if (row.service !== serviceId) continue;
    const songs = typeof row.songs === "number" && Number.isFinite(row.songs) && row.songs > 0 ? Math.floor(row.songs) : 0;
    return { lead: text(row.lead), songs };
  }
  return null;
}

/** The card's second line: «De Anel · 5 canciones», each part only when it is known. */
export function pendingProposalDetail(p: HomePendingProposal): string {
  const parts: string[] = [];
  if (p.lead) parts.push(`De ${p.lead}`);
  if (p.songs > 0) parts.push(`${p.songs} ${p.songs === 1 ? "canción" : "canciones"}`);
  return parts.join(" · ");
}
