"use client";

// The solver's wait («Los momentos» H), the same on the three apps: the button says «Generando… 0:12»,
// counting from the moment it mounts, and a line under it says how long is normal. Time that passed,
// never a percentage: nothing in the answer says how far along it is. The clock is hidden from a screen
// reader, which hears the button's word and the line, not a second at a time.

import { useEffect, useState } from "react";
import { formatClock } from "@/app/utils/formatClock";

/** Past this the solver is slower than it ever is. */
const LATE_S = 60;

/** Whole seconds since it mounted, read from the clock: a tab in the background throttles its timers. */
function useElapsed(): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return seconds;
}

export default function ElapsedTime() {
  return <span aria-hidden="true" className="tabular-nums">{formatClock(useElapsed())}</span>;
}

export function WaitNote() {
  return <>{useElapsed() < LATE_S ? "Puede tardar hasta un minuto" : "Está tardando más de lo normal"}</>;
}
