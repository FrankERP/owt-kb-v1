"use client";

import { useState, type ReactNode } from "react";
import { formatKey } from "@/app/utils/formatKey";
import SegmentedControl from "./ui/SegmentedControl";
import ChartLines, { type ChordStep } from "./song/ChartLines";
import KeyStepper from "./song/KeyStepper";
import { useTransposeOptional } from "./song/TransposeProvider";
import { SONG_PLAIN_CHART_TEXT } from "@/app/utils/songReading";
import { useSongChords } from "@/app/utils/useSongReading";
import { openingChart } from "@/app/utils/songOpening";
import { rootIndex, semitonesBetween, transposeKey, capoSuggestion, CHORD_RE } from "@/app/utils/transpose";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Chart {
  key: string;
  content: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function ChordChart({
  charts: stored,
  defaultKey,
  songKey,
  toolbarEnd,
}: {
  charts: Chart[];
  defaultKey?: string;
  songKey?: string;
  /** What else stands on the chart's one row of controls, at its end («Atril»). */
  toolbarEnd?: ReactNode;
}) {
  // A chart saved without a key is written in the song's, as the apps read it.
  const charts = stored.map((c) => (c.key ? c : { ...c, key: songKey ?? "" }));
  // `defaultKey` is the service's: it picks the chart to open on, and (with no provider) how far to
  // move it. The page's provider is seated by the same rule (`songSeat`), so the two agree.
  const [opening] = useState(() => openingChart(charts, defaultKey));
  const [activeIdx, setActiveIdx] = useState(opening.index);
  const showChords = useSongChords();
  // One seat per page when a provider is present (R4 ruling 2): the hero owns the
  // key picker, this component only steps it. Without a provider — the practice
  // sheet from the library, the admin preview — the chart keeps its own state.
  const shared = useTransposeOptional();
  const [localSemitones, setLocalSemitones] = useState(opening.semitones);
  // Which way the key last moved, for the chords' step. Kept from the previous render, not from the
  // buttons: the hero's picker and the mixes move the same seat.
  const [shown, setShown] = useState<{ chart: number; semitones: number; step: ChordStep } | null>(null);

  if (!charts.length) return null;

  const current = charts[activeIdx];
  const isChordPro = CHORD_RE.test(current.content);
  const nativeIdx = rootIndex(current.key);
  // The seat says which key SOUNDS; this chart's own offset is counted from the key this chart is
  // written in, which is not the seat's when the song has two versions. Reading the seat's raw
  // offset showed one key in the hero and another over the chart after a version change.
  const semitones = !shared
    ? localSemitones
    : shared.soundingKey && nativeIdx >= 0
      ? semitonesBetween(current.key, shared.soundingKey)
      : shared.semitones;
  const setSemitones = (n: number) => {
    if (shared) shared.setSemitones(shared.semitones + n - semitones);
    else setLocalSemitones(((n % 12) + 12) % 12);
  };
  const activeKeyIdx = nativeIdx >= 0 ? ((nativeIdx + semitones) % 12 + 12) % 12 : -1;
  const capo = capoSuggestion(activeKeyIdx);
  const soundingChartKey = transposeKey(current.key, semitones);
  const steps = isChordPro && showChords && nativeIdx >= 0;

  if (shown?.chart !== activeIdx || shown.semitones !== semitones) {
    const moved = shown?.chart === activeIdx;
    setShown({ chart: activeIdx, semitones, step: !moved ? 0 : (semitones - shown.semitones + 12) % 12 <= 6 ? 1 : -1 });
  }

  const handleTabChange = (i: number) => {
    setActiveIdx(i);
    // Another version opens in the key it is written in, and takes the page's key with it.
    if (shared) shared.setSemitones(shared.nativeKey ? semitonesBetween(shared.nativeKey, charts[i].key) : 0);
    else setLocalSemitones(0);
  };

  return (
    <div className="space-y-4 max-w-3xl mx-auto">

      {/* Chart tabs */}
      {charts.length > 1 && (
        <SegmentedControl
          label="Versión"
          value={String(activeIdx)}
          onChange={(v) => handleTabChange(Number(v))}
          options={charts.map((c, i) => ({
            value: String(i),
            label: formatKey(c.key) || `Tonalidad ${i + 1}`,
            ariaLabel: `${formatKey(c.key) || `Tonalidad ${i + 1}`} · versión ${i + 1} de ${charts.length}`,
          }))}
        />
      )}

      {/* ONE row of controls over a chart: the key and what stands at its end. The capo reads under
          the key it belongs to, and the letter size and the chords' switch live in `SongReadingHeader`,
          which a member sets once: four rows of controls used to push the first chord off a phone. */}
      {(steps || toolbarEnd) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {steps ? (
            <KeyStepper
              soundingKey={soundingChartKey}
              writtenKey={current.key}
              capo={capo}
              onStep={(by) => setSemitones(semitones + by)}
              onReset={() => setSemitones(0)}
            />
          ) : (
            // A chart in plain text cannot be moved; the key it is written in still stands here.
            <span className="font-body text-sm text-ink-muted">
              {!isChordPro && current.key && <>Tono <span className="font-semibold text-key-fg">{formatKey(current.key)}</span></>}
            </span>
          )}
          {toolbarEnd}
        </div>
      )}

      {/* Single key badge for non-ChordPro chart */}
      {!isChordPro && !toolbarEnd && charts.length === 1 && current.key && (
        // Never upper-cased: «F♯m» would read «F♯M», the other key.
        <span className="font-label text-xs tracking-widest px-3 py-1.5 rounded-full border border-accent/40 text-accent inline-block">
          {formatKey(current.key)}
        </span>
      )}

      {isChordPro ? (
        <div
          // Another version is another chart and arrives as one; another key is the same chart, and
          // only its chords move (`ChartLines`).
          key={activeIdx}
          data-chart=""
          className="rounded-xl border border-edge-accent-subtle bg-accent/5 px-5 py-5 overflow-x-auto"
        >
          <ChartLines
            content={current.content}
            semitones={semitones}
            soundingKey={soundingChartKey}
            showChords={showChords}
            step={shown?.step ?? 0}
          />
        </div>
      ) : (
        <pre className={`font-mono leading-relaxed whitespace-pre-wrap break-words rounded-xl border border-edge-accent-subtle bg-accent/5 px-5 py-5 overflow-x-auto ${SONG_PLAIN_CHART_TEXT}`}>
          {current.content}
        </pre>
      )}
    </div>
  );
}
