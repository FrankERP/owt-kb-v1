"use client";

// Which chart is on screen and how far it is moved, for the two places that draw one: the chart of the page
// and the sheet (`ChordChart`) and Atril. One hook so that opening Atril can never land on another version or
// another key than the one being looked at.
import { useState } from "react";
import { openingChart } from "@/app/utils/songOpening";
import { isChordPro, rootIndex, semitonesBetween, transposeKey } from "@/app/utils/transpose";
import { useSongSeat } from "@/app/utils/useSongSeat";
import type { ChordStep } from "./ChartLines";
import { useTransposeOptional } from "./TransposeProvider";

export interface Chart {
  key: string;
  content: string;
}

export function useOpenChart({
  charts: stored,
  playKey,
  songKey,
  place = null,
}: {
  charts: readonly Chart[];
  /** The service's key: it picks the chart to open on and how far to move it. */
  playKey?: string | null;
  songKey?: string | null;
  /** `keyPlace`, to share the key with the song's other surfaces. */
  place?: string | null;
}) {
  // A chart saved without a key is written in the song's, as the apps read it.
  // One saved with no content reads as an empty one: a hole in one song never takes the page down.
  const charts = stored.map((c) => (c.key && c.content ? c : { ...c, key: c.key || (songKey ?? ""), content: c.content ?? "" }));
  const [opening] = useState(() => openingChart(charts, playKey));
  // One seat per page when a provider is present (R4 ruling 2): the hero owns the key picker, the chart
  // only steps it. The page's provider is seated by this same rule (`songSeat`), so the two agree.
  const own = useSongSeat({ nativeKey: charts[opening.index]?.key || null, initialSemitones: opening.semitones, place });
  const seat = useTransposeOptional() ?? own;

  const index = seat.chart !== null && charts[seat.chart] ? seat.chart : opening.index;
  const chart: Chart | undefined = charts[index];
  const chordPro = !!chart && isChordPro(chart.content);
  const nativeIdx = chart ? rootIndex(chart.key) : -1;
  // The seat says which key SOUNDS; this chart's own offset is counted from the key this chart is
  // written in, which is not the seat's when the song has two versions. Reading the seat's raw
  // offset showed one key in the hero and another over the chart after a version change.
  const semitones = seat.soundingKey && nativeIdx >= 0 ? semitonesBetween(chart!.key, seat.soundingKey) : seat.semitones;

  // Where ↺ goes back to: the key the service plays it in, or the written one outside of a service.
  const service = nativeIdx >= 0 && !!playKey && rootIndex(playKey) >= 0;
  const home = service ? semitonesBetween(chart!.key, playKey!) : 0;

  // Which way the key last moved, for the chords' step. Kept from the previous render, not from the
  // buttons: the hero's picker and the mixes move the same seat.
  const [shown, setShown] = useState<{ chart: number; semitones: number; step: ChordStep } | null>(null);
  if (shown?.chart !== index || shown.semitones !== semitones) {
    const moved = shown?.chart === index;
    setShown({ chart: index, semitones, step: !moved ? 0 : (semitones - shown.semitones + 12) % 12 <= 6 ? 1 : -1 });
  }

  return {
    charts,
    index,
    chart,
    chordPro,
    /** The key can be stepped: a chart with chords, written in a key the maths can read. */
    movable: chordPro && nativeIdx >= 0,
    semitones,
    soundingKey: chart ? transposeKey(chart.key, semitones) : "",
    step: shown?.step ?? 0,
    home: { key: chart ? transposeKey(chart.key, home) : "", semitones: home, service },
    setSemitones: (n: number) => seat.setSemitones(seat.semitones + n - semitones),
    // Another version opens in the key it is written in, and takes the page's key with it.
    openChart: (i: number) => seat.openChart(i, seat.nativeKey ? semitonesBetween(seat.nativeKey, charts[i].key) : 0),
  };
}
