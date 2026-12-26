"use client";

// The rehearsal player's waveform: the ISOLATED instrument's envelope (600
// peaks from abletonnl's manifest, spec §5) drawn as bars, the `active` spans
// painted in the accent so a member sees where their part sounds, and the
// playhead. One canvas per row; it redraws on resize, progress or theme
// change. Colours come from `resolvedThemeColour` — a canvas cannot read
// Tailwind classes, and it cannot read `var()` either: `themeColour`'s
// `rgb(var(--accent-rgb) / a)` is invalid as a `fillStyle`, the context keeps
// its default black, and the wave shipped black (2026-10-23). The triplets are
// resolved from the canvas's computed style on every draw, so a theme change
// repaints with the next tick. Seeking is a drag or a tap (`useScrub`), or ←/→ (5 %).
import { useCallback, useEffect, useRef } from "react";
import { isActiveAt, seekFractionAt, seekStep, waveformBars } from "@/app/utils/rehearsalMixes";
import { resolvedThemeColour } from "@/app/utils/themeColour";
import ScrubMarks from "./ScrubMarks";
import { useScrub } from "./useScrub";

const BAR_W = 2;
const GAP = 1;

export default function Waveform({
  peaks, active, duration, progress: heard, label, onSeek, loop, className = "",
}: {
  peaks: number[];
  active?: { s: number; e: number }[];
  duration: number;
  progress: number;
  label: string;
  onSeek?: (fraction: number) => void;
  /** The part being repeated, in seconds. */
  loop?: { a: number; b: number | null } | null;
  className?: string;
}) {
  const { scrub, handlers, swallowClick } = useScrub(onSeek);
  // Under a finger the wave paints up to the finger; the sound moves when it lifts.
  const progress = scrub ?? heard;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    // Assigning width/height resets the canvas's 2D transform, which is why
    // ctx.scale(dpr, dpr) below never accumulates across redraws.
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    const accent = (a?: number) => resolvedThemeColour(canvas, "--accent-rgb", a);
    const rest = resolvedThemeColour(canvas, "--mono-400-rgb", 0.45);
    // No resolvable token (a detached canvas, a test) → draw nothing rather than
    // a wave in whatever colour the context happened to hold.
    if (!accent() || !rest) return;
    const bars = Math.max(1, Math.floor(w / (BAR_W + GAP)));
    const values = waveformBars(peaks, bars);
    const playedUntil = progress * w;
    for (let i = 0; i < bars; i++) {
      const x = i * (BAR_W + GAP);
      const seconds = duration > 0 ? ((i + 0.5) / bars) * duration : -1;
      const on = seconds >= 0 && isActiveAt(active, seconds);
      const played = x <= playedUntil;
      // Grey ahead of the playhead, the accent behind it — the wave «se va
      // pintando cian» (Frank, 2026-10-23). The accent spans stay the
      // brightest, and ahead of the playhead they alone carry colour, so
      // «where my part sounds» still reads at a glance.
      ctx.fillStyle = (played ? accent(on ? 1 : 0.6) : on ? accent(0.4) : rest) as string;
      const bh = Math.max(2, values[i] * (h - 2));
      ctx.fillRect(x, (h - bh) / 2, BAR_W, bh);
    }
    // playhead — only once playback has started; an idle row at progress 0
    // should show no line at x=0.
    if (progress > 0) {
      ctx.fillStyle = accent() as string;
      ctx.fillRect(Math.min(w - 1, playedUntil), 0, 1, h);
    }
  }, [peaks, active, duration, progress]);

  // `draw` changes on every progress tick (cheap: redraw the canvas), but the
  // ResizeObserver itself must not be torn down and recreated that often —
  // disconnecting/reobserving every tick is wasted work and can miss a resize
  // that lands mid-cycle. So the observer is created ONCE ([] deps) and calls
  // through a ref that always holds the latest `draw`.
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
    draw();
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // The seek maths is `rehearsalMixes.ts`'s, shared with `SeekBar` (Enter/Space's
  // synthetic click never seeks to 0; ←/→ step 5 %).
  const seekFromEvent = (e: React.MouseEvent<HTMLElement>) => {
    if (!onSeek || swallowClick()) return;
    const f = seekFractionAt(e.clientX, e.detail, e.currentTarget.getBoundingClientRect());
    if (f !== null) onSeek(f);
  };
  const seekFromKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!onSeek) return;
    const f = seekStep(progress, e.key);
    if (f !== null) { e.preventDefault(); onSeek(f); }
  };

  if (!onSeek) {
    return (
      <div className={className}>
        <canvas ref={canvasRef} role="img" aria-label={label} className="block h-10 w-full" />
      </div>
    );
  }
  // The button is the ONLY accessible node here — a nested role="img" with
  // its own aria-label would give assistive tech two nodes announcing the
  // same label. The canvas is purely decorative in this branch.
  return (
    <button
      type="button"
      aria-label={label}
      {...handlers}
      onClick={seekFromEvent}
      onKeyDown={seekFromKey}
      className={`relative block w-full cursor-pointer touch-pan-y rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${className}`}
    >
      <canvas ref={canvasRef} aria-hidden="true" className="block h-10 w-full" />
      <ScrubMarks scrub={scrub} duration={duration} loop={loop} />
    </button>
  );
}
