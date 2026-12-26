"use client";

// Atril: a set on a music stand. One song at a time, in large letters over the whole screen; a tap or a
// pedal turns the page, and after the last page comes the next song of the set. Nothing else is on
// screen, because nothing else is needed with both hands on an instrument.
//
// - A page starts on a whole line (`nextPageTop`): the words are scrolled, never cut in two.
// - The whole set is read when Atril opens. A church's Wi-Fi fails during the service, not before it.
// - Every pedal is a keyboard: page and arrow keys, Space and Enter all turn the page. That is why the
//   focus lives on the words and goes back to them after a tap on a control: Space over a focused
//   «Cerrar» would close the stand mid-song.
// - The key can be moved here too, song by song, for the one that changes on the spot.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PortableText } from "next-sanity";
import type { PortableTextComponents } from "@portabletext/react";
import Button from "@/app/components/ui/Button";
import CueDialog from "@/app/components/ui/CueDialog";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "@/app/components/ui/icons";
import { useStage } from "@/app/context/StageContext";
import type { SongSheetData } from "@/app/context/PlayerContext";
import { formatKey } from "@/app/utils/formatKey";
import { dimRepeatMarkers, LYRIC_EYEBROW } from "@/app/utils/lyricMarkers";
import { groupBySections } from "@/app/utils/lyrics";
import { SONG_LYRIC_TEXT, SONG_PLAIN_CHART_TEXT, SONG_TEXT_VAR } from "@/app/utils/songReading";
import { openingChart } from "@/app/utils/songOpening";
import { splitSongTitle } from "@/app/utils/songTitle";
import {
  nextPageTop,
  prevPageTop,
  readStageText,
  saveStageText,
  stepStageText,
  type SetRunSong,
  type StageLine,
} from "@/app/utils/stage";
import { capoSuggestion, isChordPro, rootIndex, transposeKey } from "@/app/utils/transpose";
import { useSongChords } from "@/app/utils/useSongReading";
import { useWakeLock } from "@/app/utils/useWakeLock";
import ChartLines, { type ChordStep } from "./ChartLines";
import KeyStepper from "./KeyStepper";

type Load = { state: "loading" } | { state: "failed" } | { state: "ready"; song: SongSheetData };

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);
/** A page turn still sliding: a second press counts from where it is going, not from where it is. */
const TURN_MS = 450;

const words: PortableTextComponents = {
  block: {
    normal: ({ children }) => <p data-line="" className={`font-body leading-snug text-ink ${SONG_LYRIC_TEXT}`}>{dimRepeatMarkers(children)}</p>,
    h1: ({ children }) => <p data-line="heading" className={`${LYRIC_EYEBROW} mt-6 mb-1`}>{children}</p>,
    h2: ({ children }) => <p data-line="heading" className={`${LYRIC_EYEBROW} mt-6 mb-1`}>{children}</p>,
    h3: ({ children }) => <p data-line="heading" className={`${LYRIC_EYEBROW} mt-6 mb-1`}>{children}</p>,
  },
};

export default function StageMode() {
  const { stage, closeStage } = useStage();
  return (
    <CueDialog open={!!stage} mode="page" label="Atril" onDismiss={closeStage}>
      {stage && <Stand songs={stage.run.songs} index={stage.index} />}
    </CueDialog>
  );
}

/** The set's songs, each read once and kept while Atril is open. */
function useSongs(songs: SetRunSong[]) {
  const [loads, setLoads] = useState<Record<string, Load>>({});
  const live = useRef(true);
  const read = useCallback(async (id: string) => {
    let next: Load = { state: "failed" };
    try {
      const res = await fetch(`/api/song/${encodeURIComponent(id)}`);
      if (res.ok) next = { state: "ready", song: (await res.json()) as SongSheetData };
    } catch {
      /* no signal: «Reintentar» */
    }
    if (live.current) setLoads((all) => (all[id]?.state === "ready" ? all : { ...all, [id]: next }));
  }, []);
  const ids = useMemo(() => [...new Set(songs.map((s) => s.id))].join(","), [songs]);
  useEffect(() => {
    live.current = true;
    for (const id of ids.split(",")) void read(id);
    return () => { live.current = false; };
  }, [ids, read]);
  const retry = useCallback(
    (id: string) => {
      setLoads((all) => ({ ...all, [id]: { state: "loading" } }));
      void read(id);
    },
    [read],
  );
  return { loads, retry };
}

function Stand({ songs, index }: { songs: SetRunSong[]; index: number }) {
  const { goToSong, closeStage } = useStage();
  const { loads, retry } = useSongs(songs);
  const [size, setSize] = useState(readStageText);
  // The half steps added by hand to each song's opening key, by its place in the set.
  const [moves, setMoves] = useState<Record<number, { by: number; step: ChordStep }>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const turning = useRef<{ top: number; until: number } | null>(null);
  useWakeLock(true);

  // Before the dialog's own entry focus, which would take the first button.
  useEffect(() => scroller.current?.focus({ preventScroll: true }), []);

  const current = songs[index];
  const load = loads[current.id] ?? { state: "loading" as const };
  const before = songs[index - 1];
  const after = songs[index + 1];

  // Every song starts at its top, also when it is reached backwards: a stand has no «last page».
  useEffect(() => {
    turning.current = null;
    scroller.current?.scrollTo({ top: 0 });
  }, [index]);

  const turn = useCallback(
    (by: 1 | -1) => {
      const el = scroller.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const lines: StageLine[] = Array.from(el.querySelectorAll<HTMLElement>("[data-line]"), (line) => {
        const r = line.getBoundingClientRect();
        return {
          top: r.top - box.top + el.scrollTop,
          bottom: r.bottom - box.top + el.scrollTop,
          heading: line.dataset.line === "heading",
        };
      });
      const at = turning.current && turning.current.until > performance.now() ? turning.current.top : el.scrollTop;
      const top = by === 1 ? nextPageTop(lines, at, el.clientHeight) : prevPageTop(lines, at, el.clientHeight);
      if (top === null) {
        if (by === 1 ? after : before) goToSong(index + by);
        return;
      }
      turning.current = { top, until: performance.now() + TURN_MS };
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ top, behavior: still ? "auto" : "smooth" });
    },
    [after, before, goToSong, index],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // A control reached with Tab keeps its own Space and Enter.
      const onControl = e.target instanceof Element && !!e.target.closest("button, a");
      if (onControl && (e.key === " " || e.key === "Enter")) return;
      const by = NEXT_KEYS.has(e.key) ? 1 : PREV_KEYS.has(e.key) ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      // A held key is a finger resting on the pedal, not ten pages.
      if (!e.repeat) turn(by);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turn]);

  const move = moves[index] ?? { by: 0, step: 0 as ChordStep };
  const resize = (by: 1 | -1) => {
    const next = stepStageText(size, by);
    if (next === null) return;
    setSize(next);
    saveStageText(next);
  };

  return (
    // A tap on a control gives the words the focus back (`detail` 0 is a keyboard's own click).
    <div
      className="flex min-h-0 flex-1 flex-col"
      onClick={(e) => { if (e.detail > 0) scroller.current?.focus({ preventScroll: true }); }}
    >
      <div className="flex min-h-[56px] items-center gap-2 border-b border-ink/[0.10] px-2 sm:px-4">
        <Button variant="icon" size="lg" aria-label="Cerrar Atril" onClick={closeStage}>
          <CloseIcon size={18} />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-body text-[17px] font-semibold leading-tight text-ink">{splitSongTitle(current.title).main}</p>
          {songs.length > 1 && <p className="font-body text-xs text-ink-muted">Canción {index + 1} de {songs.length}</p>}
        </div>
        <Button variant="icon" size="lg" aria-label="Letra más chica" disabled={stepStageText(size, -1) === null} onClick={() => resize(-1)}>
          <span aria-hidden className="font-body text-sm font-semibold leading-none">A−</span>
        </Button>
        <Button variant="icon" size="lg" aria-label="Letra más grande" disabled={stepStageText(size, 1) === null} onClick={() => resize(1)}>
          <span aria-hidden className="font-body text-lg font-semibold leading-none">A+</span>
        </Button>
      </div>

      <div
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label={`${splitSongTitle(current.title).main}. Toca a la derecha para avanzar, a la izquierda para volver.`}
        className="min-h-0 flex-1 cursor-pointer overflow-y-auto overscroll-contain px-5 py-5 focus:outline-none sm:px-10"
        style={{ [SONG_TEXT_VAR]: String(size) } as React.CSSProperties}
        onClick={(e) => {
          if ((e.target as Element).closest("button, a")) return;
          if (window.getSelection?.()?.toString()) return;
          const box = e.currentTarget.getBoundingClientRect();
          turn(e.clientX - box.left < box.width / 3 ? -1 : 1);
        }}
      >
        <div key={index} className="mx-auto max-w-4xl animate-fade-in">
          {load.state === "loading" && <p className="py-10 text-center font-body text-ink-muted" role="status">Cargando la canción…</p>}
          {load.state === "failed" && (
            <div className="flex flex-col items-center gap-3 py-10">
              <p className="font-body text-ink-muted" role="alert">No se pudo cargar la canción.</p>
              <Button variant="secondary" size="lg" onClick={() => retry(current.id)}>Reintentar</Button>
            </div>
          )}
          {load.state === "ready" && (
            <StandSong
              song={load.song}
              playKey={current.key}
              move={move}
              onMove={(by, step) => setMoves((all) => ({ ...all, [index]: { by, step } }))}
            />
          )}
        </div>
      </div>

      {songs.length > 1 && (
        <div
          className="flex min-h-[56px] items-center gap-2 border-t border-ink/[0.10] px-2 sm:px-4"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <Button variant="icon" size="lg" aria-label={before ? `Canción anterior: ${splitSongTitle(before.title).main}` : "Canción anterior"} disabled={!before} onClick={() => goToSong(index - 1)}>
            <ChevronLeftIcon size={18} />
          </Button>
          {after ? (
            <button
              type="button"
              onClick={() => goToSong(index + 1)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center justify-end gap-2 rounded-lg px-2 text-right font-body text-[15px] text-ink transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <span className="truncate"><span className="text-ink-muted">Sigue: </span>{splitSongTitle(after.title).main}</span>
              {after.key && <span className="shrink-0 font-semibold text-key-fg">{formatKey(after.key)}</span>}
              <ChevronRightIcon size={18} className="shrink-0" />
            </button>
          ) : (
            <p className="flex-1 pr-2 text-right font-body text-[15px] text-ink-muted">Última canción</p>
          )}
        </div>
      )}
    </div>
  );
}

function StandSong({
  song,
  playKey,
  move,
  onMove,
}: {
  song: SongSheetData;
  playKey: string | null;
  move: { by: number; step: ChordStep };
  onMove: (by: number, step: ChordStep) => void;
}) {
  const showChords = useSongChords();
  const charts = song.chords ?? [];
  const opening = openingChart(charts, playKey, song.key);
  const chart = charts[opening.index];
  const hasWords = (song.body?.length ?? 0) > 0;

  if (!chart) {
    return hasWords ? (
      <>{groupBySections(song.body).map((group, i) => <PortableText key={i} value={group} components={words} />)}</>
    ) : (
      <p className="py-10 text-center font-body text-ink-muted">Esta canción todavía no tiene letra ni acordes.</p>
    );
  }
  if (!isChordPro(chart.content)) {
    // Plain text places its chords with spaces, so each line scrolls sideways before it wraps.
    return (
      <div className="overflow-x-auto">
        {chart.content.split("\n").map((line, i) => (
          <pre key={i} data-line="" className={`font-mono leading-relaxed ${SONG_PLAIN_CHART_TEXT}`}>{line || " "}</pre>
        ))}
      </div>
    );
  }
  const written = chart.key || song.key || "";
  const semitones = (((opening.semitones + move.by) % 12) + 12) % 12;
  const sounding = transposeKey(written, semitones);
  const root = rootIndex(sounding);
  return (
    <>
      {showChords && root >= 0 && (
        <div className="mb-2">
          <KeyStepper
            soundingKey={sounding}
            writtenKey={written}
            capo={capoSuggestion(root)}
            onStep={(by) => onMove(move.by + by, by)}
            onReset={() => onMove(-opening.semitones, semitones <= 6 ? -1 : 1)}
          />
        </div>
      )}
      <ChartLines content={chart.content} semitones={semitones} soundingKey={sounding} showChords={showChords} step={move.step} />
    </>
  );
}
