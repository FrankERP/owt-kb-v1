"use client";

import type { ReactNode } from "react";
import { formatKey } from "@/app/utils/formatKey";
import SegmentedControl from "./ui/SegmentedControl";
import ChartLines from "./song/ChartLines";
import ChordsHidden from "./song/ChordsHidden";
import KeyStepper from "./song/KeyStepper";
import { useOpenChart, type Chart } from "./song/useOpenChart";
import { SONG_PLAIN_CHART_TEXT } from "@/app/utils/songReading";
import { useSongChords } from "@/app/utils/useSongReading";
import { capoSuggestion, rootIndex } from "@/app/utils/transpose";

export default function ChordChart({
  charts: stored,
  defaultKey,
  songKey,
  place,
  toolbarEnd,
}: {
  charts: Chart[];
  /** The service's key. */
  defaultKey?: string;
  songKey?: string;
  /** `keyPlace`: the key moved here is the one Atril opens in, and the other way round. */
  place?: string;
  /** What else stands on the chart's one row of controls, at its end («Atril»). */
  toolbarEnd?: ReactNode;
}) {
  const { charts, index, chart, chordPro, movable, semitones, soundingKey, step, home, setSemitones, openChart } = useOpenChart({
    charts: stored,
    playKey: defaultKey,
    songKey,
    place,
  });
  const showChords = useSongChords();

  if (!chart) return null;

  const steps = movable && showChords;
  const hidden = chordPro && !showChords;

  return (
    <div className="space-y-4 max-w-3xl mx-auto">

      {/* Chart tabs */}
      {charts.length > 1 && (
        <SegmentedControl
          label="Versión"
          value={String(index)}
          onChange={(v) => openChart(Number(v))}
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
      {(steps || hidden || toolbarEnd) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {steps ? (
            <KeyStepper
              soundingKey={soundingKey}
              home={home}
              capo={capoSuggestion(rootIndex(soundingKey))}
              onStep={(by) => setSemitones(semitones + by)}
              onReset={() => setSemitones(home.semitones)}
            />
          ) : hidden ? (
            <ChordsHidden />
          ) : (
            // A chart in plain text cannot be moved; the key it is written in still stands here.
            <span className="font-body text-sm text-ink-muted">
              {!chordPro && chart.key && <>Tono <span className="font-semibold text-key-fg">{formatKey(chart.key)}</span></>}
            </span>
          )}
          {toolbarEnd}
        </div>
      )}

      {/* Single key badge for non-ChordPro chart */}
      {!chordPro && !toolbarEnd && charts.length === 1 && chart.key && (
        // Never upper-cased: «F♯m» would read «F♯M», the other key.
        <span className="font-label text-xs tracking-widest px-3 py-1.5 rounded-full border border-accent/40 text-accent inline-block">
          {formatKey(chart.key)}
        </span>
      )}

      {chordPro ? (
        <div
          // Another version is another chart and arrives as one; another key is the same chart, and
          // only its chords move (`ChartLines`).
          key={index}
          data-chart=""
          className="rounded-xl border border-edge-accent-subtle bg-accent/5 px-5 py-5 overflow-x-auto"
        >
          <ChartLines
            content={chart.content}
            semitones={semitones}
            soundingKey={soundingKey}
            showChords={showChords}
            step={step}
          />
        </div>
      ) : (
        <pre className={`font-mono leading-relaxed whitespace-pre-wrap break-words rounded-xl border border-edge-accent-subtle bg-accent/5 px-5 py-5 overflow-x-auto ${SONG_PLAIN_CHART_TEXT}`}>
          {chart.content}
        </pre>
      )}
    </div>
  );
}
