// ADR-0106: the words that say exactly what changed. Invented songs and names.
import { describe, expect, it } from "vitest";

import { DETAIL_BODY_MAX, PUSH_BODY_MAX, composeChange, fullOf, listWords, ownSeatChange, personSeatChange, setlistChanges } from "../changeWords";
import type { OutboxSongRow } from "../outboxNotice";
import { sameSetlistSongs } from "../outboxClassify";

const TITLES: Record<string, string> = { a: "Río de vida", b: "Tu bondad", c: "Cantaré", d: "Luz del día", e: "Fiel" };
const names = { songs: new Map(Object.entries(TITLES)), people: new Map([["m1", "Anel"], ["m2", "Beto"]]) };
/** «a:G» is song a in G; «a:G/0» puts it in medley 0; «a:G@m1» is led by m1. */
const rows = (...items: string[]): OutboxSongRow[] =>
  items.map((item, i) => {
    const [, ref, key = "", group, lead] = /^(\w+)(?::([^/@]*))?(?:\/(\d))?(?:@(\w+))?$/.exec(item) as RegExpExecArray;
    return { _key: `s${i}`, ref, key, group: group === undefined ? null : Number(group), ...(lead ? { leads: [lead] } : {}) };
  });
const said = (before: OutboxSongRow[], after: OutboxSongRow[]) => setlistChanges(before, after, names).map(fullOf);

describe("setlistChanges", () => {
  it("a key, as Frank worded it", () => {
    expect(said(rows("a:G", "b:D"), rows("a:A", "b:D"))).toEqual(["cambió el tono de «Río de vida» de G a A"]);
    expect(said(rows("a:Bb"), rows("a:F#m"))).toEqual(["cambió el tono de «Río de vida» de B♭ a F♯m"]);
    expect(said(rows("a"), rows("a:A"))).toEqual(["«Río de vida» ahora va en A"]);
    expect(said(rows("a:A"), rows("a"))).toEqual(["«Río de vida» ya no lleva un tono propio (iba en A)"]);
  });

  it("a key re-saved under its other name is no change, for the words and for the outbox alike", () => {
    expect(said(rows("a:C#"), rows("a:Db"))).toEqual([]);
    expect(sameSetlistSongs(rows("a:C#"), rows("a:Db"))).toBe(true);
    expect(sameSetlistSongs(rows("a:C#"), rows("a:D"))).toBe(false);
  });

  it("songs that came, left, or took another's place", () => {
    expect(said(rows("a:G"), rows("a:G", "b:D"))).toEqual(["entró «Tu bondad» (tono D)"]);
    expect(said(rows("a:G", "b:D"), rows("b:D"))).toEqual(["salió «Río de vida»"]);
    expect(said(rows("a:G", "b:D"), rows("a:G", "c:E"))).toEqual(["entró «Cantaré» (tono E) en lugar de «Tu bondad»"]);
    expect(said(rows("a:G", "b:D"), rows("c:E", "a:G"))).toEqual(["entró «Cantaré» (tono E)", "salió «Tu bondad»"]);
  });

  it("a whole new list is two lines, not ten", () => {
    const many = rows("v", "w", "x", "y");
    expect(said(many, rows("a:G", "b:D", "c:E"))[0]).toBe("entraron «Río de vida», «Tu bondad» y «Cantaré»");
    expect(said(many, rows("a:G", "b:D", "c:E"))).toHaveLength(2);
  });

  it("a long list is counted in the push and whole in the bell", () => {
    const long = new Map(Array.from({ length: 9 }, (_, i) => [`n${i}`, `Una canción con nombre largo ${i}`]));
    const list = (from: number, to: number) => rows(...Array.from({ length: to - from }, (_, i) => `n${from + i}`));
    const { body, detail } = composeChange("Domingo 27 dic", setlistChanges(list(0, 4), list(4, 9), { ...names, songs: long }));
    expect(body).toBe("Domingo 27 dic: entraron 5 canciones; salieron 4 canciones.");
    expect(detail).toContain("• Entraron «Una canción con nombre largo 4»");
  });

  it("the order: one song moved, two swapped, or the new order; a song that left moves nobody", () => {
    expect(said(rows("a", "b", "c", "d"), rows("d", "a", "b", "c"))).toEqual(["«Luz del día» pasó del lugar 4 al 1"]);
    expect(said(rows("a", "b", "c", "d"), rows("d", "b", "c", "a"))).toEqual(["«Luz del día» y «Río de vida» cambiaron de lugar entre sí"]);
    expect(said(rows("a", "b", "c", "d"), rows("d", "c", "b", "a"))).toEqual(["el orden ahora es «Luz del día», «Cantaré», «Tu bondad» y «Río de vida»"]);
    expect(said(rows("a", "b", "c"), rows("b", "c"))).toEqual(["salió «Río de vida»"]);
  });

  it("medleys: made, undone, grown; the order inside one is an order", () => {
    expect(said(rows("a", "b", "c"), rows("a/0", "b/0", "c"))).toEqual(["ahora van en medley «Río de vida» y «Tu bondad»"]);
    expect(said(rows("a/0", "b/0", "c"), rows("a", "b", "c"))).toEqual(["«Río de vida» y «Tu bondad» ya no van en medley"]);
    expect(said(rows("a/0", "b/0", "c"), rows("a/0", "b/0", "c/0"))).toEqual([
      "ahora van en medley «Río de vida», «Tu bondad» y «Cantaré» (antes «Río de vida» y «Tu bondad»)",
    ]);
    expect(said(rows("a/0", "b/0"), rows("b/0", "a/0"))).toEqual(["«Tu bondad» y «Río de vida» cambiaron de lugar entre sí"]);
    // The song that left explains the medley that ended.
    expect(said(rows("a/0", "b/0", "c"), rows("a", "c"))).toEqual(["salió «Tu bondad»"]);
  });

  it("who leads a song, by name; an id nobody can name is never shown", () => {
    expect(said(rows("a@m1"), rows("a@m2"))).toEqual(["cambió quién dirige «Río de vida»: de Anel a Beto"]);
    expect(said(rows("a"), rows("a@m1"))).toEqual(["«Río de vida» la dirige Anel"]);
    expect(said(rows("a@m1"), rows("a"))).toEqual(["«Río de vida» ya no tiene quién la dirija (la dirigía Anel)"]);
    expect(said(rows("a@m1"), rows("a@ghost"))).toEqual(["cambió quién dirige «Río de vida»"]);
  });

  it("the same song twice is two songs, and one with no title is «una canción»", () => {
    expect(said(rows("a:G", "b:D", "a:G"), rows("a:G", "b:D", "a:A"))).toEqual(["cambió el tono de «Río de vida» de G a A"]);
    expect(said(rows("zz:G"), rows("zz:A"))).toEqual(["cambió el tono de una canción de G a A"]);
  });

  it("whatever the outbox calls a change has words, over every small edit of a list", () => {
    const pool = ["a:G", "a:A", "b:D/0", "b:D", "c:E/0", "c:E", "d:C@m1", "d:C@m2"];
    const lists = pool.flatMap((x) => pool.flatMap((y) => pool.map((z) => [x, y, z]))).filter((l) => new Set(l.map((i) => i[0])).size === 3);
    const base = lists.filter((_, i) => i % 7 === 0);
    // As `songRowsFrom` stores them: a medley is at least two songs in a row.
    const stored = (items: string[]) => rows(...items.map((it, i) => ([items[i - 1], items[i + 1]].some((n) => n?.endsWith("/0")) ? it : it.replace("/0", ""))));
    for (const x of base) for (const y of lists) {
      const [before, after] = [stored(x), stored(y)];
      expect(said(before, after).length > 0, `${x} → ${y}`).toBe(!sameSetlistSongs(before, after));
    }
  });
});

describe("composeChange", () => {
  it("one change is one sentence, the same in the push and the bell", () => {
    expect(composeChange("Domingo 27 dic", ["cambió el tono de «Fiel» de G a A"])).toEqual({ body: "Domingo 27 dic: cambió el tono de «Fiel» de G a A." });
  });
  it("the push keeps whole phrases and counts the rest; the bell has them all", () => {
    const phrases = Array.from({ length: 6 }, (_, i) => `cambió el tono de «Canción número ${i}» de G a A`);
    const { body, detail } = composeChange("Domingo 27 dic", phrases);
    expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
    expect(body).toBe("Domingo 27 dic: cambió el tono de «Canción número 0» de G a A; cambió el tono de «Canción número 1» de G a A, y 4 cambios más.");
    expect(detail?.split("\n")).toHaveLength(7);
    expect(detail?.startsWith("Domingo 27 dic, 6 cambios:\n• Cambió el tono")).toBe(true);
  });
  it("the bell is bounded too, and says how many are missing", () => {
    const { detail } = composeChange(null, Array.from({ length: 60 }, (_, i) => `servicio ${i}: entró una persona con nombre largo`));
    expect((detail ?? "").length).toBeLessThan(DETAIL_BODY_MAX + 80);
    expect(detail).toMatch(/• Y \d+ servicios más$/);
  });
  it("a long part is counted in the push and whole in the bell", () => {
    expect(composeChange(null, [{ short: "Domingo 9 ago: 3 cambios", full: "Domingo 9 ago: uno; dos; tres" }])).toEqual({
      body: "Domingo 9 ago: 3 cambios.",
      detail: "Domingo 9 ago: uno; dos; tres.",
    });
  });
});

describe("seats", () => {
  it("the reader's own", () => {
    expect(ownSeatChange(["BGV"], ["Líder"])).toBe("pasaste de BGV a Líder");
    expect(ownSeatChange(["BGV", "AG"], ["Líder", "AG"])).toBe("pasaste de BGV a Líder y sigues en AG");
    expect(ownSeatChange(["BGV"], ["BGV", "AG"])).toBe("ahora también estás en AG");
    expect(ownSeatChange(["BGV", "AG"], ["BGV"])).toBe("ya no estás en AG y sigues en BGV");
    expect(ownSeatChange(["BGV", "AG"], [])).toBe("ya no estás en el servicio (tu lugar era BGV y AG)");
    expect(ownSeatChange([""], [])).toBe("ya no estás en el servicio");
  });
  it("a person's, for the admins, keeping their name as written", () => {
    expect(personSeatChange("Anel", [], ["BGV"])).toBe("entró Anel (BGV)");
    expect(personSeatChange("Anel", ["BGV"], [])).toBe("salió Anel (BGV)");
    expect(personSeatChange("Anel", ["BGV"], ["Líder"])).toBe("Anel pasó de BGV a Líder");
    expect(personSeatChange(undefined, [], ["BGV"])).toBe("entró una persona (BGV)");
  });
  it("«e» before an i sound", () => {
    expect(listWords(["Anel", "Irma"])).toBe("Anel e Irma");
    expect(listWords(["Agua", "Hielo"])).toBe("Agua y Hielo");
    expect(listWords(["«Fe»", "«Himno»"])).toBe("«Fe» e «Himno»");
  });
});
