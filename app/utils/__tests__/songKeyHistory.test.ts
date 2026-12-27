// «Ver tonos»: what the reads and the count answer over a small dataset (groq-js, so the queries themselves run),
// and the words all three apps say about it. `native/contract/song-key-history.json` is built HERE and read by the
// Swift and Kotlin suites. Regenerate after a deliberate change with
// `UPDATE_KEY_HISTORY_CONTRACT=1 npx vitest run app/utils/__tests__/songKeyHistory.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";

vi.mock("server-only", () => ({}));
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: fetchMock } }));

import { songKeyHistoriesFor } from "../songKeyHistoryRead";
import { songKeyHistoryCopy as copy, type SongKeyHistory } from "../songKeyHistory";
import { sameKey } from "../transpose";

const FIXTURE = "native/contract/song-key-history.json";
const TODAY = "2099-01-05";
type Doc = Record<string, unknown> & { _id: string };

const member = (id: string, name: string): Doc => ({ _id: id, _type: "teamMembers", member_name: `${name} Prueba`, alias: name });
const lead = (...ids: string[]) => ids.map((id) => ({ _key: id, _ref: id }));
const row = (song: string, play_key?: string, leads?: string[]) => ({
  _key: `${song}-${play_key ?? "x"}`, song: { _ref: song }, ...(play_key === undefined ? {} : { play_key }), ...(leads ? { leads: lead(...leads) } : {}),
});
const sunday = (week: string, ...songs: ReturnType<typeof row>[]): Doc => ({ _id: `set-${week}`, _type: "featuredSongs", week, songs });
const sundayRole = (week: string, leads: string[], extra: object = {}): Doc => ({ _id: `role-${week}`, _type: "sunday_role", week, Lead: lead(...leads), ...extra });
/** `n` Sundays before the leaders were kept, January 4 and 15 of each month of `year`. A year per song: two setlists of one day would be ambiguous. */
const before = (n: number, song: string, key: string, year: number): Doc[] =>
  Array.from({ length: n }, (_, i) => sunday(`${year}-${String(1 + Math.floor(i / 2)).padStart(2, "0")}-${i % 2 ? "15" : "04"}`, row(song, key)));

const DOCS: Doc[] = [
  member("majo", "Majo"), member("beto", "Beto"), member("ximena", "Ximena"), member("tono", "Toño"), member("lore", "Lore"),
  ...["rio", "canto", "nueva", "noche", "vieja"].map((id) => ({ _id: id, _type: "post", title: id, slug: { current: `${id}-slug` } })),
  // The service being prepared: Majo and Beto.
  sundayRole("2099-01-10", ["majo", "beto"]),

  // «Río de gracia»: 29 plays, C 21, Db 6 (one stored as C#), D 2; the latest three in Db; five say who led.
  ...before(19, "rio", "C", 2095), ...before(3, "rio", "Db", 2094), ...before(2, "rio", "D", 2093),
  sunday("2098-07-12", row("rio", "C")), sundayRole("2098-07-12", ["majo", "tono"]),
  sunday("2098-09-06", row("rio", "C")), sundayRole("2098-09-06", ["beto", "lore"]),
  sunday("2098-10-04", row("rio", "C#")), sundayRole("2098-10-04", ["ximena"]),
  sunday("2098-10-18", row("rio", "Db"), row("rio", "G")), sundayRole("2098-10-18", ["lore"]),
  sunday("2098-11-15", row("rio", "Db")), sundayRole("2098-11-15", ["ximena", "majo"]),
  // Not played: a Sunday still to come, and a special nobody has published.
  sunday("2099-01-10", row("rio", "A")),
  { _id: "sp-draft", _type: "special_role", date: "2098-12-01", published: false, Lead: lead("majo"), songs: [row("rio", "A")] },

  // «Tu nombre es mi canto»: 13 plays, one with no key; three say who led, never Majo.
  ...before(7, "canto", "G", 2085), ...before(2, "canto", "A", 2084), sunday("2083-01-04", row("canto")),
  sunday("2098-05-17", row("canto", "A")), sundayRole("2098-05-17", ["ximena", "tono"]),
  { _id: "sat-set", _type: "saturdarSongs", week: "2098-06-20", songs: [row("canto", "G")] },
  { _id: "sat-role", _type: "saturday_role", week: "2098-06-20", Lead: lead("lore") },
  sunday("2098-11-29", row("canto", "G")), sundayRole("2098-11-29", ["beto", "lore"]),

  // «Noche»: a night of worship says who led each song; a published special is its own Lead seat.
  { _id: "sp-night", _type: "special_role", date: "2098-08-08", format: "worship_night", Lead: lead("majo", "beto", "lore"), songs: [row("noche", "E", ["beto", "lore"]), row("vieja", "B")] },
  { _id: "sp-one", _type: "special_role", date: "2098-12-24", Lead: lead("majo", "beto", "ximena"), songs: [row("noche", "F")] },
  // «Vieja»: a draft service says nothing of who led, nor do two services on one day.
  sunday("2098-08-16", row("vieja", "B")), sundayRole("2098-08-16", ["majo"], { published: false }),
  sunday("2098-08-23", row("vieja", "B")), sundayRole("2098-08-23", ["majo"]), { ...sundayRole("2098-08-23", ["beto"]), _id: "role-twin" },
];

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async (query: string, params: Record<string, unknown>) =>
    (await evaluate(parse(query, { params }), { dataset: DOCS, params })).get());
});

const IDS = ["rio", "canto", "nueva", "noche", "vieja"];
const read = (me = "majo", role = "role-2099-01-10") => songKeyHistoriesFor(IDS, role, me, TODAY);

describe("songKeyHistoriesFor", () => {
  it("counts each key once per service, two names of one key together, the most played first", async () => {
    const { rio } = (await read())!;
    expect(rio.total).toBe(29);
    expect(rio.keys).toEqual([{ key: "C", count: 21, run: 0 }, { key: "Db", count: 6, run: 3 }, { key: "D", count: 2, run: 0 }]);
    expect(rio.known).toBe(5);
    expect(rio.slug).toBe("rio-slug");
  });

  it("says when each lead of this service led it, in which key and with whom, and that they differ", async () => {
    const { rio } = (await read())!;
    expect(rio.mine).toEqual({ plays: [{ key: "Db", date: "2098-11-15", with: ["Ximena"] }, { key: "C", date: "2098-07-12", with: ["Toño"] }], more: 0 });
    expect(rio.partners).toEqual([{ name: "Beto", plays: [{ key: "C", date: "2098-09-06", with: ["Lore"] }], more: 0 }]);
    expect(rio.apart).toEqual({ mine: "Db", name: "Beto", theirs: "C" });
  });

  it("a play with no key counts as played, apart from the keys; not having led is not «never»", async () => {
    const { canto } = (await read())!;
    expect([canto.total, canto.unkeyed, canto.known]).toEqual([13, 1, 3]);
    expect(canto.keys.map((k) => [k.key, k.count])).toEqual([["G", 9], ["A", 3]]);
    expect(canto.mine).toEqual({ plays: [], more: 0 });
    expect(canto.apart).toBeNull();
  });

  it("on a night of worship only the song's own leaders led it, and a song with none is unknown", async () => {
    const { noche, vieja } = (await read())!;
    // Majo was in that night's seat and did not lead this song; the other special is the whole seat.
    expect(noche.mine.plays).toEqual([{ key: "F", date: "2098-12-24", with: ["Beto", "Ximena"] }]);
    expect(noche.partners[0].plays).toEqual([{ key: "F", date: "2098-12-24", with: ["Majo", "Ximena"] }, { key: "E", date: "2098-08-08", with: ["Lore"] }]);
    expect(noche.known).toBe(2);
    // The night with no leader, a draft service, and a day with two services: nothing is guessed.
    expect([vieja.total, vieja.known]).toEqual([3, 0]);
    expect(vieja.keys).toEqual([{ key: "B", count: 3, run: 0 }]);
  });

  it("answers a song never played with zeros", async () => {
    expect((await read())!.nueva).toEqual({ slug: "nueva-slug", total: 0, unkeyed: 0, known: 0, keys: [], mine: { plays: [], more: 0 }, partners: [], apart: null });
  });

  it("is only for a lead of that published service", async () => {
    expect(await read("lore")).toBeNull();
    expect(await read("majo", "role-2098-08-16")).toBeNull();
  });

  it("puts no member id in the answer", async () => {
    const wire = JSON.stringify(await read());
    for (const id of ["majo", "beto", "ximena", "tono", "lore"]) expect(wire).not.toContain(`"${id}"`);
  });

  it("a newest play with no key is the last one: no older key speaks for it", async () => {
    const day = (d: string, key: string | undefined, who: string) => [sunday(d, row("rio", key)), sundayRole(d, [who])];
    const docs = [
      member("majo", "Majo"), member("beto", "Beto"), sundayRole("2099-01-10", ["majo", "beto"]),
      ...day("2098-10-04", "D", "beto"), ...day("2098-11-01", "C", "majo"), ...day("2098-12-20", undefined, "majo"),
    ];
    fetchMock.mockImplementation(async (query: string, params: Record<string, unknown>) =>
      (await evaluate(parse(query, { params }), { dataset: docs, params })).get());
    const { rio } = (await read())!;
    expect(rio.mine.plays.map((p) => p.key)).toEqual([null, "C"]);
    expect(rio.apart).toBeNull();
    expect(rio.keys.map((k) => k.run)).toEqual([0, 0]);
  });

  it("lists four plays of a person and counts the rest", async () => {
    const many = [
      sundayRole("2099-01-10", ["majo"]), member("majo", "Majo"),
      ...["01", "02", "03", "04", "05", "06"].flatMap((d) => [sunday(`2098-10-${d}`, row("rio", "C")), sundayRole(`2098-10-${d}`, ["majo"])]),
    ];
    fetchMock.mockImplementation(async (query: string, params: Record<string, unknown>) =>
      (await evaluate(parse(query, { params }), { dataset: many, params })).get());
    const { rio } = (await read())!;
    expect(rio.mine.plays.map((p) => p.date)).toEqual(["2098-10-06", "2098-10-05", "2098-10-04", "2098-10-03"]);
    expect(rio.mine.more).toBe(2);
    expect(rio.mine.plays[0].with).toEqual([]);
  });
});

/** What each app writes for one answer, given the song's own key. */
function words(h: SongKeyHistory, original: string) {
  return {
    original,
    times: copy.times(h.total),
    title: copy.title(h),
    tags: h.keys.map((k) => copy.tag(k.run, sameKey(k.key, original))),
    unkeyed: copy.unkeyed(h),
    mine: h.mine.plays.map(copy.play),
    more: copy.more(h.mine.more),
    notMine: copy.notMine(h),
    partners: h.partners.map((p) => p.plays.map(copy.play)),
    foot: copy.foot(h),
  };
}

describe("songKeyHistoryCopy", () => {
  it("speaks plainly, and says «una» as one", async () => {
    const { rio, canto, vieja } = (await read())!;
    expect(words(rio, "D")).toMatchObject({
      times: "29 veces", tags: [null, "las últimas 3", "original"], mine: ["15 nov 2098, con Ximena", "12 jul 2098, con Toño"],
      foot: "Quién dirigió se guarda desde abril de 2026: lo sabemos en 5 de las 29 veces.",
    });
    expect(copy.unkeyed(canto)).toBe("1 vez no tiene tono guardado.");
    expect(copy.notMine(canto)).toBe("No apareces en las 3 veces que sabemos quién dirigió. De las otras 10 no hay dato.");
    expect(copy.notMine(vieja)).toBe("No sabemos quién la dirigió: eso se guarda desde abril de 2026.");
    expect(copy.foot(vieja)).toBeNull();
    const one = { ...canto, total: 2, known: 1 };
    expect(copy.notMine(one)).toBe("No apareces en la vez que sabemos quién dirigió. De la otra no hay dato.");
    expect(copy.notMine({ ...one, total: 1 })).toBe("No apareces en la vez que sabemos quién dirigió.");
    expect(copy.foot({ ...one, total: 1 })).toBeNull();
    expect([copy.more(0), copy.more(1), copy.more(2)]).toEqual([null, "y 1 vez más", "y 2 veces más"]);
    expect(copy.play({ key: "C", date: "2098-10-04", with: ["Beto", "Lore", "Toño"] })).toBe("4 oct 2098, con Beto, Lore y Toño");
    expect(copy.play({ key: "C", date: "2098-10-04", with: [] })).toBe("4 oct 2098");
  });

  it("matches the fixture both apps read", async () => {
    const answer = (await read())!;
    const originals: Record<string, string> = { rio: "D", canto: "G", nueva: "E", noche: "E", vieja: "B" };
    const built = JSON.stringify({
      _comment: "«Ver tonos». GET /api/app/v1/songs/key-history and the words each app writes about it. Built by app/utils/__tests__/songKeyHistory.test.ts. Regenerate with UPDATE_KEY_HISTORY_CONTRACT=1.",
      answer,
      fixed: {
        button: copy.button, never: copy.never, mine: copy.mine.join(" "), partner: copy.partner("Beto"),
        apart: copy.apart("Beto"), openPlays: copy.openPlays, done: copy.done,
      },
      words: Object.fromEntries(IDS.map((id) => [id, words(answer[id], originals[id])])),
    }, null, 2) + "\n";
    if (process.env.UPDATE_KEY_HISTORY_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });
});
