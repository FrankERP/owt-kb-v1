"use client";

// Inicio's big card on a weekend with two services (Frank, 2026-12-29: «verlos los dos al mismo
// tiempo se me hace muy apretado»): ONE service at a time, and two tabs over its block to change
// between the Saturday and the Sunday. The rule is `utils/homeHead.ts`, the iPhone app's own.
//
// The tabs are part of the block: the chosen one is painted with its day's fill and joins the
// card under it; the other is the day's colour as words on a quiet ground. Which is chosen is
// said by weight, ground and `aria-selected`, never by colour alone. On a wide window the two
// tabs keep a tab's width at the card's left corner instead of stretching across the page.

import { useCallback, useEffect, useRef, useState } from "react";
import { DayCard, type DayCardProps } from "./DayCard";
import SeatIcon from "./service/SeatIcon";
import { HOME_HEAD_STAY, type HomePick } from "@/app/utils/homeHead";
import type { HomePendingProposal } from "@/app/utils/homePendingProposal";

export type WeekendDay = {
  id: string;
  /** «SÁB 2». */
  label: string;
  /** «Sábado 2 de enero, 18:00, te toca». */
  spoken: string;
  mine: boolean;
  mySeat: string | null;
  tone: "sat" | "sun";
  props: DayCardProps;
  pendingProposal: HomePendingProposal | null;
};

type Viewer = Pick<DayCardProps, "photos" | "viewerTypes" | "viewerName" | "viewerIsAdmin">;

const PICK_KEY = "owt_home_pick";

function readPick(): HomePick | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(PICK_KEY) ?? "null");
    return raw && typeof raw.today === "string" && typeof raw.id === "string" ? raw : null;
  } catch {
    return null;
  }
}

const TAB = {
  sat: { on: "bg-day-sat-fill text-on-day", off: "text-day-sat" },
  sun: { on: "bg-day-sun-fill text-on-day", off: "text-day-sun" },
} as const;

export default function HomeWeekend({ days, opens, today, viewer }: { days: WeekendDay[]; opens: string; today: string; viewer: Viewer }) {
  // The server paints the day the card opens on; the person's choice of today is read after
  // mount (it lives in this tab's session). Nothing counts as seen before that read.
  const [pick, setPick] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const stored = readPick();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the stored choice exists only in the browser
    if (stored && stored.today === today && days.some((d) => d.id === stored.id)) setPick(stored.id);
    setReady(true);
  }, [today, days]);

  const shown = days.find((d) => d.id === pick) ?? days.find((d) => d.id === opens) ?? days[0];

  // «Quién ya lo vio»: the day the card opened on by itself counts at once. The other counts
  // when the person stays on it (4 s) or touches something inside it: changing day to look is
  // not having seen it. Once a day has counted it stays counted.
  const [seen, setSeen] = useState<string[]>([]);
  const markSeen = useCallback((id: string) => setSeen((list) => (list.includes(id) ? list : [...list, id])), []);
  useEffect(() => {
    if (!ready || shown.id === opens) return;
    const timer = setTimeout(() => markSeen(shown.id), HOME_HEAD_STAY * 1000);
    return () => clearTimeout(timer);
  }, [ready, shown.id, opens, markSeen]);
  const counts = ready && (shown.id === opens || seen.includes(shown.id));

  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const choose = (day: WeekendDay, focus = false) => {
    setPick(day.id);
    try {
      sessionStorage.setItem(PICK_KEY, JSON.stringify({ today, id: day.id } satisfies HomePick));
    } catch {
      // Private mode with storage off: the choice lasts while the page is open.
    }
    if (focus) tabs.current[days.indexOf(day)]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label="Servicio del fin de semana" className="mx-[2px] flex overflow-hidden rounded-t-[14px] bg-ink/[0.04] md:w-fit">
        {days.map((day, i) => {
          const on = day.id === shown.id;
          return (
            <button
              key={day.id}
              ref={(el) => { tabs.current[i] = el; }}
              type="button"
              role="tab"
              id={`home-tab-${day.id}`}
              aria-selected={on}
              aria-controls="home-weekend-panel"
              aria-label={day.spoken}
              tabIndex={on ? 0 : -1}
              onClick={() => choose(day)}
              onKeyDown={(e) => {
                const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                choose(days[(i + step + days.length) % days.length], true);
              }}
              className={`flex min-h-[48px] flex-1 flex-wrap md:min-w-[14rem] md:flex-none items-center gap-x-2.5 gap-y-0.5 rounded-t-[14px] py-1.5 pl-5 pr-3 text-left transition-colors duration-fast focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink ${on ? TAB[day.tone].on : `${TAB[day.tone].off} hover:bg-ink/[0.05]`}`}
            >
              <span className={`font-label text-[14px] uppercase tracking-[0.14em] ${on ? "font-semibold" : ""}`}>{day.label}</span>
              {day.mine && (
                <span className={`inline-flex items-center gap-1 font-body text-[14px] font-semibold ${on ? "" : "text-positive-fg"}`}>
                  {day.mySeat && <SeatIcon seat={day.mySeat} size={12} />}
                  Tú
                </span>
              )}
            </button>
          );
        })}
      </div>
      {/* ONE piece of colour: the chosen tab and the block under it share the fill, so the card
          gives up its top hairline, the lit ring its top pixel, and the block its sheen; the tabs
          are inset by those two side pixels to sit flush on the block. */}
      {/* A touch on anything of the day showing is having seen it; a touch on the tabs is not,
          so they stay outside this box. */}
      <div
        id="home-weekend-panel"
        role="tabpanel"
        aria-labelledby={`home-tab-${shown.id}`}
        onPointerDownCapture={() => markSeen(shown.id)}
        onKeyDownCapture={() => markSeen(shown.id)}
        className="[&_[data-block-sheen]]:hidden [&_.brand-lit-card]:!rounded-t-none [&_.brand-lit-card]:!pt-0 [&_article]:rounded-t-none [&_article]:border-t-0"
      >
        <DayCard key={shown.id} {...shown.props} {...viewer} pendingProposal={shown.pendingProposal} layout="wide" hero lit seen={counts} />
      </div>
    </div>
  );
}
