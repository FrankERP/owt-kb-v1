// The ONE client call that reviews a setlist proposal (`PATCH /api/admin/proposals/[id]`) and the
// words an approval answers with. «Propuestas» (`ProposalsPanel`) and Inicio's «Setlist
// propuesto» (`ProposedSetlist`) both go through here, so the revision check, the reading of the
// answer and what the admin is told cannot drift between the two (Frank, 2026-12-30).
//
// No React and no state: each caller owns its toasts, its reload and its lock.

export type ProposalReviewAction = "approve" | "request_changes" | "reopen";

/** What the route says after a transition it accepted. */
export interface ProposalReviewAnswer {
  /** The route matched an existing receipt and wrote NOTHING. */
  idempotent?: boolean;
  pastorMessage?: string;
  servicePublished?: boolean;
  teamNotified?: boolean;
  teamToNotify?: boolean;
}

export type ProposalReviewResult =
  | { kind: "ok"; data: ProposalReviewAnswer }
  /** 409: the proposal is not at the revision that was reviewed. Nothing was written. */
  | { kind: "conflict" }
  /** Any other refusal: no permission, a rule of the route, a server error. */
  | { kind: "refused" }
  /** The request never got an answer. */
  | { kind: "offline" };

/**
 * Send one review. `rev` is the revision the admin REVIEWED, not a fresh server read, so a
 * concurrent edit by the Lead is refused instead of published. Never rejects: the caller resets
 * its busy flag after this resolves, and a thrown network error must not strand the button.
 */
export async function sendProposalReview(
  id: string,
  action: ProposalReviewAction,
  rev: string,
  adminNotes?: string,
): Promise<ProposalReviewResult> {
  try {
    const res = await fetch(`/api/admin/proposals/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, rev, adminNotes }),
    });
    if (res.ok) {
      const data: ProposalReviewAnswer = await res.json().catch(() => ({}));
      return { kind: "ok", data };
    }
    return res.status === 409 ? { kind: "conflict" } : { kind: "refused" };
  } catch {
    return { kind: "offline" };
  }
}

/** An approval writes the setlist; publishing the service is a separate step, and the team sees neither before it. */
export const DRAFT_SERVICE_NOTE = "Setlist guardado. El servicio sigue en borrador: todavía no lo ve el equipo.";

// What the approval did with the leads' «Mensaje del pastor» (ADR-0087), said
// after what it did with the setlist.
const PASTOR_MESSAGE_TOAST: Record<string, string> = {
  copied: "El mensaje del pastor quedó en el servicio.",
  kept_existing: "El servicio ya tenía otro mensaje del pastor; no se cambió (revísalo en Mensajes).",
  failed: "Pero no se pudo pasar el mensaje del pastor. Pásalo desde Mensajes.",
};

/** The approval's own words: a draft service is not published by it, and «se avisó» only when it was. */
export const approvedToast = (data: ProposalReviewAnswer): string =>
  [
    data.servicePublished === false
      ? DRAFT_SERVICE_NOTE
      : `Setlist publicado.${data.teamNotified ? " Se avisó al equipo." : data.teamToNotify ? " En unos minutos se avisa al equipo qué cambió." : ""}`,
    PASTOR_MESSAGE_TOAST[data.pastorMessage ?? ""],
  ].filter(Boolean).join(" ");

/** The toast's tone for an accepted review: the pastor's message failing is the one error. */
export const reviewToastTone = (data: ProposalReviewAnswer): "ok" | "error" | "info" =>
  data.pastorMessage === "failed" ? "error" : data.idempotent ? "info" : "ok";

export const REVIEW_REFUSED = "Error al procesar";
export const REVIEW_OFFLINE = "Error de conexión";
