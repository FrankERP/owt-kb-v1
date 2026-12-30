import { describe, expect, it } from "vitest";
import { slidesInside, startsAtEdge, turnAxis, turnFade, turnIsClear, turnLands, turnResisted, turnSide, turnVelocity } from "../songTurn";

describe("whose the finger is", () => {
  it("leaves the screen's edges to the browser", () => {
    expect(startsAtEdge(24, 390)).toBe(true);
    expect(startsAtEdge(25, 390)).toBe(false);
    expect(startsAtEdge(365, 390)).toBe(false);
    expect(startsAtEdge(366, 390)).toBe(true);
  });

  it("says nothing of a tap, and gives an even diagonal to the page's scroll", () => {
    expect(turnAxis(8, -8)).toBe("none");
    expect(turnAxis(-9, 4)).toBe("x");
    expect(turnAxis(4, 9)).toBe("y");
    expect(turnAxis(12, -12)).toBe("y");
  });

  it("leaves what slides inside the page its finger until it reaches its end", () => {
    const strip = (scrollLeft: number) => ({ scrollLeft, scrollWidth: 500, clientWidth: 300 });
    expect(slidesInside(strip(0), 1)).toBe(true);
    expect(slidesInside(strip(0), -1)).toBe(false);
    expect(slidesInside(strip(100), -1)).toBe(true);
    // Zoomed in, a browser stops a fraction before the end.
    expect(slidesInside(strip(199.5), 1)).toBe(false);
    expect(slidesInside({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }, 1)).toBe(false);
  });
});

describe("when a drag changes the song", () => {
  const slow = 0;

  it("goes to the next song leftwards and to the one before rightwards", () => {
    expect(turnSide(-1)).toBe(1);
    expect(turnSide(1)).toBe(-1);
  });

  it("lands past a third of the page, and never asks for more than 200", () => {
    expect(turnLands({ travel: -119, velocity: slow, width: 360 })).toBe(false);
    expect(turnLands({ travel: -120, velocity: slow, width: 360 })).toBe(true);
    expect(turnLands({ travel: 199, velocity: slow, width: 1200 })).toBe(false);
    expect(turnLands({ travel: 200, velocity: slow, width: 1200 })).toBe(true);
  });

  it("lands with a flick however short, and a flick back takes it back however far", () => {
    expect(turnLands({ travel: -20, velocity: -500, width: 360 })).toBe(true);
    expect(turnLands({ travel: -20, velocity: -499, width: 360 })).toBe(false);
    expect(turnLands({ travel: 20, velocity: 500, width: 360 })).toBe(true);
    expect(turnLands({ travel: -300, velocity: 500, width: 360 })).toBe(false);
  });

  it("does nothing without a drag or before there is a page to measure", () => {
    expect(turnLands({ travel: 0, velocity: -900, width: 360 })).toBe(false);
    expect(turnLands({ travel: -300, velocity: -900, width: 0 })).toBe(false);
  });

  it("has the new name whole where the drag lands, and never the two at once", () => {
    expect(turnFade(0, 360)).toEqual({ leaving: 1, coming: 0 });
    expect(turnFade(-60, 360)).toEqual({ leaving: 0, coming: 0 });
    expect(turnFade(-120, 360)).toEqual({ leaving: 0, coming: 1 });
    expect(turnFade(376, 360)).toEqual({ leaving: 0, coming: 1 });
    expect(turnFade(-90, 0)).toEqual({ leaving: 1, coming: 0 });
  });

  it("asks for 60 px, whichever way, where nothing follows the finger", () => {
    expect(turnIsClear(-59)).toBe(false);
    expect(turnIsClear(60)).toBe(true);
    expect(turnIsClear(-60)).toBe(true);
  });

  it("gives a third of the finger where there is no other song, and 56 px at most", () => {
    expect(turnResisted(-100)).toBeCloseTo(-30);
    expect(turnResisted(-900)).toBe(-56);
    expect(turnResisted(900)).toBe(56);
  });
});

describe("how fast the finger left", () => {
  it("is measured over its last tenth of a second", () => {
    expect(turnVelocity([{ x: 0, t: 0 }, { x: 10, t: 900 }, { x: 60, t: 950 }], 960)).toBe(1000);
  });

  it("is nothing for one that stopped before lifting", () => {
    expect(turnVelocity([{ x: 0, t: 0 }, { x: 80, t: 50 }], 400)).toBe(0);
    expect(turnVelocity([{ x: 0, t: 0 }], 10)).toBe(0);
    expect(turnVelocity([], 10)).toBe(0);
  });
});
