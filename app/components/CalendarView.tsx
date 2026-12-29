"use client";
// app/components/CalendarView.tsx
// The /schedule host (spec §12.3, R2 Task 4). Composition only:
//
//   ScheduleHeader (the month as the page title, arrows, the count line, jump-to-month)
//   DayStrip       (the week, swipeable — pages weeks client-side)
//   Agenda | Mes   (SegmentedControl, agenda by default)
//   AgendaView  ·or·  the month grid + legend
//   CueDialog      (the day sheet: the service's body, `DayCard hero`)
//
// From `lg` the page is a list and a detail (2026-12-26, «Cada app en su lugar»): the agenda on the left
// and the chosen service beside it, in Inicio's own card, so opening one never covers the list. Until one
// is chosen it is the next service. ↑/↓ walk the rows, Enter opens (and moves the focus to the service),
// Esc goes back to the row. «Mes» there is ONE month with the services written in each day
// (`CalendarMonth`), and a service opened from it is the dialog, since the month takes the whole width.
// The column is CSS, so nothing jumps when `useMediaQuery` answers; only the wide window mounts the card,
// or a phone would report services nobody opened (`recordServiceView`), and a browsed month reports none
// until a row is chosen (`paneSeen`).
//
// The «Lista» mode and its `getWeekends` weekend-grouping are GONE: the agenda
// answers the same question (which days carry a service, who leads, how many songs)
// in one line per service instead of a stack of full cards, and the sheet still
// carries the full `DayCard` for whichever day is tapped.
//
// The day sheet draws the SAME service Inicio opens on (ADR-0088): the long date is
// the sheet's title, «11:00 · En 2 días» its one line, then `DayCard hero` — cover rows
// for the setlist, the folding team as faces, «Ensayar el setlist». A day with ONE
// service draws that body ALONE (`identity` off: the sheet already names the date, so
// no second frame and no second head). A day with two or more draws each as a whole
// FRAMED card with its head, one under the other, because the clock in the head is
// what tells two same-day sets apart: cards inside a sheet, deliberately, on the rare
// day that has them. Keys stay ink here, not rose: inside a day the date is the
// protagonist, not the song (ADR-0071).
//
// The mode crossfade is the RECORDED FALLBACK, not the plan's stacked panels: a
// plain, enter-only fade. `Presence` is KEYED ON THE MODE, so switching unmounts
// one panel and mounts the other (no exit — the whole AnimatePresence goes with it).
// `appear` is `switched` — false until the reader actually flips the
// SegmentedControl — so first paint renders at rest: `Presence appear` above the
// fold is the one thing M0b forbids (ADR-0031), the crossfade exists for switches
// only. The stacked variant needs both panels absolutely positioned inside a host
// of known height, and neither panel here has one: the agenda is as tall as the
// fetch window has services and the grid is three months (one column on a phone),
// so any `min-h` big enough to hold the taller one would leave the shorter one
// sitting in a screenful of blank space. One fade, no height jump, nothing
// overlapping.
//
// The ministry filter (2026-10-29): a member of Alabanza AND Oasis Kids gets «Todos ·
// Alabanza · Oasis Kids» beside the mode control (and «Jóvenes» too for a member of
// Jóvenes once its rollout reaches them, PR D), and the whole page — the count line,
// the strip, the agenda, the grid, the legend — reads the FILTERED days, so no surface
// can count a Sunday the reader chose to hide. Filtering is client-side over what the
// server already sent (both ministries' days, only to someone in both), so a switch is
// instant; the choice is written to a cookie the server reads on the next visit
// (`calendarMinistry.ts`). Nobody in one ministry sees the control.
//
// `DayStrip` is keyed on `anchorMonth` because it seeds its own week state from the
// props once: a month change is a route push that re-renders this component with new
// props but does NOT remount it, and without the key the strip would keep showing
// the week it was on.
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { DayCard } from "./DayCard";
import { Setlist } from "../utils/interface";
import { MONTH_NAMES_ES, monthRangeLabel, scheduleHref, WINDOW_MONTHS, windowMonths } from "../utils/scheduleMonths";
import { agendaRows, calendarCountLine, calendarCounts, chosenRow, dayCellLabel, dayTitle, DOW_SHORT, monthStripDays, myNameFromSession, serviceClock, TONE_RAIL, type StripDay } from "../utils/agenda";
import { daysUntil } from "../utils/daysUntil";
import { useServiceCountdown } from "./service/ServiceCountdown";
import { paintsDayCard } from "../utils/paintsDayCard";
import { SHEET_TITLE } from "../utils/homeHero";
import AgendaView from "./AgendaView";
import CalendarMonth from "./CalendarMonth";
import DayDots, { DOT_SHAPE, MINE_MARK, DAY_CELL_BASE, DAY_CELL_EMPTY, DAY_CELL_LIT, DAY_CELL_LIT_PAST, DAY_CELL_SELECTED, DAY_CELL_TODAY, DAY_CELL_TODAY_ON_FILL } from "./DayDots";
import DayStrip from "./DayStrip";
import ScheduleHeader from "./ScheduleHeader";
import CueDialog from "./ui/CueDialog";
import Presence from "./ui/Presence";
import SegmentedControl from "./ui/SegmentedControl";
import { useMediaQuery } from "./ui/useMediaQuery";
import KidsDayCard from "./KidsDayCard";
import JovenesDayCard from "./JovenesDayCard";
import { CALENDAR_VIEW_COOKIE, CALENDAR_VIEW_MAX_AGE, calendarViewOptions, filterActiveDays, type CalendarView as MinistryView, type ExtraCalendarMinistry } from "../utils/calendarMinistry";
import type { KidsSeat } from "../utils/kidsTypes";
import QuietState from "@/app/components/ui/QuietState";
import { CalendarIcon } from "@/app/components/ui/icons";

/** One seat of an Oasis Kids Sunday: the pair standing in it, and whether the viewer is in that pair. */
export type KidsDaySeat = { seat: KidsSeat; label: string; pair: string | null; mine: boolean };

export type ActiveDay = {
  day: string; // "Sábado" | "Domingo" | any special service name
  date: string;
  time?: string | null;
  setlist?: Setlist | null;
  /** The service's «Mensaje del pastor», shown above the team note. */
  pastorMessage?: string | null;
  leads?: string[];
  instruments?: Array<{ label: string; person: string }>;
  fohTeam?: Array<{ label: string; person: string }>;
  bgvs?: Array<{ member_name: string; alias?: string }>;
  chorus?: Array<{ member_name: string; alias?: string }>;
  roleId?: string;
  /** The service document's `_id` (weekend role or special) — the DayCard's «Mensajes». */
  serviceId?: string;
  /** Present only on an Oasis Kids Sunday (`kidsActiveDay`), which carries no worship seats. */
  kids?: { seats: KidsDaySeat[] };
  /** Present only on a Jóvenes meeting (`jovenesActiveDay`), which carries no worship seats. */
  jovenes?: JovenesDayEntry;
};

/** A person on a Jóvenes meeting, «mine» decided by member id on the server. */
export type JovenesDayPerson = { key: string; label: string; name: string | null; photo: string | null; mine: boolean };
/**
 * One step of a meeting's program. A free line is a person with a note, as it always was. A FIXED
 * PART (ADR-0089: Alabanza, Oración, the two dinámicas, Plática) also says which one it is, its
 * one or two people, and what its responsable filled; its own `name`/`photo` are its first
 * person's, so anything that reads the old shape still works.
 */
export type JovenesDayStep = JovenesDayPerson & {
  note: string | null;
  part?: "alabanza" | "oracion" | "dinamica1" | "dinamica2" | "platica";
  people?: Array<{ name: string | null; photo: string | null; mine: boolean }>;
  /** The music it asks for, in words («Track», «Pide alabanza»), or null. */
  music?: string | null;
  /** «Jóvenes que apoyan», one line of names. */
  helpers?: string | null;
  /** Alabanza only: that Saturday's published worship setlist; `null` = read and there is none
   *  yet («Setlist por definir»); absent = the page did not read it (nothing is said). */
  songs?: Array<{ title: string; key: string | null }> | null;
  /** A part of the reader's that still lacks its description or its music choice. */
  pending?: boolean;
};
/** A published Jóvenes meeting the reader may see (ADR-0081), as the Calendario shows it. */
export type JovenesDayEntry = {
  id: string;
  audience: string;
  arrival: string | null;
  /** Where it happens («Oasis Tlalpan»), or null. */
  place: string | null;
  seats: JovenesDayPerson[];
  program: JovenesDayStep[];
  notes: string | null;
  /** `false`: the meeting's page no longer opens this date, so a part of the reader's gets no link to it. */
  partLinks?: false;
};

interface Props {
  activeDays: Record<string, ActiveDay[]>;
  viewMonth?: string | null; // "YYYY-MM" in browse mode; undefined/null = default rolling view
  /** The day whose sheet is open on arrival (`?d=`); a day with nothing on it opens none. */
  openDay?: string | null;
  /** The service of that day the link named (`&s=`, `servicePath`), by its document's id. */
  openService?: string | null;
  /** The days of the current month the rolling view leaves out: the big month draws them too. */
  earlierDays?: Record<string, ActiveDay[]>;
  /** "Today" as the SERVER computed it (CDMX) — the same boundary the fetch used. */
  todayStr: string;
  /** The day sheet's faces and default-open sections — the same three viewer
   *  props home and /me hand `DayCard` (see `TeamSections`). */
  photos?: Record<string, string>;
  viewerTypes?: string[] | null;
  viewerName?: string;
  viewerIsAdmin?: boolean;
  /** Set only for a member of more than one ministry with a calendar: the remembered
   *  view the server read from the cookie. Absent, no filter is shown and every day
   *  in `activeDays` is the reader's one ministry. */
  ministryView?: MinistryView;
  /** The ministries beside Alabanza the server sent days for, which the control offers. */
  ministryExtras?: readonly ExtraCalendarMinistry[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Monday-first rotation of the strip's own weekday labels — one vocabulary. */
const DAY_HEADERS = [...DOW_SHORT.slice(1), DOW_SHORT[0]];

/** The legend's dots, in the order the week runs (ADR-0067: a dot, not a swatch; each in its own shape, as `DayDots` draws it),
 *  plus the green one for the days the reader serves. */
const LEGEND: ReadonlyArray<readonly [string, string]> = [
  [`h-1.5 w-1.5 ${DOT_SHAPE.sat} ${TONE_RAIL.sat}`, "Sábado"],
  [`h-1.5 w-1.5 ${DOT_SHAPE.sun} ${TONE_RAIL.sun}`, "Domingo"],
  [`h-1.5 w-1.5 ${DOT_SHAPE.special} ${TONE_RAIL.special}`, "Especial"],
  [`h-1.5 w-1.5 ${DOT_SHAPE.kids} ${TONE_RAIL.kids}`, "Oasis Kids"],
  [`h-1.5 w-1.5 ${DOT_SHAPE.jovenes} ${TONE_RAIL.jovenes}`, "Jóvenes"],
  [`${MINE_MARK} bg-positive-fg`, "Te toca"],
];

/** The width where the list and the service fit side by side (Tailwind's `lg`, spelled for `matchMedia`). */
const WIDE = "(min-width: 1024px)";
/** The service stays in view while the list scrolls the page: under the bar, and never taller than the window. */
const PANE_STICKY =
  "lg:sticky lg:top-[calc(5rem+env(safe-area-inset-top)+var(--impersonation-offset))] lg:max-h-[calc(100dvh-6rem-env(safe-area-inset-top)-var(--impersonation-offset)-var(--audio-player-h,0px))] lg:overflow-y-auto";
const noSubscribe = () => () => {};
/** What is open: a day, and one of its services when it was chosen by name. */
type Chosen = { date: string; key: string | null };

// ─── Root component ───────────────────────────────────────────────────────────

export default function CalendarView({ activeDays: allDays, viewMonth, openDay = null, openService = null, earlierDays, todayStr, photos, viewerTypes, viewerName, viewerIsAdmin, ministryView, ministryExtras = ["kids"] }: Props) {
  const [mode, setMode] = useState<"agenda" | "month">("agenda");
  // A link to one day (`?d=`) opens on «Todos»: the remembered view may hide the very service it points to.
  // The memory itself stays (`pickView` is the only writer).
  const params = useSearchParams();
  // Back to a calendar whose link was already let go (`forgetLink`): Next may mount the page it kept, whose
  // `openDay` is still that day's. The address is what says it.
  const linkDay = params && !params.has("d") ? null : openDay;
  const [view, setView] = useState<MinistryView>(linkDay ? "all" : ministryView ?? "all");
  const pickView = useCallback((v: MinistryView) => {
    setView(v);
    // Remembered on this device for the next visit. A blocked cookie only costs the
    // memory, never the switch itself.
    try {
      const secure = window.location.protocol === "https:" ? "; secure" : "";
      document.cookie = `${CALENDAR_VIEW_COOKIE}=${v}; path=/; max-age=${CALENDAR_VIEW_MAX_AGE}; samesite=lax${secure}`;
    } catch { /* ignore */ }
  }, []);
  // Without the prop there is nothing to filter: the server sent one ministry.
  const activeDays = useMemo(
    () => (ministryView ? filterActiveDays(allDays, view) : allDays),
    [allDays, ministryView, view],
  );
  // `false` until the reader actually flips the SegmentedControl: first paint
  // renders at rest (M0b — never `appear` above the fold, ADR-0031), the
  // crossfade exists for switches only (ImpersonationBanner's `activeAtLoad`
  // precedent, `ImpersonationBanner.tsx`).
  const [switched, setSwitched] = useState(false);
  const wide = useMediaQuery(WIDE);
  // `false` only while the server's markup hydrates: a dialog opened there for a link (`?d=`) would flash
  // over the desktop's two columns before the media query answers.
  const settled = useSyncExternalStore(noSubscribe, () => true, () => false);
  const linked = (): Chosen | null => {
    if (!openDay) return null;
    const named = openService ? agendaRows({ [openDay]: allDays[openDay] ?? [] }).find((r) => (r.entry.serviceId || r.entry.roleId) === openService) : null;
    return { date: openDay, key: named?.key ?? null };
  };
  const [arrival] = useState(() => (linkDay ? linked() : null));
  // The dialog's day, and the service beside the list. Two states: the pane keeps its service while the
  // big month opens another in the dialog.
  const [sheet, setSheet] = useState<Chosen | null>(arrival);
  const [chosen, setChosen] = useState<Chosen | null>(arrival);
  // A link pressed with the calendar already open (the bar's next service) re-renders this component without
  // remounting it: a new `?d=` opens its day as an arrival does. `forgetLink` takes it off the address once
  // another service is chosen, so the same link pressed again is a new one.
  const link = params?.get("d") ? `${params.get("d")}|${params.get("s") ?? ""}` : null;
  const [seenLink, setSeenLink] = useState(link);
  if (link !== seenLink && (!link || link.startsWith(`${openDay}|`))) {
    setSeenLink(link);
    if (link) {
      const target = linked();
      setSheet(target);
      setChosen(target);
      setView("all");
      setMode("agenda");
    }
  }
  const forgetLink = useCallback(() => {
    if (!new URLSearchParams(window.location.search).has("d")) return;
    // `null`, not the entry's own state: that is what lets Next's router learn the address changed.
    window.history.replaceState(null, "", viewMonth ? scheduleHref(viewMonth) : "/schedule");
  }, [viewMonth]);
  const selected = sheet?.date ?? null;
  const panelRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  // Derived once here (F1) so `DayStrip`'s dot and `AgendaView`'s own pill (which
  // reads `useSession` directly, same as `DayCard`) can never disagree on who "you" is.
  // `viewerName` covers first paint, before the client session arrives — the count
  // line is server-rendered, and «te toca en 3» must not appear a beat late.
  const { data: session } = useSession();
  const myName = myNameFromSession(session?.user) || viewerName || "";

  const dismiss = useCallback(() => { forgetLink(); setSheet(null); }, [forgetLink]);

  const anchorMonth = viewMonth ?? todayStr.slice(0, 7);
  // Memoised: the count walks every service, and the view re-renders on each swipe,
  // pick and mode switch without any of its inputs changing.
  const counts = useMemo(
    () => calendarCountLine(calendarCounts(activeDays, todayStr, myName, viewMonth ?? null), !!viewMonth),
    [activeDays, todayStr, myName, viewMonth],
  );

  const [todayYear, todayMonth] = todayStr.split("-").map(Number);
  const months = viewMonth
    ? windowMonths(viewMonth, WINDOW_MONTHS).map((ym) => ({
        year: Number(ym.slice(0, 4)),
        month: Number(ym.slice(5, 7)) - 1,
      }))
    : [0, 1, 2].map((offset) => {
        const d = new Date(todayYear, todayMonth - 1 + offset, 1);
        return { year: d.getFullYear(), month: d.getMonth() };
      });

  const isEmpty = Object.keys(activeDays).length === 0;
  // The Kids dot joins the legend only when a Kids Sunday is on screen.
  const hasKids = Object.values(activeDays).some((entries) => entries.some((e) => e.kids));
  const hasJovenes = Object.values(activeDays).some((entries) => entries.some((e) => e.jovenes));
  const emptyMessage = viewMonth
    ? `No hay servicios en ${monthRangeLabel(viewMonth, WINDOW_MONTHS)}.`
    : "No hay servicios próximos.";

  const split = mode === "agenda" && !isEmpty;
  const rows = useMemo(() => agendaRows(activeDays), [activeDays]);
  const paneRow = wide && split ? chosenRow(rows, chosen, todayStr) : null;
  // «Visto» means someone opened it: a service nobody chose counts only as the next one of today's window,
  // never the one a browsed month happens to start on.
  const paneSeen = !!paneRow && (paneRow.date === chosen?.date || (!viewMonth && paneRow.date >= todayStr));
  const paneClock = paneRow ? serviceClock(paneRow.entry) : undefined;
  const paneCountdown = useServiceCountdown(paneRow?.date ?? null, paneClock);

  /** Opens a service: beside the list where there is room, else in the sheet, which on a phone holds the whole day. */
  const open = (date: string, key: string | null, keyboard = false) => {
    forgetLink();
    setChosen({ date, key });
    // Beside the list no dialog is drawn, but the choice is kept for a window made narrow, where one is:
    // without it the day the page arrived on would come back.
    setSheet({ date, key: wide ? key : null });
    if (wide && split && keyboard) paneRef.current?.focus();
  };
  // Another service starts at its top. The section itself stays, and with it the focus Enter put there.
  const paneKey = paneRow?.key;
  useLayoutEffect(() => {
    if (paneRef.current) paneRef.current.scrollTop = 0;
  }, [paneKey]);
  const rowNode = (key: string) => Array.from(panelRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []).find((n) => n.dataset.row === key);
  // Esc on the service goes back to its row. A dialog or a menu it opened is portalled out of the pane and
  // answers its own Esc first.
  const onPaneKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as Node) || !paneRow) return;
    e.preventDefault();
    rowNode(paneRow.key)?.focus();
  };

  // The month's own days: the rolling view starts at today, a month starts at its first day.
  const monthDays = useMemo(() => {
    if (!earlierDays) return activeDays;
    const earlier = ministryView ? filterActiveDays(earlierDays, view) : earlierDays;
    const all = { ...activeDays };
    for (const [date, entries] of Object.entries(earlier)) all[date] = [...entries, ...(all[date] ?? [])];
    return all;
  }, [activeDays, earlierDays, ministryView, view]);
  const dialogDays = mode === "month" && wide ? monthDays : activeDays;
  const dayEntries = selected ? (dialogDays[selected] ?? []) : [];
  const selectedEntries = sheet?.key ? agendaRows({ [sheet.date]: dayEntries }).filter((r) => r.key === sheet.key).map((r) => r.entry) : dayEntries;
  // The sheet's one line under its title, for a day with ONE service: the clock and
  // the countdown (upcoming days only — `todayStr` is the fetch's boundary, and
  // `formatCountdown` only floors a past date). Two same-day sets keep their own head
  // (leaf, title, clock) on each card instead (`identity`), since they differ by the clock.
  const selectedClock = selectedEntries.length === 1 ? serviceClock(selectedEntries[0]) : undefined;
  const selectedCountdown = useServiceCountdown(selected, selectedClock);
  const selectedLine =
    selected && selectedEntries.length === 1
      ? [sheet?.key && selectedEntries[0].roleId ? selectedEntries[0].day : null, selectedClock, selected >= todayStr && daysUntil(selected) >= 0 ? selectedCountdown : null].filter(Boolean).join(" · ")
      : "";

  // A swipe on the strip brings the agenda along: the first row on or after the new
  // week's Monday scrolls into view. `block: "nearest"` so a row already on screen
  // does not move, and the call is optional — jsdom has no `scrollIntoView` and the
  // gesture must never depend on it (nor on the Mes mode, where no row is rendered).
  const handleWeekChange = useCallback((mondayIso: string) => {
    const rows = panelRef.current?.querySelectorAll<HTMLElement>("[data-date]");
    const target = Array.from(rows ?? []).find((row) => (row.dataset.date ?? "") >= mondayIso);
    target?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return (
    <>
      <ScheduleHeader anchorMonth={anchorMonth} viewMonth={viewMonth} counts={counts} />

      <div className={split ? "lg:grid lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start lg:gap-8 xl:grid-cols-[25rem_minmax(0,44rem)]" : ""}>
        <div className="min-w-0">
          {/* The big month already is the calendar: from `lg` the week strip would repeat a row of it. */}
          <div className={mode === "month" ? "lg:hidden" : ""}>
            <DayStrip
              key={anchorMonth}
              anchorMonth={anchorMonth}
              activeDays={activeDays}
              todayStr={todayStr}
              onPick={(date) => {
                open(date, null);
                const first = rows.find((r) => r.date === date);
                if (wide && split && first) rowNode(first.key)?.scrollIntoView?.({ block: "nearest" });
              }}
              onWeekChange={handleWeekChange}
              myName={myName}
            />
          </div>

          <div className="mb-8 flex flex-wrap items-center justify-center gap-3">
            {ministryView && (
              <SegmentedControl
                label="Ministerio"
                tone="filled"
                value={view}
                onChange={pickView}
                options={calendarViewOptions(ministryExtras)}
              />
            )}
            <SegmentedControl
              label="Vista"
              tone="filled"
              value={mode}
              onChange={(v) => { setSwitched(true); dismiss(); setMode(v); }}
              options={[
                { value: "agenda", label: "Agenda" },
                { value: "month", label: "Mes" },
              ]}
            />
          </div>

          <div ref={panelRef}>
            <Presence key={mode} show appear={switched} data-testid="mode-panel">
              {mode === "agenda" ? (
                <AgendaView
                  activeDays={activeDays}
                  todayStr={todayStr}
                  onSelect={open}
                  selectedKey={paneRow?.key}
                  emptyMessage={emptyMessage}
                  myName={myName}
                  photos={photos}
                />
              ) : wide ? (
                <CalendarMonth ym={anchorMonth} activeDays={monthDays} todayStr={todayStr} myName={myName} onSelect={open} ministries={!!ministryView} />
              ) : isEmpty ? (
                <QuietState text={emptyMessage} icon={<CalendarIcon size={24} />} />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-10 md:grid-cols-3">
                    {months.map(({ year, month }) => (
                      <MonthGrid
                        key={`${year}-${month}`}
                        year={year}
                        month={month}
                        activeDays={activeDays}
                        todayStr={todayStr}
                        selected={selected}
                        onSelect={(date) => open(date, null)}
                        myName={myName}
                      />
                    ))}
                  </div>
                  {/* Legend — only the grid needs one; the agenda names the day in words.
                      Four dots, no «varios servicios» entry: a day with two services
                      shows two dots, which needs no explaining. Under the months, where
                      the eye arrives after reading them. */}
                  <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2">
                    {LEGEND.filter(([, label]) => (label !== "Te toca" || myName) && (label !== "Oasis Kids" || hasKids) && (label !== "Jóvenes" || hasJovenes)).map(([dot, label]) => (
                      <span key={label} className="flex items-center gap-2">
                        <span aria-hidden className={dot} />
                        <span className="font-body text-[13px] text-ink-muted">{label}</span>
                      </span>
                    ))}
                  </div>
                </>
              )}
            </Presence>
          </div>
        </div>

        {split && (
          <section
            ref={paneRef}
            tabIndex={-1}
            onKeyDown={onPaneKeyDown}
            aria-label={paneRow ? `${paneRow.entry.day}, ${dayTitle(paneRow.date)}` : "Servicio elegido"}
            className={`hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 lg:block ${PANE_STICKY} rounded-[var(--brand-radius-panel)] scrollbar-hide`}
          >
            {paneRow && (paneRow.entry.kids || paneRow.entry.jovenes || !paintsDayCard(worshipCard(paneRow.entry)) ? (
              <div key={paneRow.key} className="brand-surface rounded-[var(--brand-radius-panel)] p-6">
                <h2 className="font-display text-[32px] font-semibold leading-none text-ink">{dayTitle(paneRow.date)}</h2>
                <p className="mb-6 mt-2 font-body text-[17px] text-ink-dim">
                  {[paneClock, paneRow.date >= todayStr && daysUntil(paneRow.date) >= 0 ? paneCountdown : null].filter(Boolean).join(" · ")}
                </p>
                {paneRow.entry.kids ? (
                  <KidsDayCard seats={paneRow.entry.kids.seats} day={paneRow.date} past={paneRow.date < todayStr} />
                ) : paneRow.entry.jovenes ? (
                  <JovenesDayCard title={paneRow.entry.day} entry={paneRow.entry.jovenes} />
                ) : (
                  <p className="font-body text-[17px] text-ink-muted">{paneRow.entry.day}: todavía sin equipo ni canciones.</p>
                )}
              </div>
            ) : (
              <DayCard
                key={paneRow.key}
                {...worshipCard(paneRow.entry)}
                photos={photos}
                viewerTypes={viewerTypes}
                viewerName={viewerName}
                viewerIsAdmin={viewerIsAdmin}
                isNext={paneRow.date >= todayStr && daysUntil(paneRow.date) >= 0}
                hero
                seen={paneSeen}
              />
            ))}
          </section>
        )}
      </div>

      {/* The day sheet (both modes): the run sheet, titled by the date. */}
      {settled && !(wide && split) && selected && selectedEntries.length > 0 && (
        <CueDialog open title={dayTitle(selected)} label={dayTitle(selected)} mode="sheet" size="md" onDismiss={dismiss}>
          <div className="max-h-[78svh] space-y-10 overflow-y-auto px-5 pb-8 pt-1 scrollbar-hide">
            {selectedLine && <p className="font-body text-[17px] leading-snug text-ink-dim">{selectedLine}</p>}
            {selectedEntries.map((d, i) => d.kids ? (
              <KidsDayCard key={i} seats={d.kids.seats} day={d.date} past={d.date < todayStr} />
            ) : d.jovenes ? (
              <JovenesDayCard key={i} title={d.day} entry={d.jovenes} time={selectedEntries.length > 1 ? d.time : null} />
            ) : (
              <DayCard
                key={i}
                {...worshipCard(d)}
                photos={photos}
                viewerTypes={viewerTypes}
                viewerName={viewerName}
                viewerIsAdmin={viewerIsAdmin}
                hero
                identity={selectedEntries.length > 1}
              />
            ))}
          </div>
        </CueDialog>
      )}
    </>
  );
}

/** A worship entry as the props of the card that draws it, for the sheet and the pane alike. */
function worshipCard(d: ActiveDay) {
  const { day, date, time, setlist, pastorMessage, leads, instruments, fohTeam, bgvs, chorus, roleId, serviceId } = d;
  return { day, date, time, setlist, pastorMessage, leads, instruments, fohTeam, bgvs, chorus, roleId, serviceId };
}

// ─── Month grid ───────────────────────────────────────────────────────────────

// The cells come from `monthStripDays` — the same derivation the week strip uses
// (`weekStripDays`), so tone priority, «tú» and today are decided once in
// `app/utils/agenda.ts` and the grid only lays them out. The selected day is the
// grid's own state: the accent fill on the number's circle; the dots under it keep
// their tones, since they sit outside the circle.
function MonthGrid({
  year, month, activeDays, todayStr, selected, onSelect, myName = "",
}: {
  year: number;
  month: number;
  activeDays: Record<string, ActiveDay[]>;
  todayStr: string;
  selected: string | null;
  onSelect: (d: string) => void;
  myName?: string;
}) {
  const ym = `${year}-${String(month + 1).padStart(2, "0")}`;
  const days = monthStripDays(ym, activeDays, todayStr, myName);
  // Leading blanks from the first day's own weekday label — the same UTC derivation
  // as every other cell fact, not a second local-clock `getDay()`.
  const offset = (DOW_SHORT.indexOf(days[0].dow) + 6) % 7; // Monday-first
  const cells: (StripDay | null)[] = [...Array<null>(offset).fill(null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <section aria-label={`${MONTH_NAMES_ES[month]} ${year}`}>
      {/* The month is a section title — the sheet's small caps — not a display heading
          competing with the page title above. */}
      <h3 className={`${SHEET_TITLE} mb-4`}>
        {MONTH_NAMES_ES[month]} {year}
      </h3>
      <div className="grid grid-cols-7 gap-y-1">
        {DAY_HEADERS.map((h) => (
          <div key={h} className="pb-2 text-center font-label text-[11px] uppercase tracking-[0.12em] text-mono-500">
            {h}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const entries = activeDays[d.date] ?? [];
          const isSelected = selected === d.date;

          // §5.2 press: the circle scales under a finger (`DAY_CELL_LIT`), and stays
          // OFF the disabled cells — a day with no service is not an affordance. A
          // lit day the fetch already passed (a browsed month) is quieter.
          const cls = `${DAY_CELL_BASE} h-9 w-9 text-lg ${
            isSelected ? DAY_CELL_SELECTED : d.lit ? (d.date < todayStr ? DAY_CELL_LIT_PAST : DAY_CELL_LIT) : DAY_CELL_EMPTY
          } ${d.today ? (isSelected ? DAY_CELL_TODAY_ON_FILL : DAY_CELL_TODAY) : ""}`;

          return (
            <div key={d.date} className="flex flex-col items-center gap-0.5">
              <button
                type="button"
                disabled={!d.lit}
                onClick={() => d.lit && onSelect(d.date)}
                aria-current={d.today ? "date" : undefined}
                aria-label={dayCellLabel(d, entries)}
                className={cls}
              >
                {d.num}
              </button>
              <DayDots tones={d.tones} mine={d.mine} />
            </div>
          );
        })}
      </div>
    </section>
  );
}
