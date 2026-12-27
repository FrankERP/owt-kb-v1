// The parts of a song's words (Verso, Coro, Puente), for the menu that jumps to them. Read from the plain text the
// three apps share: a chart as it is stored, or a lyric through `bodyToLyrics`. The iPhone's `SongParts` and Android's
// `songParts` are copies, with the same table of cases.
//
// Neutral module (ADR-0028).

export interface SongPart {
  /** «Coro», and «Coro (2)» the second time: a chorus sung three times is three places to go. */
  name: string;
  /** Its first words, to tell one from another. Empty for a part with none. */
  first: string;
}

/** In the order they are sung. None for a song with fewer than two: there is nowhere to jump. */
export function songParts(text: string | null | undefined): SongPart[] {
  const parts: SongPart[] = [];
  const seen = new Map<string, number>();
  let waiting = false;
  for (const line of (text ?? "").split(/\r?\n/)) {
    if (line.startsWith("# ")) {
      const heading = line.slice(2).trim();
      waiting = false;
      if (!heading) continue;
      const times = (seen.get(heading.toLowerCase()) ?? 0) + 1;
      seen.set(heading.toLowerCase(), times);
      parts.push({ name: times > 1 ? `${heading} (${times})` : heading, first: "" });
      waiting = true;
    } else if (waiting) {
      const words = line.replace(/\[[^\]]*\]/g, "").replace(/\*|\/\//g, "").replace(/\s+/g, " ").trim();
      if (!words) continue;
      parts[parts.length - 1].first = words;
      waiting = false;
    }
  }
  return parts.length > 1 ? parts : [];
}
