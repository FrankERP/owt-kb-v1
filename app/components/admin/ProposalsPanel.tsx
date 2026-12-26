"use client";

import { PAGE_LEDE, PAGE_TITLE, SHEET_TITLE } from "@/app/utils/homeHero";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useToast } from "@/app/components/ui/Toast";
import Button from "@/app/components/ui/Button";
import Collapse from "@/app/components/ui/Collapse";
import SegmentedControl from "@/app/components/ui/SegmentedControl";
import Skeleton, { SkeletonGroup } from "@/app/components/ui/Skeleton";
import ProposalThread, { type ThreadMessage } from "@/app/components/ProposalThread";

import {
  HANDOFF_NOTICE,
  resolveProposalHandoff,
  type ProposalFilter,
  type ProposalReviewStatus,
  type ProposalReviewTarget,
} from "./proposalHandoff";
import {
  WIDEN_STEP_MONTHS,
  applyProposalWindow,
  sortProposals,
  widenStepsForTargets,
} from "./proposalListView";
import { serviceTodayIso } from "./serviceReadiness";
import { UNDER_NAVBAR_SCROLL_MT } from "@/app/utils/navbarHeight";
import { useServiceHandoff } from "./serviceHandoffContext";
import { PROPOSAL_STATUS_WORD, dayBlock, proposalSublineMiddle } from "./adminRowCopy";
import { formatKey } from "@/app/utils/formatKey";

/** The four stored statuses, from the shared handoff contract. */
type ProposalStatus = ProposalReviewStatus;

interface ProposalSong {
  _key: string;
  play_key: string;
  song_id: string;
  title: string;
  author: string;
  key: string;
  medley_tag?: string;
}

interface Proposal {
  _id: string;
  /** The revision this card was rendered from — submitted with every transition. */
  _rev: string;
  service_type: "sunday" | "saturday" | "special";
  service_date: string;
  status: ProposalStatus;
  lead_name: string;
  lead_id: string;
  lead_notes?: string;
  team_notes?: string;
  /** The lead's copy of the pastor's message (ADR-0087); goes to the service on approval if it has none. */
  pastor_message?: string;
  admin_notes?: string;
  messages?: ThreadMessage[] | null;
  /** What admins wrote to the service's leads from its card (ADR-0065). */
  earlier_messages?: ThreadMessage[] | null;
  submitted_at?: string;
  contributors?: Array<{ id: string; name: string }>;
  songs: ProposalSong[];
  /** Does the team see the service? `false` = still a draft; `null` = the service is gone. */
  service_published?: boolean | null;
}

type ProposalAction = "approve" | "request_changes" | "reopen";

/** An approval writes the setlist; publishing the service is a separate step, and the team sees neither before it. */
const DRAFT_SERVICE_NOTE = "Setlist guardado. El servicio sigue en borrador: todavía no lo ve el equipo.";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDate(dateStr: string) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("es-MX", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  });
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What needs the admin opens on arrival; history stays folded until asked. */
const OPEN_BY_DEFAULT: Record<ProposalStatus, boolean> = {
  draft: false,
  pending: true,
  approved: false,
  changes_requested: true,
};

// ─── ProposalCard — a hairline row since the Admin pass (ADR-0070, PR B) ──────
//
// The day in the display face on the left, «Domingo 1 de noviembre» at 17 px,
// «Propuesta de Gaby · 4 canciones · Pendiente» at 14 px, and a chevron: the
// header is one raw <button> (aria-expanded) because the house Button is a
// label-styled control and this is a row's title. The body — setlist, team
// message, thread, actions — folds under it with `Collapse`; a review item
// opens on arrival, history stays folded.

function ProposalCard({
  proposal,
  viewerId,
  onPostMessage,
  onAction,
  highlighted,
  register,
}: {
  proposal: Proposal;
  viewerId: string | null;
  /** Resolves to true when something OTHER than this post moved the document. */
  onPostMessage: (proposal: Proposal, body: string) => Promise<boolean>;
  onAction: (
    proposal: Proposal,
    action: ProposalAction,
    notes?: string,
  ) => Promise<{ ok: boolean; conflict: boolean }>;
  /** True when a `ProposalReviewTarget` handoff resolved to this exact id. */
  highlighted?: boolean;
  register?: (el: HTMLDivElement | null) => void;
}) {
  const [requestingChanges, setRequestingChanges] = useState(false);
  const [reopening, setReopening] = useState(false);
  // Seeded EMPTY, deliberately. It used to seed from `proposal.admin_notes`,
  // which is now a legacy mirror of the newest change request — pre-filling it
  // would make an admin re-send a stale note as a brand-new message the moment
  // they opened the panel.
  const [adminNotes, setAdminNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // A 409 means the reviewed revision is stale: keep this card (and its open
  // panel) exactly as it is and require a reload before reviewing again.
  const [conflict, setConflict] = useState(false);
  const [open, setOpen] = useState(OPEN_BY_DEFAULT[proposal.status] || !!highlighted);
  const bodyId = useId();
  const { openServices } = useServiceHandoff();
  // A handoff that lands on this row must find it open, whatever its status:
  // adjusted during render on the edge (React's "storing information from
  // previous renders"), not in an effect that would paint it folded first.
  const [wasHighlighted, setWasHighlighted] = useState(!!highlighted);
  if (!!highlighted !== wasHighlighted) {
    setWasHighlighted(!!highlighted);
    if (highlighted) setOpen(true);
  }

  /**
   * Post, then raise this card's fail-closed lock if something else moved the
   * proposal while the admin was composing.
   *
   * Deliberately NOT gated on the reloaded `_rev`: this admin's own append
   * always moves it, so that condition is true after every message they send
   * and would lock them out of their own card.
   *
   * The justification is narrower than it looks. With the record patched in
   * place the admin IS looking at current content, so the lock is not "you were
   * not shown this" — it is a deliberate fail-closed on the fact that something
   * else moved while they were composing.
   */
  const postAndLock = async (body: string) => {
    const moved = await onPostMessage(proposal, body);
    if (moved) setConflict(true);
  };

  // Co-leads who edited the shared proposal, besides the creator shown above.
  const coContributors = (proposal.contributors ?? [])
    .filter(c => c.id && c.id !== proposal.lead_id && c.name)
    .map(c => c.name);

  const handleApprove = async () => {
    setSubmitting(true);
    try {
      const res = await onAction(proposal, "approve");
      if (res.conflict) setConflict(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestChanges = async () => {
    if (!adminNotes.trim()) return;
    setSubmitting(true);
    try {
      const res = await onAction(proposal, "request_changes", adminNotes);
      if (res.conflict) { setConflict(true); return; }
      // Only collapse the panel on a real success — never on a rejected review.
      if (res.ok) setRequestingChanges(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopen = async () => {
    setSubmitting(true);
    try {
      const res = await onAction(proposal, "reopen", adminNotes.trim() || undefined);
      if (res.conflict) { setConflict(true); return; }
      if (res.ok) setReopening(false);
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls = "w-full px-3 py-2 rounded-lg border border-accent/20 bg-transparent font-body text-sm focus:outline-none focus:border-accent transition-colors placeholder:text-placeholder";
  const { day, month } = dayBlock(proposal.service_date);
  const sublineMiddle = proposalSublineMiddle({ songCount: proposal.songs.length, coContributors });

  return (
    <div
      ref={register}
      tabIndex={-1}
      aria-current={highlighted ? "true" : undefined}
      data-proposal-row=""
      className={`min-w-0 border-b border-ink/[0.10] ${UNDER_NAVBAR_SCROLL_MT} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        highlighted ? "bg-accent/[0.06]" : ""
      }`}
    >
      {/* Row header: the whole line toggles the body. */}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(o => !o)}
        className="flex min-h-[72px] w-full items-center gap-4 py-3 text-left transition-colors duration-fast ease-out-brand hover:bg-accent/[0.055] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
      >
        <span aria-hidden="true" className="flex w-10 shrink-0 flex-col items-center">
          <span className="font-display text-[30px] font-semibold leading-none text-ink">{day}</span>
          <span className="font-label text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-dim">{month}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-body text-[17px] font-semibold leading-tight text-ink">
            {capitalize(formatDate(proposal.service_date))}
            {proposal.service_type === "special" && <span className="text-ink-muted"> · Especial</span>}
          </span>
          <span className="mt-1 block font-body text-sm leading-tight text-ink-muted [overflow-wrap:anywhere]">
            {"Propuesta de "}<span>{proposal.lead_name}</span>{` · ${sublineMiddle} · `}<span>{PROPOSAL_STATUS_WORD[proposal.status]}</span>
          </span>
        </span>
        <svg
          aria-hidden="true"
          width="18" height="18" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          className={`shrink-0 text-ink-dim transition-transform duration-fast ease-out-brand ${open ? "rotate-90" : ""}`}
        >
          <polyline points="9 6 15 12 9 18" />
        </svg>
      </button>

      <Collapse open={open} id={bodyId} className="space-y-5 pb-5 sm:pl-14">
      {/* Songs */}
      <div>
        {proposal.songs.length === 0 && (
          <p className="font-body text-sm text-ink-dim italic">Sin canciones</p>
        )}
        {proposal.songs.length > 0 && (
          <ol className="space-y-2">
            {proposal.songs.map((song, i) => {
              const linkedPrev = i > 0 && !!song.medley_tag && proposal.songs[i - 1].medley_tag === song.medley_tag;
              return (
                <li key={song._key} className={`flex items-baseline gap-2.5 font-body text-[15px] ${song.medley_tag ? "border-l-2 border-accent/40 pl-2" : ""}`}>
                  <span className="w-4 shrink-0 text-right font-label text-[10px] font-semibold text-ink-dim">{i + 1}</span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="font-semibold text-ink">{song.title}</span>
                    {song.author && <span className="text-ink-muted"> — {song.author}</span>}
                    {linkedPrev && <span className="ml-2 font-label text-[10px] uppercase tracking-widest text-accent/70">medley</span>}
                  </span>
                  <span className="shrink-0 font-display text-base font-semibold text-ink">{formatKey(song.play_key)}</span>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* The pastor's message the leads handed in (ADR-0087), above their own note. */}
      {proposal.pastor_message?.trim() && (
        <div>
          <p className={`mb-1 ${SHEET_TITLE}`}>Mensaje del pastor</p>
          <p className="font-body text-[15px] leading-relaxed text-ink-muted whitespace-pre-wrap [overflow-wrap:anywhere]">{proposal.pastor_message.trim()}</p>
          {proposal.status !== "approved" && (
            <p className="mt-1 font-body text-xs text-mono-500">Al aprobar pasa al mensaje del pastor del servicio, si el servicio aún no tiene uno.</p>
          )}
        </div>
      )}

      {/* Team message */}
      {proposal.team_notes && (
        <div>
          <p className={`mb-1 ${SHEET_TITLE}`}>Mensaje para el equipo</p>
          <p className="font-body text-[15px] leading-relaxed text-ink-muted whitespace-pre-wrap [overflow-wrap:anywhere]">{proposal.team_notes}</p>
        </div>
      )}

      {/* The private lead ↔ admin conversation, replacing BOTH the "Notas
          privadas para revisión" and "Tus comentarios anteriores" blocks.
          Rendered UNCONDITIONALLY — those two were gated on their fields being
          non-empty and on `changes_requested`, and inheriting either condition
          would hide the thread on a `pending` proposal, which is where the
          conversation happens. */}
      <div>
        <ProposalThread
          // The pre-proposal messages open the thread (ADR-0065); it orders the
          // whole list by `at`. `postMessage` replaces only `messages`.
          messages={[...(proposal.earlier_messages ?? []), ...(proposal.messages ?? [])]}
          viewerId={viewerId}
          viewerRole="admin"
          serviceDate={proposal.service_date}
          onPost={postAndLock}
        />
      </div>

      {/* Stale-review banner (409). The card keeps exactly what was reviewed. */}
      {conflict && (
        <div>
          <div className="rounded-lg border border-recency-fg/40 bg-recency-fg/10 px-3 py-2">
            <p className="font-label text-[11px] uppercase tracking-widest text-recency-strong">Propuesta actualizada</p>
            <p className="font-body text-sm text-recency-faint/90">
              Cambió mientras la revisabas. Recarga las propuestas y vuelve a revisar.
            </p>
          </div>
        </div>
      )}

      {/* Actions */}
      {(proposal.status === "pending" || proposal.status === "changes_requested") && (
        <div className="space-y-3">
          {requestingChanges ? (
            <div className="space-y-2">
              <textarea
                autoFocus
                className={`${inputCls} resize-none`}
                rows={3}
                placeholder="Explica qué debe cambiar el líder…"
                value={adminNotes}
                onChange={e => setAdminNotes(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="lg" onClick={() => setRequestingChanges(false)}>
                  Cancelar
                </Button>
                <Button
                  variant="danger"
                  size="lg"
                  onClick={handleRequestChanges}
                  disabled={conflict || !adminNotes.trim()}
                  busy={submitting}
                  busyLabel="Enviando…"
                >
                  Solicitar cambios
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="lg"
                onClick={handleApprove}
                disabled={conflict || proposal.songs.length === 0}
                busy={submitting}
                busyLabel="Aprobando…"
              >
                Aprobar
              </Button>
              <Button variant="ghost" size="lg" onClick={() => setRequestingChanges(true)}>
                Solicitar cambios
              </Button>
            </div>
          )}
        </div>
      )}

      {proposal.status === "approved" && (
        <div className="space-y-3">
          {proposal.service_published === false ? (
            <div className="space-y-1">
              <p className="font-body text-sm text-warning-strong">{DRAFT_SERVICE_NOTE}</p>
              <Button variant="ghost" size="lg" className="-ml-4" onClick={openServices}>
                Ir a Servicios para publicarlo
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 font-body text-sm text-positive-strong">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-positive-fg" />
              Setlist publicado
            </p>
          )}

          {/* Re-open for revision. Sends the shared proposal back to
              changes_requested; the live setlist stays until re-approval. */}
          {reopening ? (
            <div className="space-y-2">
              <textarea
                autoFocus
                className={`${inputCls} resize-none`}
                rows={3}
                placeholder="¿Qué debe ajustarse? (opcional)"
                value={adminNotes}
                onChange={e => setAdminNotes(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="lg" onClick={() => setReopening(false)}>
                  Cancelar
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  onClick={handleReopen}
                  disabled={conflict}
                  busy={submitting}
                  busyLabel="Reabriendo…"
                >
                  Reabrir
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" size="lg" className="-ml-4" onClick={() => setReopening(true)}>
              Reabrir para ajustes
            </Button>
          )}
        </div>
      )}
      </Collapse>
    </div>
  );
}

// ─── Main panel ───────────────────────────────────────────────────────────────

export interface ProposalsPanelProps {
  /**
   * The signed-in admin's Sanity id, for right-aligning their own thread
   * bubbles. Passed from `AdminPanel` rather than read with `useSession` here:
   * this panel has never needed a `<SessionProvider>` and its own suite mounts
   * it bare. Absent is a real, harmless state — alignment simply falls back to
   * left for every message.
   */
  viewerId?: string | null;
  /**
   * A transient `ProposalReviewTarget` set by a service card. It is resolved by
   * EXACT id against the already-loaded response — this panel never rebuilds a
   * target key, re-groups records, or chooses a canonical proposal.
   */
  target?: ProposalReviewTarget | null;
  /** Reports the resolution outcome; a successful `focus` consumes the target. */
  onResolved?: (outcome: string) => void;
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function ProposalsPanel({ target = null, onResolved, viewerId = null }: ProposalsPanelProps = {}) {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();
  const { openServices } = useServiceHandoff();
  const [filter, setFilter] = useState<ProposalFilter>("pending");
  const [highlightIds, setHighlightIds] = useState<string[]>([]);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  const [conflictKey, setConflictKey] = useState<string | null>(null);
  // How far back the archive window reaches, in `WIDEN_STEP_MONTHS` steps. 0 is
  // "this month onwards"; a handoff to an older proposal widens it on its own.
  const [windowSteps, setWindowSteps] = useState(0);
  // "Today" as a calendar day in the app timezone — never a bare `new Date()`.
  const todayIso = useMemo(() => serviceTodayIso(), []);
  const cardRefs = useRef(new Map<string, HTMLDivElement | null>());
  const scrollTargetRef = useRef<string | null>(null);
  // The ONE path for a manual filter change (the segmented control and «Ver
  // aprobadas» alike): the user taking over drops the handoff highlight, block
  // and notice, so nothing stale stays on screen above the new list.
  const changeFilter = (id: ProposalFilter) => {
    setFilter(id);
    setHighlightIds([]);
    setConflictKey(null);
    setHandoffNotice(null);
    scrollTargetRef.current = null;
  };

  const showToast = (msg: string, ok = true) => toast({ message: msg, tone: ok ? "ok" : "error" });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/proposals");
      if (!res.ok) throw new Error();
      setProposals(await res.json());
    } catch {
      setError("No se pudieron cargar las propuestas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // ── Proposal handoff (plan §"Proposal handoff") ───────────────────────────
  // Exact-id resolution inside the already-loaded response. A load failure is a
  // distinct outcome from not-found, and only a successful focus consumes the
  // transient target — so a remount cannot resurrect an obsolete highlight.
  const handoffContext = useMemo(
    () => ({
      state: (loading ? "loading" : error ? "error" : "ready") as
        | "loading"
        | "ready"
        | "error",
      records: proposals.map((p) => ({ id: p._id, status: p.status as string | null })),
      currentFilter: filter,
    }),
    [loading, error, proposals, filter],
  );

  useEffect(() => {
    // A cleared target must NOT wipe the highlight: the target is consumed the
    // moment focus succeeds, while the revealed filter/highlight belongs to this
    // panel from then on (a manual filter change or a reload drops it).
    if (!target) return;
    const result = resolveProposalHandoff(target, handoffContext);
    if (result.outcome === "waiting") return;
    if (result.outcome === "load_failed") {
      setHandoffNotice(HANDOFF_NOTICE.load_failed);
      onResolved?.(result.outcome);
      return;
    }
    if (result.outcome === "not_found") {
      setHandoffNotice(HANDOFF_NOTICE.not_found);
      onResolved?.(result.outcome);
      return;
    }
    if (result.nextFilter !== filter) setFilter(result.nextFilter);
    // The handoff only adjusts the STATUS filter, so an approved/draft target
    // older than the window would be consumed while its card was never
    // rendered. Widen far enough to render it BEFORE the scroll effect runs.
    setWindowSteps((steps) => widenStepsForTargets(todayIso, steps, proposals, result.ids));
    setHighlightIds(result.ids);
    setConflictKey(result.conflictKey);
    setHandoffNotice(result.changed ? HANDOFF_NOTICE.changed : null);
    // Scroll/focus in a follow-up effect: a filter change only reveals the card
    // on the NEXT render, so the node may not exist yet.
    scrollTargetRef.current = result.ids[0];
    onResolved?.(result.outcome);
    // `filter` is read through `handoffContext`; listing it again would re-run
    // the effect on the filter change this effect itself performs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, handoffContext, onResolved]);

  // Reveal the focused card once it is actually rendered. Keyboard focus moves to
  // it (the card is `tabIndex={-1}` with a visible focus ring), and the scroll
  // respects `prefers-reduced-motion`.
  useEffect(() => {
    const id = scrollTargetRef.current;
    if (!id) return;
    const el = cardRefs.current.get(id);
    if (!el) return;
    scrollTargetRef.current = null;
    // `start`, not `center`: a folded row opens in the same commit, so centring
    // would measure its 72 px header and leave the body it reveals off screen.
    // The row's `UNDER_NAVBAR_SCROLL_MT` keeps the header out from under the bar.
    el.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
  }, [highlightIds, filter, proposals, windowSteps]);

  // What the approval did with the leads' «Mensaje del pastor» (ADR-0087), said
  // after what it did with the setlist.
  const PASTOR_MESSAGE_TOAST: Record<string, string> = {
    copied: "El mensaje del pastor quedó en el servicio.",
    kept_existing: "El servicio ya tenía otro mensaje del pastor; no se cambió (revísalo en Mensajes).",
    failed: "Pero no se pudo pasar el mensaje del pastor. Pásalo desde Mensajes.",
  };
  /** The approval's own words: a draft service is not published by it, and «se avisó» only when it was. */
  const approvedToast = (data: { servicePublished?: boolean; teamNotified?: boolean; pastorMessage?: string }) =>
    [
      data.servicePublished === false
        ? DRAFT_SERVICE_NOTE
        : `Setlist publicado.${data.teamNotified ? " Se avisó al equipo." : ""}`,
      PASTOR_MESSAGE_TOAST[data.pastorMessage ?? ""],
    ].filter(Boolean).join(" ");
  const ACTION_TOAST: Record<Exclude<ProposalAction, "approve">, string> = {
    request_changes: "Cambios solicitados",
    reopen: "Propuesta reabierta",
  };

  /** The status each action commits — only `approved` is ever windowed. */
  const ACTION_STATUS: Record<ProposalAction, ProposalStatus> = {
    approve: "approved",
    request_changes: "changes_requested",
    reopen: "changes_requested",
  };

  /**
   * Post one message into a proposal's thread, then patch THAT ONE RECORD in
   * place from the response.
   *
   * **It must not call `load()`.** `load()` begins with `setLoading(true)` and
   * the card list renders only inside `{!loading && !error && (`, so every card
   * unmounts for the duration of the fetch — `key` preserves identity across
   * renders where the list is rendered, not across one where it is not. Three
   * consequences, all disqualifying:
   *
   *  - the `conflict` flag would be wiped by the remount, so the fail-closed
   *    lock would not exist at all;
   *  - every successful post would wipe an in-progress "Solicitar cambios" note
   *    in any open card, including the posting card's own;
   *  - the whole list would flash to skeletons on every chat message.
   *
   * The response carries the fresh `_rev`, `observedRev` and the resolved
   * `messages[]` — or `messages: null`, which means the post landed but the
   * read-back did not. `null` is NOT an empty thread: the card keeps what it is
   * already rendering rather than blanking it.
   *
   * **The stale banner is gated on `observedRev`, not on the reloaded `_rev`.**
   * The admin's own append always moves `_rev`, so gating on that would raise
   * the banner after every message they send and lock them out of their own
   * card. `observedRev !== the rev the card held` means something OTHER than
   * this post moved the document while they were composing.
   *
   * Rethrows so `<ProposalThread>` keeps the composer text; its own catch shows
   * the error.
   */
  const postMessage = useCallback(async (proposal: Proposal, body: string): Promise<boolean> => {
    const res = await fetch(`/api/admin/proposals/${encodeURIComponent(proposal._id)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    if (!res.ok) throw new Error("post failed");
    // `messages: null` is a REAL response — the post landed but the read-back
    // did not. Typed as such so a later "simplification" back to
    // `data.messages ?? []` cannot lean on it being impossible.
    const data: {
      messages?: ThreadMessage[] | null;
      rev?: string | null;
      observedRev?: string | null;
    } = await res.json();
    // `data.messages === null` means the post landed but the read-back did not.
    // Keep the messages already on screen rather than blanking the thread.
    setProposals((current) =>
      current.map((p) =>
        p._id === proposal._id
          ? { ...p, messages: data.messages ?? p.messages, _rev: data.rev ?? p._rev }
          : p,
      ),
    );
    // Returned, not set here: the fail-closed lock is per-CARD state
    // (`conflict` inside `ProposalCard`), and it is what disables Aprobar,
    // Solicitar cambios and Reabrir. `conflictKey` is the handoff notice and is
    // a different thing entirely.
    return !!data.observedRev && data.observedRev !== proposal._rev;
  }, []);

  const handleAction = async (
    proposal: Proposal,
    action: ProposalAction,
    notes?: string
  ): Promise<{ ok: boolean; conflict: boolean }> => {
    try {
      const res = await fetch(`/api/admin/proposals/${proposal._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // `rev` is the revision this card was REVIEWED at — not a fresh server
        // read — so a concurrent lead edit is rejected instead of published.
        body: JSON.stringify({ action, rev: proposal._rev, adminNotes: notes }),
      });
      if (res.ok) {
        // Branch on `idempotent`, which means the route matched an existing
        // receipt and wrote NOTHING. Both `approve` and `request_changes`/
        // `reopen` can return it. Reading the body at all is new — this handler
        // used to check only `res.ok` — and it matters now that the transition
        // also appends a thread message: a repeat with the same note is a
        // no-write retry, and a success toast would tell the admin a message
        // was delivered that was not.
        const data: { idempotent?: boolean; pastorMessage?: string; servicePublished?: boolean; teamNotified?: boolean } =
          await res.json().catch(() => ({}));
        toast({
          message: data.idempotent ? "Sin cambios" : action === "approve" ? approvedToast(data) : ACTION_TOAST[action],
          tone: data.pastorMessage !== "failed" ? "ok" : "error",
          ...(action === "approve" && !data.idempotent && data.servicePublished === false
            ? { action: { label: "Ir a Servicios", onClick: openServices } }
            : {}),
        });
        // Approving a PAST-dated proposal moves it into a windowed status whose
        // month may already be behind the window start — the card would vanish
        // from under the admin right after the toast. Widen to keep it on
        // screen, through the same mechanism the handoff uses.
        setWindowSteps((steps) =>
          widenStepsForTargets(
            todayIso,
            steps,
            [{ _id: proposal._id, status: ACTION_STATUS[action], service_date: proposal.service_date }],
            [proposal._id],
          ),
        );
        await load();
        return { ok: true, conflict: false };
      }
      if (res.status === 409) {
        // The reviewed view is stale: keep the card as-is and require a reload.
        showToast("La propuesta cambió — recarga", false);
        return { ok: false, conflict: true };
      }
      showToast("Error al procesar", false);
      return { ok: false, conflict: false };
    } catch {
      // Never reject: the caller (ProposalCard) resets its submitting flag after
      // this resolves, so a thrown network error must not strand the button.
      showToast("Error de conexión", false);
      return { ok: false, conflict: false };
    }
  };

  const FILTER_TABS: { id: ProposalFilter; label: string }[] = [
    { id: "all", label: "Todas" },
    { id: "pending", label: "Pendientes" },
    { id: "changes_requested", label: "En revisión" },
    { id: "approved", label: "Aprobadas" },
    { id: "draft", label: "Borradores" },
  ];

  const sorted = sortProposals(proposals);

  const inFilter = filter === "all" ? sorted : sorted.filter(p => p.status === filter);

  // The window is applied AFTER the status filter, so the hidden count always
  // describes the tab on screen. `pending` / `changes_requested` are never
  // windowed (see `proposalListView.ts`), so the badge below can never disagree.
  const { visible, hiddenCount, canWiden, stepsToShowMore } = applyProposalWindow(
    inFilter,
    todayIso,
    windowSteps,
  );

  const pendingCount = proposals.filter(p => p.status === "pending").length;
  const reviewCount = proposals.filter(p => p.status === "changes_requested").length;
  const approvedCount = proposals.filter(p => p.status === "approved").length;

  return (
    <div className="space-y-6">
      {/* The heading every other tab has (Servicios, Disponibilidad, Canciones,
          Miembros): the title, then the counts that explain the filter below. */}
      <div>
        <h1 className={PAGE_TITLE}>Propuestas</h1>
        {!loading && !error && (
          <p className={`mt-2 ${PAGE_LEDE}`}>
            {`${pendingCount} ${pendingCount === 1 ? "pendiente" : "pendientes"} · ${reviewCount} en revisión · ${approvedCount} ${approvedCount === 1 ? "aprobada" : "aprobadas"}`}
          </p>
        )}
      </div>
      <SegmentedControl
        label="Filtrar propuestas"
        tone="filled"
        className="w-fit"
        value={filter}
        onChange={changeFilter}
        options={FILTER_TABS.map(({ id, label }) => ({
          value: id,
          label,
          badge: id === "pending" ? pendingCount : undefined,
        }))}
      />

      {/* Handoff notice: a changed / missing / unloadable target, never silent. */}
      {handoffNotice && (
        <p
          role="status"
          className="rounded-xl border border-recency-fg/40 bg-recency-fg/10 px-4 py-3 font-body text-sm text-recency-faint/90 [overflow-wrap:anywhere]"
        >
          {handoffNotice}
        </p>
      )}

      {/* A1's own grouping-conflict result, revealed as itself — not regrouped. */}
      {conflictKey && highlightIds.length > 0 && (
        <div
          role="status"
          className="min-w-0 rounded-xl border border-negative-strong/40 bg-negative-strong/10 px-4 py-3"
        >
          <p className="font-label text-[11px] uppercase tracking-widest text-negative-fg">
            Propuestas en conflicto
          </p>
          <p className="font-body text-sm text-negative-soft/90 [overflow-wrap:anywhere]">
            Este servicio tiene más de una propuesta válida ({highlightIds.length}). Resuélvelo antes
            de publicar.
          </p>
          <p className="mt-1 font-mono text-[11px] text-negative-soft/75 [overflow-wrap:anywhere]">
            {conflictKey} · {highlightIds.join(" · ")}
          </p>
        </div>
      )}

      {/* States */}
      {loading && (
        <SkeletonGroup label="Cargando propuestas" className="space-y-4">
          {[1, 2].map(i => (
            <Skeleton key={i} className="h-40 w-full" rounded="lg" />
          ))}
        </SkeletonGroup>
      )}

      {error && (
        <p className="text-sm text-negative-fg bg-negative-surface-deep/20 border border-negative-surface rounded-xl px-4 py-3">{error}</p>
      )}

      {!loading && !error && visible.length === 0 && hiddenCount === 0 && (
        <div className="py-12 space-y-1">
          <p className="font-body text-[15px] text-ink-dim">
            {filter === "all" ? "No hay propuestas todavía." : `Sin propuestas en esta categoría.`}
          </p>
          <p className="font-body text-sm text-ink-dim">
            Los líderes proponen setlists desde su perfil; aparecerán aquí para revisión.
          </p>
          {/* An empty «Pendientes» (the tab's landing filter) is the common case
              on a quiet week; a way to the history keeps it from being a dead end. */}
          {filter === "pending" && approvedCount > 0 && (
            <div className="pt-3">
              <Button variant="ghost" size="lg" className="-ml-4" onClick={() => changeFilter("approved")}>
                Ver aprobadas
              </Button>
            </div>
          )}
        </div>
      )}

      {!loading && !error && visible.length > 0 && (
        <div className="border-t border-ink/[0.10]">
          {visible.map(p => (
            <ProposalCard
              key={p._id}
              proposal={p}
              viewerId={viewerId}
              onPostMessage={postMessage}
              onAction={handleAction}
              highlighted={highlightIds.includes(p._id)}
              register={(el) => cardRefs.current.set(p._id, el)}
            />
          ))}
        </div>
      )}

      {/* Archive window: what the date window is hiding, and how to see more.
          Only `approved` / `draft` can ever land here. */}
      {/* The live region sits OUTSIDE the `canWiden` block on purpose. Inside
          it, the press that reveals the last row unmounts the announcer before
          it can announce — and with jump-to-newest that is the common case. */}
      {!loading && !error && (
        <p role="status" aria-live="polite" className="sr-only">
          {hiddenCount === 0
            ? "Todo el historial está visible."
            : hiddenCount === 1
              ? "1 propuesta anterior oculta."
              : `${hiddenCount} propuestas anteriores ocultas.`}
        </p>
      )}

      {!loading && !error && canWiden && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p aria-hidden className="font-body text-sm text-ink-dim">
            {hiddenCount === 1
              ? "1 propuesta anterior oculta"
              : `${hiddenCount} propuestas anteriores ocultas`}
          </p>
          <Button
            variant="ghost"
            size="lg"
            // Jump to the window that shows the NEWEST hidden row, not a blind
            // `+ 1`: a press that changes nothing on screen reads as broken.
            onClick={() => setWindowSteps(stepsToShowMore)}
          >
            {/* The jump is however far the newest hidden row is, so the label
                has to state THAT, not the nominal step — promising "3 meses"
                and moving 9 is the same broken-button feeling in reverse. */}
            {`Ver ${(stepsToShowMore - windowSteps) * WIDEN_STEP_MONTHS} meses más`}
          </Button>
        </div>
      )}
    </div>
  );
}
