"use client";

// «0:12», counting from the moment it mounts: what the solver's button says while it computes («Los
// momentos» H). Time that passed, never a percentage: nothing in the answer says how far along it is.
// Hidden from a screen reader, which hears «Calculando…» once and not a second at a time.

import { useEffect, useState } from "react";
import { formatClock } from "@/app/utils/formatClock";

export default function ElapsedTime() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    // From the clock, not by counting ticks: a tab in the background throttles its timers.
    const start = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return <span aria-hidden="true" className="tabular-nums">{formatClock(seconds)}</span>;
}
