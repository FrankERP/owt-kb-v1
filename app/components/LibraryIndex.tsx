"use client";
// app/components/LibraryIndex.tsx
// The /biblioteca client index (spec §12.2, §18): search console, A–Z sections of
// rows, and the letter rail. All filtering is client-side over one fetched
// catalogue — the URL only mirrors the state so a view is shareable.
import { PAGE_TITLE } from "@/app/utils/homeHero";
import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { UNDER_NAVBAR_SCROLL_MT } from "@/app/utils/navbarHeight";
import { usePathname } from "next/navigation";
import type { Post, Tag, Author } from "@/app/utils/interface";
import { usePlayer } from "@/app/context/PlayerContext";
import {
  applyLibraryFilters,
  groupByLetter,
  libraryKeys,
  libraryThemes,
  makeLibraryFuse,
  recentSongs,
  serializeLibraryParams,
  type LibraryFilters as LibraryFiltersState,
} from "@/app/utils/libraryIndex";
import { LIBRARY_SEARCH_ID } from "@/app/utils/shortcuts";
import { plural } from "@/app/utils/plural";
import AnimatedList from "./ui/AnimatedList";
import Button from "./ui/Button";
import Keycap from "./ui/Keycap";
import LibraryFilters from "./LibraryFilters";
import LibraryLetterRail from "./LibraryLetterRail";
import LibraryRow from "./LibraryRow";
import LibraryShelf from "./LibraryShelf";
import QuickActions, { type QuickAction } from "./ui/QuickActions";
import { useToast } from "./ui/Toast";
import QuietState from "@/app/components/ui/QuietState";
import { MusicNoteIcon } from "@/app/components/ui/icons";

export type LibraryIndexProps = { posts: Post[]; tags: Tag[]; authors: Author[]; initial: LibraryFiltersState };

// The navbar is `sticky top-0` with a fixed h-20/lg:h-16 body under the safe-area
// inset, and publishes no `--navbar-h`; this is the same offset SectionNav uses,
// plus `--impersonation-offset` (0 unless the banner pushes the navbar down).
const UNDER_NAVBAR =
  "top-[calc(5rem+env(safe-area-inset-top)+var(--impersonation-offset))] lg:top-[calc(4rem+env(safe-area-inset-top)+var(--impersonation-offset))] " +
  UNDER_NAVBAR_SCROLL_MT;

// Where the "which letter is in view" band starts, in px from the top of the
// viewport. Deliberately ABOVE the sticky offset above (80 px on a phone, 64 on
// a desktop, plus the inset, plus the banner while impersonating — which only
// ever widens the gap) — `rootMargin` takes no `env()`, and a band that
// began exactly at the offset would leave the pinned heading on its edge.
const BAND_TOP_PX = 48;

export default function LibraryIndex(props: LibraryIndexProps) {
  const { posts, tags, authors, initial } = props;
  const pathname = usePathname();
  const [filters, setFilters] = useState<LibraryFiltersState>(initial);
  const fuse = useMemo(() => makeLibraryFuse(posts), [posts]);
  const keys = useMemo(() => libraryKeys(posts), [posts]);

  // URL mirrors the filters (shareable; the /tag* and /author* redirects land
  // here with them set). `history.replaceState`, deliberately, not the router —
  // the `AdminPanel.tsx` `?tab=` precedent (~line 671): `router.replace`
  // re-renders the route segment, which for this page means re-running the
  // Server Component's fetch on every keystroke for a purely local, client-side
  // filter. Rewriting the current history entry keeps the URL honest for
  // reload/Back with no round-trip and no navigation at all. replace, not push
  // — typing must not grow history. The cost, same as AdminPanel's: Next's router
  // never learns the new URL, so tapping the already-active Biblioteca tab after
  // typing pushes a bare /biblioteca while this list keeps its query (R1 ruling:
  // a reload resyncs; not worth a server round-trip per keystroke).
  const first = useRef(true);
  // «/» or ⌘K on another page lands here with the field ready to type in (`KeyboardShortcuts`). The hash goes, so
  // coming Back later does not jump to the field again.
  useEffect(() => {
    if (window.location.hash !== `#${LIBRARY_SEARCH_ID}`) return;
    document.getElementById(LIBRARY_SEARCH_ID)?.focus();
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const qs = serializeLibraryParams(filters);
    window.history.replaceState(window.history.state, "", qs ? `${pathname}?${qs}` : pathname);
  }, [filters, pathname]);

  const filtered = useMemo(() => applyLibraryFilters(posts, filters, fuse), [posts, filters, fuse]);
  const active = !!(filters.q || filters.tags.length || filters.author || filters.key);
  // Filters other than the query — what «Quitar filtros» in the empty state names.
  const filterCount = filters.tags.length + (filters.author ? 1 : 0) + (filters.key ? 1 : 0);
  // A query orders by relevance, so the letter sections only exist when idle.
  const groups = useMemo(
    () => (filters.q ? [{ letter: "", posts: filtered }] : groupByLetter(filtered)),
    [filtered, filters.q],
  );
  const letters = useMemo(() => groups.map((g) => g.letter).filter(Boolean), [groups]);

  // The rail is an index BAR: it shows where the list is, so the active letter
  // has to be optimistic on a jump (the scrub must track the finger, not the
  // scroll animation) and authoritative from the observer afterwards. The
  // "nothing is current" case is DERIVED, never stored — a query collapses the
  // sections, and a remembered letter that no longer has a section would
  // otherwise light up the moment the sections come back, ahead of the observer.
  const [seenLetter, setSeenLetter] = useState("");
  const activeLetter = letters.includes(seenLetter) ? seenLetter : "";

  const jump = useCallback((letter: string, behavior: ScrollBehavior = "smooth") => {
    setSeenLetter(letter);
    document.getElementById(`letra-${letter}`)?.scrollIntoView({ block: "start", behavior });
  }, []);

  // ONE IntersectionObserver over the headings, never a scroll listener: the
  // band starts ABOVE the sticky offset (5–6 rem + inset) and ends well short of
  // the fold, so the heading pinned under the navbar is the one inside it. Two
  // can intersect at once while the next section pushes the current one out —
  // `letters` order breaks that tie in favour of the pinned one. When nothing
  // intersects (a long section scrolled past its own heading) the last heading
  // above the band wins, which is the section the reader is actually in.
  useEffect(() => {
    if (letters.length < 2 || typeof IntersectionObserver === "undefined") return;
    const els = letters
      .map((l) => document.getElementById(`letra-${l}`))
      .filter((el): el is HTMLElement => el !== null);
    if (els.length === 0) return;
    const visible = new Set<string>();
    const letterOf = (el: Element) => el.id.slice("letra-".length);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(letterOf(e.target));
          else visible.delete(letterOf(e.target));
        }
        const inView = letters.find((l) => visible.has(l));
        if (inView) {
          setSeenLetter(inView);
          return;
        }
        const passed = els.filter((el) => el.getBoundingClientRect().top < BAND_TOP_PX);
        setSeenLetter(passed.length ? letterOf(passed[passed.length - 1]) : letters[0]);
      },
      { rootMargin: `-${BAND_TOP_PX}px 0px -70% 0px` },
    );
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, [letters]);

  // ONE quick-actions sheet for the whole page, not one per row. A mounted
  // `QuickActions` subscribes to the CueDialog layer context, so ~140 closed
  // sheets meant every dialog open or close anywhere re-rendered every row —
  // exactly the cost `LibraryRow`'s `memo` exists to avoid. The rows only report
  // the long press; the sheet lives here.
  //
  // The post and the OPEN flag are separate state on purpose: `CueDialog` keeps
  // its children mounted through the exit animation, so clearing the post on
  // close would blank the sheet's title while it slides away.
  const { openSheet } = usePlayer();
  const { toast } = useToast();
  const [actionsFor, setActionsFor] = useState<Post | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  // Stable, or `LibraryRow`'s `memo` buys nothing: a new callback identity on
  // every render is a new prop on all ~140 rows.
  const onQuickActions = useCallback((post: Post) => {
    setActionsFor(post);
    setActionsOpen(true);
  }, []);

  const slug = actionsFor?.slug?.current;
  const actions: QuickAction[] = actionsFor
    ? [
        { label: "Abrir", onSelect: () => openSheet(actionsFor._id) },
        // «Practicar» is deliberately absent: the player exposes ONE song entry point
        // (`openSheet`), which is exactly what «Abrir» already calls — a second button
        // running the same call would be two names for one action.
        ...(slug
          ? [
              {
                label: "Copiar enlace",
                onSelect: async () => {
                  try {
                    await navigator.clipboard.writeText(`${window.location.origin}/posts/${slug}`);
                    toast({ message: "Enlace copiado", tone: "ok" });
                  } catch {
                    // Denied permission, an insecure origin, or no clipboard at all —
                    // never close as success (the client-handler invariant).
                    toast({ message: "No se pudo copiar", tone: "error" });
                  }
                },
              } satisfies QuickAction,
            ]
          : []),
      ]
    : [];

  const set = (next: LibraryFiltersState) => setFilters(next);
  const clear = () => setFilters({ q: "", tags: [], author: "", key: "" });

  // The page's one count line, under the title: songs, themes (every tag that is
  // not a Tipo and has a song) and artists with a song. `ADR-0070`: the title is the
  // page's heading in the display face; the counts are its body-type subtitle.
  const themeCount = useMemo(() => libraryThemes(tags).length, [tags]);
  const artistCount = useMemo(() => authors.filter((a) => (a.postCount ?? 0) > 0).length, [authors]);
  // The shelf above the list (ADR-0088) — only while nothing filters, see `LibraryShelf`.
  const recent = useMemo(() => recentSongs(posts), [posts]);

  return (
    <div className="mx-auto max-w-7xl px-6 pb-16 pt-6 md:pt-10">
      <header className="mb-6 flex flex-col gap-2 md:mb-8">
        <h1 className={PAGE_TITLE}>
          Biblioteca
        </h1>
        <p className="font-body text-[17px] leading-snug text-ink-muted md:text-xl">
          {plural(posts.length, "canción", "canciones")}
          <span className="text-ink-dim"> · </span>
          {plural(themeCount, "tema", "temas")}
          <span className="text-ink-dim"> · </span>
          {plural(artistCount, "artista", "artistas")}
        </p>
      </header>

      {/* The search is a hairline, not a boxed console (ADR-0070's Biblioteca pass):
          on a page that IS a list, a box competes with the rows; a line reads as
          part of the same sheet. `min-w-0` on the field, `size={1}` on the input: a
          text input's intrinsic minimum is ~20 characters WIDE IN ITS OWN FONT, so
          at «Máximo» text size the field alone floors at ~320px and shoves «Filtros»
          off a 375pt screen — taking the page into sideways scroll. `min-w-0` is
          what lets the flex item shrink at all; `size={1}` lowers the intrinsic
          floor it would otherwise carry. */}
      <div className="mb-5 flex items-center gap-3 border-b border-ink/[0.10]">
        <label className="relative flex min-w-0 flex-1 items-center gap-3 text-ink-dim focus-within:text-ink-muted">
          <svg
            className="pointer-events-none shrink-0"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="20" y1="20" x2="16.5" y2="16.5" />
          </svg>
          <input
            id={LIBRARY_SEARCH_ID}
            type="search"
            size={1}
            value={filters.q}
            onChange={(e) => set({ ...filters, q: e.target.value })}
            // A fixed prompt: «Buscar entre 147 canciones» truncated on every phone and
            // grew with the catalogue. The ONE count on this surface (spec §18) is the
            // line under the title while idle, the results line once something filters.
            placeholder="Buscar canción o artista"
            aria-label="Buscar canciones por título, artista o tonalidad"
            className="w-full min-w-0 bg-transparent py-3.5 font-body text-[16px] text-ink placeholder:text-ink-dim focus:outline-none sm:text-[17px]"
          />
          <span aria-hidden className="brand-sweep absolute inset-x-0 -bottom-px h-px bg-accent" />
          {/* The key that lands here (`shortcuts.ts`), where there is a keyboard. It gives its place to what is typed. */}
          {!filters.q && <Keycap aria-hidden="true" className="pointer-events-none hidden shrink-0 text-ink-dim [@media(pointer:fine)]:inline-block">/</Keycap>}
        </label>
        <LibraryFilters filters={filters} onChange={set} tags={tags} authors={authors} keys={keys} resultCount={filtered.length} />
      </div>

      {/* Always mounted so a screen reader keeps ONE live region to announce
          into — mounting/unmounting it on `active` drops the announcement of
          the very change that flips `active`. Text is empty, not absent, when
          idle (the title's count line already says how many songs there are);
          Limpiar stays conditional since it has nothing to do idle. */}
      <div className={`flex items-center justify-between gap-3 ${active ? "mb-2" : ""}`}>
        <p className="font-body text-sm text-ink-dim" aria-live="polite">
          {active ? plural(filtered.length, "resultado", "resultados") : ""}
        </p>
        {active && (
          <Button variant="ghost" size="sm" onClick={clear}>
            Limpiar
          </Button>
        )}
      </div>

      {!active && <LibraryShelf title="Recién agregadas" posts={recent} />}

      <div className="relative">
        {filtered.length === 0 ? (
          // The way out sits under the message, not up by the search box: a reader
          // who just typed something that found nothing is looking HERE.
          <QuietState
            text={`${filters.q ? `Nada para «${filters.q}»` : "No se encontraron canciones"}${
              filterCount === 0 ? "" : filterCount === 1 ? " con 1 filtro activo" : ` con ${filterCount} filtros activos`
            }.`}
            icon={<MusicNoteIcon size={24} />}
          >
            {active && (
              <Button size="lg" onClick={clear}>
                {filterCount > 0 ? "Quitar filtros" : "Limpiar búsqueda"}
              </Button>
            )}
          </QuietState>
        ) : (
          <div className={letters.length > 1 ? "pr-7" : ""}>
            {groups.map((g) => (
              <section key={g.letter || "resultados"} aria-label={g.letter ? `Letra ${g.letter}` : "Resultados"}>
                {/* The letter in the display face, large and in the accent: it is an
                    INDEX, not a label, and the accent here is navigation — the same
                    cyan as the rail's active letter (ADR-0070's Biblioteca pass). Not
                    a full-width band: on desktop the band read as a heavy bar with
                    one letter in its corner (Frank, 2026-09-10). The sticky box is the
                    letter itself, so nothing spans the list. */}
                {g.letter && (
                  <h2
                    id={`letra-${g.letter}`}
                    className={`sticky ${UNDER_NAVBAR} z-[1] inline-flex min-w-[2.5rem] items-end rounded-br-xl bg-surface-base/90 pb-1.5 pr-3 pt-6 font-display text-[28px] font-semibold leading-none text-accent backdrop-blur-sm md:text-[34px]`}
                  >
                    {g.letter}
                  </h2>
                )}
                <AnimatedList
                  as="ul"
                  className="divide-y divide-ink/[0.10] border-y border-ink/[0.10]"
                  items={g.posts.map((p) => ({
                    key: p._id,
                    node: <LibraryRow post={p} onQuickActions={onQuickActions} />,
                  }))}
                />
              </section>
            ))}
          </div>
        )}
        {letters.length > 1 && (
          // AFTER the sections, deliberately — the rail positions itself
          // `absolute` inside the `relative` wrapper above, not as a float, so
          // DOM order no longer places it: the wrapper's `pr-7` gutter is what
          // it sits in — wider than the rail's own `right-1` offset plus its
          // ~24px pill, so a scrubbing pill never overlaps row content. Its own
          // chrome, scrub and progress live in the component.
          <LibraryLetterRail letters={letters} active={activeLetter} onJump={jump} />
        )}
      </div>
      <QuickActions
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title={actionsFor?.title ?? ""}
        subtitle={actionsFor?.author || undefined}
        actions={actions}
      />
    </div>
  );
}
