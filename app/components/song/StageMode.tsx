"use client";

// Atril: a set on a music stand. One song at a time, in large letters over the whole screen; a tap or a
// pedal turns the page, and after the last page comes the next song of the set. Nothing else is on
// screen, because nothing else is needed with both hands on an instrument.
//
// - A page starts on a whole line (`nextPageTop`): the words are scrolled, never cut in two. The song's end
//   carries the room its last page needs, or the browser would stop short and start it mid-line; and the
//   line at the top stays there when the letters change size or the screen turns (`settle`).
// - The whole set is read when Atril opens. A church's Wi-Fi fails during the service, not before it.
// - Every pedal is a keyboard: page and arrow keys, Space and Enter all turn the page. That is why the
//   focus lives on the words and goes back to them after a tap on a control: Space over a focused
//   «Cerrar» would close the stand mid-song.
// - The key can be moved here too, for the song that changes on the spot. It is the key of the song's own
//   page (`songKeys.ts`): Atril opens in the version and key that were on screen, and leaves its own behind.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { keyPlace, soundingKeyOf } from "@/app/utils/songKeys";
import { SONG_LYRIC_TEXT, SONG_PLAIN_CHART_TEXT, SONG_TEXT_VAR } from "@/app/utils/songReading";
import { splitSongTitle } from "@/app/utils/songTitle";
import {
  countStageHint,
  lastPageTop,
  nextPageTop,
  prevPageTop,
  readStageHint,
  readStageText,
  saveStageText,
  stepStageText,
  topLineAt,
  type SetRunSong,
  type StageLine,
} from "@/app/utils/stage";
import { capoSuggestion, rootIndex } from "@/app/utils/transpose";
import { useSongChords } from "@/app/utils/useSongReading";
import { usePicked } from "@/app/utils/useSongSeat";
import { useWakeLock } from "@/app/utils/useWakeLock";
import ChartLines from "./ChartLines";
import ChordsHidden from "./ChordsHidden";
import KeyStepper from "./KeyStepper";
import { useOpenChart } from "./useOpenChart";

type Load = { state: "loading" } | { state: "failed" } | { state: "ready"; song: SongSheetData };
const LOADING: Load = { state: "loading" };

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);
/** A page turn still sliding: a second press counts from where it is going, not from where it is. */
const TURN_MS = 450;
/** A read still waiting after this will not come: the person is told and can ask again. */
const READ_LIMIT_MS = 12_000;
/** How long a new device is told where to tap. */
const HINT_MS = 3000;

const heading = ({ children }: { children?: React.ReactNode }) => (
  <p data-line="heading" className={`${LYRIC_EYEBROW} mt-6 mb-1`}>{children}</p>
);

const words: PortableTextComponents = {
  block: {
    normal: ({ children }) => <p data-line="" className={`font-body leading-snug text-ink ${SONG_LYRIC_TEXT}`}>{dimRepeatMarkers(children)}</p>,
    h1: heading,
    h2: heading,
    h3: heading,
    h4: heading,
  },
  types: {
    // A picture is one more line of the song: whole on its page, so never taller than one.
    image: ({ value }: { value?: { url?: string | null; alt?: string | null } }) =>
      value?.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- the CDN sizes it; `next/image` needs a size nobody stored
        <img data-line="" src={`${value.url}?w=1400&fit=max&auto=format`} alt={value.alt ?? ""} className="my-3 max-h-[70dvh] max-w-full rounded-xl object-contain" />
      ) : null,
  },
};

export default function StageMode() {
  const { stage, closeStage, openerRef } = useStage();
  return (
    // The opener is told, not found: the words take the focus before the dialog looks at who had it.
    <CueDialog open={!!stage} mode="page" label="Atril" onDismiss={closeStage} restoreFocusRef={openerRef}>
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
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), READ_LIMIT_MS);
    try {
      const res = await fetch(`/api/song/${encodeURIComponent(id)}`, { signal: limit.signal });
      if (res.ok) next = { state: "ready", song: (await res.json()) as SongSheetData };
    } catch {
      /* no signal, or too little of it: «Intentar de nuevo» */
    }
    clearTimeout(timer);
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
      setLoads((all) => ({ ...all, [id]: LOADING }));
      void read(id);
    },
    [read],
  );
  return { loads, retry };
}

/** The key a song of the set sounds in: its chart's on the stand, or the set's own until it is read. */
function useSoundingKey(song: SetRunSong, load: Load | undefined): string | null {
  const pick = usePicked(keyPlace(song.id, song.key));
  return load?.state === "ready" ? soundingKeyOf(load.song, song.key, pick) : song.key;
}

/** The lines of the song as they were laid out, in the scroller's own coordinates. */
function measure(el: HTMLElement): StageLine[] {
  const box = el.getBoundingClientRect();
  return Array.from(el.querySelectorAll<HTMLElement>("[data-line]"), (line) => {
    const r = line.getBoundingClientRect();
    return {
      top: r.top - box.top + el.scrollTop,
      bottom: r.bottom - box.top + el.scrollTop,
      heading: line.dataset.line === "heading",
    };
  });
}

function Stand({ songs, index }: { songs: SetRunSong[]; index: number }) {
  const { goToSong, closeStage } = useStage();
  const { loads, retry } = useSongs(songs);
  const [size, setSize] = useState(readStageText);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const turning = useRef<{ top: number; until: number } | null>(null);
  /** The line at the top of the page; 0 is the top of the song, whatever stands over its first line. */
  const topLine = useRef(0);
  /** Reached backwards: the song opens on its last page, once it is there to be measured. */
  const toEnd = useRef(false);
  useWakeLock(true);

  // Before the dialog's own entry focus, which would take the first button.
  useEffect(() => scroller.current?.focus({ preventScroll: true }), []);

  const current = songs[index];
  const load = loads[current.id] ?? LOADING;
  const key = useSoundingKey(current, load);
  const before = songs[index - 1];
  const after = songs[index + 1];
  const title = splitSongTitle(current.title).main;

  const go = useCallback(
    (to: number, end = false) => {
      toEnd.current = end;
      goToSong(to);
    },
    [goToSong],
  );

  // After anything that lays the song out again (its words arriving, the letter size, the key, a turn of the
  // screen): the end gets the room its last page needs, and the line that was at the top goes back to it.
  const settle = useCallback(() => {
    const el = scroller.current;
    if (!el || !content.current || !room.current) return;
    const lines = measure(el);
    if (lines.length === 0) return;
    const last = lastPageTop(lines, el.clientHeight);
    const end = content.current.getBoundingClientRect().bottom - el.getBoundingClientRect().top + el.scrollTop;
    room.current.style.height = `${last > 0 ? Math.max(0, last + el.clientHeight - end) : 0}px`;
    let top: number | null = null;
    if (toEnd.current) {
      toEnd.current = false;
      top = last;
      topLine.current = topLineAt(lines, last);
    } else if (topLine.current > 0) {
      top = lines[Math.min(topLine.current, lines.length - 1)].top;
    }
    if (top !== null && Math.abs(el.scrollTop - top) > 1) {
      turning.current = null;
      el.scrollTop = top;
    }
  }, []);

  useLayoutEffect(() => {
    turning.current = null;
    topLine.current = 0;
    if (scroller.current) scroller.current.scrollTop = 0;
    if (room.current) room.current.style.height = "0px";
    settle();
  }, [index, load.state, settle]);

  useLayoutEffect(settle, [size, settle]);

  // The observer runs after the new layout and before it is painted, and before the scroll event that a
  // clamped page sends, so what it reads as «the top line» is still the one from before.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(settle);
    if (scroller.current) watch.observe(scroller.current);
    if (content.current) watch.observe(content.current);
    return () => watch.disconnect();
  }, [settle]);

  const sliding = () => !!turning.current && turning.current.until > performance.now();

  const turn = useCallback(
    (by: 1 | -1) => {
      const el = scroller.current;
      if (!el) return;
      toEnd.current = false;
      const lines = measure(el);
      const at = turning.current && turning.current.until > performance.now() ? turning.current.top : el.scrollTop;
      const top = by === 1 ? nextPageTop(lines, at, el.clientHeight) : prevPageTop(lines, at, el.clientHeight);
      if (top === null) {
        if (by === 1 ? after : before) go(index + by, by === -1);
        return;
      }
      turning.current = { top, until: performance.now() + TURN_MS };
      topLine.current = topLineAt(lines, top);
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ top, behavior: still ? "auto" : "smooth" });
    },
    [after, before, go, index],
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
      // A phone on its side has its camera over one end of the line. The foot, when there is one, clears the
      // home bar itself, so its colour reaches the edge.
      style={{
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: songs.length > 1 ? undefined : "env(safe-area-inset-bottom)",
      }}
      onClick={(e) => { if (e.detail > 0) scroller.current?.focus({ preventScroll: true }); }}
    >
      <div className="flex min-h-[56px] items-center gap-2 border-b border-ink/[0.10] px-2 sm:px-4">
        <Button variant="icon" size="lg" aria-label="Cerrar Atril" onClick={closeStage}>
          <CloseIcon size={18} />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-body text-[17px] font-semibold leading-tight text-ink">{title}</h2>
          {(songs.length > 1 || key) && (
            <p className="font-body text-[13px] leading-tight text-ink-muted">
              {songs.length > 1 && `${index + 1} de ${songs.length}`}
              {songs.length > 1 && key && " · "}
              {key && <span className="font-semibold text-key-fg">{formatKey(key)}</span>}
            </p>
          )}
        </div>
        <Button variant="icon" size="lg" aria-label="Letra más chica" disabled={stepStageText(size, -1) === null} onClick={() => resize(-1)}>
          <span aria-hidden className="font-body text-sm font-semibold leading-none">A−</span>
        </Button>
        <Button variant="icon" size="lg" aria-label="Letra más grande" disabled={stepStageText(size, 1) === null} onClick={() => resize(1)}>
          <span aria-hidden className="font-body text-lg font-semibold leading-none">A+</span>
        </Button>
        {/* The pedal turned the last page: who does not see the screen is told which song this is. */}
        <span className="sr-only" aria-live="polite">{songs.length > 1 ? `${title}, ${index + 1} de ${songs.length}` : ""}</span>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div
          ref={scroller}
          tabIndex={0}
          role="region"
          aria-label={`${title}. Toca a la derecha para avanzar, a la izquierda para volver.`}
          className="min-w-0 flex-1 cursor-pointer overflow-y-auto overscroll-contain px-5 pt-5 focus:outline-none sm:px-10"
          style={{ [SONG_TEXT_VAR]: String(size) } as React.CSSProperties}
          onScroll={(e) => {
            if (!sliding()) topLine.current = topLineAt(measure(e.currentTarget), e.currentTarget.scrollTop);
          }}
          onClick={(e) => {
            if ((e.target as Element).closest("button, a")) return;
            if (window.getSelection?.()?.toString()) return;
            const box = e.currentTarget.getBoundingClientRect();
            turn(e.clientX - box.left < box.width / 3 ? -1 : 1);
          }}
        >
          <div ref={content} className="flow-root pb-5">
            <div key={index} className="mx-auto max-w-4xl animate-fade-in">
              {load.state === "loading" && <p className="py-10 text-center font-body text-ink-muted" role="status">Cargando la canción…</p>}
              {load.state === "failed" && (
                <div className="flex flex-col items-center gap-3 py-10">
                  <p className="font-body text-ink-muted" role="alert">No se pudo cargar la canción.</p>
                  <Button variant="secondary" size="lg" onClick={() => retry(current.id)}>Intentar de nuevo</Button>
                </div>
              )}
              {load.state === "ready" && <StandSong song={load.song} playKey={current.key} place={keyPlace(current.id, current.key)} />}
            </div>
          </div>
          <div ref={room} aria-hidden data-stage-room="" />
        </div>
        <TapHint />
      </div>

      {songs.length > 1 && (
        <div
          className="flex min-h-[56px] items-center gap-2 border-t border-ink/[0.10] px-2 sm:px-4"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <Button variant="icon" size="lg" aria-label={before ? `Canción anterior: ${splitSongTitle(before.title).main}` : "Canción anterior"} disabled={!before} onClick={() => go(index - 1)}>
            <ChevronLeftIcon size={18} />
          </Button>
          {after ? (
            <button
              type="button"
              onClick={() => go(index + 1)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center justify-end gap-2 rounded-lg px-2 text-right font-body text-[15px] text-ink transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <span className="truncate"><span className="text-ink-muted">Sigue: </span>{splitSongTitle(after.title).main}</span>
              <NextKey song={after} load={loads[after.id]} />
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

function NextKey({ song, load }: { song: SetRunSong; load: Load | undefined }) {
  const key = useSoundingKey(song, load);
  return key ? <span className="shrink-0 font-semibold text-key-fg">{formatKey(key)}</span> : null;
}

/**
 * Where to tap, the first two times Atril opens on a device: nothing else on the screen says that the words
 * are the control. It takes no taps itself, so one on it does what it says, and it is not read aloud: the
 * region's own name already says it.
 */
function TapHint() {
  const [shown, setShown] = useState(readStageHint);
  useEffect(() => {
    if (!shown) return;
    countStageHint();
    const hide = () => setShown(false);
    const timer = setTimeout(hide, HINT_MS);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", hide, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("keydown", hide, true);
    };
  }, [shown]);
  if (!shown) return null;
  const label = "rounded-xl bg-surface-raised px-3 py-2 text-center font-body text-[17px] font-semibold text-ink shadow-lg";
  return (
    <div aria-hidden data-stage-hint="" className="pointer-events-none absolute inset-0 flex animate-fade-in [animation-duration:var(--motion-base)]">
      <div className="flex w-1/3 items-center justify-center border-r border-accent/40 bg-accent/10 px-2">
        <span className={label}>Atrás</span>
      </div>
      <div className="flex flex-1 items-center justify-center bg-accent/20 px-2">
        <span className={label}>
          Toca para avanzar
          <span className="mt-0.5 block text-[13px] font-normal text-ink-muted">También con pedal o teclado</span>
        </span>
      </div>
    </div>
  );
}

function StandSong({ song, playKey, place }: { song: SongSheetData; playKey: string | null; place: string }) {
  const showChords = useSongChords();
  const { chart, chordPro, movable, semitones, soundingKey, step, home, setSemitones } = useOpenChart({
    charts: song.chords ?? [],
    playKey,
    songKey: song.key,
    place,
  });
  const hasWords = (song.body?.length ?? 0) > 0;

  if (!chart) {
    return hasWords ? (
      <>{groupBySections(song.body).map((group, i) => <PortableText key={i} value={group} components={words} />)}</>
    ) : (
      <p className="py-10 text-center font-body text-ink-muted">Esta canción todavía no tiene letra ni acordes.</p>
    );
  }
  if (!chordPro) {
    // Plain text places its chords with spaces, so each line scrolls sideways before it wraps.
    return (
      <div className="overflow-x-auto">
        {chart.content.split("\n").map((line, i) => (
          <pre key={i} data-line="" className={`font-mono leading-relaxed ${SONG_PLAIN_CHART_TEXT}`}>{line || " "}</pre>
        ))}
      </div>
    );
  }
  return (
    <>
      {!showChords ? (
        <div className="mb-2"><ChordsHidden /></div>
      ) : movable && (
        <div className="mb-2">
          <KeyStepper
            soundingKey={soundingKey}
            home={home}
            capo={capoSuggestion(rootIndex(soundingKey))}
            onStep={(by) => setSemitones(semitones + by)}
            onReset={() => setSemitones(home.semitones)}
          />
        </div>
      )}
      <ChartLines content={chart.content} semitones={semitones} soundingKey={soundingKey} showChords={showChords} step={step} />
    </>
  );
}
