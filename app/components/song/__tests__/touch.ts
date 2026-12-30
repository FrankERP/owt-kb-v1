// A finger for jsdom, which has no `TouchEvent`: the events the song's swipe listens to, with only what it reads.
import { act } from "@testing-library/react";

/** `points`: where the finger goes, its first being where it lands. True where the page kept the move from the browser. */
export function finger(on: Element, points: readonly [number, number][], { lift = true }: { lift?: boolean } = {}): boolean[] {
  const send = (type: string, at?: [number, number]) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", { value: at ? [{ clientX: at[0], clientY: at[1] }] : [] });
    act(() => { on.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  send("touchstart", points[0]);
  const kept = points.slice(1).map((p) => send("touchmove", p));
  if (lift) send("touchend");
  return kept;
}
