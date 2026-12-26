"use client";

// A number (or short label) that changes in place (spec §4): the old value rises
// out, the new one rises in. MeHeader's countdown, the readiness card's
// relative day, the participation total, ChordChart's capo readout. Both values
// share one grid cell so the width never jumps; `initial={false}` so the first
// paint is the value, not an animation. The host is positioned (relative) so that
// popLayout's absolutely-placed exiting value is clipped by the host's overflow-hidden.
//
// The clip has a soft edge: a value fades out as it reaches the top or the bottom of its line instead
// of being cut by it. The mask lies in room of its own (`-my-[.2em] py-[.2em]`), so a value at rest,
// accents and descenders included, stands clear of it and the line is no taller.

import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { EASE_IN, EASE_OUT, EXIT_MS, MS } from "@/app/utils/motionPresets";

/** Both spellings: Safari has the plain one from 15.4. */
const SOFT_EDGE =
  "[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_.2em,black_calc(100%-.2em),transparent)] " +
  "[mask-image:linear-gradient(to_bottom,transparent,black_.2em,black_calc(100%-.2em),transparent)]";

export default function NumberRoll({ value, className = "" }: { value: string | number; className?: string }) {
  const key = String(value);
  return (
    <span className={`relative -my-[.2em] inline-grid overflow-hidden py-[.2em] align-baseline ${SOFT_EDGE} ${className}`.trim()}>
      <AnimatePresence initial={false} mode="popLayout">
        <m.span
          key={key}
          initial={{ y: "0.6em", opacity: 0 }}
          animate={{ y: 0, opacity: 1, transition: { duration: MS.base / 1000, ease: EASE_OUT } }}
          exit={{ y: "-0.6em", opacity: 0, transition: { duration: EXIT_MS / 1000, ease: EASE_IN } }}
          className="[grid-area:1/1] block"
        >
          {key}
        </m.span>
      </AnimatePresence>
    </span>
  );
}
