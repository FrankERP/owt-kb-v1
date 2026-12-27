"use client";

import { useEffect, useRef, useState } from "react";
import type { SongKeyHistory } from "@/app/utils/songKeyHistory";

/** An answer is only taken as one when it looks like one: a row with no history shows no button. */
function historyOf(value: unknown): SongKeyHistory | null {
  const h = value as SongKeyHistory | null | undefined;
  return h && typeof h === "object" && typeof h.total === "number" && Array.isArray(h.keys) && !!h.mine && Array.isArray(h.partners) ? h : null;
}

/**
 * «Ver tonos» for the songs of a proposal: every song's history as it enters the list, asked for once. A
 * song whose read failed is asked for again with the next change of the list; until then its row keeps the
 * plain «Tonos anteriores» it had.
 */
export function useKeyHistories(roleId: string, songIds: readonly string[], enabled: boolean): Record<string, SongKeyHistory> {
  const [byId, setById] = useState<Record<string, SongKeyHistory>>({});
  const asked = useRef(new Set<string>());
  // Order is no reason to ask again.
  const wanted = [...new Set(songIds)].sort().join(",");

  useEffect(() => {
    if (!enabled) return;
    const missing = wanted.split(",").filter((id) => id && !asked.current.has(id));
    const known = asked.current;
    missing.forEach((id) => known.add(id));
    const ask = async (missing: string[]) => {
      let answered = false;
      try {
        const res = await fetch(`/api/me/song-keys?role=${encodeURIComponent(roleId)}&ids=${missing.map(encodeURIComponent).join(",")}`);
        const data = (res.ok ? await res.json() : null) as Record<string, unknown> | null;
        const found = missing.flatMap((id) => {
          const h = historyOf(data?.[id]);
          return h ? [[id, h] as const] : [];
        });
        answered = found.length === missing.length;
        if (found.length) setById((prev) => ({ ...prev, ...Object.fromEntries(found) }));
      } catch {
        // Quiet: the key is still chosen from its own button.
      }
      if (!answered) missing.forEach((id) => known.delete(id));
    };
    // The door takes 50 songs and a setlist holds 60.
    for (let at = 0; at < missing.length; at += 50) void ask(missing.slice(at, at + 50));
  }, [roleId, wanted, enabled]);

  return byId;
}
