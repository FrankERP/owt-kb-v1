// Pure library logic (spec §12.2). NEUTRAL module — no React, no "use client" —
// so the /biblioteca Server Component and the client index share one truth.
// Search is the former SongSearchList's algorithm, moved here with ONE narrowing (see artistStartsWith below):
// ≤2 chars → accent-folded substring, prefix first; 3+ → Fuse, prefix first.
// Both branches read the ARTIST (legacy `author` + `authors[]` names) — see artistOf.
import Fuse, { IFuseOptions } from "fuse.js";
import type { Post, Tag } from "./interface";
import { formatKey } from "./formatKey";
import { normalizeText } from "./normalizeText";

export const TIPO_SLUGS = ["up-beat", "down-beat", "transition"] as const;

export type LibraryFilters = { q: string; tags: string[]; author: string; key: string };

export function parseLibraryParams(sp: Record<string, string | string[] | undefined>): LibraryFilters {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] ?? "" : v ?? "");
  return {
    q: one(sp.q).trim(),
    tags: one(sp.tag).split(",").map((s) => s.trim()).filter(Boolean),
    author: one(sp.author).trim(),
    key: one(sp.key).trim(),
  };
}

export function serializeLibraryParams(f: LibraryFilters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.tags.length) p.set("tag", f.tags.join(","));
  if (f.author) p.set("author", f.author);
  if (f.key) p.set("key", f.key);
  return p.toString();
}

// An artist is BOTH the legacy `author` string and the `authors[]` references
// (F3) — most of the catalogue carries the references and an empty string, so a
// Fuse key of "author" alone never found "Hillsong Worship". `getFn` only reads
// `path[0]`, so a nested "authors.name" key would read nothing; the index carries
// one flat, derived field instead, built where the Fuse is built.
export const artistOf = (p: Post): string =>
  [p.author, ...(p.authors ?? []).map((a) => a.name)].filter(Boolean).join(" · ");

/** A post as the Fuse index holds it: the post plus its joined artist string. */
export type IndexedPost = Post & { artist: string };

const FUSE: IFuseOptions<IndexedPost> = {
  keys: [{ name: "title", weight: 3 }, { name: "artist", weight: 1.5 }, { name: "key", weight: 1 }],
  threshold: 0.35, distance: 200, minMatchCharLength: 2, shouldSort: true, includeScore: true,
  getFn: (obj, path) => {
    const key = Array.isArray(path) ? path[0] : path;
    const val = (obj as unknown as Record<string, unknown>)[key];
    return typeof val === "string" ? normalizeText(val) : "";
  },
};

export function makeLibraryFuse(posts: Post[]): Fuse<IndexedPost> {
  return new Fuse(posts.map((p) => ({ ...p, artist: artistOf(p) })), FUSE);
}

// A 1-2 char query against the raw artist string false-positives on any word
// containing it mid-token (e.g. "an" inside "Redman") — narrow artist matching
// to a per-word prefix so short queries stay precise; title keeps full substring
// matching since it's what's visually shown, sorted prefix-first below.
const artistStartsWith = (artist: string, ql: string) =>
  normalizeText(artist).split(/\s+/).some((w) => w.startsWith(ql));

export function searchPosts(posts: Post[], q: string, fuse: Fuse<IndexedPost> = makeLibraryFuse(posts)): Post[] {
  const raw = q.trim();
  if (!raw) return posts;
  const ql = normalizeText(raw);
  if (raw.length <= 2) {
    return posts
      .filter((p) => normalizeText(p.title).includes(ql) || artistStartsWith(artistOf(p), ql) || normalizeText(p.key ?? "") === ql)
      .sort((a, b) => {
        const at = normalizeText(a.title), bt = normalizeText(b.title);
        const as = at.startsWith(ql), bs = bt.startsWith(ql);
        if (as !== bs) return as ? -1 : 1;
        return at.localeCompare(bt);
      });
  }
  return fuse.search(ql)
    .sort((a, b) => {
      const rank = (t: string) => (t.startsWith(ql) ? 0 : t.includes(ql) ? 1 : 2);
      const d = rank(normalizeText(a.item.title)) - rank(normalizeText(b.item.title));
      return d !== 0 ? d : (a.score ?? 1) - (b.score ?? 1);
    })
    .map((r) => r.item);
}

/** Alphabetical by title with accents and case folded — the order a Spanish reader expects. */
export const compareByTitle = (a: { title: string }, b: { title: string }) =>
  normalizeText(a.title).localeCompare(normalizeText(b.title));
const byTitle = compareByTitle;

export const isTipoSlug = (slug: string) => (TIPO_SLUGS as readonly string[]).includes(slug);

/** The themes the drawer offers and the title line counts: every tag that is not a
 *  Tipo and has at least one song. ONE definition, so «43 temas» under the title and
 *  the chip cloud can never disagree on what a theme is. */
export function libraryThemes(tags: Tag[]): Tag[] {
  return tags.filter((t) => !isTipoSlug(t.slug.current) && (t.postCount ?? 0) > 0);
}
const hasTag = (p: Post, slug: string) => (p.tags ?? []).some((t) => t.slug?.current === slug);

// A query orders by relevance, so it runs FIRST over the WHOLE catalogue (using
// the shared `fuse`, built once by the caller over every post — rebuilding it
// per filter change is the cost this ordering avoids). Filters then narrow
// that order with `.filter`, which preserves it. Without a query there is no
// relevance order to preserve, so filters run first and A–Z sort runs last.
// `tags` carries two axes in one list: the Tipo and the themes. Within an axis a
// song needs ANY chosen slug (picking «amor» and «gratitud» widens the list);
// across axes — Tipo, themes, artist, key — every one must hold.
export function applyLibraryFilters(posts: Post[], f: LibraryFilters, fuse?: Fuse<IndexedPost>): Post[] {
  let out = f.q ? searchPosts(posts, f.q, fuse) : posts;
  const tipos = f.tags.filter(isTipoSlug), themes = f.tags.filter((s) => !isTipoSlug(s));
  if (tipos.length) out = out.filter((p) => tipos.some((slug) => hasTag(p, slug)));
  if (themes.length) out = out.filter((p) => themes.some((slug) => hasTag(p, slug)));
  if (f.author) {
    const a = normalizeText(f.author);
    out = out.filter((p) => (p.authors ?? []).some((x) => x.slug?.current === f.author) || normalizeText(p.author ?? "") === a);
  }
  // By the name it is shown under: «C#» and «Db» are one option of the filter, and one key.
  if (f.key) out = out.filter((p) => formatKey(p.key) === formatKey(f.key));
  return f.q ? out : [...out].sort(byTitle);
}

export type LetterGroup = { letter: string; posts: Post[] };

/**
 * THE letter rule (ADR-0070): a list filed by the folded first letter of each
 * row's `nameOf` («Él» under E), «#» last for anything that does not start
 * with a letter, letters in `sortDir`. Rows keep the order the caller gave
 * them — Biblioteca sorts by title first, Miembros by the shown name in its
 * own direction, Canciones by title — so one rule serves all three.
 */
export function groupRowsByLetter<T>(
  rows: readonly T[],
  nameOf: (row: T) => string,
  sortDir: "asc" | "desc" = "asc",
): { letter: string; rows: T[] }[] {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const c = normalizeText(nameOf(row)).trim().charAt(0).toUpperCase();
    const letter = /[A-Z]/.test(c) ? c : "#";
    (map.get(letter) ?? map.set(letter, []).get(letter)!).push(row);
  }
  const letters = [...map.keys()].filter((l) => l !== "#").sort();
  if (sortDir === "desc") letters.reverse();
  if (map.has("#")) letters.push("#");
  return letters.map((letter) => ({ letter, rows: map.get(letter)! }));
}

export function groupByLetter(posts: Post[]): LetterGroup[] {
  return groupRowsByLetter(posts, (p) => p.title).map((g) => ({ letter: g.letter, posts: [...g.rows].sort(byTitle) }));
}

/**
 * The Biblioteca's «Recién agregadas» shelf (ADR-0088): the last songs that joined the
 * catalogue, newest first, by the document's own `_createdAt` — no editor keeps it up. A song
 * with no date is never «new»; two created in the same instant fall back to the title, so the
 * shelf does not reshuffle between renders.
 */
export function recentSongs(posts: readonly Post[], n = 8): Post[] {
  return posts
    .filter((p) => typeof p._createdAt === "string" && p._createdAt !== "")
    .sort((a, b) => (a._createdAt! < b._createdAt! ? 1 : a._createdAt! > b._createdAt! ? -1 : byTitle(a, b)))
    .slice(0, n);
}

export function libraryKeys(posts: Post[]): string[] {
  const byName = new Map<string, string>();
  for (const key of posts.map((p) => (p.key ?? "").trim()).filter(Boolean).sort()) {
    if (!byName.has(formatKey(key))) byName.set(formatKey(key), key);
  }
  return [...byName.values()];
}
