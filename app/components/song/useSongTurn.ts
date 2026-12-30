"use client";

// Changing songs inside the set they were opened from, by a finger or by the arrows of `SetStepper` (ADR-0112). The song's
// sheet and its page use the same one: what differs is how the next song is opened, and that is «Sigue»'s own way.
//
// TOUCH EVENTS, and only them: a mouse selects text sideways and a trackpad's two fingers are the browser's way back. The
// finger has an owner before anything moves, decided once per touch, on its first 8 px:
//   • one that starts by the screen's edge is the browser's;
//   • `[data-keeps-swipe]` (a mix's timeline, the transport) and a field keep theirs, always;
//   • what scrolls sideways inside (the menu of parts, a chart in plain text) keeps it until it reaches its end;
//   • more down than across is the page's scroll, and `PullToRefresh`'s, which gives up on the opposite test.
// Once it is ours `preventDefault()` is what keeps the page still, and also what makes the browser send no `click` on the
// button the swipe began on.
//
// `touchmove` is non-passive and ALWAYS attached while the song is in a set, unlike `PullToRefresh`'s: Safari on the iPhone
// ignores `preventDefault()` from a listener that was added inside the same touch.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStage } from "@/app/context/StageContext";
import { MS } from "@/app/utils/motionPresets";
import { stepsInRun, type BesideSong, type PlacedSong, type SetSteps } from "@/app/utils/stage";
import {
  slidesInside,
  startsAtEdge,
  turnAxis,
  turnIsClear,
  turnLands,
  turnResisted,
  turnSide,
  turnVelocity,
  type TouchSample,
  type TurnSide,
} from "@/app/utils/songTurn";
import { PageSlide } from "./pageSlide";

/** The page coming in, and the side it comes from. */
export interface ComingSong extends BesideSong {
  side: TurnSide;
}

/** What changed the song: the arrows keep the focus, a finger never had it. */
export type TurnBy = "arrow" | "swipe";

export interface SongTurn {
  /** Null for a song that is not in a set of more than one: no arrows, and no swipe. */
  steps: SetSteps | null;
  coming: ComingSong | null;
  go: (side: TurnSide) => void;
  /** What the finger is on. It clips the pages at its sides and does not move. */
  hostRef: (node: HTMLElement | null) => void;
  frontRef: React.RefCallback<HTMLElement>;
  comingRef: React.RefCallback<HTMLElement>;
  /** Their names, where a bar that stays holds them: one gives way to the other in its place. */
  nameRef: React.RefCallback<HTMLElement>;
  comingNameRef: React.RefCallback<HTMLElement>;
  /** Both pages back at rest, for an `open` that said it would tell. */
  rest: () => void;
}

const KEEPERS = '[data-keeps-swipe], input, textarea, select, [contenteditable="true"], [role="slider"]';

export const besideOf = (steps: SetSteps | null, side: TurnSide): BesideSong | null =>
  (side > 0 ? steps?.after : steps?.before) ?? null;

/** Read as each one starts, as the other gestures do. */
const calm = (): boolean =>
  document.documentElement.dataset.motion === "off" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Whether something between the finger and the page still scrolls that way. */
function keptInside(from: Element, host: HTMLElement, side: TurnSide): boolean {
  for (let el: Element | null = from; el && el !== host; el = el.parentElement) {
    if (slidesInside(el, side) && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

export function useSongTurn(
  song: PlacedSong,
  /** Opens a song beside this one. True when the page leaves with it later: the slide stays landed until `rest`. */
  open: (next: BesideSong, by: TurnBy) => boolean | void,
  /** A turn is on its way: the page can get the other one ready. */
  prepare?: (next: BesideSong) => void,
): SongTurn {
  const { run } = useStage();
  const steps = stepsInRun(run, song);
  const inSet = steps !== null;
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [slide] = useState(() => new PageSlide());
  const [coming, setComing] = useState<ComingSong | null>(null);

  // The gesture's listeners are added once: they read what is on screen now from here.
  const live = useRef({ steps, open, prepare });
  useEffect(() => { live.current = { steps, open, prepare }; });
  const held = useRef<ComingSong | null>(null);
  /** `waiting`: an arrow was pressed and the page beside is not drawn yet. `left`: the song is opening. */
  const phase = useRef<"rest" | "drag" | "waiting" | "landing" | "left">("rest");

  const bring = useCallback((next: ComingSong | null) => {
    if (held.current?.at === next?.at && held.current?.side === next?.side) return;
    held.current = next;
    setComing(next);
  }, []);

  const rest = useCallback(() => {
    phase.current = "rest";
    // With a page beside, the nodes are written as React takes it away, in that commit's layout effect: a frame before,
    // the song that left would be seen again.
    if (held.current === null) slide.rest();
    else bring(null);
  }, [bring, slide]);

  const arrive = useCallback((by: TurnBy) => {
    const next = held.current;
    if (!next) return rest();
    phase.current = "left";
    if (live.current.open(next, by) !== true) rest();
  }, [rest]);

  const land = useCallback((by: TurnBy) => {
    phase.current = "landing";
    void slide.land(MS.slow).then((there) => { if (there) arrive(by); });
  }, [arrive, slide]);

  useLayoutEffect(() => {
    if (coming === null) {
      if (phase.current === "rest") slide.rest();
    } else if (phase.current === "waiting") {
      land("arrow");
    }
  }, [coming, land, slide]);

  const go = useCallback((side: TurnSide) => {
    const next = besideOf(live.current.steps, side);
    // A second press while one is sliding is answered by the song it lands on.
    if (!next || !host || phase.current === "landing" || phase.current === "waiting" || phase.current === "left") return;
    slide.rest();
    live.current.prepare?.(next);
    if (calm()) {
      held.current = { ...next, side };
      return arrive("arrow");
    }
    phase.current = "waiting";
    slide.between(host.clientWidth, side);
    held.current = null;
    bring({ ...next, side });
  }, [arrive, bring, host, slide]);

  useEffect(() => {
    if (!host || !inSet) return;
    let start: { x: number; y: number; on: Element } | null = null;
    /** Where the finger was when the page took it: the page starts from its place, not from 8 px away. */
    let origin: number | null = null;
    let samples: TouchSample[] = [];

    const drop = () => {
      const was = origin !== null;
      start = null;
      origin = null;
      if (!was || phase.current !== "drag") return;
      void slide.back(MS.base).then((there) => { if (there) rest(); });
    };

    const begins = (side: TurnSide): boolean => {
      if (phase.current === "waiting" || phase.current === "landing" || phase.current === "left") return false;
      rest();
      phase.current = "drag";
      slide.between(host.clientWidth, side);
      return true;
    };

    const drag = (travel: number) => {
      if (calm() || travel === 0) return;
      const side = turnSide(travel);
      const next = besideOf(live.current.steps, side);
      slide.between(host.clientWidth, side);
      if (next && held.current?.at !== next.at) live.current.prepare?.(next);
      bring(next && { ...next, side });
      slide.put(next ? travel : turnResisted(travel));
    };

    const onStart = (e: TouchEvent) => {
      // A second finger is a pinch, whatever the first was doing.
      if (e.touches.length > 1) return drop();
      const touch = e.touches[0];
      const on = e.target instanceof Element ? e.target : null;
      if (!touch || !on || startsAtEdge(touch.clientX, window.innerWidth) || on.closest(KEEPERS)) return;
      // Zoomed in, a finger moves the window over the page; with words selected, it moves the selection's ends.
      if ((window.visualViewport?.scale ?? 1) > 1.01 || window.getSelection?.()?.type === "Range") return;
      start = { x: touch.clientX, y: touch.clientY, on };
      origin = null;
      samples = [];
    };

    const onMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!start || !touch || e.touches.length > 1) return;
      if (origin === null) {
        const dx = touch.clientX - start.x;
        const axis = turnAxis(dx, touch.clientY - start.y);
        if (axis === "none") return;
        // Not cancelable: the browser is already scrolling with it.
        if (axis === "y" || !e.cancelable || keptInside(start.on, host, turnSide(dx)) || !begins(turnSide(dx))) {
          start = null;
          return;
        }
        origin = touch.clientX;
      }
      if (e.cancelable) e.preventDefault();
      samples.push({ x: touch.clientX, t: e.timeStamp });
      if (samples.length > 12) samples.shift();
      drag(touch.clientX - origin);
    };

    const onEnd = (e: TouchEvent) => {
      if (origin === null || !start) { start = null; return; }
      const travel = (samples[samples.length - 1]?.x ?? origin) - origin;
      const next = besideOf(live.current.steps, turnSide(travel));
      const lands = calm()
        ? turnIsClear(travel)
        : turnLands({ travel, velocity: turnVelocity(samples, e.timeStamp), width: host.clientWidth });
      if (!next || !lands) return drop();
      start = null;
      origin = null;
      if (calm()) {
        held.current = { ...next, side: turnSide(travel) };
        arrive("swipe");
      } else {
        land("swipe");
      }
    };

    host.addEventListener("touchstart", onStart, { passive: true });
    host.addEventListener("touchmove", onMove, { passive: false });
    host.addEventListener("touchend", onEnd);
    host.addEventListener("touchcancel", drop);
    return () => {
      host.removeEventListener("touchstart", onStart);
      host.removeEventListener("touchmove", onMove);
      host.removeEventListener("touchend", onEnd);
      host.removeEventListener("touchcancel", drop);
    };
  }, [arrive, bring, host, inSet, land, rest, slide]);

  return { steps, coming, go, hostRef: setHost, frontRef: slide.frontRef, comingRef: slide.comingRef, nameRef: slide.nameRef, comingNameRef: slide.comingNameRef, rest };
}
