"use client";
// app/components/CalendarMonth.tsx
// «Mes» on a wide window (2026-12-26, «Cada app en su lugar»): ONE month, as a wall calendar, with each
// service WRITTEN in its day — its name, its hour, and the reader's seat in the app's one green — instead
// of three small grids of dots that had to be opened to be read. A phone keeps those three grids: a day
// there is 45 px wide and holds no words.
//
// The cells come from `monthStripDays`, as the small grids' do, and a service is the same link a row of the
// agenda is (`entryPath`): a plain press opens it here, ⌘/Ctrl in a new tab. Which month, the arrows and
// «Hoy» are `ScheduleHeader`'s, above.
import Link from "next/link";
import type { ActiveDay } from "./CalendarView";
import { DOT_SHAPE } from "./DayDots";
import { agendaRows, DOW_SHORT, monthStripDays, mySeats, serviceClock, TONE_RAIL, type StripDay } from "../utils/agenda";
import { entryPath, isPlainPress } from "../utils/serviceLink";
import { monthLabel } from "../utils/scheduleMonths";
import { MINISTRIES } from "../ministries";

/** Monday first, as every calendar in the app. */
const HEADERS = [...DOW_SHORT.slice(1), DOW_SHORT[0]];

export default function CalendarMonth({
  ym,
  activeDays,
  todayStr,
  myName,
  ministries = false,
  onSelect,
}: {
  ym: string;
  activeDays: Record<string, ActiveDay[]>;
  todayStr: string;
  myName: string;
  /** The reader is in more than one ministry: beside «Oasis Kids» a weekend service reads «Alabanza», not the
   *  day its column already says. */
  ministries?: boolean;
  onSelect: (date: string, key: string) => void;
}) {
  const days = monthStripDays(ym, activeDays, todayStr, myName);
  const offset = (DOW_SHORT.indexOf(days[0].dow) + 6) % 7;
  const cells: (StripDay | null)[] = [...Array<null>(offset).fill(null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <section aria-label={monthLabel(ym)}>
      <div className="grid grid-cols-7" aria-hidden="true">
        {HEADERS.map((h) => (
          <div key={h} className="px-2 pb-2 font-label text-[11px] uppercase tracking-[0.12em] text-ink-muted">{h}</div>
        ))}
      </div>
      {/* One hairline between cells: the box draws the top and left edges, each cell its right and bottom. */}
      <ol className="grid grid-cols-7 overflow-hidden rounded-2xl border-l border-t border-ink/[0.10]">
        {cells.map((d, i) =>
          d ? (
            <li
              key={d.date}
              aria-current={d.today ? "date" : undefined}
              className={`min-h-[6.75rem] min-w-0 space-y-1 border-b border-r border-ink/[0.10] p-1.5 ${d.today ? "bg-ink/[0.05]" : ""}`}
            >
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full font-display text-base font-semibold leading-none tabular-nums ${
                  d.today ? "ring-1 ring-inset ring-ink/70 text-ink" : d.lit ? "text-ink" : "text-mono-500"
                }`}
              >
                {d.num}
              </span>
              {agendaRows({ [d.date]: activeDays[d.date] ?? [] }).map((row) => {
                const clock = serviceClock(row.entry);
                const seats = mySeats(row.entry, myName);
                const past = d.date < todayStr;
                const name = ministries && (row.tone === "sat" || row.tone === "sun") ? MINISTRIES.worship.name : row.entry.day;
                const long = new Date(`${d.date}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
                return (
                  <Link
                    key={row.key}
                    href={entryPath(row.entry)}
                    prefetch={false}
                    onClick={(e) => {
                      if (!isPlainPress(e)) return;
                      e.preventDefault();
                      onSelect(row.date, row.key);
                    }}
                    aria-label={`${name}, ${long}${clock ? `, ${clock}` : ""}${seats.length ? `, ${past ? "te tocó" : "te toca"}: ${seats.join(", ")}` : ""}`}
                    className={`press-wide relative block min-h-[44px] overflow-hidden rounded-lg border bg-surface-raised px-1.5 py-1.5 transition-colors duration-fast ease-out-brand hover:border-ink/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 border-ink/[0.10] ${past ? "opacity-70" : ""}`}
                  >
                    {/* The day is the mark's shape and colour, as on the strip above (`DayDots`); no rail (ADR-0111). */}
                    <span className="line-clamp-2 break-words font-body text-[13px] font-semibold leading-tight text-ink">
                      <span aria-hidden className={`mr-1.5 inline-block h-1.5 w-1.5 -translate-y-px ${DOT_SHAPE[row.tone]} ${TONE_RAIL[row.tone]}`} />
                      {name}
                    </span>
                    <span className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-body text-xs leading-tight text-ink-muted">
                      {clock && <span className="shrink-0 tabular-nums">{clock}</span>}
                      {seats.length > 0 && <span className="line-clamp-2 min-w-0 break-words font-semibold text-positive-fg">Tú · {seats.join(", ")}</span>}
                    </span>
                  </Link>
                );
              })}
            </li>
          ) : (
            <li key={i} aria-hidden="true" className="border-b border-r border-ink/[0.10] bg-ink/[0.02]" />
          ),
        )}
      </ol>
    </section>
  );
}
