"use client";

// «Aprobada» as a green stamp («Los momentos» E). The FIRST time this device shows a proposal approved,
// one light crosses it (`animate-stamp-shine`), 300 ms after the whole stamp is in view: it usually mounts
// below the fold, where a pass at mount would be spent unseen. From then on it is still. The device
// remembers by proposal id, so the shine that played on `/me` does not play again in the editor. A
// blocked storage costs the shine, never the stamp.

import { useEffect, useRef } from "react";
import { CheckIcon } from "./ui/icons";

const seenKey = (proposalId: string) => `owt_approved_seen:${proposalId}`;
const SHINE_DELAY_MS = 300;

export default function ApprovedStamp({ proposalId, label }: { proposalId: string | null; label: string }) {
  const stamp = useRef<HTMLSpanElement>(null);
  const light = useRef<HTMLSpanElement>(null);
  // The light is lit on the node itself: whether it plays is this device's memory, and nothing else in
  // the stamp depends on it.
  useEffect(() => {
    if (!proposalId || !stamp.current || typeof IntersectionObserver === "undefined") return;
    try {
      if (localStorage.getItem(seenKey(proposalId))) return;
    } catch { return; /* no storage: still */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 0.99, not 1: a stamp on a fractional pixel never reports the whole of itself.
    const io = new IntersectionObserver(([entry]) => {
      clearTimeout(timer);
      if (entry.intersectionRatio < 0.99) return;
      timer = setTimeout(() => {
        io.disconnect();
        try {
          localStorage.setItem(seenKey(proposalId), "1");
          if (light.current) light.current.dataset.shine = "true";
        } catch { /* cannot remember it, so it would play every time: still */ }
      }, SHINE_DELAY_MS);
    }, { threshold: 0.99 });
    io.observe(stamp.current);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [proposalId]);
  return (
    <span ref={stamp} className="relative inline-flex shrink-0 items-center gap-1.5 overflow-hidden rounded-full border border-positive-deep/40 bg-positive-deep/15 px-3 py-1.5 font-label text-xs uppercase tracking-widest text-positive-strong">
      <CheckIcon size={12} />
      {label}
      <span
        ref={light}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-3/5 -translate-x-full bg-gradient-to-r from-transparent via-white/60 to-transparent dark:via-white/40 data-[shine=true]:animate-stamp-shine"
      />
    </span>
  );
}
