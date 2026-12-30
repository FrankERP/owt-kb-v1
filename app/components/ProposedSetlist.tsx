"use client";

// «Setlist propuesto» in Inicio's service card (Frank, 2026-12-30: «Ya hay una propuesta para
// este set, debería de aparecerme en la tarjeta también algún indicador o el set sombreado con un
// botón de aprobar o algo así»). It stands where the setlist goes, so the admin reads the songs
// that wait on them without leaving Inicio.
//
// It must never be mistaken for the setlist: a dashed box, the words «Por revisar», no covers and
// nothing to play. The songs are quieter than a real row but every word is `ink-muted` or `ink`
// (4.5:1 or more on the card), never a faded opacity.
//
// «Aprobar» NEVER approves in one touch: it opens a confirmation that lists the same songs and
// says what happens next, and sends the revision that was on screen (`proposalReviewRequest`,
// the call «Propuestas» makes). If the Lead changed it meanwhile nothing is written: the card is
// read again and says so.

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "./ui/Button";
import CueDialog from "./ui/CueDialog";
import CueDialogStatus from "./ui/CueDialogStatus";
import { useToast } from "./ui/Toast";
import { ChainLinkIcon } from "./ChainLinkIcon";
import { formatKey } from "@/app/utils/formatKey";
import { SHEET_TITLE } from "@/app/utils/homeHero";
import {
  canApproveFromHome,
  pendingProposalDetail,
  proposalReviewHref,
  proposalSongRows,
  type HomePendingProposal,
} from "@/app/utils/homePendingProposal";
import {
  REVIEW_OFFLINE,
  REVIEW_REFUSED,
  approvedToast,
  reviewToastTone,
  sendProposalReview,
} from "./admin/proposalReviewRequest";

/** What Inicio says when the proposal is no longer the one on screen. */
export const PROPOSAL_CHANGED = "La propuesta cambió. Revísala de nuevo.";

function Songs({ proposal, quiet }: { proposal: HomePendingProposal; quiet: boolean }) {
  const ink = quiet ? "text-ink-muted" : "text-ink";
  return (
    <ol>
      {proposalSongRows(proposal.list).map((song) => (
        // A medley, the simple way: one hairline down the side of the songs that run together
        // (the negative margin keeps their numbers in the column) and the word on its first one.
        <li key={song.n} className={song.inMedley ? "-ml-2.5 border-l-2 border-ink/30 pl-2" : ""}>
          {song.inMedley && !song.joinsPrevious && (
            <p className="flex items-center gap-1.5 pl-7 pt-1 font-label text-[11px] uppercase tracking-[0.14em] text-ink-muted">
              <ChainLinkIcon opacity={0.8} />
              Medley, van seguidas
            </p>
          )}
          <div className="flex min-h-[32px] items-baseline gap-3 font-body text-[16px] leading-snug">
            <span aria-hidden className="w-4 shrink-0 text-right font-label text-[12px] tabular-nums text-ink-muted">{song.n}</span>
            <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${ink}`}>
              <span className="sr-only">{song.n}. </span>
              {song.title}
            </span>
            {song.key && (
              <span className={`shrink-0 font-display text-[17px] font-semibold tabular-nums ${ink}`}>
                <span className="sr-only">, tono </span>
                {formatKey(song.key)}
              </span>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function ProposedSetlist({
  proposal,
  serviceLabel,
  replaces,
}: {
  proposal: HomePendingProposal;
  /** «Domingo 3 ene»: the service the confirmation names. */
  serviceLabel: string;
  /** The service already has a setlist, drawn above this block: approving replaces it. */
  replaces: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A refused approval (409): said on the card, over the songs as they are now, until the admin
  // opens the confirmation again.
  const [changed, setChanged] = useState(false);
  const detail = pendingProposalDetail(proposal);
  const canApprove = canApproveFromHome(proposal);

  const open = () => {
    setFailure(null);
    setChanged(false);
    setConfirming(true);
  };

  const approve = async () => {
    if (!proposal.id || !proposal.rev || sending) return;
    setSending(true);
    setFailure(null);
    const result = await sendProposalReview(proposal.id, "approve", proposal.rev);
    setSending(false);
    if (result.kind === "ok") {
      setConfirming(false);
      toast({
        message: result.data.idempotent ? "Sin cambios" : approvedToast(result.data),
        tone: reviewToastTone(result.data),
        ...(!result.data.idempotent && result.data.servicePublished === false
          ? { action: { label: "Ir a Servicios", onClick: () => router.push("/admin?tab=services") } }
          : {}),
      });
      // The card's songs and this block are server props: read the page again so the card shows
      // the setlist that was just published and the proposal leaves it.
      router.refresh();
      return;
    }
    if (result.kind === "conflict") {
      // Nothing was written. Close, read the proposal as it is now, and say so on the card.
      setConfirming(false);
      setChanged(true);
      router.refresh();
      return;
    }
    setFailure(result.kind === "offline" ? REVIEW_OFFLINE : REVIEW_REFUSED);
  };

  return (
    <section data-proposed-setlist="" aria-label="Setlist propuesto">
      {!replaces && <h4 className={`${SHEET_TITLE} mb-2`}>Setlist</h4>}
      <div className="rounded-2xl border border-dashed border-ink/[0.28] bg-ink/[0.03] px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="font-body text-[16px] font-semibold leading-snug text-ink">Setlist propuesto</p>
          <span className="rounded-full border border-ink/[0.28] px-2.5 py-0.5 font-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
            Por revisar
          </span>
        </div>
        {detail && <p className="mt-0.5 font-body text-[14px] leading-snug text-ink-muted">{detail}</p>}
        {replaces && <p className="mt-1.5 font-body text-[14px] leading-snug text-ink-muted">Si la apruebas, reemplaza al setlist de arriba.</p>}

        {changed && (
          <p role="status" className="mt-3 rounded-lg border border-recency-fg/40 bg-recency-fg/10 px-3 py-2 font-body text-[14px] font-semibold leading-snug text-ink">
            {PROPOSAL_CHANGED}
          </p>
        )}

        {proposal.list.length > 0 ? (
          <div className="mt-3">
            <Songs proposal={proposal} quiet />
          </div>
        ) : (
          <p className="mt-3 font-body text-[15px] leading-snug text-ink-muted">Todavía no tiene canciones.</p>
        )}

        {(proposal.pastorMessage || proposal.teamNotes) && (
          <ul className="mt-3 space-y-0.5 font-body text-[14px] leading-snug text-ink-muted">
            {proposal.pastorMessage && <li>Incluye un mensaje del pastor.</li>}
            {proposal.teamNotes && <li>Incluye un mensaje para el equipo.</li>}
          </ul>
        )}

        {/* The two wrap: with a large text size «Ver propuesta» drops under «Aprobar». */}
        <div className="mt-4 flex flex-wrap gap-2">
          {canApprove && (
            <Button variant="primary" size="lg" className="min-h-[44px] flex-1 basis-[9rem] md:flex-none" onClick={open}>
              Aprobar
            </Button>
          )}
          <Button variant="secondary" size="lg" href={proposalReviewHref(proposal)} className={`min-h-[44px] basis-[9rem] ${canApprove ? "flex-1 md:flex-none" : "w-full md:w-auto"}`}>
            Ver propuesta
          </Button>
        </div>
      </div>

      <CueDialog
        open={confirming}
        mode="sheet"
        size="sm"
        title="¿Aprobar este setlist?"
        label="Aprobar el setlist propuesto"
        // A send in flight keeps the sheet up: closing it would hide where the answer lands.
        onDismiss={() => { if (!sending) setConfirming(false); }}
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <p className="font-body text-[15px] leading-snug text-ink-muted">
            {serviceLabel}
            {detail && ` · ${detail}`}
          </p>
          <Songs proposal={proposal} quiet={false} />
          <ul className="list-disc space-y-1 pl-5 font-body text-[15px] leading-snug text-ink-muted">
            <li>{replaces ? "Reemplaza al setlist que el servicio tiene ahora." : "Queda como el setlist de este servicio."}</li>
            {proposal.pastorMessage && <li>El mensaje del pastor pasa al servicio, si todavía no tiene uno.</li>}
            {proposal.teamNotes && <li>El mensaje para el equipo se publica con el setlist.</li>}
            <li>Si el servicio ya está publicado, el equipo lo ve y recibe el aviso.</li>
          </ul>
          {failure && <CueDialogStatus tone="error">{failure}</CueDialogStatus>}
          <div className="flex flex-wrap-reverse gap-2 pt-1">
            <Button variant="ghost" size="lg" className="min-h-[44px] flex-1 basis-[9rem]" onClick={() => setConfirming(false)} disabled={sending}>
              Cancelar
            </Button>
            <Button variant="primary" size="lg" className="min-h-[44px] flex-1 basis-[9rem]" onClick={approve} busy={sending} busyLabel="Aprobando…">
              Aprobar setlist
            </Button>
          </div>
        </div>
      </CueDialog>
    </section>
  );
}
