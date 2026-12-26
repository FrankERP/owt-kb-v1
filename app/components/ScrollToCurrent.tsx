"use client";
// Brings the block a link named (`aria-current="true"` beside this marker) into view, once, on arrival.
import { useEffect, useRef } from "react";

export default function ScrollToCurrent() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    ref.current?.parentElement?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "start" });
  }, []);
  return <span ref={ref} hidden />;
}
