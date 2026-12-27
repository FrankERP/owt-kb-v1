"use client";

import { useToast, type ToastTone } from "@/app/components/ui/Toast";
import Collapse from "@/app/components/ui/Collapse";

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";
import dynamic from "next/dynamic";
import PanelSkeleton from "./PanelSkeleton";
import PanelBoundary from "./PanelBoundary";
import ServicesOverview from "./ServicesOverview";
// «Generar mes»/«Editar mes» replace this whole panel via an early `return`
// below (D10 — a full-width panel, never an overlay), so this chunk was
// already never fetched until one of those two states goes true. `dynamic`
// makes that deferral pay off in bytes too: the planner/solver code this pulls
// in never reaches the initial Servicios bundle at all.
//
// A failed chunk throws through `React.lazy` (App Router `next/dynamic` never
// hands its `loading` component an `error`/`retry` pair), so `PanelBoundary`
// wraps both call sites below and keeps the failure out of the route's error
// page.
const MonthGenerator = dynamic(() => import("./MonthGenerator"), { ssr: false, loading: PanelSkeleton });
import type { ClearMonthSummary } from "./clearMonthModel";
import { mutationErrorMessage, mutationSignal } from "./serviceMutationErrors";
import { seatClashSentencesOf } from "@/app/utils/seatClashGuard";
import { useSolverConfig } from "./useSolverConfig";
import {
  SERVICE_SOURCE_KEYS,
  selectServiceCapabilities,
  serviceTodayIso,
  type ServiceCapabilities,
  type ServiceControl,
  type ServiceSourceKey,
} from "./serviceReadiness";
import {
  SOURCE_ENDPOINTS,
  canFilterMonths,
  captureActiveMode,
  checkActiveMode,
  editModalControl,
  guardControl,
  initialSourceRecords,
  isValidSourcePayload,
  latchInvalidation,
  mutationOutcomeMessage,
  reduceSourceRecords,
  retryTargets,
  rolesView,
  sourceStates,
  unreadyMessage,
  type ActiveMode,
  type ActiveModeInvalidation,
  type ActiveModeSnapshot,
  type ServiceSourceRecords,
} from "./serviceSourceState";
import { integrityQueueFor } from "./monthPreflight";
import { integrityQueueTone } from "./serviceIntegrityQueue";
import {
  CARD_STYLE,
  SERVICE_LABEL,
  buildPublishConfirmation,
  buildServiceCards,
  commandSummaryCounters,
  commandSummarySegments,
  describeAcknowledgedBlockers,
  dn,
  formatServiceDate,
  integrityTargetForCard,
  monthTargetPreflight,
  primaryActionRoute,
  proposalHandoffInput,
  serviceCardLabel,
  type CardSourceSummaries,
  type MemberOption,
  type PublishConfirmationPlan,
  type PublishOverrideLine,
  type ServiceCardModel,
  type ServiceRole,
  type ServiceType,
} from "./serviceCardModel";
import { useServiceViews } from "./useServiceViews";
import ServiceReadinessCard, {
  type CardGate,
  type CardGates,
} from "./ServiceReadinessCard";
import { overrideAcknowledgement, type PublishWorkflowBlocker } from "./publishSelection";
import { deleteNoticeLine, publishNoticeLine, publishTold, saveNoticeLine, seatsOfRole } from "./noticeForecast";
import { dayTitle } from "@/app/utils/agenda";
import PublishResult, { type PublishOutcome } from "@/app/components/ui/PublishResult";
import { buildProposalHandoff } from "./proposalHandoff";
import { useServiceHandoff } from "./serviceHandoffContext";
import { adminNextStep, READ_MAX_AGE_MS } from "@/app/utils/adminNextStep";
import { useExpired, useTabVisible } from "@/app/utils/useExpired";
import type {
  ProposalDomainSummary,
  RoleDomainSummary,
  SetlistDomainSummary,
} from "@/app/utils/serviceReadSummary";
import { BOARD_STICKY, ParticipationSidebar } from "@/app/components/admin/ParticipationSidebar";
import { CalendarIcon, CheckIcon, ExpandIcon } from "@/app/components/ui/icons";
import type { ParticipantRole } from "@/app/utils/computeParticipation";
import CueDialog from "../ui/CueDialog";
import CueDialogStatus from "../ui/CueDialogStatus";
import ServiceMessagesDialog from "./ServiceMessagesDialog";
import Button, { BRAND_FILL } from "../ui/Button";
import Menu, { MenuItem } from "../ui/Menu";
import Skeleton, { SkeletonGroup } from "../ui/Skeleton";
import { revealProps } from "@/app/utils/reveal";
import { plural } from "@/app/utils/plural";
import { formatMonthTab, upcomingMonthPills } from "./monthPills";
import { PAGE_LEDE, PAGE_TITLE } from "@/app/utils/homeHero";

// ─── Types ────────────────────────────────────────────────────────────────────
//
// The card/member shapes, identity colours and every presentational decision live
// in `serviceCardModel`; this file keeps the modal and mutation flows.

// ─── Setlist types ────────────────────────────────────────────────────────────

import { SetlistEditor } from "./SetlistEditor";
import { confirmLeaveIfUnsaved } from "@/app/utils/useUnsavedGuard";
import type { SolverEngine } from "./solverEngine";
import QuietState from "@/app/components/ui/QuietState";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Long Spanish date, parsed at local noon (never a bare `new Date(iso)`). */
const formatDate = (iso: string) => formatServiceDate(iso, "es-MX");

// ─── Board layout (ADR-0044) ──────────────────────────────────────────────────
//
// Declared once so the loading skeleton and the loaded board are the SAME shape:
// a skeleton laid out differently from what replaces it is a layout jump.
//
// The chart column is 320px; the cards take the rest in ONE column and the PAGE
// scrolls vertically. `min-w-0` keeps that column from ever being sized by its
// content. Inside the admin frame's 1232px (`max-w-7xl` less `px-6`) a card is
// 656px wide beside an expanded rail (1232 − 232 − 344) and 800px beside a
// collapsed one (1232 − 88 − 344) — the 1280 cap stays; lifting it is the
// planner's `:has(.planner-wide)` arithmetic. Until 2026-10-22 the cards wrapped
// into `minmax(360px,1fr)` columns (ADR-0044); the compact card spends that width
// on its own two columns, «Equipo» beside «Setlist» (a container query in
// `brand.css`), and two 400px cards side by side would each have stacked them
// again. `items-start` lets each card be its own height instead of the row's tallest.
const BOARD_LAYOUT = "grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start";
const BOARD_CARDS = "grid min-w-0 grid-cols-1 gap-3 items-start";
// The phone's fold around the chart: a gap between the toggle and the open chart.
const CHART_FOLD = "space-y-2 lg:space-y-0";

// Spanish message for a rejected mutation. A 409 always means "your view is
// stale": the modal/mode stays open and the operator is told to reload.
// The wording lives in `serviceMutationErrors.ts` (`mutationErrorMessage`), shared
// with «Limpiar mes» so one server code has one translation.
async function describeMutationError(res: Response, fallback: string): Promise<string> {
  let code: string | undefined;
  let dependencyCount: number | undefined;
  let seatClashSentences: string[] = [];
  try {
    const body = await res.json();
    code = typeof body?.error === "string" ? body.error : undefined;
    dependencyCount = Array.isArray(body?.details?.dependencies) ? body.details.dependencies.length : undefined;
    seatClashSentences = seatClashSentencesOf(body);
  } catch {
    code = undefined;
  }
  return mutationErrorMessage({ code, status: res.status, dependencyCount, seatClashSentences, fallback });
}

// ─── Modal wrapper ────────────────────────────────────────────────────────────

// ALWAYS MOUNTED, visibility driven by the `open` prop — never a BARE `open`
// attribute behind a conditional, which gets no enter/exit and which
// `cueDialogMount.test.ts` counts (in source, so that guard reads comments too:
// do not spell the anti-pattern out here). Each of the five dialogs below passes
// its own open boolean; the BODY is drawn from payload state that OUTLIVES the
// close, so nothing blanks during the exit, and it is keyed on `dialogSeq` so a
// reopen starts fresh.
function Modal({
  open,
  title,
  onClose,
  wide,
  status,
  busy,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  wide?: boolean;
  status?: string | null;
  /**
   * A mutation is in flight. Disabling the Cancelar button is not enough:
   * `CueDialog` routes Escape AND a backdrop click to `onDismiss`, so the
   * dialog could still be abandoned mid-request — taking with it the surface
   * that reports the failure and the one offering «Verificar resultado» after a
   * lost response. Blocked here so all three exits agree.
   */
  busy?: boolean;
  children: React.ReactNode;
}) {
  return (
    <CueDialog open={open} title={title} label={title} mode="sheet" size={wide ? "lg" : "sm"} onDismiss={() => { if (!busy) onClose(); }}>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
        {status && (
          <div>
            <CueDialogStatus tone="error">{status}</CueDialogStatus>
          </div>
        )}
        {children}
      </div>
    </CueDialog>
  );
}


// ─── Main panel ───────────────────────────────────────────────────────────────

export default function ServicesPanel({
  engine = "v2",
  viewerId = null,
  integritySlot = null,
}: {
  engine?: SolverEngine;
  /** The signed-in admin's Sanity id — right-aligns their own bubbles in «Mensajes». */
  viewerId?: string | null;
  /**
   * `AdminPanel`'s «Integridad de datos» (`IntegrityQueuePanel`, fed by the page's ONE
   * `useIntegrityQueue`), placed under this board's heading — on the BOARD only (bloque 4,
   * 2026-10-22). «Editar mes» / «Editar servicio» run the same integrity read for their own edit
   * admission and refuse in their own words, and «Generar mes» is a composer with nothing to
   * clean up, so neither view shows it. The queue, its routes and the rail's dot are untouched.
   */
  integritySlot?: ReactNode;
} = {}) {
  const [roles, setRoles]       = useState<ServiceRole[]>([]);
  const [members, setMembers]   = useState<MemberOption[]>([]);
  // The five read domains are tracked INDEPENDENTLY: a failure in one never
  // clears another's data and never reads as a clean value (Plan B item 5).
  const [sourceRecords, setSourceRecords] = useState<ServiceSourceRecords>(initialSourceRecords);
  /** When each source was last asked for and answered. */
  const [readAt, setReadAt] = useState<Partial<Record<ServiceSourceKey, number>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [selectedMonths, setSelectedMonths] = useState<Set<string>>(new Set());
  const [showPastMonths, setShowPastMonths] = useState(false);
  // «Roles del mes»: the visible services on the whole screen, read only (ServicesOverview).
  const [overviewOpen, setOverviewOpen] = useState(false);
  const closeOverview = useCallback(() => setOverviewOpen(false), []);
  /** From «Roles del mes» on a phone: back on the board, at that service's card, which takes the focus. */
  const openFromOverview = useCallback((serviceId: string) => {
    setOverviewOpen(false);
    // After the layer has left and handed the page its scroll back.
    requestAnimationFrame(() => {
      const card = Array.from(document.querySelectorAll<HTMLElement>("[data-card-id]")).find((el) => el.dataset.cardId === serviceId);
      if (!card) return;
      card.scrollIntoView({ block: "start" });
      card.setAttribute("tabindex", "-1");
      card.focus({ preventScroll: true });
    });
  }, []);
  const { toast } = useToast();
  const showToast = useCallback((message: string, tone: ToastTone = "ok") => toast({ message, tone }), [toast]);
  /** What was done; with a list that did not reload behind it, that, and not as good news. */
  const announce = (...outcome: Parameters<typeof mutationOutcomeMessage>) =>
    showToast(mutationOutcomeMessage(...outcome), outcome[1].length > 0 ? "error" : "ok");
  // «Limpiar mes» outcome with at least one refused delete. A toast is too
  // short for a list of reasons, so it PERSISTS as a banner until dismissed.
  const [clearReport, setClearReport] = useState<ClearMonthSummary | null>(null);

  // Delete modal. Roster create/edit now lives in the stored month editor.
  type EditModal = { type: "delete"; role: ServiceRole } | null;
  const [editModal, setEditModal] = useState<EditModal>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  // Bumped on every dialog open and part of each body's `key`: the payload
  // survives the close (so the exit animation still has something to draw) while
  // a reopen still starts from a fresh body.
  const [dialogSeq, setDialogSeq] = useState(0);
  const openDialog = useCallback(() => setDialogSeq(n => n + 1), []);
  /**
   * THE rule set (P6) — one fetch, one object, both surfaces.
   *
   * This panel owns it because both rule surfaces hang off it: it mounts
   * `MonthGenerator` (both the stored month editor and the create planner).
   * Owning it here keeps every roster surface on one controller.
   *
   * `localStorage` is no longer involved. The retired key answered `null` for a
   * value that was absent OR byte-equal to the shipped seed; that heuristic is
   * now a fact the server states. An absent document, a failed read and a read
   * still in flight remain distinct states in the shared controller.
   */
  const rules = useSolverConfig();
  const [editError, setEditError] = useState<string | null>(null);

  // Month generator
  const [showGenerator, setShowGenerator] = useState(false);
  /** The month «Planear enero» opens the generator on; absent, it opens on the current one. */
  const [generatorMonth, setGeneratorMonth] = useState<string | undefined>(undefined);
  const [monthEditor, setMonthEditor] = useState<{
    month: string;
    focusRoleId?: string;
    openComposerInitially?: boolean;
    /** «Editar servicio» (a card's edit) vs «Editar mes»; only the title and the editor's first view differ. */
    scope: "service" | "month";
  } | null>(null);
  // D10: the generator is a full-width panel that replaces this whole view
  // rather than an overlay on top of it, so its own trigger button unmounts
  // while it's open. Escape-to-close lives in `MonthGenerator` itself; focus
  // restoration on close has to live here, since it's this ref — not anything
  // inside `MonthGenerator` — that still exists once the panel is dismissed.
  const generatorTriggerRef = useRef<HTMLButtonElement>(null);
  const monthEditorTriggerRef = useRef<HTMLButtonElement>(null);
  const newServiceTriggerRef = useRef<HTMLButtonElement>(null);
  // The phone's «⋯» trigger. Below `sm` the Generar/Editar mes buttons are
  // `display:none`, and `.focus()` on one is a no-op: focus would land on
  // <body> and the next Tab start from the top of /admin. An opener that was
  // the menu returns focus to the menu.
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const generatorOpenerRef = useRef<"toolbar" | "menu">("toolbar");
  const monthEditorOpenerRef = useRef<{ kind: "toolbar" | "menu" | "new" | "card"; roleId?: string }>({ kind: "toolbar" });
  const wasShowingGeneratorRef = useRef(false);
  const wasShowingMonthEditorRef = useRef(false);
  useEffect(() => {
    if (wasShowingGeneratorRef.current && !showGenerator) {
      (generatorOpenerRef.current === "menu" ? moreTriggerRef : generatorTriggerRef).current?.focus();
    }
    wasShowingGeneratorRef.current = showGenerator;
  }, [showGenerator]);
  useEffect(() => {
    if (wasShowingMonthEditorRef.current && !monthEditor) {
      const opener = monthEditorOpenerRef.current;
      requestAnimationFrame(() => {
        if (opener.kind === "new") newServiceTriggerRef.current?.focus();
        else if (opener.kind === "menu") moreTriggerRef.current?.focus();
        else if (opener.kind === "card" && opener.roleId) {
          const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(opener.roleId)
            : opener.roleId.replace(/["\\]/g, "\\$&");
          const cardEdit = document.querySelector<HTMLElement>(`[data-card-id="${escaped}"] button[aria-label="Editar equipo"]`);
          (cardEdit ?? monthEditorTriggerRef.current)?.focus();
        } else monthEditorTriggerRef.current?.focus();
      });
    }
    wasShowingMonthEditorRef.current = !!monthEditor;
  }, [monthEditor]);

  // Setlist
  const [setlistRole, setSetlistRole] = useState<ServiceRole | null>(null);
  // «Mensajes del servicio» (ADR-0065). The role is kept after closing so the
  // dialog keeps drawing its title while it animates away.
  const [messagesRole, setMessagesRole] = useState<ServiceRole | null>(null);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [setlistOpen, setSetlistOpen] = useState(false);

  // Copy-instruments mode: pick a source card, then a target day to repeat its lineup.
  const [copySource, setCopySource] = useState<string | null>(null);
  // The setlist editor owns its own save, so it reports the in-flight state up
  // rather than sharing `submitting`. Without it the setlist dialog kept the
  // very defect the other four had: dismissed mid-save, it unmounts the surface
  // `save()` writes its error into, and a lead loses a whole setlist silently.
  const [setlistSaving, setSetlistSaving] = useState(false);

  const copyMode = copySource !== null;
  // The question «Pegar aquí» asks; kept while its dialog leaves.
  const [copyAsk, setCopyAsk] = useState<{ source: ServiceRole; target: ServiceRole; words: string } | null>(null);
  const [copyAskOpen, setCopyAskOpen] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  // The three A1 integrity summaries, kept beside the roles/members arrays. A
  // failed domain is `null` = unproven; it is NEVER an empty inventory.
  const [summaries, setSummaries] = useState<CardSourceSummaries>({
    roles: null, setlists: null, proposals: null,
  });

  // `Publicar listos` confirmation, the individual override, and safe unpublish —
  // three separate flows on purpose (a hide never routes through publish).
  const [publishPlan, setPublishPlan] = useState<PublishConfirmationPlan | null>(null);
  const [publishPlanOpen, setPublishPlanOpen] = useState(false);
  const [overrideCard, setOverrideCard] = useState<ServiceCardModel | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [unpublishCard, setUnpublishCard] = useState<ServiceCardModel | null>(null);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  /** What the server confirmed, drawn in the dialog that asked, until «Listo». Cleared by the next open. */
  const [publishResult, setPublishResult] = useState<PublishOutcome | null>(null);
  /**
   * A lost/timed-out publish or unpublish response. Repeat submission is disabled
   * until the read-only `recover` mode says what actually committed.
   */
  // `pendingOutcome` — "a publish may have committed and we could not confirm
  // it" — is deliberately NOT cleared by opening or closing a dialog. It used to
  // be both, which meant the record evaporated one Escape or one reopen after it
  // was recorded, and `submitPublication`'s own refusal ("El resultado anterior
  // es desconocido. Verifícalo antes de reintentar.") could never fire. Only
  // `verifyPendingOutcome` retires it: on a confirmed result, or on a 409 that
  // supersedes it.
  const [pendingOutcome, setPendingOutcome] = useState<
    { kind: "publish" | "unpublish"; ids: string[]; published: boolean } | null
  >(null);


  // Transient proposal / integrity handoff, owned by `AdminPanel`.
  const { openReviewTarget, openIntegrityIssue, openProposals } = useServiceHandoff();

  // ── Independent source loading + per-control capability ───────────────────

  const sources = useMemo(() => sourceStates(sourceRecords), [sourceRecords]);
  const capabilities: ServiceCapabilities = useMemo(
    () => selectServiceCapabilities(sources),
    [sources],
  );
  /** Render-time gate for one control, with the Spanish "which source" copy. */
  const gate = useCallback(
    (control: ServiceControl): CardGate => {
      const capability = capabilities[control];
      return { enabled: capability.enabled, reason: unreadyMessage(capability.blockedBy) };
    },
    [capabilities],
  );
  const view = rolesView(sourceRecords);

  // Active delete/copy snapshots, plus the LATCHED reason each became stale.
  // A stale mode is never submitted: it requires an explicit reload.
  const [snapshots, setSnapshots] = useState<Partial<Record<ActiveMode, ActiveModeSnapshot>>>({});
  const [staleModes, setStaleModes] = useState<Partial<Record<ActiveMode, ActiveModeInvalidation>>>({});

  const openSnapshot = (mode: ActiveMode, control: ServiceControl, observed: readonly ServiceRole[]) => {
    setSnapshots(prev => ({
      ...prev,
      [mode]: captureActiveMode({ mode, control, roles: observed, records: sourceRecords }),
    }));
    setStaleModes(prev => {
      if (!prev[mode]) return prev;
      const next = { ...prev };
      delete next[mode];
      return next;
    });
  };

  const clearSnapshot = (...modes: ActiveMode[]) => {
    setSnapshots(prev => {
      const next = { ...prev };
      let changed = false;
      for (const mode of modes) if (next[mode]) { delete next[mode]; changed = true; }
      return changed ? next : prev;
    });
    setStaleModes(prev => {
      const next = { ...prev };
      let changed = false;
      for (const mode of modes) if (next[mode]) { delete next[mode]; changed = true; }
      return changed ? next : prev;
    });
  };

  // A required source failing/reloading, a selected role disappearing, or an
  // observed revision changing invalidates the open mode — and stays latched.
  useEffect(() => {
    setStaleModes(prev => {
      let changed = false;
      const next = { ...prev };
      for (const mode of Object.keys(snapshots) as ActiveMode[]) {
        const snapshot = snapshots[mode];
        if (!snapshot) continue;
        const latched = latchInvalidation(
          prev[mode] ?? null,
          checkActiveMode(snapshot, { records: sourceRecords, roles }),
        );
        if (latched && latched !== prev[mode]) {
          next[mode] = latched;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [snapshots, sourceRecords, roles]);

  const openEditModal = (next: Exclude<EditModal, null>) => {
    const control = editModalControl("delete");
    // Re-checked at handler entry, not only at render.
    const guard = guardControl(sources, control);
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    setEditError(null);
    openSnapshot("delete", control, [next.role]);
    setEditModal(next);
    openDialog();
    setEditModalOpen(true);
  };

  const closeEditModal = () => {
    setEditError(null);
    clearSnapshot("delete");
    setEditModalOpen(false);
  };

  /**
   * Load the given sources independently. Each one reports its own success or
   * failure; a non-OK response or an unusable payload is an error, never an empty
   * array. Returns the sources that did NOT load, so a caller that just mutated
   * can be honest about an incomplete refresh. In the background a failed source
   * keeps what it had, its integrity summary included.
   */
  const loadSources = useCallback(
    async (keys: readonly ServiceSourceKey[] = SERVICE_SOURCE_KEYS, background = false): Promise<ServiceSourceKey[]> => {
      setSourceRecords(prev => reduceSourceRecords(prev, { type: "load_start", sources: keys, background }));
      const startedAt = Date.now();
      const results = await Promise.all(
        keys.map(async (key) => {
          try {
            const res = await fetch(SOURCE_ENDPOINTS[key]);
            if (!res.ok) return { key, ok: false, body: null as unknown };
            const body = (await res.json()) as unknown;
            return { key, ok: isValidSourcePayload(key, body), body };
          } catch {
            return { key, ok: false, body: null as unknown };
          }
        }),
      );
      for (const result of results) {
        if (result.key === "roles" && result.ok) setRoles(result.body as ServiceRole[]);
        if (result.key === "members" && result.ok) setMembers(result.body as MemberOption[]);
        if (background && !result.ok) continue;
        // A failed integrity domain drops back to `null` (unproven) rather than
        // keeping a stale inventory that would read as proof.
        if (result.key === "roleTargets") {
          setSummaries(prev => ({ ...prev, roles: result.ok ? (result.body as RoleDomainSummary) : null }));
        }
        if (result.key === "setlistTargets") {
          setSummaries(prev => ({ ...prev, setlists: result.ok ? (result.body as SetlistDomainSummary) : null }));
        }
        if (result.key === "proposals") {
          setSummaries(prev => ({ ...prev, proposals: result.ok ? (result.body as ProposalDomainSummary) : null }));
        }
      }
      setSourceRecords(prev =>
        results.reduce(
          (acc, result) =>
            reduceSourceRecords(
              acc,
              result.ok ? { type: "load_ok", source: result.key } : { type: "load_error", source: result.key, background },
            ),
          prev,
        ),
      );
      const landed = results.filter(r => r.ok).map(r => [r.key, startedAt] as const);
      if (landed.length) setReadAt(prev => ({ ...prev, ...Object.fromEntries(landed) }));
      return results.filter(r => !r.ok).map(r => r.key);
    },
    [],
  );

  const retryLoad = useCallback(() => {
    void loadSources(retryTargets(sourceRecords));
  }, [loadSources, sourceRecords]);

  useEffect(() => { void loadSources(); }, [loadSources]);

  // The sentence over the board (`adminNextStep`) never speaks from a read older than ten minutes: it goes, and
  // the board is read again while someone is looking at it, or as soon as the tab comes back (a tapped notice
  // brings it back too). Never under something open: a read then would mark what is open as out of date.
  const reads = Object.values(readAt);
  const oldestRead = reads.length ? Math.min(...reads) : null;
  const boardExpired = useExpired(oldestRead, READ_MAX_AGE_MS);
  const tabVisible = useTabVisible();
  const boardBusy =
    submitting || setlistSaving || !!copySource || showGenerator || !!monthEditor || overviewOpen || editModalOpen || copyAskOpen ||
    setlistOpen || messagesOpen || publishPlanOpen || overrideOpen || unpublishOpen;
  useEffect(() => {
    if (!boardExpired || !tabVisible || boardBusy) return;
    const readAgain = () => void loadSources(SERVICE_SOURCE_KEYS, true);
    readAgain();
    // Without a signal the read fails and the board stays as it was, until there is one.
    window.addEventListener("online", readAgain);
    return () => window.removeEventListener("online", readAgain);
  }, [boardExpired, tabVisible, boardBusy, loadSources]);

  // ── Delete ────────────────────────────────────────────────────────────────

  const handleDelete = async () => {
    if (editModal?.type !== "delete") return;
    const stale = staleModes.delete;
    if (stale) { setEditError(stale.message); return; }
    const guard = guardControl(sources, "deleteService");
    if (!guard.ok) { setEditError(guard.message ?? "Datos incompletos."); return; }
    const abort = mutationSignal();
    setSubmitting(true);
    try {
      const res = await fetch(`/api/admin/roles/${editModal.role._id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({ rev: editModal.role._rev }),
      });
      if (res.ok) {
        closeEditModal();
        announce("Eliminado.", await loadSources(), "Eliminado, pero no se pudo actualizar");
      } else {
        setEditError(await describeMutationError(res, "Error al eliminar."));
        if (res.status === 409) void loadSources();
      }
    } catch {
      setEditError("Error de conexión.");
    } finally {
      abort.done();
      setSubmitting(false);
    }
  };

  /** The shown name of a member id: the directory, else the copy a role carries. */
  function memberName(id: string): string {
    const known = members.find(m => m._id === id)
      ?? roles.flatMap(r => [...r.leads, ...r.bgvs, ...r.chorus, ...r.instruments.map(s => s.person), ...r.foh.map(s => s.person)]).find(m => m?._id === id);
    return known ? dn(known) : "alguien";
  }

  // ── Copy instruments to another day ─────────────────────────────────────────

  function exitCopyMode() { setCopySource(null); clearSnapshot("copy"); }

  function startCopyInstruments(roleId: string) {
    const guard = guardControl(sources, "copyInstruments");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    const source = roles.find(r => r._id === roleId);
    if (!source) { showToast("Este servicio ya no existe. Recarga la lista.", "error"); return; }
    openSnapshot("copy", "copyInstruments", [source]);
    setCopySource(roleId);
  }

  /** «Pegar aquí»: asks, naming both days and who hears it. `confirmCopy` sends. */
  function copyInstrumentsTo(targetId: string) {
    if (!copySource || copySource === targetId) return;
    const stale = staleModes.copy;
    if (stale) { showToast(stale.message, "error"); return; }
    const guard = guardControl(sources, "copyInstruments");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    const source = roles.find(r => r._id === copySource);
    const target = roles.find(r => r._id === targetId);
    if (!source || !target) { showToast("Este servicio ya no existe. Recarga la lista.", "error"); return; }
    const count = (source.instruments ?? []).filter(s => s.person).length;
    const fmt = (r: ServiceRole) =>
      new Date(r.date.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
    const before = seatsOfRole(target);
    const notice = saveNoticeLine(
      [{
        published: target.published !== false,
        date: target.date,
        before,
        after: { ...before, instruments: seatsOfRole(source).instruments },
      }],
      memberName,
      serviceTodayIso(),
    );
    setCopyError(null);
    setCopyAsk({
      source,
      target,
      words: `Se copian ${count === 1 ? "1 instrumento" : `${count} instrumentos`} del ${fmt(source)} al ${fmt(target)}, y reemplazan los que tenga.${notice ? ` ${notice}` : ""}`,
    });
    setCopyAskOpen(true);
  }

  async function confirmCopy() {
    if (!copyAsk) return;
    // The only direct mutation here that consulted no in-flight flag, while its
    // button is gated on capability alone. On a slow network the admin clicked,
    // confirmed, saw nothing, and clicked again — and the second POST carried
    // the now-stale target `_rev`, so a 409 reported "Alguien más cambió este
    // servicio" immediately after their OWN successful copy.
    if (submitting) return;
    const { source, target } = copyAsk;
    setCopyError(null);
    const abort = mutationSignal();
    setSubmitting(true);
    try {
      // Both observed revisions are sent; the server re-reads the source lineup
      // and patches only the target's instruments in one guarded transaction. On
      // failure copy mode stays open and nothing is claimed.
      const res = await fetch("/api/admin/roles/copy-instruments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          source: { id: source._id, rev: source._rev },
          target: { id: target._id, rev: target._rev },
        }),
      });
      if (res.ok) {
        setCopyAskOpen(false);
        exitCopyMode();
        announce("Instrumentos copiados.", await loadSources());
      } else {
        // The question stays, with why; a 409 refresh invalidates the stale selection.
        setCopyError(await describeMutationError(res, "Error al copiar."));
        if (res.status === 409) void loadSources();
      }
    } catch {
      setCopyError("Error de conexión.");
    } finally {
      abort.done();
      setSubmitting(false);
    }
  }

  // ── Publish (server-authoritative) ────────────────────────────────────────
  //
  // Three distinct flows, never collapsed into one:
  //   `ready`    — `Publicar listos`, and the card's rule-13 `Publicar`.
  //   `override` — an explicit individual acknowledgement of WORKFLOW blockers.
  //   unpublish  — the separate narrow safe-targeting capability (never publish).
  // Every one re-checks its own capability row at submit, keeps its dialog open on
  // failure, and refuses to repeat a submission whose outcome is unknown.

  /** POST a publish/unpublish request; returns the Spanish outcome, if any. */
  async function submitPublication(input: {
    url: string;
    body: unknown;
    /** For the unknown-outcome recovery: what we asked to become true. */
    outcome: { kind: "publish" | "unpublish"; ids: string[]; published: boolean };
    success: string;
    fallback: string;
    onDone: () => void;
    /** A publish ends in its own dialog; an unpublish closes with a toast. */
    result?: PublishOutcome;
  }): Promise<void> {
    if (pendingOutcome) {
      setPublishError("El resultado anterior es desconocido. Verifícalo antes de reintentar.");
      return;
    }
    const abort = mutationSignal();
    setSubmitting(true);
    setPublishError(null);
    try {
      const res = await fetch(input.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify(input.body),
      });
      if (res.ok && input.result) {
        setPublishResult(input.result);
        // Not awaited: the result never waits for the board behind it.
        void refreshAfterPublish();
      } else if (res.ok) {
        input.onDone();
        announce(input.success, await loadSources());
      } else {
        // Never close as success. A 409 refreshes so the operator can reload.
        setPublishError(await describeMutationError(res, input.fallback));
        if (res.status === 409) void loadSources();
      }
    } catch {
      // Outcome unknown: do NOT infer failure and do NOT replay automatically.
      // Repeat submission is disabled until `recover` says what committed, and the
      // authoritative bundle is refetched so any retry uses a new observation.
      setPendingOutcome(input.outcome);
      setPublishError(
        "No se pudo confirmar el resultado. Verifica qué quedó guardado antes de reintentar.",
      );
      void loadSources();
    } finally {
      abort.done();
      setSubmitting(false);
    }
  }

  /** Reload the board after a confirmed publish; only a failed reload has something to say. */
  async function refreshAfterPublish() {
    const failed = await loadSources();
    if (failed.length > 0) announce("", failed);
  }

  /** Read-only outcome verification. An observed commit is recovered success. */
  async function verifyPendingOutcome() {
    const pending = pendingOutcome;
    if (!pending) return;
    const abort = mutationSignal();
    setSubmitting(true);
    try {
      const res = await fetch(
        pending.kind === "publish" ? "/api/admin/roles/publish-ready" : "/api/admin/roles/unpublish",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({
            mode: "recover",
            roles: pending.ids.map(id => ({ id })),
            ...(pending.kind === "publish" ? { published: pending.published } : {}),
          }),
        },
      );
      if (res.ok) {
        setPendingOutcome(null);
        setPublishError(null);
        // Verified from the dialog that published: it ends there, with no word on who was told, which
        // a lost answer never said. From any other dialog, as before.
        if (pending.kind === "publish" && (publishPlanOpen || overrideOpen)) {
          setPublishResult({ ...published(pending.ids), told: null });
          void refreshAfterPublish();
          return;
        }
        setPublishPlanOpen(false);
        setOverrideOpen(false);
        setUnpublishOpen(false);
        announce("Cambio confirmado.", await loadSources());
      } else {
        // Not in the requested state, or the refetch itself failed: stay unknown
        // and require an explicit retry over a wholly new observed bundle.
        setPublishError(
          await describeMutationError(
            res,
            "El resultado sigue sin confirmarse. Recarga y vuelve a intentar.",
          ),
        );
        if (res.status === 409) {
          setPendingOutcome(null);
          void loadSources();
        }
      }
    } catch {
      setPublishError("No se pudo verificar el resultado. Intenta de nuevo.");
    } finally {
      abort.done();
      setSubmitting(false);
    }
  }

  /** `Publicar listos` (a batch) or a single rule-13 `Publicar` — always `ready`. */
  async function publishReady(entries: { id: string; rev: string }[]) {
    const guard = guardControl(sources, "publishReady");
    if (!guard.ok) { setPublishError(guard.message ?? "Datos incompletos."); return; }
    if (entries.length === 0) return;
    await submitPublication({
      url: "/api/admin/roles/publish-ready",
      body: { mode: "ready", roles: entries },
      outcome: { kind: "publish", ids: entries.map(e => e.id), published: true },
      success: entries.length === 1 ? "Servicio publicado." : `${entries.length} servicios publicados.`,
      fallback: "Error al publicar.",
      onDone: () => { setPublishPlanOpen(false); setOverrideOpen(false); },
      result: publishOutcome(entries.map(e => e.id)),
    });
  }

  /**
   * `Publicar todos` — ONE override batch carrying the ready drafts (acknowledging
   * nothing) and the bulk-acknowledgeable ones together. The server recomputes
   * every entry's own workflow set, so a service whose blockers moved since the
   * modal opened rejects the whole request rather than publishing silently.
   */
  async function publishOverrideAll(entries: PublishOverrideLine[]) {
    const guard = guardControl(sources, "publishReady");
    if (!guard.ok) { setPublishError(guard.message ?? "Datos incompletos."); return; }
    if (entries.length === 0) return;
    await submitPublication({
      url: "/api/admin/roles/publish-ready",
      body: {
        mode: "override",
        roles: entries.map(({ id, rev, acknowledgedBlockers }) => ({
          id,
          rev,
          acknowledgedBlockers: [...acknowledgedBlockers],
        })),
      },
      outcome: { kind: "publish", ids: entries.map(e => e.id), published: true },
      success: entries.length === 1 ? "Servicio publicado." : `${entries.length} servicios publicados.`,
      fallback: "Error al publicar.",
      onDone: () => { setPublishPlanOpen(false); setOverrideOpen(false); },
      result: publishOutcome(entries.map(e => e.id)),
    });
  }

  /** The explicit individual override: only WORKFLOW blockers, one service. */
  async function publishOverride(card: ServiceCardModel, blockers: readonly PublishWorkflowBlocker[]) {
    const guard = guardControl(sources, "publishReady");
    if (!guard.ok) { setPublishError(guard.message ?? "Datos incompletos."); return; }
    await submitPublication({
      url: "/api/admin/roles/publish-ready",
      body: {
        mode: "override",
        roles: [{ id: card.role._id, rev: card.role._rev, acknowledgedBlockers: [...blockers] }],
      },
      outcome: { kind: "publish", ids: [card.role._id], published: true },
      success: "Servicio publicado.",
      fallback: "Error al publicar.",
      onDone: () => { setOverrideOpen(false); setPublishPlanOpen(false); },
      result: publishOutcome([card.role._id]),
    });
  }

  /**
   * Hide a published service. Deliberately narrow: it needs only roles +
   * role-target integrity, so an unsafe/incomplete/unavailable member, setlist or
   * proposal source must NOT prevent it, and it never sends acknowledgements.
   */
  async function unpublishService(card: ServiceCardModel) {
    const guard = guardControl(sources, "unpublish");
    if (!guard.ok) { setPublishError(guard.message ?? "Datos incompletos."); return; }
    await submitPublication({
      url: "/api/admin/roles/unpublish",
      body: { roles: [{ id: card.role._id, rev: card.role._rev }] },
      outcome: { kind: "unpublish", ids: [card.role._id], published: false },
      success: "Servicio oculto.",
      fallback: "Error al ocultar.",
      onDone: () => setUnpublishOpen(false),
    });
  }

  function openPublishPlan(cards: readonly ServiceCardModel[]) {
    const guard = guardControl(sources, "publishReady");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    setPublishError(null);
    setPublishResult(null);
    setPublishPlan(buildPublishConfirmation(cards));
    openDialog();
    setPublishPlanOpen(true);
  }

  function openOverride(card: ServiceCardModel) {
    const guard = guardControl(sources, "publishReady");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    setPublishError(null);
    setPublishResult(null);
    setOverrideCard(card);
    openDialog();
    setOverrideOpen(true);
  }

  function openUnpublish(card: ServiceCardModel) {
    // Re-checked here AND at confirmation.
    const guard = guardControl(sources, "unpublish");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    setPublishError(null);
    setUnpublishCard(card);
    openDialog();
    setUnpublishOpen(true);
  }

  // ── Setlist editor ────────────────────────────────────────────────────────

  function openSetlist(role: ServiceRole) {
    const guard = guardControl(sources, "editSetlist");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    setSetlistRole(role);
    openDialog();
    setSetlistOpen(true);
  }

  function openGenerator(opener: "toolbar" | "menu" = "toolbar", month?: string) {
    const guard = guardControl(sources, "generateMonth");
    if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    generatorOpenerRef.current = opener;
    setMonthEditor(null);
    setGeneratorMonth(month);
    setShowGenerator(true);
  }

  function openMonthEditor(
    month: string,
    focusRoleId?: string,
    openComposerInitially = false,
    opener: { kind: "toolbar" | "menu" | "new" | "card"; roleId?: string } = { kind: "toolbar" },
  ) {
    if (openComposerInitially) {
      const guard = guardControl(sources, "createService");
      if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
    }
    monthEditorOpenerRef.current = opener;
    setShowGenerator(false);
    setMonthEditor({ month, focusRoleId, openComposerInitially, scope: "month" });
  }

  /**
   * A card's «Editar equipo» (and its primary action): the same stored editor, opened on that one
   * service. It is NOT a second editor — the month is loaded underneath, so the rule checks, the
   * save and its notices are the month editor's own, and «Ver mes completo» widens the view in place.
   */
  function openServiceEditor(role: ServiceRole) {
    monthEditorOpenerRef.current = { kind: "card", roleId: role._id };
    setShowGenerator(false);
    setMonthEditor({ month: role.date.slice(0, 7), focusRoleId: role._id, scope: "service" });
  }

  // Stable, so the editor's «lost its service» effect does not re-fire on every render.
  const onMonthEditorScope = useCallback((scope: "service" | "month") => {
    setMonthEditor((current) => (current && current.scope !== scope ? { ...current, scope } : current));
  }, []);

  // ── Render ────────────────────────────────────────────────────────────────

  const today = serviceTodayIso();

  // Split months into current/future and past
  const currentYM   = today.slice(0, 7);
  const allMonths   = Array.from(new Set(roles.map(r => r.date.slice(0, 7)))).sort();
  const futureMonths = upcomingMonthPills(allMonths, currentYM);
  const pastMonths   = allMonths.filter(ym => ym < currentYM).reverse(); // most-recent first

  const toggleMonth = (ym: string) =>
    setSelectedMonths(prev => {
      const next = new Set(prev);
      if (next.has(ym)) next.delete(ym); else next.add(ym);
      return next;
    });

  // ── Readiness models (one per card) ────────────────────────────────────────
  //
  // The global integrity queue is built from the SAME three summaries, over every
  // loaded card (not just the visible ones), so a month filter can never push an
  // owned issue into the global `Integridad de datos` list. Its `cardIssues`
  // (lock/legacy only) are what `deriveServiceReadiness` consumes.
  const queue = useMemo(
    () => integrityQueueFor({ sources, roles, summaries }),
    [sources, roles, summaries],
  );

  const cards = useMemo(
    () => buildServiceCards({ roles, members, sources, summaries, todayIso: today, queue }),
    [roles, members, sources, summaries, today, queue],
  );

  // No filter selected → show upcoming only (default). Months selected → exactly those.
  const visibleCards = useMemo(
    () => selectedMonths.size === 0
      ? cards.filter(c => !c.isPast)
      : cards.filter(c => selectedMonths.has(c.role.date.slice(0, 7))),
    [cards, selectedMonths],
  );
  const visibleRoles = useMemo(() => visibleCards.map(c => c.role), [visibleCards]);
  /** The services a publish of these cards would tell people about (`noticeForecast.ts`). */
  function publishForecast(ids: readonly string[]) {
    return cards.filter(c => ids.includes(c.role._id)).map(c => ({
      seats: seatsOfRole(c.role),
      date: c.role.date,
      hasSongs: c.readiness.setlistStatus === "ready" ? true : c.readiness.setlistStatus === "none" ? false : null,
    }));
  }
  const publishNotice = (ids: readonly string[]) => publishNoticeLine(publishForecast(ids), today);
  /** «Servicio publicado / Domingo 4 de abril», «3 servicios publicados». A special also says its name. */
  function published(ids: readonly string[]): Pick<PublishOutcome, "title" | "what"> {
    if (ids.length !== 1) return { title: `${ids.length} servicios publicados` };
    const role = cards.find((c) => c.role._id === ids[0])?.role;
    const day = role && dayTitle(role.date.slice(0, 10));
    return { title: "Servicio publicado", what: role?.service_name?.trim() ? `${role.service_name.trim()} · ${day}` : day };
  }

  /** What a publish of these says once it lands: read now, from the revision it sends. */
  function publishOutcome(ids: readonly string[]): PublishOutcome {
    return { ...published(ids), told: publishTold(publishForecast(ids), today) };
  }

  // MA1 D7: «Lo vieron N de M» on the PUBLISHED cards shown (a draft is not visible to members).
  const seenRoleIds = useMemo(
    () => visibleCards.filter((c) => c.readiness.publishState !== "draft").map((c) => c.role._id),
    [visibleCards],
  );
  const serviceViews = useServiceViews(seenRoleIds);

  const monthLabel =
    selectedMonths.size === 0 ? "Próximos"
    : selectedMonths.size === 1 ? formatMonthTab([...selectedMonths][0], currentYM)
    : `${selectedMonths.size} meses`;

  const counters = commandSummaryCounters({ all: cards, visible: visibleCards });
  /** What the toolbar's publish button submits: the visible cards whose date has not gone. */
  const toolbarPublishCards = useMemo(() => visibleCards.filter((c) => !c.isPast), [visibleCards]);
  const toolbarPlan = useMemo(() => buildPublishConfirmation(toolbarPublishCards), [toolbarPublishCards]);
  const summarySegments = commandSummarySegments(counters);
  // What else this screen shows as pending, over every service to come whatever months are picked. The last
  // answer stands while the board reads again, so «Todo al día» does not blink on every save.
  const settled = SERVICE_SOURCE_KEYS.every((k) => sourceRecords[k].status !== "loading");
  const pendingNow = useMemo(() => {
    const c = commandSummaryCounters({ all: cards, visible: cards.filter((card) => !card.isPast) });
    return c.conflicts + c.pendingProposals + c.integrityIssues > 0 || integrityQueueTone(queue) !== "clean";
  }, [cards, queue]);
  const [otherPending, setOtherPending] = useState<boolean | null>(null);
  if (settled && otherPending !== pendingNow) setOtherPending(pendingNow);
  // The one sentence over the board, from the reads it already made: a failed or an old one says nothing.
  const nextStep = boardExpired ? null : adminNextStep({
    today,
    // A refresh keeps the last good list, so the sentence does not blink on every save.
    services: sourceRecords.roles.loaded && sourceRecords.roles.status !== "error" ? roles : null,
    pendingProposals: summaries.proposals ? summaries.proposals.records.filter((p) => p.status === "pending").length : null,
    otherPending,
  });
  /** What its button does, or null when there is nothing to press (up to date, or already on those months). */
  const takeNextStep =
    nextStep?.kind === "publish" ? (selectedMonths.size === nextStep.months.length && nextStep.months.every((m) => selectedMonths.has(m)) ? null : () => setSelectedMonths(new Set(nextStep.months)))
    : nextStep?.kind === "proposals" ? openProposals
    : nextStep?.kind === "plan" ? () => openGenerator("toolbar", nextStep.month)
    : null;
  /** The toolbar's «Editar mes»: the one selected month, else the current one. */
  const openMonthEditor1 = (opener: "toolbar" | "menu" = "toolbar") =>
    openMonthEditor(selectedMonths.size === 1 ? [...selectedMonths][0] : currentYM, undefined, false, { kind: opener });
  // Below `lg` the chart stacks AFTER the cards and starts folded: on a phone
  // «who serves» comes first and the counts are consulted after, and the
  // whole chart before the first card was ~500px of the ~1 300px measured.
  const [chartOpenOnPhone, setChartOpenOnPhone] = useState(false);

  // Availability conflicts across the visible, still-upcoming cards.
  const conflictNotices = visibleCards
    .filter(card => !card.isPast && card.readiness.availabilityStatus === "conflict")
    .flatMap(card =>
      card.readiness.conflicts.map(conflict => ({
        name: conflict.memberName,
        label: SERVICE_LABEL[card.role._type],
        date: card.day ?? card.role.date.slice(0, 10),
        note: conflict.note,
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

  /** Per-target month/create preflight over the currently observed bundle. */
  const preflightTarget = useCallback(
    (type: ServiceType, date: string) =>
      monthTargetPreflight({ sources, summaries, queue, type, date }),
    [sources, summaries, queue],
  );

  /**
   * Run ONE card's primary action. The action itself is the shipped ladder's
   * result; this only opens the existing flow its route names, and re-checks that
   * flow's capability row at handler entry.
   */
  function runPrimaryAction(card: ServiceCardModel) {
    switch (primaryActionRoute(card.readiness)) {
      case "service_modal":
        openServiceEditor(card.role);
        return;
      case "setlist_editor":
        // Unreachable for a non-editable target (the route falls back), but the
        // guard stays so a malformed setlist can never open the editor.
        if (!card.readiness.setlistEditable) { openIntegrityDetails(card); return; }
        openSetlist(card.role);
        return;
      case "publish":
        openPublishPlan([card]);
        return;
      case "proposal_handoff": {
        const guard = guardControl(sources, "proposalHandoff");
        if (!guard.ok) { showToast(guard.message ?? "Datos incompletos.", "error"); return; }
        const target = buildProposalHandoff(proposalHandoffInput(card));
        if (!target) { showToast("No hay una propuesta que abrir para este servicio.", "error"); return; }
        openReviewTarget(target);
        return;
      }
      case "integrity_details":
        openIntegrityDetails(card);
        return;
      case "retry_sources":
        retryLoad();
        return;
      default:
        return;
    }
  }

  /** Read-only integrity details, by explicit id — never an editable setlist. */
  function openIntegrityDetails(card: ServiceCardModel) {
    const target = integrityTargetForCard(card);
    if (!target) {
      showToast("No se pudo verificar este servicio. Reintenta la carga.", "error");
      retryLoad();
      return;
    }
    openIntegrityIssue(target);
  }

  // ── Per-control gates (one snapshot, five individual source states) ─────────
  const publishGate       = gate("publishReady");
  const generateGate      = gate("generateMonth");
  const createGate        = gate("createService");
  const editTeamGate      = gate("editTeam");
  const swapGate          = gate("swap");
  // The one reason the toolbar shows, in the buttons' own order. A `title` on a
  // `disabled` house Button is unreachable (`disabled:pointer-events-none`), so
  // the closed gate has to say why in the layout rather than on hover.
  //
  // The toolbar's publish button opens the plan whenever EITHER of its two
  // commits could publish something: «Publicar N» (ready drafts) or «Publicar
  // todos (M)» (drafts blocked only by a missing setlist or an active proposal).
  // Between 2026-10-22 and 10-27 it rendered only while a draft was READY, which
  // cut off «Publicar todos» exactly in the month-start state it exists for —
  // teams assigned, no setlist yet — and Frank reported the feature as gone.
  // With nothing ready the button is NAMED after the commit it will offer, and
  // when neither could publish it stays, disabled, with its reason LAST in the
  // reason order: a closed «Generar mes» is the sentence an admin needs first.
  //
  // The button's state and label are read from the PLAN it opens
  // (`buildPublishConfirmation`, the modal's one selection), never from a
  // second predicate that could disagree with it; and that plan is built over
  // the UPCOMING visible cards only — a past month's drafts are never announced
  // in bulk (the card's own actions remain for a past draft).
  const readyCount = toolbarPlan.selected.length;
  const overrideOnlyCount = readyCount === 0 ? toolbarPlan.overrideAll.length : 0;
  const canOpenPublishPlan = readyCount > 0 || overrideOnlyCount > 0;
  const publishButtonLabel = overrideOnlyCount > 0 ? `Publicar todos (${overrideOnlyCount})` : `Publicar listos (${readyCount})`;
  const blockedUpcomingDrafts = toolbarPublishCards.filter(
    (c) => c.readiness.publishState === "draft" && !c.readiness.isReadyToPublish,
  ).length;
  // The line only when there ARE drafts and none can go: an all-published board
  // has nothing to explain beyond the disabled «(0)».
  const nothingToPublish: CardGate | null =
    canOpenPublishPlan || blockedUpcomingDrafts === 0
      ? null
      : {
          enabled: false,
          reason: `Publicar: ningún borrador se puede publicar todavía — ${plural(blockedUpcomingDrafts, "necesita", "necesitan")} revisión (sin equipo, conflicto o datos).`,
        };
  const toolbarGateReason =
    [
      canOpenPublishPlan ? publishGate : null,
      generateGate,
      editTeamGate,
      copyMode ? null : createGate,
      nothingToPublish,
    ].find((g): g is NonNullable<typeof g> => !!g && !g.enabled && !!g.reason)?.reason ?? null;
  const changeDateGate    = gate("changeServiceDate");
  const participationGate = gate("participationSidebar");
  const cardGates: CardGates = {
    editTeam: gate("editTeam"),
    editSetlist: gate("editSetlist"),
    copyInstruments: gate("copyInstruments"),
    deleteService: gate("deleteService"),
    publish: publishGate,
    unpublish: gate("unpublish"),
    swap: gate("swap"),
    proposalHandoff: gate("proposalHandoff"),
  };

  // Honest banner: which sources are missing, and its retry. Availability/team
  // are explicitly "unverified" while members is unavailable — never "clear".
  const unreadySummary = unreadyMessage(
    SERVICE_SOURCE_KEYS.filter(key => sources[key] !== "ready").map(key => ({
      source: key,
      state: sources[key] as "loading" | "error",
    })),
  );
  const availabilityUnverified = sources.members !== "ready";

  // ── Month editor / generator — full-width panels, not dialogs (D10) ──────
  //
  // While open, it REPLACES the whole two-column layout below (sidebar
  // included), not just the card list: `lg:grid-cols-[320px_1fr]` leaves only
  // ~1048px of a 1440px viewport for the list, barely better than the old
  // `CueDialog`'s `max-w-4xl` (~75px columns on a 10-column month) and still
  // short of the width the grid needs. `CueDialog` has no size above `lg` and
  // widening that shared token risks every other dialog in the app, so the
  // generator leaves `Modal`/`CueDialog` entirely instead.
  if (monthEditor) {
    return (
      <div className="space-y-5">
        {/* The title («Editar servicio» / «Editar mes») is the editor's own page head now (ADR-0070, phase 7). */}
        <PanelBoundary>
          <MonthGenerator
            key={`stored:${monthEditor.month}:${monthEditor.focusRoleId ?? "month"}`}
            mode="stored"
            engine={engine}
            initialMonth={monthEditor.month}
            focusRoleId={monthEditor.focusRoleId}
            singleService={monthEditor.scope === "service"}
            onScopeChange={onMonthEditorScope}
            openComposerInitially={monthEditor.openComposerInitially}
            members={members}
            existingRoles={roles}
            allRoles={roles}
            rules={rules}
            capability={monthEditor.openComposerInitially
              ? { enabled: createGate.enabled, reason: createGate.reason }
              : { enabled: editTeamGate.enabled, reason: editTeamGate.reason }}
            storedCapabilities={{
              edit: { enabled: editTeamGate.enabled, reason: editTeamGate.reason },
              create: { enabled: createGate.enabled, reason: createGate.reason },
              swap: { enabled: swapGate.enabled, reason: swapGate.reason },
              changeDate: { enabled: changeDateGate.enabled, reason: changeDateGate.reason },
              clear: { enabled: cardGates.deleteService.enabled, reason: cardGates.deleteService.reason },
            }}
            onCleared={async (summary) => {
              // The editor has already closed. Reload FIRST so the list never shows
              // the deleted services next to a message saying they are gone.
              const failed = await loadSources();
              if (summary.failures.length === 0) {
                announce(summary.message, failed, "Eliminados, pero no se pudo actualizar");
              } else {
                setClearReport(summary);
                if (failed.length > 0) announce("", failed, "No se pudo actualizar la lista");
              }
            }}
            storedSource={{
              roles,
              integrity: summaries.roles,
              rolesStatus: sourceRecords.roles.status,
              integrityStatus: sourceRecords.roleTargets.status,
              rolesGeneration: sourceRecords.roles.generation,
              integrityGeneration: sourceRecords.roleTargets.generation,
              reload: async () =>
                (await loadSources(["roles", "roleTargets"])).length === 0,
            }}
            onClose={() => setMonthEditor(null)}
            onCreated={() => showToast("Servicio creado y verificado.")}
          />
        </PanelBoundary>
      </div>
    );
  }

  if (showGenerator) {
    return (
      <div className="space-y-5">
        <PanelBoundary>
          <MonthGenerator
            engine={engine}
            initialMonth={generatorMonth}
            showCadencePoolWarning={engine === "v3"}
            members={members}
            existingRoles={roles}
            // `ServiceRole` is a structural superset of `ParticipantRole` (richer
            // `leads`/`bgvs`/`chorus`/`instruments`/`foh` member shape, same
            // `_type`/`date`), so no cast is needed — and none should be added
            // back: if `ServiceRole` ever drifts out of that superset relationship,
            // this is meant to be a `tsc` error, not a silent narrowing that lets
            // `savedWindow` (D12, inside `MonthGenerator`) degrade to a blank
            // "sin historial reciente" strip.
            allRoles={roles}
            // The same controller used by the stored month editor. One object, so
            // neither planner surface can drift onto its own rules copy.
            rules={rules}
            // Re-checked at preview and at confirmation, not just at open.
            capability={{ enabled: generateGate.enabled, reason: generateGate.reason }}
            // Per-target A1/A2 preflight: only proven-`creatable` targets are posted.
            preflight={preflightTarget}
            // Solver v3 C6 ST-1: under v3 the create grid shows the horizon's stored services read-only,
            // from the same roles + integrity read (and coherence verdict) the stored editor uses.
            storedSource={{
              roles,
              integrity: summaries.roles,
              rolesStatus: sourceRecords.roles.status,
              integrityStatus: sourceRecords.roleTargets.status,
              rolesGeneration: sourceRecords.roles.generation,
              integrityGeneration: sourceRecords.roleTargets.generation,
              reload: async () => (await loadSources(["roles", "roleTargets"])).length === 0,
            }}
            onClose={() => setShowGenerator(false)}
            onCreated={async () => {
              announce("Servicios generados.", await loadSources());
            }}
          />
        </PanelBoundary>
      </div>
    );
  }

  return (
    <div className="space-y-5">

      {/* Command summary — replaces the plain count header */}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {/* The tab IS the page title (phase 5 of the «millones» pass): the display
              face at 46/76 px, and under it the counts as a 17 px lede with the
              first one — what is coming — in ink. */}
          <h1 className={PAGE_TITLE}>Servicios</h1>
          {view !== "loading" && (
            <>
              <p className={`mt-2 ${PAGE_LEDE} ${CARD_STYLE.longText}`}>
                <span className="text-ink">{summarySegments[0]}</span>
                {summarySegments.slice(1).map((segment) => (
                  <span key={segment}> · {segment}</span>
                ))}
              </p>
              {/*
                The global integrity state is NOT written here. `IntegrityQueuePanel`
                (the `integritySlot` below this header) is the ONE place it is rendered
                and the rail's Servicios dot carries its tone (R5 ruling 4) — a third
                copy under the heading said "sin problemas de integridad" twice.
              */}
            </>
          )}
        </div>
        {/*
          The gate reason is a LINE, not a `title`. `Button` carries
          `disabled:pointer-events-none`, so a disabled control receives no
          pointer events at all and its native tooltip can never be summoned —
          the reason the admin needs most was the one the markup guaranteed they
          would never see. One line, the first closed gate's reason, in the
          toolbar's own column.
        */}
        <div className="flex min-w-0 flex-col items-end gap-1">
          {/*
            Below `sm` the three once-a-month actions fold into ONE menu beside
            «+ Nuevo», the only action an admin takes from a phone between
            weeks: measured at 390px, the four buttons took three rows and,
            with the month pills and the chart, pushed the first service card
            ~1 300px down. The desktop buttons stay mounted (hidden) so the
            focus-return refs the editors use keep pointing at a real control;
            on a phone that return lands on a hidden button and is a no-op,
            which is the accepted trade for one toolbar rather than two.
          */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* Always on the toolbar (see `canOpenPublishPlan` above): «Publicar
                listos (N)» with ready drafts, «Publicar todos (M)» when only the
                bulk override has something to publish, disabled with its reason
                when neither does. Every ready draft still has the card's own
                rule-13 «Publicar». */}
            <Button
              variant="secondary"
              size="lg"
              disabled={!publishGate.enabled || !canOpenPublishPlan}
              onClick={() => openPublishPlan(toolbarPublishCards)}
              className="hidden sm:inline-flex"
            >
              {publishButtonLabel}
            </Button>
            <Button
              ref={generatorTriggerRef}
              variant="secondary"
              size="lg"
              onClick={() => openGenerator()}
              disabled={!generateGate.enabled}
              className="hidden sm:inline-flex"
            >
              <CalendarIcon /> Generar mes
            </Button>
            <Button
              ref={monthEditorTriggerRef}
              variant="secondary"
              size="lg"
              onClick={() => openMonthEditor1()}
              disabled={!editTeamGate.enabled}
              className="hidden sm:inline-flex"
            >
              Editar mes
            </Button>
            {!copyMode && (
              <Button
                ref={newServiceTriggerRef}
                variant="primary"
                size="lg"
                onClick={() => openMonthEditor(selectedMonths.size === 1 ? [...selectedMonths][0] : currentYM, undefined, true, { kind: "new" })}
                disabled={!createGate.enabled}
              >
                <span className="text-base leading-none">+</span> Nuevo
              </Button>
            )}
            <Menu
              label="Más acciones de servicios"
              align="end"
              className="inline-block sm:hidden"
              trigger={
                <Button ref={moreTriggerRef} variant="secondary" size="lg" aria-label="Más acciones de servicios" className="px-3">
                  <span aria-hidden="true" className="text-base leading-none">⋯</span>
                </Button>
              }
            >
              <MenuItem disabled={!publishGate.enabled || !canOpenPublishPlan} onSelect={() => openPublishPlan(toolbarPublishCards)}>
                {publishButtonLabel}
              </MenuItem>
              <MenuItem disabled={!generateGate.enabled} onSelect={() => openGenerator("menu")}>
                Generar mes
              </MenuItem>
              <MenuItem disabled={!editTeamGate.enabled} onSelect={() => openMonthEditor1("menu")}>
                Editar mes
              </MenuItem>
              <MenuItem disabled={view !== "cards"} onSelect={() => setOverviewOpen(true)}>
                Roles del mes
              </MenuItem>
            </Menu>
          </div>
          {toolbarGateReason && (
            <p className={`font-label text-[11px] text-ink-dim text-right ${CARD_STYLE.longText}`}>
              {toolbarGateReason}
            </p>
          )}
        </div>
      </div>

      {/* The admin's next step: one sentence, one button (`adminNextStep.ts`). */}
      {nextStep && (
        <div data-next-step={nextStep.kind} className="flex max-w-[70ch] flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-ink/[0.10] bg-ink/[0.03] py-2 pl-4 pr-2">
          <p className={`flex min-h-[44px] min-w-0 items-center gap-2 font-body text-[17px] leading-snug ${nextStep.kind === "done" ? "text-ink-muted" : "text-ink"}`}>
            {nextStep.kind === "done" && <CheckIcon size={16} className="shrink-0 text-positive-fg" />}
            {nextStep.text}
          </p>
          {nextStep.kind !== "done" && takeNextStep && (
            <Button variant="secondary" size="lg" onClick={takeNextStep}>{nextStep.action}</Button>
          )}
        </div>
      )}

      {/* «Integridad de datos»: one quiet line when clean, the full panel when it has something to say. */}
      {integritySlot}

      {/* Source state — names the missing source and offers its retry */}
      {view !== "loading" && unreadySummary && (
        <div className="rounded-lg border border-warning-fg/40 bg-warning-fg/10 px-4 py-3 flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="font-body text-sm font-semibold text-warning-strong">Datos incompletos</p>
            <p className="font-body text-xs text-mono-300 mt-0.5">{unreadySummary}</p>
            {availabilityUnverified && (
              <p className="font-body text-xs text-mono-400 mt-0.5">
                El equipo y la disponibilidad no se pudieron verificar.
              </p>
            )}
          </div>
          <Button variant="secondary" size="sm" onClick={retryLoad} className="shrink-0">
            Reintentar carga
          </Button>
        </div>
      )}

      {/* «Limpiar mes» report — only when something was refused; a clean sweep is a toast */}
      {clearReport && (
        <div role="status" className="rounded-lg border border-negative-border/50 bg-negative-surface/20 px-4 py-3 flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <p className="font-body text-sm font-semibold text-negative-fg">{clearReport.message}</p>
            <ul className="mt-1 space-y-0.5 font-body text-xs text-mono-300">
              {clearReport.failures.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setClearReport(null)} className="shrink-0">
            Cerrar aviso
          </Button>
        </div>
      )}

      {/* Month filter */}
      {canFilterMonths(sourceRecords) && (
        // Not `space-y-2`: a closed Collapse is still a child, so the gap would
        // be reserved. The Collapse's own content carries it (`mt-2`).
        <div>
          <div className="flex flex-wrap items-end gap-x-5 border-b border-ink/[0.10]">
            <MonthTab label="Próximos" selected={selectedMonths.size === 0} onClick={() => setSelectedMonths(new Set())} />
            {futureMonths.map(ym => (
              <MonthTab key={ym} label={formatMonthTab(ym, currentYM)} selected={selectedMonths.has(ym)} onClick={() => toggleMonth(ym)} />
            ))}
            {pastMonths.length > 0 && (
              <button
                type="button"
                onClick={() => setShowPastMonths(v => !v)}
                aria-expanded={showPastMonths}
                aria-controls="services-past-months"
                className={`${MONTH_TAB} border-transparent text-ink-muted hover:text-ink`}
              >
                Roles previos
                <span aria-hidden="true" className={`transition-transform duration-base ${showPastMonths ? "rotate-180" : ""}`}>▾</span>
              </button>
            )}
            {/*
              The filter decides what full screen shows — «Próximos», one month,
              or several (the pills are multi-select) — so the button lives on
              the filter's own line. Read-only by construction: no write path
              reaches `ServicesOverview`.
            */}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto mb-2 hidden sm:inline-flex"
              data-services-overview-opener=""
              onClick={() => setOverviewOpen(true)}
              // Not disabled by an EMPTY filter: a reload that empties it while
              // the view is open would leave a disabled opener, and focus on the
              // way out would fall to <body>. The view says «No hay servicios».
              disabled={view !== "cards"}
            >
              <ExpandIcon /> Roles del mes
            </Button>
          </div>
          {pastMonths.length > 0 && (
            <Collapse id="services-past-months" open={showPastMonths} className="mt-1 flex flex-wrap items-end gap-x-5">
              {pastMonths.map(ym => (
                <MonthTab key={ym} label={formatMonthTab(ym, currentYM)} selected={selectedMonths.has(ym)} onClick={() => toggleMonth(ym)} past />
              ))}
            </Collapse>
          )}
        </div>
      )}

      {/*
        Keyed on `overviewOpen` ALONE: gating it on `view` too would hide it on a
        failed reload but leave the flag set, and it would pop back up by itself
        after «Reintentar carga». An empty or failed load reads as «No hay
        servicios en este filtro.» until the admin closes it.
      */}
      {overviewOpen && (
        <ServicesOverview
          roles={visibleRoles}
          title={monthLabel}
          reader={{ viewerId: viewerId ?? undefined, members, todayIso: today }}
          onClose={closeOverview}
          onOpenService={openFromOverview}
        />
      )}

      {/* Availability conflict summary */}
      {view !== "loading" && conflictNotices.length > 0 && (
        <div className="rounded-lg border border-negative-strong/50 bg-negative-strong/10 px-4 py-3">
          <p className="font-body text-sm font-semibold text-negative-fg flex items-center gap-1.5">
            ⚠ {conflictNotices.length} conflicto{conflictNotices.length !== 1 ? "s" : ""} de disponibilidad
          </p>
          <ul className="mt-1.5 space-y-0.5">
            {conflictNotices.map((c, i) => (
              <li key={i} className="font-body text-xs text-mono-300">
                <span className="text-negative-muted font-semibold">{c.name}</span>
                {" · "}{c.label}{" "}
                {new Date(c.date + "T12:00:00").toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" })}
                {c.note && (
                  <span className="text-mono-500 italic"> — &quot;{c.note}&quot;</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Copy-instruments mode banner */}
      {copyMode && (() => {
        const src = roles.find(r => r._id === copySource);
        const srcLabel = src
          ? new Date(src.date.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })
          : "";
        return (
          <div className="rounded-lg border border-accent/30 bg-accent/5 px-4 py-2.5 flex items-center justify-between">
            <div>
              <p className="font-label text-xs uppercase tracking-widest text-accent">Copiar instrumentos</p>
              <p className="font-body text-xs text-mono-500 mt-0.5">
                Copiando los instrumentos de <span className="text-mono-300 capitalize">{srcLabel}</span>. Haz clic en «Pegar aquí» en el día destino (reemplaza sus instrumentos).
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={exitCopyMode} className="ml-4 shrink-0">
              Cancelar
            </Button>
          </div>
        );
      })()}

      {/* An invalidated copy selection is never pasted: reload first. */}
      {copyMode && staleModes.copy && (
        <div className="rounded-lg border border-negative-strong/40 bg-negative-strong/10 px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
          <p className="font-body text-xs text-negative-muted">{staleModes.copy.message}</p>
          <Button variant="secondary" size="sm" onClick={() => { exitCopyMode(); retryLoad(); }} className="shrink-0">
            Recargar
          </Button>
        </div>
      )}

      {/* Loading */}
      {view === "loading" && (
        <SkeletonGroup label="Cargando servicios" className={BOARD_LAYOUT}>
          <Skeleton className="h-96 w-full order-last lg:order-none" rounded="lg" />
          <div className={BOARD_CARDS}>
            {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-40 w-full" rounded="lg" />)}
          </div>
        </SkeletonGroup>
      )}

      {/* A roles failure prevents card rendering and shows retry instead */}
      {view === "error" && (
        <QuietState failed text="No se pudieron cargar los servicios.">
          <Button size="lg" onClick={retryLoad}>Intentar de nuevo</Button>
        </QuietState>
      )}

      {/* Board */}
      {view === "cards" && (
        <div className={BOARD_LAYOUT}>
          {/*
            `lg:contents`: from `lg` this wrapper vanishes and the aside is the
            grid's own first column again (its sticky top needs to be a grid
            item, not a child of one). Below `lg` it is a block placed LAST,
            holding the toggle and the folded chart.

            The fold is a plain hidden/shown div, not `Collapse`, on purpose:
            `Collapse` wraps its content in an animated, overflow-clipped
            element, and from `lg` THAT element would be the grid item in the
            aside's place — it can be neither `contents` nor the sticky column.
            Below `lg` the chart is a whole aside, not a few lines, so the
            height motion it would buy is not worth a second wrapper.
          */}
          <div data-board-chart="" className={`order-last min-w-0 lg:order-none lg:contents ${CHART_FOLD}`}>
            <Button
              variant="ghost"
              size="lg"
              className="lg:hidden w-full !justify-between"
              aria-expanded={chartOpenOnPhone}
              aria-controls="services-board-chart"
              onClick={() => setChartOpenOnPhone(v => !v)}
            >
              Participaciones
              <span aria-hidden="true" className={`transition-transform duration-base ${chartOpenOnPhone ? "rotate-180" : ""}`}>▾</span>
            </Button>
            <div id="services-board-chart" className={`${chartOpenOnPhone ? "" : "max-lg:hidden"} lg:contents`}>
              {participationGate.enabled ? (
                <ParticipationSidebar
                  roles={visibleCards.map(c => c.role) as ParticipantRole[]}
                  monthLabel={monthLabel}
                  placement="board"
                />
              ) : (
                // Never compute participation from partial membership. Pinned where
                // the chart would be, so its «Reintentar carga» stays in reach too.
                <aside className={`rounded-xl border border-accent/20 bg-surface-ink-l40-d100-base p-3 space-y-2 self-start ${BOARD_STICKY}`}>
                  <p className="font-label text-xs uppercase tracking-widest text-accent">Participaciones</p>
                  <p className="font-body text-xs text-mono-400">{participationGate.reason}</p>
                  <Button variant="secondary" size="sm" onClick={retryLoad}>Reintentar carga</Button>
                </aside>
              )}
            </div>
          </div>
          {/*
            The board scrolls VERTICALLY (ADR-0044, reversing R5 ruling 5's
            horizontal snap track). The cards wrap into as many 360px-minimum
            columns as the width holds and the page carries the scroll, so there
            is no horizontal scroller here at all — and none at page level
            either (ADR-0035). The chart beside it is sticky, so it stays in view
            while the cards go by.
          */}
          <div className={BOARD_CARDS}>
          {counters.upcoming === 0 && selectedMonths.size === 0 && (
            <QuietState className="col-span-full" text="No hay servicios próximos." icon={<CalendarIcon size={24} />} />
          )}
          {selectedMonths.size === 1 && visibleCards.length === 0 && (
            <QuietState className="col-span-full" text={`No hay servicios en ${monthLabel}. «+ Nuevo» crea el primero.`} icon={<CalendarIcon size={24} />} />
          )}
          {visibleCards.map((card, i) => (
            <ServiceReadinessCard
              key={card.cardId}
              revealAttrs={revealProps(i)}
              card={card}
              sources={sources}
              todayIso={today}
              gates={cardGates}
              onPrimaryAction={() => runPrimaryAction(card)}
              onEdit={() => openServiceEditor(card.role)}
              onDelete={() => openEditModal({ type: "delete", role: card.role })}
              onSetlist={() => openSetlist(card.role)}
              onMessages={() => { setMessagesRole(card.role); setMessagesOpen(true); }}
              // The menu's `Publicar` is the explicit override path when workflow
              // blockers remain; a clean draft goes through the ready confirmation.
              onPublish={() =>
                card.readiness.isReadyToPublish ? openPublishPlan([card]) : openOverride(card)
              }
              onUnpublish={() => openUnpublish(card)}
              swapMode={false}
              swapSource={null}
              onCardSwapSelect={() => {}}
              onMemberChipClick={() => {}}
              copyMode={copyMode}
              isCopySource={copySource === card.role._id}
              onCopyStart={() => startCopyInstruments(card.role._id)}
              onCopyPick={() => copyInstrumentsTo(card.role._id)}
              views={card.readiness.publishState !== "draft" ? serviceViews?.[card.role._id] : undefined}
            />
          ))}
          </div>
        </div>
      )}

      <ServiceMessagesDialog
        open={messagesOpen}
        roleId={messagesRole?._id ?? null}
        title={[
          "Mensajes",
          messagesRole ? formatDate(messagesRole.date) : null,
          messagesRole?._type === "special_role" ? messagesRole.service_name : null,
        ].filter(Boolean).join(" · ")}
        viewerId={viewerId}
        onClose={() => setMessagesOpen(false)}
      />

      {/* ── Modals: mounted always, opened by the prop, bodies keyed on the open
             so a close keeps drawing what it is animating away. ── */}
      {(() => {
        // Dependency inventory must be complete (all five) and the observed
        // record still current, or this destructive confirmation is disabled.
        const blocked = staleModes.delete?.message ?? cardGates.deleteService.reason;
        return (
          <Modal
            open={editModalOpen && editModal?.type === "delete"}
            title="Eliminar servicio"
            onClose={closeEditModal}
            status={editError ?? blocked}
            busy={submitting}
          >
            {editModal?.type === "delete" && (
              <div key={`delete-${dialogSeq}`} className={CARD_STYLE.dialog}>
                <p className="font-body text-sm text-mono-400">¿Eliminar el servicio del <span className="text-negative-fg font-semibold">{formatDate(editModal.role.date)}</span>? Esta acción no se puede deshacer.</p>
                <p className="font-body text-sm text-mono-300">
                  {deleteNoticeLine({ seats: seatsOfRole(editModal.role), date: editModal.role.date, published: editModal.role.published !== false }, today)}
                </p>
                <div className="flex gap-3">
                  <Button variant="secondary" size="lg" className="flex-1" onClick={closeEditModal} disabled={submitting}>Cancelar</Button>
                  {staleModes.delete ? (
                    <Button variant="secondary" size="lg" className="flex-1" onClick={() => { closeEditModal(); retryLoad(); }}>Recargar</Button>
                  ) : (
                    <Button variant="danger" size="lg" className="flex-1" onClick={handleDelete} disabled={submitting || !!blocked} title={blocked ?? undefined}>{submitting ? "Eliminando..." : "Eliminar"}</Button>
                  )}
                </div>
              </div>
            )}
          </Modal>
        );
      })()}

      {/* `Publicar listos` — the readiness-aware bulk confirmation */}
      <Modal
        open={publishPlanOpen && !!publishPlan}
        title={publishResult ? "Publicado" : "Publicar listos"}
        onClose={() => { setPublishPlanOpen(false); setPublishError(null); }}
        status={publishError}
        busy={submitting}
      >
        {publishResult ? (
          <PublishResult {...publishResult} onClose={() => setPublishPlanOpen(false)} />
        ) : publishPlan && (
          <div key={`publish-${dialogSeq}`} className={CARD_STYLE.dialog}>
            <p className="font-body text-sm text-mono-400">
              «Publicar {publishPlan.selected.length}» envía solo los servicios que pasaron toda
              la verificación. Los demás se muestran abajo con su motivo.
            </p>
            <section>
              <p className="font-body text-sm font-semibold text-accent">
                Se publicarán ({publishPlan.selected.length})
              </p>
              {publishPlan.selected.length === 0 ? (
                <p className="font-body text-xs italic text-mono-500">
                  Ningún borrador visible está listo para publicar.
                </p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {publishPlan.selected.map(entry => (
                    <li key={entry.id} className={`font-body text-xs text-mono-300 ${CARD_STYLE.longText}`}>
                      {entry.label}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {publishPlan.overrideAdds.length > 0 && (
              <section>
                <p className="font-body text-sm font-semibold text-warning-strong">
                  Solo con «Publicar todos» ({publishPlan.overrideAdds.length})
                </p>
                <p className="mt-0.5 font-body text-xs text-mono-500">
                  Se publican los roles para que cada quien vea el día que le toca. El setlist
                  se puede completar después.
                </p>
                <ul className="mt-1 space-y-0.5">
                  {publishPlan.overrideAdds.map(entry => (
                    <li key={entry.id} className={`font-body text-xs text-mono-400 ${CARD_STYLE.longText}`}>
                      <span className="text-mono-300">{entry.label}</span> — {entry.text}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {publishPlan.overrideBlocked.length > 0 && (
              <section>
                <p className="font-body text-sm font-semibold text-warning-strong">
                  Se omiten ({publishPlan.overrideBlocked.length})
                </p>
                <ul className="mt-1 space-y-0.5">
                  {publishPlan.overrideBlocked.map(entry => (
                    <li key={entry.id} className={`font-body text-xs text-mono-400 ${CARD_STYLE.longText}`}>
                      <span className="text-mono-300">{entry.label}</span> — {entry.text}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {publishPlan.selected.length > 0 && (
              <p className="font-body text-sm text-mono-300">{publishNotice(publishPlan.selected.map(e => e.id))}</p>
            )}
            {publishPlan.overrideAll.length > 0 && (
              <p className="font-body text-sm text-mono-300">
                Con «Publicar todos»: {publishNotice(publishPlan.overrideAll.map(e => e.id))}
              </p>
            )}
            <PublicationFooter
              onClose={() => { setPublishPlanOpen(false); setPublishError(null); }}
              onConfirm={() => publishReady(publishPlan.selected.map(({ id, rev }) => ({ id, rev })))}
              onVerify={verifyPendingOutcome}
              confirmLabel={`Publicar ${publishPlan.selected.length}`}
              loading={submitting}
              disabled={publishPlan.selected.length === 0 || !publishGate.enabled}
              unknownOutcome={!!pendingOutcome}
              secondary={
                publishPlan.overrideAll.length > 0
                  ? {
                      label: `Publicar todos (${publishPlan.overrideAll.length})`,
                      onClick: () => publishOverrideAll(publishPlan.overrideAll),
                      disabled: !publishGate.enabled,
                    }
                  : undefined
              }
            />
          </div>
        )}
      </Modal>

      {/* Individual override: WORKFLOW blockers only, acknowledged explicitly */}
      {(() => {
        const acknowledgement = overrideCard
          ? overrideAcknowledgement({
              id: overrideCard.role._id,
              rev: overrideCard.role._rev,
              readiness: overrideCard.readiness,
            })
          : null;
        return (
          <Modal
            open={overrideOpen && !!overrideCard}
            title={publishResult ? "Publicado" : "Publicar de todos modos"}
            onClose={() => { setOverrideOpen(false); setPublishError(null); }}
            status={publishError}
            busy={submitting}
          >
            {publishResult ? (
              <PublishResult {...publishResult} onClose={() => setOverrideOpen(false)} />
            ) : overrideCard && (
            <div key={`override-${dialogSeq}`} className={CARD_STYLE.dialog}>
              <p className={`font-body text-sm text-mono-400 ${CARD_STYLE.longText}`}>
                {serviceCardLabel(overrideCard.role)}
              </p>
              {acknowledgement ? (
                <>
                  <p className="font-body text-sm font-semibold text-warning-strong">
                    Vas a publicar aunque:
                  </p>
                  <ul className="space-y-0.5">
                    {describeAcknowledgedBlockers(acknowledgement.acknowledgedBlockers).map(text => (
                      <li key={text} className="font-body text-xs text-warning-faint/90">• {text}</li>
                    ))}
                  </ul>
                  <p className="font-body text-xs text-mono-500">
                    El servidor vuelve a calcular estos puntos y rechaza la publicación si
                    cambiaron.
                  </p>
                </>
              ) : (
                <p className="font-body text-xs text-negative-muted">
                  Este servicio tiene problemas de integridad: no se puede publicar con una
                  confirmación. Usa «Revisar datos».
                </p>
              )}
              {acknowledgement && (
                <p className="font-body text-sm text-mono-300">{publishNotice([overrideCard.role._id])}</p>
              )}
              <PublicationFooter
                onClose={() => { setOverrideOpen(false); setPublishError(null); }}
                onConfirm={() =>
                  acknowledgement && publishOverride(overrideCard, acknowledgement.acknowledgedBlockers)
                }
                onVerify={verifyPendingOutcome}
                confirmLabel="Publicar de todos modos"
                loading={submitting}
                disabled={!acknowledgement || !publishGate.enabled}
                unknownOutcome={!!pendingOutcome}
                danger
              />
            </div>
            )}
          </Modal>
        );
      })()}

      <Modal open={copyAskOpen} title="Copiar instrumentos" onClose={() => setCopyAskOpen(false)} status={copyError} busy={submitting}>
        <p className="font-body text-[15px] leading-snug text-ink">{copyAsk?.words}</p>
        <div className="flex gap-3">
          <Button size="lg" className="flex-1" onClick={() => setCopyAskOpen(false)} disabled={submitting}>Cancelar</Button>
          <Button size="lg" variant="primary" className="flex-1" onClick={confirmCopy} busy={submitting} busyLabel="Copiando…">Copiar</Button>
        </div>
      </Modal>

      {/* Safe unpublish — never routed through publish readiness or override */}
      <Modal
        open={unpublishOpen && !!unpublishCard}
        title="Ocultar servicio"
        onClose={() => { setUnpublishOpen(false); setPublishError(null); }}
        status={publishError ?? cardGates.unpublish.reason}
        busy={submitting}
      >
        {unpublishCard && (
          <div key={`unpublish-${dialogSeq}`} className={CARD_STYLE.dialog}>
            <p className={`font-body text-sm text-mono-400 ${CARD_STYLE.longText}`}>
              ¿Ocultar <span className="font-semibold text-mono-200">{serviceCardLabel(unpublishCard.role)}</span> del
              equipo? Deja de ser visible para los miembros; no se borra nada.
            </p>
            <p className="font-body text-xs text-mono-500">
              Ocultar no depende de la verificación de publicación: se puede ocultar un servicio
              con datos incompletos o en conflicto.
            </p>
            <PublicationFooter
              onClose={() => { setUnpublishOpen(false); setPublishError(null); }}
              onConfirm={() => unpublishService(unpublishCard)}
              onVerify={verifyPendingOutcome}
              confirmLabel="Ocultar"
              progressLabel="Ocultando…"
              loading={submitting}
              disabled={!cardGates.unpublish.enabled}
              unknownOutcome={!!pendingOutcome}
              danger
            />
          </div>
        )}
      </Modal>

      {/* `showGenerator` is handled by an early return above (D10: full-width
          panel, not a dialog) — this tab body never renders alongside it. */}
      {(() => {
        const r = setlistRole;
        const type = !r ? "sunday" : r._type === "sunday_role" ? "sunday" : r._type === "saturday_role" ? "saturday" : "special";
        const week = r ? r.date.slice(0, 10) : "";
        const title = r
          ? `Setlist — ${SERVICE_LABEL[r._type]} ${new Date(week + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" })}`
          : "Setlist";
        return (
          <Modal open={setlistOpen && !!r} title={title} onClose={() => { if (confirmLeaveIfUnsaved()) setSetlistOpen(false); }} wide busy={setlistSaving}>
            {r && (
              <SetlistEditor
                key={`setlist-${dialogSeq}`}
                week={week}
                type={type}
                roleId={type === "special" ? r._id : undefined}
                onBusyChange={setSetlistSaving}
                onClose={() => setSetlistOpen(false)}
                onSaved={async () => {
                  setSetlistOpen(false);
                  announce("Setlist guardado.", await loadSources());
                }}
              />
            )}
          </Modal>
        );
      })()}
    </div>
  );
}

/**
 * Footer of a publish / override / unpublish confirmation. When the outcome of a
 * submission is UNKNOWN (a lost or timed-out response) the confirm button is
 * replaced by a read-only verification: the panel never replays a mutation
 * automatically, and never closes as success.
 */
function PublicationFooter({
  onClose,
  onConfirm,
  onVerify,
  confirmLabel,
  progressLabel = "Publicando…",
  loading,
  disabled,
  unknownOutcome,
  danger,
  secondary,
}: {
  onClose: () => void;
  onConfirm: () => void;
  onVerify: () => void;
  confirmLabel: string;
  progressLabel?: string;
  loading: boolean;
  disabled?: boolean;
  unknownOutcome?: boolean;
  danger?: boolean;
  /**
   * An additional, wider-reaching commit beside the primary one (today: publishing
   * the acknowledged drafts too). Hidden while an outcome is unknown, so the only
   * offer after a lost response is still `Verificar resultado` — never a second
   * way to re-submit a batch that may already have landed.
   */
  secondary?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  // The press advances inside the button that was pressed; the other one only waits.
  const [pressed, setPressed] = useState<"confirm" | "secondary" | null>(null);
  return (
    <div className="flex flex-wrap gap-3">
      {/*
        `disabled` while a submission is in flight, and it is not politeness.
        Dismissing this dialog mid-request unmounts the surface that
        `setPublishError` writes into and that renders «Verificar resultado» —
        so a failed publish reported NOTHING. The lost-response half is now held
        by `pendingOutcome` outliving any dismissal — only a verification retires
        it — but this guard is still what keeps the in-flight error on screen.
      */}
      <button
        type="button"
        onClick={onClose}
        disabled={loading}
        className="min-h-[44px] flex-1 rounded-lg border border-surface-accent-30 px-3 font-body font-semibold leading-tight text-sm transition-colors hover:border-accent dark:hover:border-surface-accent-30 disabled:opacity-50"
      >
        Cancelar
      </button>
      {unknownOutcome ? (
        <button
          type="button"
          onClick={onVerify}
          disabled={loading}
          className="min-h-[44px] flex-1 rounded-lg border border-warning-fg/50 bg-warning-fg/10 px-3 font-body font-semibold leading-tight text-sm text-warning-faint transition-colors hover:bg-warning-fg/20 disabled:opacity-50"
        >
          {loading ? "Verificando..." : "Verificar resultado"}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => { setPressed("confirm"); onConfirm(); }}
          disabled={loading || disabled}
          aria-busy={(loading && pressed === "confirm") || undefined}
          className={`min-h-[44px] flex-1 rounded-lg px-3 font-body font-semibold leading-tight text-sm transition-colors disabled:opacity-50 ${
            danger
              ? "bg-availability-deep/70 hover:bg-availability-deep"
              : BRAND_FILL
          }`}
        >
          {loading && pressed === "confirm" ? progressLabel : confirmLabel}
        </button>
      )}
      {secondary && !unknownOutcome && (
        <button
          type="button"
          onClick={() => { setPressed("secondary"); secondary.onClick(); }}
          disabled={loading || secondary.disabled}
          aria-busy={(loading && pressed === "secondary") || undefined}
          className="min-h-[44px] flex-1 rounded-lg border border-warning-fg/50 bg-warning-fg/10 px-3 font-body font-semibold leading-tight text-sm text-warning-faint transition-colors hover:bg-warning-fg/20 disabled:opacity-50"
        >
          {loading && pressed === "secondary" ? progressLabel : secondary.label}
        </button>
      )}
    </div>
  );
}

// ─── Tiny helpers ─────────────────────────────────────────────────────────────

/**
 * One month tab's shared box: a 44 px text tab with a 2 px underline that sits ON
 * the strip's hairline (`-mb-px`), 15 px sentence case like the Control Room's
 * own tabs. A RAW `<button>` for the same reason `AdminRail`'s items are (the
 * documented exception): these filter the board rather than act, each carries
 * `aria-pressed` and a selected look that reads as a chosen section, and the house
 * `Button` is a padded, centred pill or box by construction — a text tab with an
 * underline and no padding is not one of its variants, and `className` may not
 * take padding or radius away (its header). It carries the same face.
 */
const MONTH_TAB =
  "-mb-px inline-flex min-h-[44px] select-none items-center gap-1 border-b-2 px-0.5 font-body text-[15px] " +
  "transition-[color,border-color] duration-fast ease-out-brand " +
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base";

/**
 * One month filter (phase 5 of the «millones» pass: text tabs, no pills). The
 * selection is MULTI-select — `aria-pressed` per tab, never a one-of-N
 * `SegmentedControl`. A selected tab is ink with an ink underline; `past` only
 * dims an unselected one.
 */
function MonthTab({ label, selected, onClick, past }: { label: string; selected: boolean; onClick: () => void; past?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`${MONTH_TAB} ${
        selected
          ? "border-ink font-semibold text-ink"
          : `border-transparent hover:text-ink ${past ? "text-ink-dim" : "text-ink-muted"}`
      }`}
    >
      {label}
    </button>
  );
}

