// Neutral module: no "use client". Which chart a song opens on, and in which key, when it is opened
// from a service: the ONE rule behind `ChordChart`'s seed (the sheet) and the song page's
// `?tono=` seat, and the reference the native apps port (an app and the web must open the same
// song the same way).
//
//   1. A chart WRITTEN in the service's key (same note, enharmonics equal) opens untouched: somebody
//      wrote those shapes for that key, and transposing another chart into it would lose them.
//   2. Otherwise the first ChordPro chart, transposed to it.
//      A chart with no key of its own is written in the song's.
//   3. A plain-text chart is never transposed: it opens as written.
import { isChordPro, plainKey, rootIndex, semitonesBetween } from "./transpose";

type ChartShape = { key?: string | null; content: string };

export function openingChart(
  charts: readonly ChartShape[],
  serviceKey: string | null | undefined,
  songKey?: string | null,
): { index: number; semitones: number } {
  const want = serviceKey ? rootIndex(serviceKey) : -1;
  if (want < 0) return { index: 0, semitones: 0 };
  const written = charts.findIndex((c) => rootIndex(c.key || songKey || "") === want);
  if (written >= 0) return { index: written, semitones: 0 };
  const movable = charts.findIndex((c) => isChordPro(c.content));
  if (movable < 0) return { index: 0, semitones: 0 };
  return { index: movable, semitones: semitonesBetween(charts[movable].key || songKey || "", serviceKey!) };
}

/**
 * Where the song page seats its ONE `TransposeProvider`. The dial moves the chart on screen, and a
 * chart may be written in a key other than the song's, so the seat is that chart's key; with no
 * chart that can move, it is the song's own and the offset only says the service's key (the hero,
 * the rehearsal mixes). A song with no usable key of its own takes the service's.
 */
export function songSeat({
  charts,
  songKey,
  serviceKey,
}: {
  charts: readonly ChartShape[];
  songKey: string | null | undefined;
  serviceKey: string | null | undefined;
}): { nativeKey: string | null; semitones: number; transposable: boolean } {
  const { index, semitones } = openingChart(charts, serviceKey, songKey);
  const chart = charts[index];
  const transposable = !!chart && isChordPro(chart.content);
  const chartKey = chart?.key || songKey;
  if (transposable && chartKey) return { nativeKey: chartKey, semitones, transposable };
  const own = songKey || null;
  if (!serviceKey) return { nativeKey: own, semitones: 0, transposable };
  if (!own || rootIndex(own) < 0) return { nativeKey: serviceKey, semitones: 0, transposable };
  return { nativeKey: own, semitones: transposable ? 0 : semitonesBetween(own, serviceKey), transposable };
}

const KEY_PARAM = /^[A-G][b#]?m?$/;

/** `?tono=` as a real key («Bb», «F#m»), or null for anything else: it is typed into a URL. */
export function parseKeyParam(raw: unknown): string | null {
  return typeof raw === "string" && KEY_PARAM.test(raw) && rootIndex(raw) >= 0 ? raw : null;
}

/** `?lugar=2` as a 0-based place in the set, or null: it is typed into a URL. */
export function parsePlaceParam(raw: unknown): number | null {
  return typeof raw === "string" && /^[1-9]\d?$/.test(raw) ? Number(raw) - 1 : null;
}

/**
 * A song's page, in the key of the service it was opened from when there is one. `at` is its place in that
 * set, for «Sigue» and Atril: a number and no more (ADR-0102 keeps the set itself in the tab), so on another
 * device it means nothing.
 */
export function songPageHref(slug: string, serviceKey?: string | null, at?: number | null): string {
  const key = parseKeyParam(serviceKey ? plainKey(serviceKey.trim()) : null);
  const query = [key && `tono=${encodeURIComponent(key)}`, at != null && at >= 0 && `lugar=${at + 1}`].filter(Boolean).join("&");
  return `/posts/${slug}${query ? `?${query}` : ""}`;
}
