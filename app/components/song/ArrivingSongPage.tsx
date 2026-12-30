"use client";

// What a song's page shows while it loads, when it is the next one of a set (ADR-0112): its name, its key and the bar with
// the arrows, which already answer. Any other way in shows the plain placeholder (`children`).

import { useState } from "react";
import { usePathname } from "next/navigation";
import Navbar from "@/app/components/Navbar";
import { arrivingAt } from "@/app/utils/arrivingSong";
import { songPageHref } from "@/app/utils/songOpening";
import { splitSongTitle } from "@/app/utils/songTitle";
import SongPageAhead from "./SongPageAhead";
import { SongTurnPages, SongTurnProvider } from "./SongTurnPage";

export default function ArrivingSongPage({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [here] = useState(() => arrivingAt(pathname?.split("/").pop()));
  if (!here || !here.song.slug || pathname !== songPageHref(here.song.slug)) return <>{children}</>;
  const { id, slug, title, key } = here.song;
  return (
    <SongTurnProvider song={{ id, slug, key, at: here.at }} loading>
      <Navbar title={splitSongTitle(title).main} />
      <SongTurnPages>
        <div role="status" aria-busy="true" aria-label="Cargando la canción">
          <SongPageAhead title={title} songKey={key} />
        </div>
      </SongTurnPages>
    </SongTurnProvider>
  );
}
