"use client";

// The ONE segmented control (spec §4, §19.3): CALENDARIO / LISTA, POPULAR / A–Z,
// TIPO / ROL, A→Z / Z→A, theme, text size, proposal filters, chart tabs. Radio
// semantics — one of these, not N toggles — with the thumb as a single
// `layoutId` element that slides to whichever option is checked. That is the
// layout projection M0b-1 switched the feature chunk to `domMax` for.
//
// `value: null` is a real state (ThemeControl before the projection lands): no
// thumb, and the FIRST option is the tab stop so the keyboard can still enter.

import { useId, type KeyboardEvent } from "react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { EASE_IN, EASE_OUT, EXIT_MS, MS, SPRINGS, VARIANTS } from "@/app/utils/motionPresets";

export type SegmentedOption<V extends string> = {
  value: V;
  label: React.ReactNode;
  /** Accessible name when `label` is not plain text (e.g. "D · versión 1 de 2"). */
  ariaLabel?: string;
  /** A count badge drawn at the option's corner (Propuestas → Pendientes). */
  badge?: number;
  /**
   * A dot at the pill's bottom edge («there is a rehearsal mix in this key»).
   * Drawn by the control, not inside `label`: the label sits in a `relative`
   * span the height of its text, so an absolute dot placed from inside it lands
   * ON the glyph (2026-10-24).
   */
  mark?: boolean;
  /** aria-busy on that option while a write is in flight (ThemeControl). */
  busy?: boolean;
};

export type SegmentedControlProps<V extends string> = {
  /** Accessible name of the group. Pass exactly one of `label` / `labelledBy`. */
  label?: string;
  labelledBy?: string;
  /** `null` = nothing selected yet (ThemeControl before the projection lands). */
  value: V | null;
  onChange: (value: V) => void;
  options: ReadonlyArray<SegmentedOption<V>>;
  size?: "sm" | "md";
  /** `outline`: separate pills that wrap (default). `filled`: one joined bar. The chosen one wears the brand fill in both. */
  tone?: "outline" | "filled";
  /** Additive utilities on the group element only. */
  className?: string;
};

// Sentence case in the body face since 2026-10-27, with `Button` (its header
// comment has the why); the sizes grew with the case to `Button`'s own steps
// (11/13 px uppercase → xs 13 / sm 15, so a control beside a Button of the same
// size matches it) and `leading-tight` keeps the option the height it was.
const SIZE = {
  sm: "px-3 py-1.5 text-xs",
  md: "px-4 py-2 text-sm",
} as const;

// `filled` is a joined bar, so its options cannot wrap the way `outline`'s
// pills do. When the bar is wider than its container (five Propuestas filters
// at 390px measured 563px, and the PAGE then scrolled 197px sideways — ADR-0035)
// the bar itself scrolls, scrollbar hidden, and the page never does. `max-w-full`
// is what lets a `w-fit` caller shrink to the container instead of overflowing it.
const GROUP = {
  outline: "flex flex-wrap gap-2",
  filled:
    "inline-flex max-w-full overflow-x-auto rounded-lg border border-surface-accent-30 " +
    "[&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]",
} as const;

// A finger gets 44 px. A pill does it with `brand-hit` (36 px and the 8 px gap, so two areas never
// overlap); a joined bar scrolls, which would clip that area, so its options are simply that tall.
const OPTION = {
  outline: "brand-hit min-h-9 min-w-9 rounded-full border border-surface-accent-l25-d20 text-mono-500 hover:border-accent/50 hover:text-accent aria-checked:border-brand-edge aria-checked:text-on-brand",
  filled: "[@media(pointer:coarse)]:min-h-[44px] shrink-0 whitespace-nowrap text-mono-500 hover:text-ink-muted aria-checked:text-on-brand border-l border-surface-accent-30 first:border-l-0",
} as const;

const THUMB = {
  outline: "rounded-full bg-brand",
  filled: "border border-brand-edge bg-brand",
} as const;

export default function SegmentedControl<V extends string>({
  label,
  labelledBy,
  value,
  onChange,
  options,
  size = "md",
  tone = "outline",
  className = "",
}: SegmentedControlProps<V>) {
  const layoutId = useId();
  const index = options.findIndex((o) => o.value === value);

  // Navigates to `next` (wrapped) — the one path shared by click and every
  // keyboard move. `onChange` only fires when the target option's value
  // actually differs from the current `value` prop: a click on the already-
  // checked option is a no-op (spec note b), and so is a Home/End/Arrow that
  // lands back on the already-checked, already-focused option in a normal
  // controlled parent — that guard must live here, once, rather than only on
  // the click path, or a keyboard move that resolves to the same option fires
  // a spurious onChange on every re-render.
  const select = (next: number) => {
    const opt = options[(next + options.length) % options.length];
    if (!opt || opt.value === value) return;
    onChange(opt.value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const from = index >= 0 ? index : i;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = from + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = from - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = options.length - 1;
    if (next === null) return;
    e.preventDefault();
    select(next);
    // Selection follows focus, as native radios do; the radio we move to is
    // the one that becomes the tab stop on the next render. Focus moves even
    // when `select` above short-circuited the onChange — focus and
    // selection are separate steps, and a keyboard move that resolves to the
    // already-checked option still needs to land (or stay) on that option.
    const target = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[
      (next + options.length) % options.length
    ];
    target?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className={`${GROUP[tone]} ${className}`.trim()}
    >
      {options.map((o, i) => {
        const checked = i === index;
        // With nothing selected the first option carries the tab stop.
        const tabStop = index >= 0 ? checked : i === 0;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={o.ariaLabel}
            aria-busy={o.busy || undefined}
            tabIndex={tabStop ? 0 : -1}
            onClick={() => select(i)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`relative select-none font-body font-semibold leading-tight transition-colors duration-fast ease-out-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base ${SIZE[size]} ${OPTION[tone]} ${o.busy ? "opacity-60" : ""}`}
          >
            {checked && (
              <m.span
                data-segmented-thumb=""
                aria-hidden
                layoutId={layoutId}
                initial={false}
                transition={{ duration: MS.slow / 1000, ease: EASE_OUT }}
                className={`absolute inset-0 -z-10 ${THUMB[tone]}`}
              />
            )}
            <span className="relative">{o.label}</span>
            {o.mark && (
              <span aria-hidden className={`absolute bottom-[3px] left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${checked ? "bg-on-brand" : "bg-accent"}`} />
            )}
            {o.busy && <span className="sr-only"> — guardando</span>}
            {/* Still on the first paint; it pops when the first one comes and shrinks away with the last. A
                `m.span` and not `Presence`, whose hosts are blocks a <button> may not hold. */}
            <AnimatePresence initial={false}>
              {typeof o.badge === "number" && o.badge > 0 && (
                <m.span
                  key="badge"
                  initial={VARIANTS.pop.initial}
                  animate={{ ...VARIANTS.pop.animate, transition: SPRINGS.pop }}
                  exit={{ ...VARIANTS.pop.exit, transition: { duration: EXIT_MS / 1000, ease: EASE_IN } }}
                  className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-recency-fg text-[10px] font-extrabold text-scrim"
                >
                  {o.badge}
                </m.span>
              )}
            </AnimatePresence>
          </button>
        );
      })}
    </div>
  );
}
