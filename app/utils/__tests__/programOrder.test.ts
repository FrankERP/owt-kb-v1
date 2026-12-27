// The order of a Jóvenes program (ADR-0104): how the steps are drawn, what a write stores, and what an editor does.
import { describe, expect, it } from "vitest";
import { PART_IDS } from "../ministryParts";
import { addLineStep, moveStep, orderSteps, parseOrder, readOrder, removeLineStep, storedOrder } from "../programOrder";

const steps = (...keys: string[]) => keys.map((key) => ({ key }));
const keys = (s: Array<{ key: string }>) => s.map((x) => x.key);
const PARTS = ["part-alabanza", "part-oracion", "part-dinamica1", "part-dinamica2", "part-platica"];
/** The meeting of Frank's picture: the five fixed steps, then the welcome and the announcements. */
const MEETING = steps(...PARTS, "bienvenida", "anuncios");
const WANTED = ["bienvenida", "part-alabanza", "part-oracion", "anuncios", "part-dinamica1", "part-dinamica2", "part-platica"];

const part = (id: (typeof PART_IDS)[number], finalKey: string) => ({ part: id, finalKey });
const free = (finalKey: string) => ({ part: null, finalKey });

describe("orderSteps", () => {
  it("without an order, the steps as they come", () => {
    for (const none of [null, undefined, []]) expect(keys(orderSteps(MEETING, none))).toEqual(keys(MEETING));
  });
  it("Frank's case: the welcome first and the announcements after the prayer", () => {
    expect(keys(orderSteps(MEETING, WANTED))).toEqual(WANTED);
  });
  it("passes over a name with no step, and a repeated one", () => {
    expect(keys(orderSteps(steps("part-oracion", "a"), ["gone", "a", "part-platica", "a", "part-oracion"]))).toEqual(["a", "part-oracion"]);
  });
  it("a step the order does not name still shows: a fixed one after the one before it, a line at the end", () => {
    const order = WANTED.filter((k) => k !== "part-dinamica2" && k !== "part-alabanza");
    expect(keys(orderSteps([...MEETING, { key: "nueva" }], order))).toEqual([
      "part-alabanza", "bienvenida", "part-oracion", "anuncios", "part-dinamica1", "part-dinamica2", "part-platica", "nueva",
    ]);
  });
});

describe("parseOrder", () => {
  const program = [{ part: "oracion" as const }, { part: null }, { part: null }];
  it("absent says nothing; a good one is kept", () => {
    expect(parseOrder(undefined, program)).toBeNull();
    expect(parseOrder(null, program)).toBeNull();
    expect(parseOrder(["line-2", "part-alabanza", "line-1"], program)).toEqual(["line-2", "part-alabanza", "line-1"]);
  });
  it.each([["a text", "line-1"], ["a number", [1]], ["an unknown part", ["part-x"]], ["a line that is a part", ["line-0"]], ["no such line", ["line-3"]], ["a stored key", ["abc"]], ["a step twice", ["line-1", "line-1"]], ["a padded place", ["line-01"]]])(
    "refuses %s",
    (_name, raw) => expect(parseOrder(raw, program)).toBeUndefined(),
  );
});

describe("storedOrder", () => {
  const lines = [part("oracion", "o"), free("bienvenida"), free("anuncios")];
  const sent = ["line-1", "part-alabanza", "part-oracion", "line-2", "part-dinamica1", "part-dinamica2", "part-platica"];
  it("a sent order becomes the lines' own keys", () => {
    expect(storedOrder(sent, lines, null)).toEqual(WANTED);
  });
  it("the code's own order is stored as none, so putting it back leaves no trace", () => {
    expect(storedOrder([...PARTS, "line-1", "line-2"], lines, WANTED)).toBeNull();
  });
  it("a line the sent order forgot goes last", () => {
    expect(storedOrder(["line-2", ...PARTS], lines, null)).toEqual(["anuncios", ...PARTS, "bienvenida"]);
  });
  describe("nothing sent (an app from before)", () => {
    it("no stored order: still none", () => expect(storedOrder(null, lines, null)).toBeNull());
    it("the stored one stays, and a new line goes last", () => {
      expect(storedOrder(null, lines, WANTED)).toEqual(WANTED);
      expect(storedOrder(null, [...lines, free("cierre")], WANTED)).toEqual([...WANTED, "cierre"]);
    });
    it("a removed line leaves; the others keep their place", () => {
      expect(storedOrder(null, [lines[0], lines[2]], WANTED)).toEqual(WANTED.filter((k) => k !== "bienvenida"));
    });
    it("a new line put above an old one stands before it, and saving the same lines again moves nothing", () => {
      const now = [lines[0], free("nueva"), lines[1], lines[2]];
      const first = storedOrder(null, now, WANTED);
      expect(first).toEqual(["nueva", ...WANTED]);
      expect(storedOrder(null, now, first)).toEqual(first);
    });
    it("moving one free line past the other swaps their places", () => {
      expect(storedOrder(null, [lines[0], lines[2], lines[1]], WANTED)).toEqual(WANTED.map((k) => (k === "bienvenida" ? "anuncios" : k === "anuncios" ? "bienvenida" : k)));
    });
  });
});

describe("readOrder and the editor's three moves", () => {
  it("reads only a list of texts", () => {
    for (const bad of [null, undefined, "x", {}, [], [1, null, ""]]) expect(readOrder(bad)).toBeNull();
    expect(readOrder(["a", 2, "b", "a"])).toEqual(["a", "b"]);
  });
  it("two moves give Frank's order", () => {
    const refs = [...PARTS, "line-3", "line-4"];
    expect(moveStep(moveStep(refs, 5, 0), 6, 3)).toEqual(["line-3", "part-alabanza", "part-oracion", "line-4", "part-dinamica1", "part-dinamica2", "part-platica"]);
  });
  it("a line added goes last; one removed takes its step and the later lines move up", () => {
    expect(addLineStep(["line-0", "part-oracion"], 1)).toEqual(["line-0", "part-oracion", "line-1"]);
    expect(removeLineStep(["line-2", "part-oracion", "line-1", "line-3"], 1)).toEqual(["line-1", "part-oracion", "line-2"]);
  });
});
