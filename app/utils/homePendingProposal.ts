// Inicio's «Setlist propuesto», inside the service card (Frank, 2026-12-30; before, a link under
// the card's head: «Propuesta de setlist por revisar», 2026-12-16: «Como admin, en la tarjeta del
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

/** One song of the proposal, as the card lists it: its title, the key it is sung in, its medley. */
export interface HomeProposalSong {
  title: string;
  /** `play_key`, the key the Lead chose; null when the row has none. */
  key: string | null;
  /** `medley_tag`: rows that share one, next to each other, are sung without a stop. */
  medley: string | null;
}

/**
 * What the card shows of the proposal (Frank, 2026-12-30: «debería de aparecerme en la tarjeta
 * también algún indicador o el set sombreado con un botón de aprobar»): who sent it, its songs in
 * order, and whether approving it also carries a message. `id` and `rev` are what «Aprobar» sends:
 * the revision that was ON SCREEN, so an edit by the Lead in between is refused (409), not published.
 */
export interface HomePendingProposal {
  id: string | null;
  rev: string | null;
  lead: string | null;
  /** How many songs it carries (`list.length` when the list was read). */
  songs: number;
  list: HomeProposalSong[];
  /** The Lead handed in the pastor's message: on approval it goes to the service (ADR-0087). */
  pastorMessage: boolean;
  /** It carries a «Mensaje para el equipo», published with the setlist. */
  teamNotes: boolean;
}

/** The projection the page reads, one row per pending proposal (a short queue). The texts of the
 *  two messages stay on the server: the card only says that they come with it. */
export const HOME_PENDING_PROPOSALS_GROQ = `*[_type == "setlistProposal" && status == "pending"]{
    "service": service_ref._ref,
    "id": _id,
    "rev": _rev,
    "lead": lead->{ "n": coalesce(${priv("alias")}, ${priv("member_name")}) }.n,
    "songs": count(songs),
    "list": songs[]{ "title": song->title, "key": play_key, "medley": medley_tag },
    "pastorMessage": length(coalesce(pastor_message, "")) > 0,
    "teamNotes": length(coalesce(team_notes, "")) > 0
  }`;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

function songList(v: unknown): HomeProposalSong[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => {
    const row = (s ?? {}) as { title?: unknown; key?: unknown; medley?: unknown };
    // A song deleted from the library keeps its place in the order: the admin must see that the
    // proposal has a row the library no longer names, not a shorter list.
    return { title: text(row.title) ?? "Canción sin título", key: text(row.key), medley: text(row.medley) };
  });
}

/**
 * The pending proposal of the service `serviceId`, or null. A malformed answer, a missing id or
 * no match is null: the card simply shows nothing. Two pending rows on one service cannot happen
 * through the shared writer (one deterministic proposal per service); if a legacy pair existed,
 * the first is shown and «Propuestas» is where the admin sorts it out.
 */
export function pendingProposalFor(rows: unknown, serviceId: string | null | undefined): HomePendingProposal | null {
  if (!serviceId || !Array.isArray(rows)) return null;
  for (const r of rows) {
    const row = (r ?? {}) as { service?: unknown; id?: unknown; rev?: unknown; lead?: unknown; songs?: unknown; list?: unknown; pastorMessage?: unknown; teamNotes?: unknown };
    if (row.service !== serviceId) continue;
    const list = songList(row.list);
    const counted = typeof row.songs === "number" && Number.isFinite(row.songs) && row.songs > 0 ? Math.floor(row.songs) : 0;
    return {
      id: text(row.id),
      rev: text(row.rev),
      lead: text(row.lead),
      // The list is what the card draws, so when it was read the count is its own.
      songs: list.length || counted,
      list,
      pastorMessage: row.pastorMessage === true,
      teamNotes: row.teamNotes === true,
    };
  }
  return null;
}

/**
 * Whether the card may offer «Aprobar»: it needs the document and the revision that are on screen,
 * and every song listed. A proposal with no songs is never approved (the panel's own rule), and a
 * count that disagrees with the list means the card is not showing what would be published.
 */
export function canApproveFromHome(p: HomePendingProposal): boolean {
  return !!p.id && !!p.rev && p.list.length > 0 && p.list.length === p.songs;
}

/** Where «Ver propuesta» goes: «Propuestas», opened on this one (`AdminPanel` reads `proposal`). */
export function proposalReviewHref(p: Pick<HomePendingProposal, "id">): string {
  return p.id ? `/admin?tab=proposals&proposal=${encodeURIComponent(p.id)}` : "/admin?tab=proposals";
}

/** One row per song, with what the medley mark needs: whether it runs on from the row above. */
export function proposalSongRows(list: HomeProposalSong[]): Array<HomeProposalSong & { n: number; joinsPrevious: boolean; inMedley: boolean }> {
  return list.map((song, i) => {
    const joinsPrevious = i > 0 && !!song.medley && list[i - 1].medley === song.medley;
    const joinsNext = i < list.length - 1 && !!song.medley && list[i + 1].medley === song.medley;
    return { ...song, n: i + 1, joinsPrevious, inMedley: joinsPrevious || joinsNext };
  });
}

/** The card's second line: «De Anel · 5 canciones», each part only when it is known. */
export function pendingProposalDetail(p: Pick<HomePendingProposal, "lead" | "songs">): string {
  const parts: string[] = [];
  if (p.lead) parts.push(`De ${p.lead}`);
  if (p.songs > 0) parts.push(`${p.songs} ${p.songs === 1 ? "canción" : "canciones"}`);
  return parts.join(" · ");
}
