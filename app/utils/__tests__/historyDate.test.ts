import { describe, expect, it } from "vitest";
import { formatHistoryDate, ledByLine } from "../historyDate";

describe("a song's history row", () => {
  it("spells the stored day, never the day before", () => {
    expect(formatHistoryDate("2026-12-20")).toBe("20 de diciembre de 2026");
  });

  it("says who led, one or several, each once", () => {
    expect(ledByLine(["Gaby"])).toBe("Dirigió Gaby");
    expect(ledByLine(["Gaby", " Hugo ", "Gaby", null])).toBe("Dirigieron Gaby y Hugo");
    expect(ledByLine(["Gaby", "Hugo", "Liu"])).toBe("Dirigieron Gaby, Hugo y Liu");
  });

  it("nobody recorded is nothing to say, never a filler", () => {
    for (const none of [null, undefined, [], [null, " "]]) expect(ledByLine(none)).toBeNull();
  });
});
