// Changing songs inside the set they were opened from (ADR-0113): whose the finger is, when a drag changes the song and
// how far the page gives where there is no other. The numbers are the iPhone's (`SongTurnMath`), so a hand that knows one
// knows the other. Apart from the gesture (`useSongTurn`), which jsdom cannot drive, so a test can hold them.
//
// Neutral module: no "use client" (ADR-0028).
import { SWIPE } from "./motionPresets";

/** 1 is the next song, which comes in from the right; -1 the one before. */
export type TurnSide = 1 | -1;

/** Between two songs while they pass, px. */
export const TURN_GAP = 16;
/** Under this a touch is still a tap: `PullToRefresh` decides its own axis at the same distance. */
const SLOP = 8;
/** The browser's own way back (and forward) starts at the screen's edges. */
const EDGE = 24;
/** A third of the page changes the song, and never more than a hand's drag on a wide screen. */
const SHARE = 1 / 3;
const FARTHEST = 200;
/** Where there is no song the page gives this much of the finger, up to `MOST`. */
const GIVE = 0.3;
const MOST = 56;
/** With reduced motion nothing follows the finger, so it has to be this clear. */
const CLEAR = 60;
/** The speed of a release is the finger's last tenth of a second: one that stopped before lifting was not a flick. */
const RECENT_MS = 100;

/** Whether a touch that starts at `x` is the browser's own. */
export const startsAtEdge = (x: number, screen: number): boolean => x <= EDGE || x >= screen - EDGE;

/** What a touch that has moved this far is: still nothing, sideways, or the page's own scroll. */
export function turnAxis(dx: number, dy: number): "none" | "x" | "y" {
  if (Math.abs(dx) <= SLOP && Math.abs(dy) <= SLOP) return "none";
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

/** The neighbour a drag asks for: the finger goes left for the next song. */
export const turnSide = (travel: number): TurnSide => (travel < 0 ? 1 : -1);

/** Whether something that scrolls sideways still has somewhere to go that way: until then the finger is its own. */
export function slidesInside(box: { scrollLeft: number; scrollWidth: number; clientWidth: number }, side: TurnSide): boolean {
  const room = box.scrollWidth - box.clientWidth;
  if (room <= 1) return false;
  return side > 0 ? box.scrollLeft < room - 1 : box.scrollLeft > 1;
}

/** `velocity` in px/s, with the sign of the way it goes. A flick lands however short it was, and one back takes it back. */
export function turnLands({ travel, velocity, width }: { travel: number; velocity: number; width: number }): boolean {
  if (travel === 0 || width <= 0) return false;
  const along = travel < 0 ? -velocity : velocity;
  if (along <= -SWIPE.velocity) return false;
  return along >= SWIPE.velocity || Math.abs(travel) >= Math.min(width * SHARE, FARTHEST);
}

/** How much is seen of the two names where one takes the other's place: the new one is whole where the drag would land. */
export function turnFade(x: number, width: number): { leaving: number; coming: number } {
  const way = width > 0 ? Math.min(1, Math.abs(x) / Math.min(width * SHARE, FARTHEST)) : 0;
  return { leaving: Math.max(0, 1 - way * 2), coming: Math.max(0, way * 2 - 1) };
}

/** Under reduced motion, where only the distance can say it. */
export const turnIsClear = (travel: number): boolean => Math.abs(travel) >= CLEAR;

export const turnResisted = (travel: number): number => Math.max(-MOST, Math.min(MOST, travel * GIVE));

export interface TouchSample {
  x: number;
  /** ms. */
  t: number;
}

/** The finger's speed as it left, px/s. */
export function turnVelocity(samples: readonly TouchSample[], now: number): number {
  const recent = samples.filter((s) => now - s.t <= RECENT_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  return first && last.t > first.t ? ((last.x - first.x) / (last.t - first.t)) * 1000 : 0;
}
