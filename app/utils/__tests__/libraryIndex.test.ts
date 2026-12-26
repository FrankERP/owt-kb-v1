import { describe, it, expect } from "vitest";
import {
  parseLibraryParams, serializeLibraryParams, applyLibraryFilters, groupByLetter, libraryKeys, TIPO_SLUGS,
  searchPosts, makeLibraryFuse,
  libraryThemes, recentSongs,
} from "../libraryIndex";
import type { Post, Tag } from "../interface";

const tag = (slug: string) => ({ _id: `t-${slug}`, name: slug, slug: { current: slug } });
const post = (title: string, extra: Partial<Post> = {}): Post =>
  ({ _id: title, title, author: "", slug: { current: title }, key: "", bpm: "", timeSig: "", tags: [], ...extra } as unknown as Post);

const POSTS = [
  post("Ánclame", { author: "Marco", key: "G", tags: [tag("up-beat"), tag("amor")] }),
  post("Alaba", { author: "Elevation", key: "A", tags: [tag("down-beat")] }),
  post("10,000 razones", { author: "Redman", key: "G", tags: [tag("gratitud")], authors: [{ _id: "a1", name: "Redman", slug: { current: "redman" } }] }),
  post("Bueno es", { author: "Hillsong", key: "D", tags: [tag("up-beat"), tag("amor")] }),
];

// F3: the artist lives in `authors[]` and the legacy `author` string is empty —
// the shape most of the catalogue actually has. Kept out of POSTS so the
// pre-F3 expectations above (counts, A–Z order) keep stating what they stated.
const REFERENCED = post("Agua Viva", {
  author: "",
  key: "E",
  tags: [tag("up-beat")],
  authors: [{ _id: "a2", name: "Hillsong Worship", slug: { current: "hillsong-worship" } }],
});

describe("parseLibraryParams / serializeLibraryParams", () => {
  it("reads q, tag (comma list), author, key; ignores unknown keys", () => {
    expect(parseLibraryParams({ q: "ala", tag: "up-beat,amor", author: "redman", key: "G", x: "1" }))
      .toEqual({ q: "ala", tags: ["up-beat", "amor"], author: "redman", key: "G" });
  });
  it("round-trips and omits empty fields", () => {
    expect(serializeLibraryParams({ q: "", tags: ["amor"], author: "", key: "" })).toBe("tag=amor");
    expect(serializeLibraryParams({ q: "a b", tags: [], author: "", key: "" })).toBe("q=a+b");
    expect(serializeLibraryParams(parseLibraryParams({}))).toBe("");
  });
});

describe("applyLibraryFilters", () => {
  it("no filters → every post, A–Z by folded title", () => {
    expect(applyLibraryFilters(POSTS, parseLibraryParams({})).map((p) => p.title))
      .toEqual(["10,000 razones", "Alaba", "Ánclame", "Bueno es"]);
  });
  it("themes are OR-ed: a song carrying ANY chosen theme shows", () => {
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ tag: "amor,gratitud" })).map((p) => p.title))
      .toEqual(["10,000 razones", "Ánclame", "Bueno es"]);
  });
  it("the Tipo is its own axis, AND-ed on top of the themes", () => {
    // up-beat AND (amor OR gratitud): «10,000 razones» has gratitud but is not up-beat.
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ tag: "up-beat,amor,gratitud" })).map((p) => p.title))
      .toEqual(["Ánclame", "Bueno es"]);
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ tag: "down-beat,amor" }))).toEqual([]);
  });
  it("two Tipos in a hand-edited URL are OR-ed too, not an empty list", () => {
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ tag: "up-beat,down-beat" })).map((p) => p.title))
      .toEqual(["Alaba", "Ánclame", "Bueno es"]);
  });
  it("author matches the reference slug OR the legacy author string, accent-insensitive", () => {
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ author: "redman" }))).toHaveLength(1);
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ author: "Elevation" }))).toHaveLength(1);
  });
  it("key is exact", () => {
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ key: "G" }))).toHaveLength(2);
  });
  it("short queries are accent-insensitive prefix-first substring matches", () => {
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ q: "an" })).map((p) => p.title)).toEqual(["Ánclame"]);
  });
  it("3+ char queries are fuzzy and keep prefix matches first", () => {
    const titles = applyLibraryFilters(POSTS, parseLibraryParams({ q: "alab" })).map((p) => p.title);
    expect(titles[0]).toBe("Alaba");
  });
  it("finds a song by an artist that only exists as a reference — legacy `author` empty (F3)", () => {
    // The real catalogue shape: `author` blank, the artist in `authors[]`. Before
    // F3 the Fuse index only carried `author`, so this post was unreachable by name.
    const titles = applyLibraryFilters([...POSTS, REFERENCED], parseLibraryParams({ q: "hillsong" })).map((p) => p.title);
    expect(titles).toContain("Agua Viva");
  });
  it("a 1-2 char query reaches the referenced artist too, by per-word prefix", () => {
    // "Bueno es" comes along: its legacy `author` is "Hillsong" too.
    expect(applyLibraryFilters([...POSTS, REFERENCED], parseLibraryParams({ q: "hi" })).map((p) => p.title))
      .toEqual(["Agua Viva", "Bueno es"]);
  });
  it("the short-query narrowing still holds: a mid-token artist substring does not match", () => {
    // "or" sits inside "Worship" but starts no word of it.
    expect(applyLibraryFilters([...POSTS, REFERENCED], parseLibraryParams({ q: "or" })).map((p) => p.title)).toEqual([]);
  });
  it("a query runs first over the whole catalogue; tag/author/key then narrow that order without re-sorting", () => {
    const fuse = makeLibraryFuse(POSTS);
    const expected = searchPosts(POSTS, "e", fuse).filter((p) => (p.tags ?? []).some((t) => t.slug?.current === "up-beat"));
    expect(applyLibraryFilters(POSTS, parseLibraryParams({ tag: "up-beat", q: "e" }), fuse)).toEqual(expected);
  });
});

describe("groupByLetter", () => {
  it("groups by folded first letter, digits under #, sections in A–Z order with # last", () => {
    const groups = groupByLetter(applyLibraryFilters(POSTS, parseLibraryParams({})));
    expect(groups.map((g) => g.letter)).toEqual(["A", "B", "#"]);
    expect(groups[0].posts.map((p) => p.title)).toEqual(["Alaba", "Ánclame"]);
  });
});

describe("libraryKeys / TIPO_SLUGS", () => {
  it("lists distinct keys sorted, blanks dropped", () => {
    expect(libraryKeys(POSTS)).toEqual(["A", "D", "G"]);
  });
  it("offers a key stored under two names once, and finds the songs of both", () => {
    const both = [post("Uno", { key: "Db" }), post("Dos", { key: "C#" }), post("Tres", { key: "D" })];
    const keys = libraryKeys(both);
    expect(keys).toEqual(["C#", "D"]);
    const found = applyLibraryFilters(both, { ...parseLibraryParams({}), key: keys[0] });
    expect(found.map((p) => p.title)).toEqual(["Dos", "Uno"]);
  });
  it("pins the three Tipo slugs", () => {
    expect(TIPO_SLUGS).toEqual(["up-beat", "down-beat", "transition"]);
  });
});

describe("libraryThemes", () => {
  const tag = (slug: string, postCount: number): Tag => ({ _id: slug, name: slug, slug: { current: slug }, postCount });
  it("is every non-Tipo tag with at least one song — the ONE definition the drawer and the count line share", () => {
    const tags = [tag("alabanza", 10), tag("up-beat", 8), tag("down-beat", 4), tag("vacio", 0), tag("adoracion", 3)];
    expect(libraryThemes(tags).map((t) => t.slug.current)).toEqual(["alabanza", "adoracion"]);
    expect(libraryThemes([])).toEqual([]);
  });
});

describe("recentSongs", () => {
  const dated = [
    post("Vieja", { _createdAt: "2024-08-01T10:00:00Z" }),
    post("Nueva", { _createdAt: "2026-11-05T10:00:00Z" }),
    post("Sin fecha"),
    post("Media", { _createdAt: "2026-06-25T10:00:00Z" }),
  ];

  it("lists the last songs that joined the catalogue, newest first", () => {
    expect(recentSongs(dated).map((p) => p.title)).toEqual(["Nueva", "Media", "Vieja"]);
  });

  it("never calls a song with no creation date new", () => {
    expect(recentSongs(dated).some((p) => p.title === "Sin fecha")).toBe(false);
    expect(recentSongs([post("Sin fecha")])).toEqual([]);
  });

  it("keeps to the shelf's length, and breaks a tie by title so the shelf never reshuffles", () => {
    const same = ["Zeta", "Alfa", "Mora"].map((t) => post(t, { _createdAt: "2026-06-25T10:00:00Z" }));
    expect(recentSongs(same).map((p) => p.title)).toEqual(["Alfa", "Mora", "Zeta"]);
    expect(recentSongs(same, 2)).toHaveLength(2);
  });

  it("does not reorder the list it was given", () => {
    const before = dated.map((p) => p.title);
    recentSongs(dated);
    expect(dated.map((p) => p.title)).toEqual(before);
  });
});
