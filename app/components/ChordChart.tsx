"use client";

import { useState } from "react";
import { formatChord, formatKey } from "@/app/utils/formatKey";
import SegmentedControl from "./ui/SegmentedControl";
import Switch from "./ui/Switch";
import NumberRoll from "./ui/NumberRoll";
import Presence from "./ui/Presence";
import Button from "./ui/Button";
import { useTransposeOptional } from "./song/TransposeProvider";
import { SONG_CHART_TEXT, SONG_PLAIN_CHART_TEXT, saveSongChords } from "@/app/utils/songReading";
import { useSongChords } from "@/app/utils/useSongReading";
import { openingChart } from "@/app/utils/songOpening";
import { rootIndex, semitonesBetween, transposeChord, transposeKey, capoSuggestion, CHORD_RE } from "@/app/utils/transpose";
import { dimRepeatMarkers, LYRIC_EYEBROW } from "@/app/utils/lyricMarkers";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Chart {
  key: string;
  content: string;
}

interface Segment {
  chord?: string;
  lyric: string;
}

// ─── ChordPro parser ─────────────────────────────────────────────────────────

function parseLine(line: string): Segment[] {
  if (!line.includes("[")) return [{ lyric: line }];

  const segments: Segment[] = [];
  let rest = line;

  const firstBracket = rest.indexOf("[");
  if (firstBracket > 0) {
    segments.push({ lyric: rest.slice(0, firstBracket) });
    rest = rest.slice(firstBracket);
  }

  const re = /\[([^\]]+)\]([^[]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    segments.push({ chord: m[1], lyric: m[2] });
  }

  return segments;
}

function stripChords(line: string): string {
  return line.replace(/\[[^\]]+\]/g, "");
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function ChordChart({ charts: stored, defaultKey, songKey }: { charts: Chart[]; defaultKey?: string; songKey?: string }) {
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

      {/* ChordPro controls */}
      {isChordPro && (
        <div className="flex flex-col gap-3">

          {/* Transposition: one step at a time, reading out the sounding key */}
          {nativeIdx >= 0 && (
            <div className="flex items-center gap-2">
              <Button variant="icon" size="lg" aria-label="Bajar medio tono" onClick={() => setSemitones(semitones - 1)}>
                <MinusIcon />
              </Button>
              <span className="brand-key-dial px-3 font-display text-sm" aria-live="polite">
                <NumberRoll value={formatKey(soundingChartKey)} />
              </span>
              <Button variant="icon" size="lg" aria-label="Subir medio tono" onClick={() => setSemitones(semitones + 1)}>
                <PlusIcon />
              </Button>
              <Presence show={semitones !== 0} variant="fade" as="div">
                <Button variant="pill" size="sm" onClick={() => setSemitones(0)}>
                  Original
                </Button>
              </Presence>
            </div>
          )}

          {/* Capo suggestion */}
          {capo && (
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 font-label text-xs uppercase tracking-wide px-2.5 py-1 rounded-full border border-accent/30 text-accent/90"
                title="Posición de capo para tocar con acordes abiertos en la tonalidad seleccionada"
              >
                <CapoIcon />
                <NumberRoll value={capo.fret === 0 ? `Acordes abiertos (${formatKey(capo.shapeKey)})` : `Capo ${capo.fret} · formas de ${formatKey(capo.shapeKey)}`} />
              </span>
            </div>
          )}

          {/* Chord toggle */}
          <div className="flex items-center gap-2">
            <Switch
              size="sm"
              aria-label="Mostrar acordes"
              checked={showChords}
              onChange={saveSongChords}
            />
            <span className="font-label text-xs uppercase tracking-widest text-mono-500 dark:text-mono-400 select-none">
              Acordes
            </span>
          </div>
        </div>
      )}

      {/* Single key badge for non-ChordPro chart */}
      {!isChordPro && charts.length === 1 && current.key && (
        <span className="font-label text-xs uppercase tracking-widest px-3 py-1.5 rounded-full border border-accent/40 text-accent inline-block">
          {formatKey(current.key)}
        </span>
      )}

      {/* Content. The key remounts the chart on every transposition so the CSS fade
          replays — a plain animation, not `motion`, keeps this file outside the
          motion import boundary. */}
      {isChordPro ? (
        <div
          key={`${activeIdx}-${semitones}`}
          className="rounded-xl border border-edge-accent-subtle bg-accent/5 px-5 py-5 overflow-x-auto animate-fade-in"
        >
          {current.content.split("\n").map((line, li) => {
            // Section header: # Estribillo
            if (line.startsWith("# ")) {
              return (
                <p
                  key={li}
                  className={`${LYRIC_EYEBROW} mt-5 mb-1 first:mt-0`}
                >
                  {line.slice(2)}
                </p>
              );
            }

            // Blank line → spacer
            if (!line.trim()) {
              return <div key={li} className="h-1" />;
            }

            const lineHasChords = CHORD_RE.test(line);

            // Plain text line, or chords hidden
            if (!showChords || !lineHasChords) {
              const text = lineHasChords ? stripChords(line) : line;
              if (!text.trim()) return null;
              return (
                <p key={li} className={`font-body leading-snug ${SONG_CHART_TEXT}`}>
                  {dimRepeatMarkers(text)}
                </p>
              );
            }

            // Chord-above-lyric rendering
            const segments = parseLine(line);
            const allLyricsEmpty = segments.every((s) => !s.lyric.trim());
            return (
              <div key={li} className={`flex flex-wrap leading-none ${allLyricsEmpty ? "mb-0" : "mb-1"}`}>
                {segments.map((seg, si) => (
                  <span key={si} className="inline-block align-top">
                    <span data-chord className={`block pr-1.5 font-body font-semibold text-accent leading-tight whitespace-nowrap ${SONG_CHART_TEXT}`}>
                      {seg.chord !== undefined
                        ? formatChord(transposeChord(seg.chord, semitones, soundingChartKey))
                        : " "}
                    </span>
                    {seg.lyric.trim() !== "" && (
                      <span className={`block font-body leading-snug whitespace-pre ${SONG_CHART_TEXT}`}>
                        {seg.lyric}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <pre className={`font-mono leading-relaxed whitespace-pre-wrap break-words rounded-xl border border-edge-accent-subtle bg-accent/5 px-5 py-5 overflow-x-auto ${SONG_PLAIN_CHART_TEXT}`}>
          {current.content}
        </pre>
      )}
    </div>
  );
}

function MinusIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
      <line x1="1" y1="6" x2="11" y2="6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
      <line x1="1" y1="6" x2="11" y2="6" /><line x1="6" y1="1" x2="6" y2="11" />
    </svg>
  );
}

function CapoIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <line x1="6" y1="3" x2="6" y2="21" /><line x1="12" y1="3" x2="12" y2="21" /><line x1="18" y1="3" x2="18" y2="21" />
      <rect x="3" y="9" width="18" height="3.5" rx="1.75" fill="currentColor" stroke="none" />
    </svg>
  );
}
