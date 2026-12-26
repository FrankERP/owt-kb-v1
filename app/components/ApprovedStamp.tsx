"use client";

// «Aprobada» as a green stamp («Los momentos» E). The FIRST time this device shows a proposal approved,
// one light crosses it (`animate-stamp-shine`, 480 ms); from then on it is still. The device
// remembers by proposal id, so the shine that played on `/me` does not play again in the editor. A
// blocked storage costs the shine, never the stamp.

import { useEffect, useRef } from "react";
import { CheckIcon } from "./ui/icons";

const seenKey = (proposalId: string) => `owt_approved_seen:${proposalId}`;

export default function ApprovedStamp({ proposalId, label }: { proposalId: string | null; label: string }) {
  const light = useRef<HTMLSpanElement>(null);
  // The light is lit on the node itself: whether it plays is this device's memory, read once after the
  // paint, and nothing else in the stamp depends on it.
  useEffect(() => {
    if (!proposalId) return;
    try {
      if (localStorage.getItem(seenKey(proposalId))) return;
      localStorage.setItem(seenKey(proposalId), "1");
      if (light.current) light.current.dataset.shine = "true";
    } catch { /* no storage: still */ }
  }, [proposalId]);
  return (
    <span className="relative inline-flex shrink-0 items-center gap-1.5 overflow-hidden rounded-full border border-positive-deep/40 bg-positive-deep/15 px-3 py-1.5 font-label text-xs uppercase tracking-widest text-positive-strong">
      <CheckIcon size={12} />
      {label}
      <span
        ref={light}
        aria-hidden="true"
        className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-positive-fg/40 to-transparent data-[shine=true]:animate-stamp-shine"
      />
    </span>
  );
}
