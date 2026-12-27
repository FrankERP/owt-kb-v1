"use client";

// Hands-free lyrics (R4, ruling 6): the Letra section scrolls itself at the
// song's own tempo, so a player holding an instrument never has to reach for the
// page. The model is deliberately the WINDOW — `window.scrollTo(0, y)` on every
// frame — and never a transform on the section: a transformed ancestor becomes
// the containing block for every `position: fixed` descendant (ADR-0031), and
// the audio transport, the toasts and the song FAB all live inside this route.
//
// The clock is `requestAnimationFrame`, never `setInterval`: a timer keeps
// firing in a backgrounded tab and the page returns having leapt. `dt` is the
// gap between two real frame timestamps, clamped to 50 ms so even a dropped
// frame moves the page by at most one slow step.
//
// Speed comes from `autoscrollPxPerSecond` (neutral, shared with the tempo
// pill): the section's measured height divided by how long the lyrics take at
// `BEATS_PER_LINE` per line, clamped to a readable band.
//
// The pill is NOT OFFERED when the Letra section already fits the viewport (F3,
// after the simulator look): the run's own end check is true on its first frame
// for a short lyric, so the control toggled itself off the instant it was tapped
// and read as broken. Measured on mount and on `resize` against the same bottom
// inset the run uses, plus the section's `scroll-margin-top` — the line the
// sticky bar parks it at, which is where an autoscroll would actually start.

//
// While it is on, a small bar stays fixed at the bottom (Fable review 2026-12-23): the
// pill scrolls away with the section's title, so mid-song there was no way to pause or
// slow down without scrolling back up to find it. Slower, pause, faster, stop.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "@/app/components/ui/Button";
import PlayPauseGlyph from "@/app/components/ui/PlayPauseGlyph";
import { CloseIcon } from "@/app/components/ui/icons";
import { autoscrollPxPerSecond, stepAutoscrollRate } from "@/app/utils/practice";

/** Largest gap a single frame may advance, ms — a background tab must not leap. */
const MAX_FRAME_MS = 50;
/** Frames after a resume that re-seed from `window.scrollY` — iOS momentum keeps
 *  moving the page after the finger is gone, and `scrollend` is not everywhere. */
const RESEED_FRAMES = 3;
/** A lift that waits on `scrollend` arms this as a backstop: some browsers expose
 *  `onscrollend` but never fire it for a given gesture (observed on momentum
 *  scrolls cut short), which would otherwise strand the run paused with the pill
 *  still reading «Detener». Cleared the moment `scrollend` actually arrives. */
const SCROLLEND_FALLBACK_MS = 400;

/** The gap between the bar and whatever it stands on. */
const BAR_GAP_PX = 12;

/** Furniture covering the bottom of the viewport: the phone tab bar publishes its
 *  MEASURED height as `--bottom-nav-h`, the audio transport sits on top of it, and this
 *  control's own bar, while it shows, on top of both.
 *  Shared by the run loop and by the "is there anything to scroll?" measurement so
 *  the two can never disagree about where the page ends. */
function bottomInsetPx(): number {
  const navH =
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bottom-nav-h")) || 0;
  const transportH = document.querySelector(".audio-player")?.getBoundingClientRect().height ?? 0;
  const barH = document.querySelector("[data-autoscroll-bar]")?.getBoundingClientRect().height ?? 0;
  return navH + transportH + (barH > 0 ? barH + BAR_GAP_PX : 0);
}

export default function LyricsAutoscroll({
  targetId,
  bpm,
  lines,
}: {
  targetId: string;
  bpm: number | null;
  lines: number;
}) {
  const [mode, setMode] = useState<"off" | "running" | "paused">("off");
  const running = mode === "running";
  const [rate, setRate] = useState(1);
  // The frame loop reads the speed here, so changing it never tears the run down.
  const rateRef = useRef(rate);
  useEffect(() => { rateRef.current = rate; }, [rate]);
  // Starts hidden and appears once the section has been measured, never the other
  // way round: a pill that is offered and then withdrawn is the same "broken
  // control" this fix exists to remove, and there is nothing to measure before
  // hydration anyway.
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const measure = () => {
      const el = document.getElementById(targetId);
      if (!el) {
        setScrollable(false);
        return;
      }
      // The section's top lands at the sticky-bar line, which is exactly what its
      // `scroll-margin-top` encodes — so the room a run actually has is the
      // viewport minus that line and minus the bottom furniture.
      const stickyTop = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      setScrollable(el.offsetHeight > window.innerHeight - bottomInsetPx() - stickyTop);
    };
    measure();
    // Cheap enough to re-run on every resize: one layout read, and a rotation or
    // a text-size change genuinely moves the answer.
    window.addEventListener("resize", measure);
    // «A−»/«A+» change the section's height with no resize of the window.
    const el = document.getElementById(targetId);
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (el) ro?.observe(el);
    return () => {
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [targetId]);

  useEffect(() => {
    if (!running) return;
    const el = document.getElementById(targetId);
    if (!el) {
      setMode("off");
      return;
    }

    // Measured at start and again only when the section's height changes (the text
    // size), never per frame: that would be a layout read per frame.
    let speed = autoscrollPxPerSecond(el.offsetHeight, lines, bpm);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => { speed = autoscrollPxPerSecond(el.offsetHeight, lines, bpm); })
        : null;
    ro?.observe(el);
    // The last line has to clear the furniture that covers the bottom of the
    // viewport, not the viewport's own edge: the phone tab bar publishes its
    // MEASURED height as `--bottom-nav-h`, and the audio transport sits on top
    // of it. Re-read at every resume — the transport appears the moment someone
    // taps play, mid-run.
    let bottomInset = 0;
    const measureBottomInset = () => {
      bottomInset = bottomInsetPx();
    };
    measureBottomInset();
    let y = window.scrollY;
    let last: number | null = null;
    let frame: number | null = null;
    let finished = false;
    let reseed = 0;
    let touching = false;
    let userScrolled = false;
    let scrollEndFallback: number | null = null;

    const clearScrollEndFallback = () => {
      if (scrollEndFallback !== null) {
        window.clearTimeout(scrollEndFallback);
        scrollEndFallback = null;
      }
    };

    const step = (now: number) => {
      // Momentum outlives the finger, so the first frames after a resume take
      // the page's own position rather than the offset the pause froze. Only
      // the first few: reading `scrollY` every frame would stall at low speeds,
      // where a sub-pixel advance rounds back to the same integer scroll offset.
      if (reseed > 0) {
        reseed -= 1;
        y = window.scrollY;
      }
      // The first frame has no predecessor to subtract — it only seeds the
      // clock, so the loop never starts with an arbitrary jump.
      const dt = last === null ? 0 : Math.min(MAX_FRAME_MS, now - last);
      last = now;
      y += (speed * rateRef.current * dt) / 1000;
      window.scrollTo(0, y);

      // The page's own end counts too: with the lyrics last on the page there may be no
      // room left to bring their last line above the furniture, and the run would never end.
      const pageH = document.documentElement.scrollHeight;
      const pageDone = pageH > window.innerHeight && window.scrollY + window.innerHeight >= pageH - 1;
      if (pageDone || el.getBoundingClientRect().bottom <= window.innerHeight - bottomInset) {
        frame = null;
        finished = true;
        setMode("off");
        return;
      }
      frame = requestAnimationFrame(step);
    };

    const pause = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      last = null;
    };
    const resume = () => {
      clearScrollEndFallback();
      // `touching` is checked here and not only at the call sites: the backstop
      // is a timer, and a finger that comes back down before it fires must win.
      if (finished || touching || frame !== null) return;
      measureBottomInset();
      // Re-seed from where the finger actually left the page, never from the
      // internal offset the pause froze.
      y = window.scrollY;
      last = null;
      reseed = RESEED_FRAMES;
      frame = requestAnimationFrame(step);
    };
    // A wheel is a mouse taking over, and there is no matching "lift" event to
    // resume on — so it ends the run honestly instead of leaving the control
    // reading «Detener» over a page that no longer moves.
    const stop = () => {
      pause();
      setMode("off");
    };
    // Mouse input hands the page back only through `wheel`: a scrollbar drag or
    // a keyboard scroll is not intercepted at all. Phone-first by design — the
    // control exists for hands that are holding an instrument.
    // A flick promotes to a scroll and the page keeps moving after the lift, so
    // where the browser reports the end of a scroll we wait for THAT rather
    // than resuming into the momentum. A lift that scrolled nothing (a tap)
    // gets no `scrollend`, so it resumes immediately. `scrollend` is not
    // guaranteed for every gesture even where `onscrollend` exists, so the wait
    // also arms a `SCROLLEND_FALLBACK_MS` backstop (see `up`).
    const hasScrollEnd = "onscrollend" in window;

    const down = () => {
      touching = true;
      userScrolled = false;
      // A re-touch inside the 400 ms backstop window would otherwise fire it
      // under the new finger and scroll the page out from under the drag.
      clearScrollEndFallback();
      pause();
    };
    // A cancelled touch resumes like a lift: `touchcancel` fires instead of
    // `touchend` when the gesture is taken over, and without this the pill sits
    // on «Detener» over a page that stopped moving.
    const up = () => {
      touching = false;
      // One gesture reports its lift twice (`pointerup` AND `touchend`), so
      // clear any armed backstop first: overwriting the handle would orphan the
      // first timer, which then survives toggle-off and resumes a run whose
      // listeners are gone — a page that scrolls itself with nothing to stop it.
      clearScrollEndFallback();
      if (!hasScrollEnd || !userScrolled) {
        resume();
        return;
      }
      // Waiting on `scrollend`, which is not guaranteed to arrive for every
      // gesture — arm the backstop so the run cannot strand itself paused.
      scrollEndFallback = window.setTimeout(resume, SCROLLEND_FALLBACK_MS);
    };
    // Mouse input hands the page back only through `wheel`: a scrollbar drag or
    // a keyboard scroll is not intercepted at all. Phone-first by design — the
    // control exists for hands that are holding an instrument.
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") down();
    };
    // NOT bound to `pointercancel`. Chrome Android and iOS Safari fire it the
    // moment a touch is promoted to a pan — mid-gesture, with the finger still
    // down — so treating it as a lift resumes the loop under the dragging finger
    // and fights it through the momentum, and the real `touchend` afterwards is
    // a no-op. A touch that is genuinely cancelled still reports `touchcancel`,
    // which IS handled.
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") up();
    };
    // Only the user's scrolls land here: while paused the loop writes none.
    const onScroll = () => {
      if (touching) userScrolled = true;
    };
    const onScrollEnd = () => {
      if (!touching) resume();
    };

    frame = requestAnimationFrame(step);
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchend", up, { passive: true });
    window.addEventListener("touchcancel", up, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("wheel", stop, { passive: true });
    if (hasScrollEnd) {
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("scrollend", onScrollEnd, { passive: true });
    }

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      // Nothing may resume after the teardown: a callback already queued (a
      // timer that fired between the clear and the removal, a listener mid-call)
      // reads this and stops.
      finished = true;
      ro?.disconnect();
      clearScrollEndFallback();
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("scrollend", onScrollEnd);
    };
  }, [running, targetId, bpm, lines]);

  // Nothing to scroll ⇒ no control. A run (paused too) keeps it on screen regardless: a
  // resize mid-run (the transport appearing, a rotation, a text-size change) must
  // never take «Detener» away from a page that is still scrolling itself. The
  // run-time end check above is unchanged — it still stops a run that reaches the
  // bottom, and stopping is what turns it off.
  //
  // Mount ordering, deliberately not defended against: the tab bar publishes
  // `--bottom-nav-h` from its own measurement, so the first measure here can read
  // 0 for it and offer the pill on a section that is within a tab bar's height of
  // fitting. That errs toward OFFERING a control, which the run then ends
  // honestly on its first frame — the failure this fix removes was the opposite.
  const on = mode !== "off";
  if (!scrollable && !on) return null;
  const slower = stepAutoscrollRate(rate, -1);
  const faster = stepAutoscrollRate(rate, 1);

  return (
    <>
      {/* A row of «Aa»'s panel: it says what it is once, and its button what it does. */}
      <div className="mt-1.5 flex min-h-[52px] items-center justify-between gap-3 border-t border-ink/[0.10] pt-1.5">
        <span className="font-body text-[15px] text-ink-muted">Autoscroll</span>
        <Button
          variant="pill"
          size="sm"
          active={on}
          aria-label={on ? "Detener el autoscroll" : "Empezar el autoscroll"}
          className="min-h-[44px]"
          onClick={() => setMode(on ? "off" : "running")}
        >
          {on ? "Detener" : "Empezar"}
        </Button>
      </div>
      {/* Out of the panel, which hides what it holds when it folds: the bar outlives it. */}
      {on && createPortal(
        // Flush over the tab bar and the audio transport, like the assistant bubble, and out of
        // that bubble's way. The wrapper lets taps through; only the bar itself takes them.
        <div
          className="pointer-events-none fixed inset-x-0 z-40 flex justify-center pl-4"
          style={{
            bottom: `calc(${BAR_GAP_PX}px + max(env(safe-area-inset-bottom), var(--bottom-nav-h, 0px)) + var(--audio-player-h, 0px))`,
            paddingRight: "calc(1rem + var(--assistant-fab-w, 0px))",
          }}
        >
          <div
            role="group"
            aria-label="Autoscroll"
            data-autoscroll-bar
            data-screen-foot=""
            className="pointer-events-auto flex animate-fade-in items-center rounded-full border border-accent/30 bg-surface-raised-alt px-1 shadow-xl"
          >
            <Button variant="icon" size="lg" aria-label="Más lento" disabled={slower === null} onClick={() => slower !== null && setRate(slower)}>
              <span aria-hidden className="font-body text-xl leading-none">−</span>
            </Button>
            <Button variant="icon" size="lg" aria-label={running ? "Pausar" : "Seguir"} onClick={() => setMode(running ? "paused" : "running")}>
              <PlayPauseGlyph playing={running} size={16} />
            </Button>
            <Button variant="icon" size="lg" aria-label="Más rápido" disabled={faster === null} onClick={() => faster !== null && setRate(faster)}>
              <span aria-hidden className="font-body text-xl leading-none">+</span>
            </Button>
            <span role="status" className="min-w-[3em] px-1 text-center font-label text-xs tabular-nums text-ink-muted">
              <span className="sr-only">Velocidad </span>{rate}×
            </span>
            <Button variant="icon" size="lg" aria-label="Detener autoscroll" onClick={() => setMode("off")}>
              <CloseIcon size={16} />
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
