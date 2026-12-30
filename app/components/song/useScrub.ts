"use client";

// Dragging along a mix, for the three seek controls (the waveform, the plain bar, the transport). The
// playhead follows the finger and the SOUND moves once, on release: seeking on every move asks the
// server for a new piece of the file each time and the audio stutters under the hand.
//
// Pointer events with capture, so the drag survives leaving a 6 px track. `touch-action: pan-y` on the
// control (each caller's class) leaves a vertical swipe to the page: the browser then cancels the
// pointer and nothing is sought. A press that never moved is a drag of no length, so it seeks too; the
// `click` that follows it is swallowed, and one that arrives alone (a keyboard, a screen reader) is the
// caller's to answer.

import { useCallback, useRef, useState } from "react";

export function useScrub(onSeek: ((fraction: number) => void) | undefined) {
  const [scrub, setScrub] = useState<number | null>(null);
  const at = useRef<number | null>(null);
  const justSought = useRef(false);

  const move = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    at.current = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setScrub(at.current);
  }, []);

  const end = useCallback(() => {
    at.current = null;
    setScrub(null);
  }, []);

  return {
    /** Where the finger is, 0 to 1, while it is down; null at rest. */
    scrub,
    handlers: onSeek && {
      // A drag that starts here never changes the song (`useSongTurn`).
      "data-keeps-swipe": "",
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        justSought.current = false;
        if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        move(e);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (at.current !== null) move(e);
      },
      onPointerUp: () => {
        if (at.current === null) return;
        justSought.current = true;
        onSeek(at.current);
        end();
      },
      onPointerCancel: end,
    },
    /** True once for the click a press leaves behind: that one was already answered. */
    swallowClick: () => {
      const was = justSought.current;
      justSought.current = false;
      return was;
    },
  };
}
