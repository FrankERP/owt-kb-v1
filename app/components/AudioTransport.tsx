"use client";

import { AudioTrack } from "@/app/context/PlayerContext";
import PlayPauseGlyph from "@/app/components/ui/PlayPauseGlyph";
import { formatClock } from "@/app/utils/formatClock";
import { formatKey } from "@/app/utils/formatKey";
import { useScrub } from "@/app/components/song/useScrub";

export default function AudioTransport({
  track,
  isPlaying,
  loading = false,
  rate = 1,
  currentTime,
  duration,
  progress,
  onToggle,
  onSeek,
  onClose,
  queue,
  onSkip,
}: {
  track: AudioTrack;
  isPlaying: boolean;
  /** Asked to play and no sound yet: said in words, beside the song's name. */
  loading?: boolean;
  /** Said only while it is not the song's own: the control that chose it may be a page away. */
  rate?: number;
  currentTime: number;
  duration: number;
  progress: number;
  onToggle: () => void;
  onSeek: (fraction: number) => void;
  onClose: () => void;
  /** Position in a run («Ensayar el setlist»); absent = a single track. */
  queue?: { index: number; total: number } | null;
  onSkip?: (delta: 1 | -1) => void;
}) {
  const { scrub, handlers, swallowClick } = useScrub(duration > 0 ? onSeek : undefined);
  const shownTime = scrub === null ? currentTime : scrub * duration;
  const run = queue && queue.total > 1 && onSkip ? queue : null;
  return (
    <div className="max-w-7xl mx-auto flex items-center gap-3 px-4 py-3">
      {run && (
        <button
          onClick={() => onSkip!(-1)}
          className={SKIP_CLASS}
          aria-label="Canción anterior"
        >
          <SkipIcon direction="back" />
        </button>
      )}
      <button
        onClick={onToggle}
        className="w-11 h-11 rounded-full bg-accent/15 border border-accent/40 flex items-center justify-center text-accent shrink-0 hover:bg-accent/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised-alt active:scale-95 transition-[background-color,transform] duration-fast ease-out-brand"
        aria-label={isPlaying ? `Pausar ${track.songTitle} — ${track.title}` : `Reproducir ${track.songTitle} — ${track.title}`}
      >
        <PlayPauseGlyph playing={isPlaying} size={18} />
      </button>
      {run && (
        <button
          onClick={() => onSkip!(1)}
          disabled={run.index >= run.total - 1}
          className={SKIP_CLASS}
          aria-label="Siguiente canción"
        >
          <SkipIcon direction="forward" />
        </button>
      )}

      <div className="min-w-0 flex-1">
        <div className="mb-2 flex items-baseline gap-2">
          <span className="truncate font-body text-xs font-semibold">{track.songTitle}</span>
          <span className="max-w-[8rem] shrink-0 truncate font-label text-[11px] uppercase tracking-widest text-mono-500">{track.title}</span>
          {track.tone && (
            <span className="shrink-0 font-label text-[11px] text-accent/70">{formatKey(track.tone)}</span>
          )}
          {rate !== 1 && (
            <span className="shrink-0 font-label text-[11px] font-semibold tabular-nums text-accent"><span className="sr-only">Velocidad </span>{rate}×</span>
          )}
          <span role="status" className="shrink-0 font-body text-xs text-ink-muted">{loading ? "Cargando…" : ""}</span>
          {run && (
            <span className="ml-auto shrink-0 font-label text-[11px] tabular-nums text-mono-500">
              <span aria-hidden>{run.index + 1}/{run.total}</span>
              <span className="sr-only">Canción {run.index + 1} de {run.total}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* `min-w`, not `w`: 32px fits "10:32" at normal text and clips it at
              «Máximo», where the same string is ~48px. A minimum keeps the two
              readouts aligned without capping them. */}
          <span className="min-w-8 shrink-0 text-right font-label text-[11px] tabular-nums text-mono-600">
            {formatClock(shownTime)}
          </span>
          <div
            role="slider"
            tabIndex={0}
            aria-label={`Barra de progreso de ${track.songTitle} — ${track.title}`}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(shownTime)}
            aria-valuetext={formatClock(shownTime)}
            // 32 px to grab, 6 px to see: a finger drags the box, and the negative margin gives the row
            // back the height it had.
            className="group -my-3 flex h-8 flex-1 cursor-pointer touch-pan-y select-none items-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised-alt"
            {...handlers}
            onClick={(e) => {
              if (swallowClick()) return;
              const rect = e.currentTarget.getBoundingClientRect();
              onSeek((e.clientX - rect.left) / rect.width);
            }}
            onKeyDown={(e) => {
              if (!duration) return;
              let t: number | null = null;
              if (e.key === "ArrowRight") t = Math.min(duration, currentTime + 5);
              else if (e.key === "ArrowLeft") t = Math.max(0, currentTime - 5);
              else if (e.key === "Home") t = 0;
              else if (e.key === "End") t = duration;
              if (t !== null) {
                e.preventDefault();
                onSeek(t / duration);
              }
            }}
          >
            <div className={`relative w-full overflow-hidden rounded-full bg-accent-deep/60 transition-transform duration-fast ease-out-brand ${scrub === null ? "" : "scale-y-150"} h-1.5`}>
              <div
                data-progress-fill
                // Under a finger the fill is the finger; the easing is for the audio's own ticks.
                className={`h-full w-full origin-left bg-accent group-hover:bg-accent/80 ${scrub === null ? "transition-transform duration-fast ease-out-brand" : ""}`}
                style={{ transform: `scaleX(${scrub ?? progress})` }}
              />
            </div>
          </div>
          <span className="min-w-8 shrink-0 font-label text-[11px] tabular-nums text-mono-600">
            {formatClock(duration)}
          </span>
        </div>
      </div>

      <button
        onClick={onClose}
        className="-mr-1 shrink-0 rounded-lg p-2 text-mono-500 transition-colors hover:bg-surface-lift/5 hover:text-mono-300"
        aria-label={`Cerrar reproductor de ${track.songTitle} — ${track.title}`}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

const SKIP_CLASS =
  "-mx-1 shrink-0 rounded-lg p-2 text-mono-500 transition-colors hover:bg-surface-lift/5 hover:text-accent disabled:opacity-30 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

function SkipIcon({ direction }: { direction: "back" | "forward" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {direction === "back"
        ? <><polygon points="19 20 9 12 19 4 19 20" /><line x1="5" y1="19" x2="5" y2="5" /></>
        : <><polygon points="5 4 15 12 5 20 5 4" /><line x1="19" y1="5" x2="19" y2="19" /></>}
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
