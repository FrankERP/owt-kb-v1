// The song a set's page is on its way to (ADR-0113). A page's change of song unmounts everything: what loads in between
// (`posts/[slug]/loading.tsx`) and the page that comes after read here which song it is, so its name does not go out
// between the slide and the page, and an arrow gives its focus to the same arrow over there.
//
// One per tab, in memory, and never written on the server.
import type { TurnSide } from "./songTurn";
import type { BesideSong } from "./stage";

export interface ArrivingSong extends BesideSong {
  /** The arrow that was pressed; null for a swipe. */
  arrow: TurnSide | null;
}

let arriving: ArrivingSong | null = null;

export function setArriving(next: ArrivingSong): void {
  arriving = next;
}

/** The one on its way to this page, if that is the page that opened. */
export const arrivingAt = (slug: string | null | undefined, at?: number | null): ArrivingSong | null =>
  arriving && slug && arriving.song.slug === slug && (at === undefined || arriving.at === at) ? arriving : null;

/** The page is there. */
export function arrived(): void {
  arriving = null;
}
