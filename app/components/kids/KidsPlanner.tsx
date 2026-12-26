"use client";

import { useCallback, useMemo, useState } from "react";
import { buildPlannerView, type PlannerView, type SeatView } from "@/app/utils/kidsPlannerView";
import {
  KIDS_SEAT_LABELS,
  KIDS_SEATS,
  type KidsAssignment,
  type KidsRoom,
  type KidsSeat,
  type RotationDiagnostic,
  type RotationPair,
  type RotationResult,
  type RotationWarning,
} from "@/app/utils/kidsTypes";
import Button from "@/app/components/ui/Button";
import DateField from "@/app/components/ui/DateField";
import Skeleton, { SkeletonGroup } from "@/app/components/ui/Skeleton";
import { useToast } from "@/app/components/ui/Toast";
import CueDialogStatus from "@/app/components/ui/CueDialogStatus";
import { dayTitle } from "@/app/utils/agenda";
import { mutationSignal } from "@/app/components/admin/serviceMutationErrors";
import PublishResult, { PUBLISH_LOST, type PublishOutcome } from "@/app/components/ui/PublishResult";
import { KidsRotationBoard, type DragSource } from "./KidsRotationBoard";
import { KidsSundayCards } from "./KidsSundayCards";
import { SeatPicker } from "./SeatPicker";
import { canPlace, HISTORY_MONTHS } from "./kidsPlannerLabels";
import type { KidsSundayState } from "./kidsBoardProps";
import { confirmLeaveIfUnsaved, useUnsavedGuard } from "@/app/utils/useUnsavedGuard";
import CueDialog from "@/app/components/ui/CueDialog";
import { KidsRequestError, kidsErrorText, refusalWords, requireOk } from "./kidsWrite";
import { kidsPublishNotice, kidsPublishTold, kidsSaveNotice } from "./kidsNotice";

// ─── Shapes the page hands down (mirrors what /api/kids/* answers) ────────────

export interface PlannerPair {
  id: string;
  name: string;
  room: KidsRoom;
  active: boolean;
  memberIds: string[];
}

export interface PlannerMember {
  _id: string;
  member_name: string;
  alias?: string;
  unavailableDates: string[];
}

export interface PlannerSchedule {
  date: string;
  seats: Partial<Record<KidsSeat, string>>;
  published: boolean;
}

interface Props {
  initialMonth: string; // YYYY-MM, already resolved in America/Mexico_City
  initialPairs: PlannerPair[];
  initialMembers: PlannerMember[];
  initialSchedules: PlannerSchedule[];
  /**
   * Sundays BEFORE the visible month. Not decoration: every "hace 3 semanas" and
   * every "le toca" is measured from it, so without it the board opens claiming
   * that all twelve pairs have never served.
   */
  initialHistory?: PlannerSchedule[];
}

// ─── Pure helpers (exported for the unit tests) ───────────────────────────────

/**
 * The Sundays of a month, via the UTC-noon anchor the generate route and the home
 * page's weekend helpers use: a date pinned to 12:00 UTC has no local-midnight
 * edge to fall off, so `getUTCDay()` answers for the calendar day the string
 * names whatever the browser's timezone is. `new Date("2026-09-06")` would not.
 */
export function sundaysOfMonth(month: string): string[] {
  const [year, monthIndex] = month.split("-").map(Number);
  const sundays: string[] = [];
  for (let day = 1; day <= 31; day++) {
    const anchor = new Date(Date.UTC(year, monthIndex - 1, day, 12));
    if (anchor.getUTCMonth() !== monthIndex - 1) break; // rolled into the next month
    if (anchor.getUTCDay() === 0) sundays.push(anchor.toISOString().slice(0, 10));
  }
  return sundays;
}

/** Month arithmetic on the string, so no `Date` can flip a day underneath it. */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthIndex] = month.split("-").map(Number);
  const zeroBased = year * 12 + (monthIndex - 1) + delta;
  const nextYear = Math.floor(zeroBased / 12);
  const nextMonth = zeroBased - nextYear * 12 + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}`;
}

/** Local noon, per the repo's timezone invariant — never a bare `new Date(iso)`. */
export function formatSunday(iso: string): string {
  const label = new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The months whose saved Sundays feed the wait clocks, most recent first. */
export function historyMonthsFor(month: string): string[] {
  return Array.from({ length: HISTORY_MONTHS }, (_, i) => shiftMonth(month, -(i + 1)));
}

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * The picker is MOUNTED ALWAYS now (controlled `open`), so it needs a seat to
 * render even before the admin has touched one. Matches `SeatView` field for
 * field — an empty pool, nothing assigned, nothing to explain.
 */
const EMPTY_SEAT_VIEW: SeatView = {
  date: "",
  seat: "ensenanza",
  assignedPairId: null,
  options: [],
  unfillableReason: null,
};

const cdmxToday = () => new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });

/** What waits for a yes, and the words it shows. Kept through the close, so the dialog never empties while it leaves. */
type KidsAsk =
  | { kind: "publish"; date: string; notice: string; told: number }
  | { kind: "unpublish"; date: string }
  | { kind: "save"; lines: string[] };

const displayName = (member: PlannerMember) => member.alias?.trim() || member.member_name;

/** Same four seats (an absent seat equals an empty one). */
function sameSeats(a: PlannerSchedule["seats"], b: PlannerSchedule["seats"]): boolean {
  return KIDS_SEATS.every((seat) => (a[seat] || null) === (b[seat] || null));
}

const asMap = (rows: PlannerSchedule[]): Record<string, PlannerSchedule> =>
  Object.fromEntries(rows.map((row) => [row.date, row]));

/**
 * The Kids planner.
 *
 * WHAT CHANGED, AND WHY IT IS NOT COSMETIC. This surface used to be a `<select>`
 * per seat — sixteen dropdowns for a four-Sunday month. A dropdown lists names in
 * arbitrary order and can show exactly one fact: the name. The three facts a
 * rotation tool exists for — who is overdue, who is away that Sunday and why,
 * which Sunday nobody can cover — were all invisible, which is another way of
 * saying the tool was worth about as much as a shell script.
 *
 * So the reads all come from `buildPlannerView` (pure, tested, and the ONLY place
 * any of it is derived), and this component spends its budget on showing them:
 * a drag-and-drop board on desktop, tappable Sunday cards on the phone, and a
 * bench per room ordered longest-waiting first.
 *
 * The WRITES are untouched — same endpoints, same debounce-free "nothing reaches
 * Sanity until Guardar or Publicar" contract, same per-Sunday publish.
 */
export default function KidsPlanner({
  initialMonth,
  initialPairs,
  initialMembers,
  initialSchedules,
  initialHistory = [],
}: Props) {
  const [month, setMonth] = useState(initialMonth);
  const [pairs, setPairs] = useState<PlannerPair[]>(initialPairs);
  const [members, setMembers] = useState<PlannerMember[]>(initialMembers);
  const [schedules, setSchedules] = useState<Record<string, PlannerSchedule>>(() =>
    asMap(initialSchedules),
  );
  const [history, setHistory] = useState<PlannerSchedule[]>(initialHistory);
  // Which Sundays already exist as documents — an untouched, seatless Sunday must
  // not be created in Sanity just because "Guardar borradores" swept the month.
  // The seats each Sunday had when this page READ it (Fable review 2026-12-23). A save sends them
  // as `seen`, and the server refuses a Sunday someone else changed meanwhile instead of writing
  // this page's old copy over it. Only Sundays that differ from it are saved at all.
  const [loadedSeats, setLoadedSeats] = useState<Record<string, PlannerSchedule["seats"]>>(() =>
    Object.fromEntries(initialSchedules.map((row) => [row.date, row.seats])),
  );
  const [stored, setStored] = useState<Set<string>>(
    () => new Set(initialSchedules.map((row) => row.date)),
  );

  const [warnings, setWarnings] = useState<RotationWarning[]>([]);
  const [diagnostics, setDiagnostics] = useState<RotationDiagnostic[]>([]);

  // "Otra opción" state. The engine is deterministic on purpose, so a second
  // proposal has to be ASKED for by seed; `rejected` carries the fingerprints of
  // every month already shown for this month so the server can skip past them
  // instead of cycling back to one the admin just turned down.
  const [option, setOption] = useState(0); // 0 = nothing proposed yet
  const [nextSeed, setNextSeed] = useState(1);
  const [rejected, setRejected] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  // A refresh, a nav link and a month change all ask before dropping unsaved pairs (Fable review
  // 2026-12-23): changing month used to replace the board and clear `dirty` with no prompt.
  useUnsavedGuard(dirty);

  const [loadingMonth, setLoadingMonth] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyDate, setBusyDate] = useState<string | null>(null);
  // How the publish of the open dialog ended.
  const [publishResult, setPublishResult] = useState<PublishOutcome | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  // The picker is MOUNTED ALWAYS and `pickerOpen` drives it, so the seat it is
  // drawing has to OUTLIVE the close — same shape as the admin panels' dialogs
  // (R5): `picking` is payload state that is never cleared on dismiss, so the
  // sheet still names its seat and Sunday all the way through the exit.
  const [picking, setPicking] = useState<{ date: string; seat: KidsSeat } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [ask, setAsk] = useState<KidsAsk | null>(null);
  const [askOpen, setAskOpen] = useState(false);

  const { toast } = useToast();
  // `loadMonth` is memoised on it, so the stable identity `useToast` guarantees
  // matters: a new function every render would rebuild the callback each time.
  const showToast = useCallback(
    ({ kind, text }: { kind: "ok" | "error"; text: string }) => toast({ message: text, tone: kind }),
    [toast],
  );

  const sundays = useMemo(() => sundaysOfMonth(month), [month]);

  const view: PlannerView = useMemo(() => {
    const unavailable: Record<string, string[]> = {};
    for (const member of members) unavailable[member._id] = member.unavailableDates ?? [];

    const memberNames: Record<string, string> = {};
    for (const member of members) memberNames[member._id] = displayName(member);

    // A pair that is not exactly two people cannot be seated by the engine and has
    // no meaningful availability — it is dropped from the POOL here, exactly as the
    // old dropdown dropped it, while `pairName` below still resolves its name so a
    // seat already holding it never renders blank.
    const viewPairs: (RotationPair & { active: boolean })[] = pairs
      .filter((pair) => pair.memberIds.length === 2)
      .map((pair) => ({
        id: pair.id,
        name: pair.name,
        room: pair.room,
        memberIds: [pair.memberIds[0], pair.memberIds[1]],
        active: pair.active,
      }));

    const assignments: KidsAssignment[] = sundays.map((date) => ({
      date,
      seats: schedules[date]?.seats ?? {},
    }));

    // The generator's worship warnings ARE the overlap facts, one row per member,
    // so they fold straight back into the view's input rather than being rendered
    // as a second list underneath the board. Before "Generar mes" there are none,
    // and the board simply shows no amber marks — which is honest: nothing has
    // been checked yet.
    const worshipAssignments: Record<string, string[]> = {};
    for (const warning of warnings) {
      (worshipAssignments[warning.date] ??= []).push(warning.memberId);
    }

    return buildPlannerView({
      sundays,
      pairs: viewPairs,
      assignments,
      unavailable,
      memberNames,
      // PUBLISHED ONLY, and the `published` half of this filter is NOT redundant
      // with the server read that already gates it (ADR-0022).
      //
      // `initialHistory` arrives gated from the page's `history` projection, but
      // it survives only until the first month navigation: `loadMonth` refills
      // this state from `GET /api/kids/schedules`, which is the EDITOR's endpoint
      // and returns drafts on purpose. So from the first click of › onward — the
      // very first thing an admin does, since the point is to plan an upcoming
      // month — the clock would silently start counting drafts again while
      // `/api/kids/generate` kept ignoring them. The board would label a pair
      // «hace 4 semanas» and the generator would seat it as «nunca», and neither
      // screen can show the disagreement because each is right about its own data.
      //
      // Filtering HERE rather than in `loadMonth` puts it at the single choke
      // point every path feeds through, server-rendered and refetched alike.
      history: history
        .filter((row) => row.published && row.date < `${month}-01`)
        .map((row) => ({ date: row.date, seats: row.seats }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      worshipAssignments,
    });
  }, [members, pairs, sundays, schedules, history, month, warnings]);

  const seatIndex = useMemo(() => {
    const index = new Map<string, (typeof view.seats)[number]>();
    for (const seatView of view.seats) index.set(`${seatView.date}::${seatView.seat}`, seatView);
    return index;
  }, [view]);

  const seatOf = useCallback(
    (date: string, seat: KidsSeat) => seatIndex.get(`${date}::${seat}`)!,
    [seatIndex],
  );

  const pairName = useCallback(
    (id: string) => pairs.find((pair) => pair.id === id)?.name ?? "Pareja",
    [pairs],
  );

  const noteFor = useCallback(
    (date: string, seat: KidsSeat): string | null => {
      const seatView = seatOf(date, seat);
      if (seatView?.unfillableReason) return seatView.unfillableReason;
      // The engine's own `reason` interpolates the raw ISO date, which the column
      // header already renders in Spanish — so the seat says only what it must.
      const diagnostic = diagnostics.find((d) => d.date === date && d.seat === seat);
      return diagnostic ? "El generador no pudo llenar este lugar." : null;
    },
    [diagnostics, seatOf],
  );

  const sundayStates: KidsSundayState[] = useMemo(
    () =>
      sundays.map((date) => ({
        date,
        label: formatSunday(date),
        published: schedules[date]?.published ?? false,
        filled: Object.keys(schedules[date]?.seats ?? {}).length,
        publishing: busyDate === date,
      })),
    [sundays, schedules, busyDate],
  );

  const loadMonth = useCallback(
    async (next: string) => {
      // A month change dismisses the picker: the Sunday it is showing may not
      // exist in the month about to arrive, and `open` would otherwise go false
      // with `pickerOpen` still true — the next seat tap would find it already
      // "open" and skip the enter.
      setPickerOpen(false);
      setLoadingMonth(true);
      try {
        // The three preceding months ride along on the SAME endpoint the month
        // itself uses — no new API surface, and the wait clocks are real from the
        // first paint rather than after a second round trip.
        const [schedRes, pairsRes, membersRes, ...historyRes] = await Promise.all([
          fetch(`/api/kids/schedules?month=${next}`),
          fetch("/api/kids/pairs"),
          fetch("/api/kids/members"),
          ...historyMonthsFor(next).map((m) => fetch(`/api/kids/schedules?month=${m}`)),
        ]);
        for (const res of [schedRes, pairsRes, membersRes]) await requireOk(res);
        const rows = (await schedRes.json()) as PlannerSchedule[];
        setPairs((await pairsRes.json()) as PlannerPair[]);
        setMembers((await membersRes.json()) as PlannerMember[]);

        const past: PlannerSchedule[] = [];
        for (const res of historyRes) {
          if (!res.ok) continue;
          past.push(...((await res.json()) as PlannerSchedule[]));
        }
        setHistory(past);

        setSchedules(asMap(rows));
        setLoadedSeats(Object.fromEntries(rows.map((row) => [row.date, row.seats])));
        setStored(new Set(rows.map((row) => row.date)));
        setWarnings([]);
        setDiagnostics([]);
        setDirty(false);
        setMonth(next);

        // Options belong to the month that produced them: carrying a rejected
        // fingerprint across would make the new month's first alternative skip a
        // plan nobody has seen.
        setOption(0);
        setNextSeed(1);
        setRejected([]);

        // A failed history read is NOT a failed month: the board is correct, only
        // the clocks are blind, and they would read "nunca" — a confident wrong
        // answer. So it is said out loud rather than swallowed.
        if (historyRes.some((res) => !res.ok)) {
          showToast({
            kind: "error",
            text: "El mes se cargó, pero no su historial: las esperas pueden leerse como «nunca».",
          });
        }
      } catch (err) {
        // The month stays where it was: moving the label while the data below it
        // belongs to another month is the one failure mode worth avoiding here.
        showToast({ kind: "error", text: `No se pudo cargar el mes. ${kidsErrorText(err)}` });
      } finally {
        setLoadingMonth(false);
      }
    },
    [showToast],
  );

  /**
   * `mode: "fresh"` is «Generar mes» — always seed 0, the strictly fairest
   * arrangement, and it forgets what came before. `mode: "alternative"` is «Otra
   * opción»: it asks the server to search past every plan already shown for this
   * month, so clicking twice cannot land on the same board.
   */
  async function generate(mode: "fresh" | "alternative" = "fresh") {
    setGenerating(true);
    try {
      const res = await fetch("/api/kids/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "fresh"
            ? { month, seed: 0, exclude: [] }
            : { month, seed: nextSeed, exclude: rejected },
        ),
      });
      await requireOk(res);
      const result = (await res.json()) as RotationResult & {
        seed: number;
        fingerprint: string | null;
        exhausted: boolean;
      };

      // Nothing new to show. Leave the board exactly as it is — redrawing it with
      // a month already rejected is indistinguishable from the button not working.
      if (result.exhausted) {
        // Adopt the resume point so a second ask searches PAST the exhausted
        // window rather than re-testing it — otherwise one exhausted answer
        // kills the button for the rest of the session.
        if (Number.isFinite(result.seed)) setNextSeed(result.seed);
        showToast({
          kind: "error",
          text: "No hay más opciones distintas por ahora. Mueve una pareja a mano, cambia disponibilidades o inténtalo otra vez.",
        });
        return;
      }

      setSchedules((prev) => {
        const next = { ...prev };
        for (const assignment of result.proposal) {
          next[assignment.date] = {
            date: assignment.date,
            seats: assignment.seats,
            // The proposal never publishes: an already-published Sunday keeps its
            // flag, and nothing reaches Sanity until Guardar or Publicar.
            published: prev[assignment.date]?.published ?? false,
          };
        }
        return next;
      });
      setWarnings(result.warnings);
      setDiagnostics(result.diagnostics);
      setDirty(true);

      // Functional form, matching `setRejected` below: the two must agree about
      // how many options have been shown, or two different boards both read
      // «Opción 2».
      setOption((prev) => (mode === "fresh" ? 1 : prev + 1));
      // The server may have skipped several seeds to find something new; resume
      // from the one it landed on so the next ask does not retrace them. A
      // response without a usable seed must not poison the cursor with NaN —
      // that serialises as `null`, reads back as seed 0, and would redraw the
      // fairest month while announcing a new option.
      if (Number.isFinite(result.seed)) setNextSeed(result.seed + 1);
      setRejected((prev) => {
        const base = mode === "fresh" ? [] : prev;
        return result.fingerprint ? [...base, result.fingerprint] : base;
      });

      showToast({
        kind: "ok",
        text:
          mode === "fresh"
            ? "Propuesta lista. Revísala y guarda los borradores."
            : "Otra opción lista. Si no te convence, pide una más.",
      });
    } catch (err) {
      showToast({ kind: "error", text: `No se pudo generar el mes. ${kidsErrorText(err)}` });
    } finally {
      setGenerating(false);
    }
  }

  /** Set or clear ONE seat. The picker's only write, on both layouts. */
  function chooseSeat(date: string, seat: KidsSeat, pairId: string | null) {
    setSchedules((prev) => {
      const row = prev[date] ?? { date, seats: {}, published: false };
      const seats = { ...row.seats };
      if (pairId) seats[seat] = pairId;
      else delete seats[seat];
      return { ...prev, [date]: { ...row, seats } };
    });
    // The diagnostic for this seat described the generated proposal, not the
    // admin's override — leaving it up would accuse a filled seat of being empty.
    setDiagnostics((prev) => prev.filter((d) => !(d.date === date && d.seat === seat)));
    setDirty(true);
  }

  /**
   * A drag that landed. Refused rather than silently corrected when the target
   * blocks the pair — the server refuses it too, and bouncing off a 400 is how
   * the old surface taught its rules.
   *
   * Dropping onto an OCCUPIED cell replaces the occupant, which is safe here in a
   * way it would not be on the worship grid: a Kids pair's home is the bench, so
   * a displaced pair is not lost, it is simply back in the pool it came from.
   */
  function movePair(source: DragSource, to: { date: string; seat: KidsSeat }) {
    if (source.from && source.from.date === to.date && source.from.seat === to.seat) return;

    const verdict = canPlace(seatOf(to.date, to.seat), source.pairId, source.from);
    if (!verdict.ok) {
      showToast({
        kind: "error",
        text: `${pairName(source.pairId)} no puede tomar ${KIDS_SEAT_LABELS[to.seat]}: ${verdict.reason.toLowerCase()}.`,
      });
      return;
    }

    const from = source.from;
    setSchedules((prev) => {
      const next = { ...prev };
      const edit = (date: string, mutate: (seats: Partial<Record<KidsSeat, string>>) => void) => {
        const row = next[date] ?? { date, seats: {}, published: false };
        const seats = { ...row.seats };
        mutate(seats);
        next[date] = { ...row, seats };
      };
      if (from) edit(from.date, (seats) => delete seats[from.seat]);
      edit(to.date, (seats) => {
        seats[to.seat] = source.pairId;
      });
      return next;
    });
    setDiagnostics((prev) =>
      prev.filter(
        (d) =>
          !(d.date === to.date && d.seat === to.seat) &&
          !(from !== null && d.date === from.date && d.seat === from.seat),
      ),
    );
    setDirty(true);
  }

  /** The Sundays a save would write: they differ from what was read, and there is something to say. */
  const changedSundays = sundays.filter((date) => {
    const seats = schedules[date]?.seats ?? {};
    // Nothing to say about this Sunday and no document to correct: skip it
    // rather than mint an empty `kidsSchedule`.
    if (Object.keys(seats).length === 0 && !stored.has(date)) return false;
    // Untouched since it was read: writing it again could only undo someone else's change.
    return !sameSeats(seats, loadedSeats[date] ?? {});
  });
  const touchesPublished = changedSundays.some((date) => schedules[date]?.published);
  const membersOf = (pairId: string) => pairs.find((pair) => pair.id === pairId)?.memberIds ?? [];

  /** «Guardar»: a changed Sunday that is already published tells its people, so that asks first. */
  function requestSave() {
    const today = cdmxToday();
    const lines = changedSundays.flatMap((date) => {
      if (!schedules[date]?.published) return [];
      const notice = kidsSaveNotice({
        date,
        before: loadedSeats[date] ?? {},
        after: schedules[date]?.seats ?? {},
        membersOf,
        nameOf: (id) => {
          const member = members.find((m) => m._id === id);
          return member ? displayName(member) : "alguien";
        },
        today,
      });
      return notice ? [`${formatSunday(date)}: ${notice}.`] : [];
    });
    if (lines.length === 0) { void saveDrafts(); return; }
    setPublishError(null);
    setPublishResult(null);
    setAsk({ kind: "save", lines });
    setAskOpen(true);
  }

  /** «Publicar» / «Despublicar»: both ask first, and say who hears it. */
  function requestPublish(date: string, next: boolean) {
    const who = { date, seats: schedules[date]?.seats ?? {}, membersOf, today: cdmxToday() };
    setPublishError(null);
    setPublishResult(null);
    setAsk(
      next
        ? { kind: "publish", date, notice: kidsPublishNotice(who), told: kidsPublishTold(who) }
        : { kind: "unpublish", date },
    );
    setAskOpen(true);
  }

  async function confirmAsk() {
    if (!ask) return;
    if (ask.kind === "publish") {
      // The dialog stays: the press advances in its button and ends in the result, or in the
      // reason it did not go.
      setPublishError(null);
      const error = await setPublished(ask.date, true);
      if (error) setPublishError(error);
      else setPublishResult({ title: "Domingo publicado", what: dayTitle(ask.date), told: ask.told });
      return;
    }
    setAskOpen(false);
    if (ask.kind === "save") void saveDrafts();
    else {
      const error = await setPublished(ask.date, false);
      showToast(error ? { kind: "error", text: error } : { kind: "ok", text: "Domingo vuelto a borrador." });
    }
  }

  async function saveDrafts() {
    setSaving(true);
    const failed: string[] = [];
    let why = "";
    const changed: string[] = [];
    const saved: string[] = [];
    const savedSeats: Record<string, PlannerSchedule["seats"]> = {};
    try {
      for (const date of changedSundays) {
        const seats = schedules[date]?.seats ?? {};
        try {
          const res = await fetch("/api/kids/schedules", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ date, seats, seen: loadedSeats[date] ?? {} }),
          });
          if (res.status === 409) changed.push(date);
          else if (!res.ok) {
            failed.push(date);
            why ||= await refusalWords(res);
          }
          else { saved.push(date); savedSeats[date] = seats; }
        } catch (err) {
          failed.push(date);
          why ||= kidsErrorText(err);
        }
      }
      if (saved.length > 0) {
        setStored((prev) => new Set([...prev, ...saved]));
        setLoadedSeats((prev) => ({ ...prev, ...savedSeats }));
      }
      if (changed.length > 0) {
        showToast({
          kind: "error",
          text: `Alguien más cambió ${changed.map(formatSunday).join(", ")} mientras editabas. No lo guardé para no borrar su cambio: vuelve a abrir el mes y revisa.`,
        });
      } else if (failed.length > 0) {
        showToast({
          kind: "error",
          text: `No se guardó ${failed.map(formatSunday).join(", ")}. ${why} Tus cambios siguen en la pantalla.`,
        });
      } else {
        setDirty(false);
        showToast({ kind: "ok", text: `${touchesPublished ? "Cambios guardados" : "Borradores guardados"} (${saved.length} domingo(s)).` });
      }
    } finally {
      setSaving(false);
    }
  }

  /** Null once the server has it, else what to tell the person. */
  async function setPublished(date: string, next: boolean): Promise<string | null> {
    setBusyDate(date);
    // The dialog is held while it waits, so the wait has an end.
    const abort = mutationSignal();
    try {
      const seats = schedules[date]?.seats ?? {};
      const res = await fetch("/api/kids/schedules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, seats, published: next, seen: loadedSeats[date] ?? {} }),
        signal: abort.signal,
      });
      // The platform's own time limit: the write may have landed under it.
      if (res.status === 504) throw new Error("no answer");
      await requireOk(res);
      setLoadedSeats((prev) => ({ ...prev, [date]: seats }));
      setSchedules((prev) => ({
        ...prev,
        [date]: { date, seats, published: next },
      }));
      setStored((prev) => new Set([...prev, date]));
      return null;
    } catch (err) {
      // Only the server's own refusal says it did not happen; with no answer it may have.
      if (!(err instanceof KidsRequestError)) {
        return next ? PUBLISH_LOST : "No se pudo confirmar si volvió a borrador. Recarga y revisa.";
      }
      return `${next ? "No se publicó" : "No se despublicó"}. ${err.message}`;
    } finally {
      abort.done();
      setBusyDate(null);
    }
  }

  const busy = loadingMonth || generating || saving || busyDate !== null;

  const boardProps = {
    sundays: sundayStates,
    seatOf,
    pairName,
    monthLoad: view.monthLoad,
    noteFor,
    busy,
    onOpenSeat: (date: string, seat: KidsSeat) => {
      setPicking({ date, seat });
      setPickerOpen(true);
    },
    onTogglePublish: requestPublish,
  };

  // `seatIndex`, not `seatOf`: a month navigation can leave `picking` pointing at
  // a Sunday the new month does not have, and `seatOf`'s `!` would hand the sheet
  // an undefined seat rather than an empty one.
  const pickingView = picking
    ? seatIndex.get(`${picking.date}::${picking.seat}`) ?? null
    : null;

  return (
    <div className="space-y-5">
      {/* Month picker + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <DateField
            kind="month"
            aria-label="Mes"
            value={month}
            disabled={busy}
            onChange={(e) => {
              if (e.target.value && confirmLeaveIfUnsaved()) void loadMonth(e.target.value);
            }}
            onStep={(delta) => { if (confirmLeaveIfUnsaved()) void loadMonth(shiftMonth(month, delta)); }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="lg"
            onClick={() => generate("fresh")}
            disabled={busy}
            busy={generating}
            busyLabel="Generando…"
          >
            Generar mes
          </Button>
          {option > 0 && (
            <Button variant="ghost" size="lg" onClick={() => generate("alternative")} disabled={busy}>
              Otra opción
            </Button>
          )}
          {option > 0 && (
            <span className="font-label text-[11px] uppercase tracking-widest text-ink-muted">
              Opción {option}
            </span>
          )}
          <Button
            variant="primary"
            size="lg"
            onClick={requestSave}
            disabled={busy || !dirty}
            busy={saving}
            busyLabel="Guardando…"
          >
            {touchesPublished ? "Guardar cambios" : "Guardar borradores"}
          </Button>
        </div>
      </div>

      <p className="font-body text-xs text-mono-500">
        «Generar mes» y «Otra opción» solo proponen: <strong>ambas reemplazan todo lo que ves en
        pantalla</strong>, incluidos los cambios que hayas hecho a mano, y nada llega a Sanity hasta
        que guardas o publicas. Publicar un domingo también guarda sus parejas y les avisa. «Generar mes» siempre
        da el reparto más justo; «Otra opción» acomoda distinto a las parejas que llevan un descanso
        parecido, y solo repite a la que sirvió el domingo pasado cuando no queda nadie más
        disponible en esa sala.
      </p>

      {dirty && !saving && (
        <p className="font-label text-[11px] uppercase tracking-widest text-warning-strong">
          Cambios sin guardar
        </p>
      )}

      {loadingMonth ? (
        <SkeletonGroup label="Cargando el mes" className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} rounded="lg" className="h-32 w-full" />
          ))}
        </SkeletonGroup>
      ) : sundays.length === 0 ? (
        <p className="py-10 text-center font-body text-sm text-mono-500">
          Este mes no tiene domingos que planear.
        </p>
      ) : (
        // Keyed on the month so a navigation REPLACES the body rather than
        // mutating it in place — the entry animation is what tells the admin the
        // board underneath them is a different month.
        <div key={month} className="animate-rise space-y-5">
          <KidsRotationBoard
            {...boardProps}
            bench={view.bench}
            onMove={movePair}
          />
          <KidsSundayCards {...boardProps} />
        </div>
      )}

      <SeatPicker
        open={pickerOpen && pickingView !== null}
        seatView={pickingView ?? EMPTY_SEAT_VIEW}
        seatLabel={KIDS_SEAT_LABELS[picking?.seat ?? "ensenanza"]}
        dateLabel={picking ? formatSunday(picking.date) : "—"}
        monthLoad={view.monthLoad}
        assignedName={
          pickingView?.assignedPairId ? pairName(pickingView.assignedPairId) : null
        }
        onChoose={(pairId) => {
          if (picking) chooseSeat(picking.date, picking.seat, pairId);
          setPickerOpen(false);
        }}
        onClose={() => setPickerOpen(false)}
      />

      <CueDialog
        open={askOpen && ask !== null}
        title={publishResult ? "Publicado" : ask?.kind === "publish" ? "Publicar domingo" : ask?.kind === "unpublish" ? "Despublicar domingo" : "Guardar cambios"}
        label={ask?.kind === "publish" ? "Publicar domingo" : ask?.kind === "unpublish" ? "Despublicar domingo" : "Guardar cambios"}
        size="sm"
        // A publish in flight keeps the dialog, which is where it says how it ended.
        onDismiss={() => { if (busyDate === null) setAskOpen(false); }}
      >
        {publishResult ? (
          <div className="p-6"><PublishResult {...publishResult} onClose={() => setAskOpen(false)} /></div>
        ) : (
        <div className="space-y-3 p-6">
          {ask?.kind === "publish" && (
            <>
              <p className="font-body text-sm text-ink">{formatSunday(ask.date)}: el equipo de Kids ya lo verá.</p>
              <p className="font-body text-sm text-ink-muted">{ask.notice}</p>
            </>
          )}
          {ask?.kind === "unpublish" && (
            <>
              <p className="font-body text-sm text-ink">{formatSunday(ask.date)}: el equipo de Kids dejará de verlo.</p>
              <p className="font-body text-sm text-ink-muted">
                Despublicar no avisa a nadie. Si lo vuelves a publicar, se les avisa otra vez a todos los asignados.
              </p>
            </>
          )}
          {ask?.kind === "save" && (
            <>
              <p className="font-body text-sm text-ink">Hay domingos ya publicados con cambios. Al guardar se les avisa a estas personas, si tienen prendidos los avisos de Kids:</p>
              <ul className="space-y-1">
                {ask.lines.map((line) => <li key={line} className="font-body text-sm text-ink-muted">{line}</li>)}
              </ul>
            </>
          )}
          {publishError && <CueDialogStatus tone="error">{publishError}</CueDialogStatus>}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={confirmAsk} disabled={busy} busy={busyDate !== null} busyLabel="Publicando…">
              {ask?.kind === "publish" ? "Publicar" : ask?.kind === "unpublish" ? "Sí, despublicar" : "Guardar y avisar"}
            </Button>
            <Button variant="secondary" onClick={() => setAskOpen(false)} disabled={busyDate !== null}>Cancelar</Button>
          </div>
        </div>
        )}
      </CueDialog>
    </div>
  );
}
