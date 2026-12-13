"use client";

// «Visto por servicio» on the Servicios board (MA1 D6/D7): who of each published service's seat holders opened it,
// and when. One read per load of the ids it is given, chunked at the route's cap (40). Any failure (a
// content-editor's 403, a 500 `activity_unavailable`, the network) leaves `null`: the cards then show no mark at
// all, never «nobody has seen it».

import { useEffect, useState } from "react";

/** roleId → memberId → the instant they last opened it. */
export type ServiceViews = Record<string, Record<string, string>>;

const CHUNK = 40;
/** The route's own id rule (`ROLE_ID_RE` in `memberActivityModel.ts`): one odd id would refuse its whole chunk. */
const ROLE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function useServiceViews(roleIds: string[]): ServiceViews | null {
  const key = [...new Set(roleIds.filter((id) => ROLE_ID.test(id)))].sort().join(",");
  // The answer is kept WITH the ids it answers, so a board that changed its ids reads `null` until
  // its own answer arrives, never another set's marks.
  const [answer, setAnswer] = useState<{ key: string; views: ServiceViews | null } | null>(null);

  useEffect(() => {
    if (key === "") return;
    let live = true;
    const ids = key.split(",");
    (async () => {
      try {
        const out: ServiceViews = {};
        for (let i = 0; i < ids.length; i += CHUNK) {
          const res = await fetch(`/api/admin/service-views?ids=${encodeURIComponent(ids.slice(i, i + CHUNK).join(","))}`, { cache: "no-store" });
          if (!res.ok) throw new Error(String(res.status));
          const body = (await res.json()) as { views?: Record<string, Record<string, { lastAt?: unknown }>> };
          if (!body || typeof body.views !== "object" || body.views === null) throw new Error("shape");
          for (const [role, people] of Object.entries(body.views)) {
            const row: Record<string, string> = {};
            for (const [member, v] of Object.entries(people ?? {})) {
              if (v && typeof v.lastAt === "string") row[member] = v.lastAt;
            }
            out[role] = row;
          }
        }
        if (live) setAnswer({ key, views: out });
      } catch {
        if (live) setAnswer({ key, views: null });
      }
    })();
    return () => {
      live = false;
    };
  }, [key]);

  return answer && answer.key === key ? answer.views : null;
}
