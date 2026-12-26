"use client";

import { createContext, useContext, useState, useRef, useCallback, useMemo, useEffect, ReactNode } from "react";
import type { PortableTextBody, RehearsalMix } from "@/app/utils/interface";

export interface AudioTrack {
  url: string;
  title: string;
  tone?: string;
  songTitle: string;
  songSlug: string;
}

export interface SongSheetData {
  _id: string;
  title: string;
  author: string;
  slug: string;
  key: string;
  bpm?: string;
  timeSig?: string;
  /** The album cover as a Sanity image URL (`POST_COVER_GROQ`); the sheet sizes it with `songCoverUrl`. */
  cover?: string | null;
  _createdAt?: string;
  body?: PortableTextBody;
  chords?: { key: string; content: string }[];
  audioTracks?: { title: string; tone?: string; audioFileURL: string }[];
  rehearsalMixes?: RehearsalMix[];
  /** The viewer's declared instruments (`teamMembers.instruments`), for preselection. */
  myInstruments?: string[];
  chordsPDF?: { title: string; key: string; chordsURL: string }[];
  lyricsURL?: string;
  history?: SongHistoryEntry[];
}

export interface SongHistoryEntry {
  week: string;
  _type: "featuredSongs" | "saturdarSongs";
  play_key?: string;
  leaders?: { name?: string; photo?: string }[];
  setlist?: { id: string; title?: string; slug?: string; play_key?: string }[];
}

interface PlayerState {
  track: AudioTrack | null;
  isPlaying: boolean;
  /** Asked to play and still waiting for sound: a load, or a stall mid-song. */
  loading: boolean;
}

/** A run of tracks played one after another («Ensayar el setlist»). `null` = one track. */
export interface PlayerQueue {
  tracks: AudioTrack[];
  index: number;
}

/** A part played over and over, in seconds. `b` is null while only its start is marked. */
export interface PlayerLoop {
  a: number;
  b: number | null;
}

/** The speeds of a mix. Below half, a stretched voice stops being one. */
export const PLAYER_RATES = [1, 0.75, 0.5] as const;
export const nextRate = (rate: number): number =>
  PLAYER_RATES[((PLAYER_RATES as readonly number[]).indexOf(rate) + 1) % PLAYER_RATES.length];

/** Shorter than this a part is a double tap, not a phrase. */
const MIN_LOOP_S = 1;

interface PlayerContextValue {
  player: PlayerState;
  /** Counts the tracks that failed with nothing left to move on to. `AudioPlayer` says so in a
   *  toast; it cannot be said here, because this provider sits above the toasts'. */
  loadFailures: number;
  playTrack: (track: AudioTrack) => void;
  queue: PlayerQueue | null;
  /** Start a run at `index`; it advances by itself when each track ends. */
  playQueue: (tracks: AudioTrack[], index?: number) => void;
  /** Next (+1) or previous (-1) track of the run. Previous restarts the current
   *  track when more than 3 s of it have played — the convention every player
   *  keeps, so one press goes back to the top of the song. */
  skip: (delta: 1 | -1) => void;
  togglePlay: () => void;
  closePlayer: (fallback?: HTMLElement | null) => void;
  seek: (fraction: number) => void;
  getAudio: () => HTMLAudioElement | null;
  /** The speed, kept between the mixes of ONE song: the next song starts at its own. */
  rate: number;
  setRate: (rate: number) => void;
  loop: PlayerLoop | null;
  /** The first call marks where the part starts, the second where it ends (and starts repeating it). */
  markLoop: () => void;
  clearLoop: () => void;
  audioReady: boolean;
  sheet: SongSheetData | null;
  sheetLoading: boolean;
  sheetError: boolean;
  sheetPlayKey: string | null;
  /** The song's place in the set it was opened from (`placeInRun`); null when it was not opened from one. */
  sheetPlace: number | null;
  openSheet: (songId: string, playKey?: string, at?: number) => void;
  /** Reads again the song that did not load. */
  retrySheet: () => void;
  closeSheet: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be inside PlayerProvider");
  return ctx;
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioOriginRef = useRef<HTMLElement | null>(null);
  const sheetRequestRef = useRef<{ id: number; controller: AbortController | null }>({ id: 0, controller: null });
  const [player, setPlayer] = useState<PlayerState>({ track: null, isPlaying: false, loading: false });
  const [loadFailures, setLoadFailures] = useState(0);
  // Whether anything is loaded, for the element's `error` listener (registered once): emptying the
  // src on close raises one too, and that is nobody's failure.
  const loadedRef = useRef(false);
  // The song the speed was chosen for. Its slug, not its track: the band's mix and the bass's are one song.
  const songRef = useRef<string | null>(null);
  const [queue, setQueue] = useState<PlayerQueue | null>(null);
  // The `ended` listener is registered once, so it reads the run through a ref.
  const queueRef = useRef<PlayerQueue | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const [rate, setRateState] = useState(1);
  const [loop, setLoopState] = useState<PlayerLoop | null>(null);
  // Read by the `timeupdate` listener, registered once.
  const loopRef = useRef<PlayerLoop | null>(null);
  const setLoop = useCallback((next: PlayerLoop | null) => {
    loopRef.current = next;
    setLoopState(next);
  }, []);
  const [sheet, setSheet] = useState<SongSheetData | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetError, setSheetError] = useState(false);
  const [sheetPlayKey, setSheetPlayKey] = useState<string | null>(null);
  const [sheetPlace, setSheetPlace] = useState<number | null>(null);
  const askedRef = useRef<{ songId: string; playKey?: string; at?: number } | null>(null);

  const setRate = useCallback((next: number) => {
    const el = audioRef.current;
    // Both: loading the next mix resets the speed to the element's default.
    if (el) { el.defaultPlaybackRate = next; el.playbackRate = next; }
    setRateState(next);
  }, []);

  // Load and start one track. A refused `play()` (iOS outside a user gesture, a
  // failed load) leaves the transport showing ▶, never a ‖ over silence.
  const load = useCallback((track: AudioTrack) => {
    const el = audioRef.current;
    if (!el) return;
    // A part belongs to the song it was marked in.
    setLoop(null);
    // So does a slow speed: a run at 0.5× went on at 0.5× through the whole set.
    if (songRef.current !== track.songSlug) setRate(1);
    songRef.current = track.songSlug;
    el.src = track.url;
    loadedRef.current = true;
    setPlayer({ track, isPlaying: true, loading: true });
    startPlayback(el, () => setPlayer(p => (p.track === track ? { ...p, isPlaying: false, loading: false } : p)));
  }, [setLoop, setRate]);

  const setRun = useCallback((next: PlayerQueue | null) => {
    queueRef.current = next;
    setQueue(next);
  }, []);

  // Advancing reuses the SAME <audio> element: a locked phone keeps playing the
  // run, where a fresh element would need a new tap.
  const advance = useCallback((delta: 1 | -1) => {
    const run = queueRef.current;
    if (!run) return false;
    const index = run.index + delta;
    if (index < 0 || index >= run.tracks.length) return false;
    setRun({ tracks: run.tracks, index });
    load(run.tracks[index]);
    return true;
  }, [load, setRun]);

  useEffect(() => {
    const el = new Audio();
    audioRef.current = el;
    setAudioReady(true);
    const onEnd = () => {
      // A part marked up to the very end never reaches the check in `onTime`.
      const part = loopRef.current;
      if (part && part.b !== null) {
        el.currentTime = part.a;
        startPlayback(el, () => setPlayer(p => ({ ...p, isPlaying: false, loading: false })));
        return;
      }
      if (!advance(1)) setPlayer(p => ({ ...p, isPlaying: false, loading: false }));
    };
    // A mix that fails to load mid-run (a 404, a session that expired) moves on to
    // the next song rather than stalling a locked phone in silence. `closePlayer`
    // ends the run BEFORE it empties the src, so its own error never advances. With no
    // next song (one track, or the run's last) the member is told instead.
    const onError = () => {
      if (!loadedRef.current) return;
      if (advance(1)) return;
      setPlayer(p => ({ ...p, isPlaying: false, loading: false }));
      setLoadFailures(n => n + 1);
    };
    const onWaiting = () => setPlayer(p => (p.isPlaying && !p.loading ? { ...p, loading: true } : p));
    const onSound = () => setPlayer(p => (p.loading ? { ...p, loading: false } : p));
    // About four times a second: a phrase comes back within a quarter of a beat or so, close enough
    // to play along with, and a timer of its own would drain a phone on a music stand.
    const onTime = () => {
      const part = loopRef.current;
      if (part && part.b !== null && el.currentTime >= part.b) el.currentTime = part.a;
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("ended", onEnd);
    el.addEventListener("error", onError);
    el.addEventListener("waiting", onWaiting);
    el.addEventListener("playing", onSound);
    el.addEventListener("canplay", onSound);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("ended", onEnd);
      el.removeEventListener("error", onError);
      el.removeEventListener("waiting", onWaiting);
      el.removeEventListener("playing", onSound);
      el.removeEventListener("canplay", onSound);
      el.pause();
      setAudioReady(false);
      audioRef.current = null;
    };
    // `advance` is stable (its deps are stable callbacks), so this runs once: an
    // unstable dep here would tear the shared element down mid-playback.
  }, [advance]);

  const getAudio = useCallback(() => audioRef.current, []);

  // One track from a song's own list: whatever run was playing ends here.
  const playTrack = useCallback((track: AudioTrack) => {
    if (!audioRef.current) return;
    audioOriginRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRun(null);
    load(track);
  }, [load, setRun]);

  const playQueue = useCallback((tracks: AudioTrack[], index = 0) => {
    if (!audioRef.current || tracks.length === 0) return;
    const start = Math.min(Math.max(0, index), tracks.length - 1);
    audioOriginRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRun({ tracks, index: start });
    load(tracks[start]);
  }, [load, setRun]);

  const skip = useCallback((delta: 1 | -1) => {
    const el = audioRef.current;
    if (delta === -1 && el && el.currentTime > 3) {
      // Back to the top leaves the part being repeated; one with only its start marked is still being marked.
      if (loopRef.current?.b != null) setLoop(null);
      el.currentTime = 0;
      return;
    }
    advance(delta);
  }, [advance, setLoop]);

  // Lock-screen and headphone controls for a run: ⏭/⏮ move through the set while
  // the phone is in a pocket. Absent APIs (older WebViews, jsdom) are a no-op.
  const hasRun = queue !== null;
  useEffect(() => {
    if (!hasRun || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { session.setActionHandler(action, handler); } catch { /* unsupported action */ }
    };
    set("nexttrack", () => skip(1));
    set("previoustrack", () => skip(-1));
    return () => {
      set("nexttrack", null);
      set("previoustrack", null);
    };
  }, [hasRun, skip]);

  useEffect(() => {
    if (!player.track || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (typeof MediaMetadata === "undefined") return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: player.track.songTitle,
        artist: [player.track.title, player.track.tone].filter(Boolean).join(" · "),
      });
    } catch { /* unsupported */ }
  }, [player.track]);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !player.track) return;
    if (player.isPlaying) {
      el.pause();
      setPlayer(p => ({ ...p, isPlaying: false, loading: false }));
    } else if (el.error) {
      // A track that failed stays failed until it is loaded again: `play()` alone only refuses.
      load(player.track);
    } else {
      const track = player.track;
      setPlayer(p => ({ ...p, isPlaying: true }));
      startPlayback(el, () => setPlayer(p => (p.track === track ? { ...p, isPlaying: false } : p)));
    }
  }, [player.track, player.isPlaying, load]);

  const closePlayer = useCallback((fallback?: HTMLElement | null) => {
    setRun(null);
    setLoop(null);
    setRateState(1);
    loadedRef.current = false;
    const el = audioRef.current;
    if (el) { el.pause(); el.src = ""; el.defaultPlaybackRate = 1; el.playbackRate = 1; }
    setPlayer({ track: null, isPlaying: false, loading: false });
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try { navigator.mediaSession.metadata = null; } catch { /* unsupported */ }
    }
    const origin = audioOriginRef.current;
    audioOriginRef.current = null;
    const target =
      focusableTarget(origin) ??
      focusableTarget(fallback) ??
      focusableTarget(document.querySelector<HTMLElement>("main[data-route-main]"));
    target?.focus?.({ preventScroll: true });
  }, [setRun, setLoop]);

  const seek = useCallback((fraction: number) => {
    const el = audioRef.current;
    if (!el || !el.duration) return;
    const to = fraction * el.duration;
    // Going somewhere else on purpose ends the part; staying inside it does not. With only one end marked
    // there is no part to leave yet, and the other end may be earlier.
    const part = loopRef.current;
    if (part && part.b !== null && (to < part.a - 0.5 || to >= part.b)) setLoop(null);
    el.currentTime = to;
  }, [setLoop]);

  const markLoop = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    const now = el.currentTime;
    const part = loopRef.current;
    if (!part || part.b !== null) {
      setLoop({ a: now, b: null });
      return;
    }
    // Marked backwards, the two ends change places: what was heard between them is the part.
    const [a, b] = now < part.a ? [now, part.a] : [part.a, now];
    if (b - a < MIN_LOOP_S) return;
    setLoop({ a, b });
    el.currentTime = a;
  }, [setLoop]);

  const clearLoop = useCallback(() => setLoop(null), [setLoop]);

  const openSheet = useCallback(async (songId: string, playKey?: string, at?: number) => {
    askedRef.current = { songId, playKey, at };
    sheetRequestRef.current.controller?.abort();
    const controller = new AbortController();
    const id = sheetRequestRef.current.id + 1;
    sheetRequestRef.current = { id, controller };
    setSheet(null);
    setSheetError(false);
    setSheetLoading(true);
    setSheetPlayKey(playKey ?? null);
    setSheetPlace(at ?? null);
    try {
      const res = await fetch(`/api/song/${encodeURIComponent(songId)}`, { signal: controller.signal });
      if (sheetRequestRef.current.id !== id) return;
      if (res.ok) setSheet(await res.json());
      else setSheetError(true);
    } catch {
      if (controller.signal.aborted || sheetRequestRef.current.id !== id) return;
      setSheetError(true);
    } finally {
      if (sheetRequestRef.current.id === id) {
        setSheetLoading(false);
        sheetRequestRef.current.controller = null;
      }
    }
  }, []);

  const retrySheet = useCallback(() => {
    const asked = askedRef.current;
    if (asked) void openSheet(asked.songId, asked.playKey, asked.at);
  }, [openSheet]);

  const closeSheet = useCallback(() => {
    sheetRequestRef.current.controller?.abort();
    sheetRequestRef.current = { id: sheetRequestRef.current.id + 1, controller: null };
    setSheet(null);
    setSheetLoading(false);
    setSheetError(false);
    setSheetPlayKey(null);
    setSheetPlace(null);
  }, []);

  // Memoize the context value so a new identity is produced only when actual
  // player/sheet state changes — not on every provider render. Without this,
  // every consumer (all ~140 song cards) re-renders on any parent render. The
  // callbacks are already stable (useCallback), so only the state values matter.
  const value = useMemo(
    () => ({ player, loadFailures, playTrack, queue, playQueue, skip, togglePlay, closePlayer, seek, getAudio, audioReady, rate, setRate, loop, markLoop, clearLoop, sheet, sheetLoading, sheetError, sheetPlayKey, sheetPlace, openSheet, retrySheet, closeSheet }),
    [player, loadFailures, playTrack, queue, playQueue, skip, togglePlay, closePlayer, seek, getAudio, audioReady, rate, setRate, loop, markLoop, clearLoop, sheet, sheetLoading, sheetError, sheetPlayKey, sheetPlace, openSheet, retrySheet, closeSheet],
  );

  return (
    <PlayerContext.Provider value={value}>
      {children}
    </PlayerContext.Provider>
  );
}

function startPlayback(el: HTMLAudioElement, onRefused: () => void) {
  try {
    const started = el.play();
    if (started && typeof started.catch === "function") started.catch(onRefused);
  } catch {
    onRefused();
  }
}

function focusableTarget(target: HTMLElement | null | undefined) {
  if (!target || !target.isConnected) return null;
  if (target.hasAttribute("disabled") || target.getAttribute("aria-disabled") === "true") return null;
  return target;
}
