// The JS half of the motion tokens (spec §2.3). Plain objects, NO `motion` import:
// this module is neutral so a Server Component may import a constant from it
// (ADR-0028), and so the import boundary in motionImportBoundary.test.ts has one
// fewer allowed importer to reason about. Consumers under app/components/ui pass
// these straight to `m.*` props.
//
// Durations here are the same values as --motion-* in brand.css, in ms, because
// motion takes seconds/ms and cannot read a CSS var.

export const MS = {
  fast: 120,
  base: 200,
  slow: 320,
  reveal: 480,
} as const;

/** Exit is always faster than enter (spec §2.2 "enter fast, exit faster"). */
export const EXIT_MS = 160;

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const EASE_IN = [0.4, 0, 1, 1] as const;

export const SPRINGS = {
  /** Bottom sheets and the audio transport. */
  sheet: { type: "spring", stiffness: 380, damping: 36, mass: 0.9 },
  /** Badges, chips, "you" rings — a quick settle with a little overshoot. */
  pop: { type: "spring", stiffness: 520, damping: 30 },
  /** A dragged chip landing. */
  settle: { type: "spring", stiffness: 300, damping: 28 },
} as const;

type Phase = Record<string, number>;
export type Variant = { initial: Phase; animate: Phase; exit: Phase };

/** Only opacity and transform-family keys — the compositor rule (spec §2.2). */
export const VARIANTS = {
  fade: { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } },
  rise: { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: 4 } },
  scale: { initial: { opacity: 0, scale: 0.96 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.98 } },
  /** y in percent of own height is expressed by the consumer via `style`; here y is px. */
  sheet: { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: 24 } },
  /** A count that has just come (Presence enters it on `SPRINGS.pop`): the avisos dot, a segment's badge. */
  pop: { initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.8 } },
  /** A banner dropping in from above — the impersonation banner's entrance. */
  drop: { initial: { opacity: 0, y: -8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 } },
} as const satisfies Record<string, Variant>;

export type VariantName = keyof typeof VARIANTS;

/**
 * Sheet drag-to-dismiss (spec §19.4): past this travel OR faster than this, the sheet
 * closes. Distance was 80 px in the first M0b-1 build; Frank tried it on dev on 2026-09-09
 * and asked for roughly double, so a deliberate pull closes the sheet and a nudge does not.
 * A flick still closes it through the velocity arm.
 */
export const SHEET_DISMISS = { distance: 150, velocity: 0.5 } as const; // px, px/ms

/**
 * `SwipeStrip` paging (R2, month strip): past this travel OR faster than this,
 * a horizontal drag pages instead of springing back. Units differ from
 * `SHEET_DISMISS` on purpose — `SwipeStrip` reads motion's own `PanInfo`, whose
 * `velocity` is already px/s (`SHEET_DISMISS` reads a hand-rolled pointer
 * timer in px/ms), so 500 here is the same "quick flick" feel as 0.5 above.
 */
export const SWIPE = { distance: 64, velocity: 500 } as const; // px, px/s
