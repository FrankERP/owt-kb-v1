// Two pages of one set side by side (ADR-0112): the one on screen and the one coming in beside it, moved together. The
// positions are written on the nodes, never through React: a song's page is long, and the finger asks for it sixty times
// a second. At rest no node keeps a transform, not even a zero one: it would hold every `position: fixed` inside (ADR-0031).
import { EASE_OUT } from "@/app/utils/motionPresets";
import { TURN_GAP, turnFade, type TurnSide } from "@/app/utils/songTurn";

const EASE = `cubic-bezier(${EASE_OUT.join(", ")})`;
const at = (px: number) => (px === 0 ? "none" : `translate3d(${px}px, 0, 0)`);

export class PageSlide {
  private front = new Set<HTMLElement>();
  private coming = new Set<HTMLElement>();
  private name = new Set<HTMLElement>();
  private comingName = new Set<HTMLElement>();
  private playing: Animation[] = [];
  /** Which slide a finish belongs to: one that was cut short says nothing. */
  private turn = 0;
  private width = 0;
  private side: TurnSide = 1;
  private x = 0;

  /** Refs for the nodes: the two pages, and their names where a bar that stays holds them (the sheet's head). There one
   *  gives way to the other in its place: sliding, the new one would come out from behind the arrows too late to be read. */
  readonly frontRef = (node: HTMLElement | null) => this.hold(this.front, node);
  readonly comingRef = (node: HTMLElement | null) => this.hold(this.coming, node);
  readonly nameRef = (node: HTMLElement | null) => this.hold(this.name, node);
  readonly comingNameRef = (node: HTMLElement | null) => this.hold(this.comingName, node);

  private hold(set: Set<HTMLElement>, node: HTMLElement | null) {
    if (!node) return;
    set.add(node);
    this.write();
    return () => {
      set.delete(node);
    };
  }

  /** From here on: how wide a page is, and the side the other one stands at. */
  between(width: number, side: TurnSide) {
    this.width = width;
    this.side = side;
  }

  private beside = () => this.side * (this.width + TURN_GAP);

  write() {
    this.front.forEach((node) => { node.style.transform = this.x === 0 ? "" : at(this.x); });
    this.coming.forEach((node) => { node.style.transform = at(this.beside() + this.x); });
    const { leaving, coming } = this.fade(this.x);
    this.name.forEach((node) => { node.style.opacity = leaving === 1 ? "" : String(leaving); });
    this.comingName.forEach((node) => { node.style.opacity = String(coming); });
  }

  /** With no other page beside, the name stays: it is only the page that gives a little. */
  private fade = (x: number) => turnFade(this.coming.size > 0 ? x : 0, this.width);

  put(x: number) {
    this.stop();
    this.x = x;
    this.write();
  }

  private stop() {
    this.turn += 1;
    this.playing.forEach((a) => a.cancel());
    this.playing = [];
  }

  /** The page on screen, in its place and alone. */
  rest() { this.put(0); }

  /** Until the other page is the one on screen. */
  land(ms: number) { return this.slide(-this.beside(), ms); }
  back(ms: number) { return this.slide(0, ms); }

  /** True once it got there; false when something else took over. */
  private async slide(to: number, ms: number): Promise<boolean> {
    this.stop();
    const mine = this.turn;
    const from = this.x;
    this.x = to;
    const play = (node: HTMLElement, frames: Keyframe[]) => node.animate?.(frames, { duration: ms, easing: EASE, fill: "forwards" });
    const move = (node: HTMLElement, base: number) => play(node, [{ transform: at(base + from) }, { transform: at(base + to) }]);
    const [was, is] = [this.fade(from), this.fade(to)];
    this.playing = [
      ...Array.from(this.front, (node) => move(node, 0)),
      ...Array.from(this.coming, (node) => move(node, this.beside())),
      ...Array.from(this.name, (node) => play(node, [{ opacity: was.leaving }, { opacity: is.leaving }])),
      ...Array.from(this.comingName, (node) => play(node, [{ opacity: was.coming }, { opacity: is.coming }])),
    ].filter((a): a is Animation => !!a);
    await Promise.allSettled(this.playing.map((a) => a.finished));
    return mine === this.turn;
  }
}
