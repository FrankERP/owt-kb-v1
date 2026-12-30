import type { Metadata } from "next";
import { Post } from "@/app/utils/interface";
import { bodyToLyrics, groupBySections } from "@/app/utils/lyrics";
import { client } from "@/sanity/lib/client";
import { serverClient } from "@/sanity/lib/serverClient";
import { priv } from "@/app/utils/memberPrivateGroq";
import { operationalClient } from "@/sanity/lib/operationalClient";
import {
  canonicalizePlayHistory,
  playHistoryTargetKey,
  serviceDayKey,
} from "@/app/utils/serviceReadSelect";
import Link from "next/link";
import { PortableText } from "next-sanity";
import type { PortableTextComponents } from "@portabletext/react";
import Image from "next/image";
import { urlFor } from "@/sanity/lib/image";
import { notFound } from "next/navigation";
import { songSections, type SongSection } from "@/app/utils/songSections";
import AssistantPageContext from "@/app/components/assistant/AssistantPageContext";
import Navbar from "@/app/components/Navbar";
import SectionNav from "@/app/components/SectionNav";
import ChordChart from "@/app/components/ChordChart";
import EditSongButton from "@/app/components/EditSongButton";
import SongAudioSection from "@/app/components/SongAudioSection";
import RehearsalPlayer from "@/app/components/song/RehearsalPlayer";
import SongHeroPills from "@/app/components/song/SongHeroPills";
import { TransposeProvider } from "@/app/components/song/TransposeProvider";
import KeepAwake from "@/app/components/song/KeepAwake";
import NextInSet from "@/app/components/song/NextInSet";
import SongHeroPlay from "@/app/components/song/SongHeroPlay";
import SongReadingHeader from "@/app/components/song/SongReadingHeader";
import StageButton from "@/app/components/song/StageButton";
import { SongTurnPages, SongTurnProvider } from "@/app/components/song/SongTurnPage";
import LyricsAutoscroll from "@/app/components/song/LyricsAutoscroll";
import TutorialPoster from "@/app/components/song/TutorialPoster";
import { dimRepeatMarkers, LYRIC_EYEBROW_BLOCK } from "@/app/utils/lyricMarkers";
import { keyPlace } from "@/app/utils/songKeys";
import { parseKeyParam, parsePlaceParam, songPageHref, songSeat } from "@/app/utils/songOpening";
import { mixTones } from "@/app/utils/rehearsalMixes";
import type { SongAudio } from "@/app/components/song/useSongAudio";
import { countLyricLines } from "@/app/utils/practice";
import { requireWorshipPage } from "@/app/utils/worshipPageGate";
import { revealProps } from "@/app/utils/reveal";
import { formatKey } from "@/app/utils/formatKey";
import { splitSongTitle } from "@/app/utils/songTitle";
import { SHEET_TITLE } from "@/app/utils/homeHero";
import { ClockIcon, ExternalLinkIcon, HeadphonesIcon, LyricsIcon, MusicNoteIcon, VideoIcon } from "@/app/components/ui/icons";
import SongHeroCover from "@/app/components/song/SongHeroCover";
import SongCover from "@/app/components/service/SongCover";
import DateTile from "@/app/components/jovenes/DateTile";
import { POST_COVER_GROQ, SONG_COVER_GROQ, songCoverUrl } from "@/app/utils/songCover";
import { SERVICE_TONE } from "@/app/utils/serviceToneStyle";
import { Fragment } from "react";
import { formatHistoryDate, ledByLine } from "@/app/utils/historyDate";
import { mergeAudioTrackUrls, mixAudioDocId } from "@/app/utils/mixAudioPrivate";

interface Params {
  params: Promise<{ slug: string }>;
}
// `?tono=G&lugar=2`: the key and the place it has in the service the song was opened from («Ver la página
// completa» in the sheet, «Sigue»).
type PageProps = Params & { searchParams: Promise<{ tono?: string | string[]; lugar?: string | string[] }> };

// Per-song page title/description so browser tabs, bookmarks and shared links
// show the song name instead of the generic site title.
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const post = await client.fetch<{ title?: string; author?: string } | null>(
    `*[_type == "post" && slug.current == $slug][0]{ title, author }`,
    { slug }
  );
  if (!post?.title) return { title: "Canción — Backstage" };
  return {
    title: `${post.title} — Backstage`,
    description: post.author ? `${post.title} · ${post.author}` : post.title,
  };
}

async function getPost(slug: string) {
  // `order(_id asc)` before `[0]`, here and in `getSongHistory`: both resolve the song
  // by its slug on their own, so a duplicate slug must pick the same document twice.
  const query = `
    *[_type == "post" && slug.current == $slug] | order(_id asc)[0] {
      _id,
      title,
      author,
      "cover": ${POST_COVER_GROQ},
      authors[] -> { _id, slug, name },
      slug,
      publishDate,
      excerpt,
      timeSig,
      bpm,
      key,
      body,
      tags[] -> { _id, slug, name },
      referenceLinks[]{ label, url },
      musicalReferenceUrl,
      lyricsVideoUrl,
      tutorials2[]{ title, url },
      "lyricsURL": lyrics.asset->url,
      audioTracks[] {
        _key,
        title,
        tone,
        "audioFileURL": audioFile.asset->url,
      },
      rehearsalMixes[] { _key, kind, track, family, tone, bpm, peaks, active, sourceHash },
      chordsPDF[] {
        title,
        key,
        "chordsURL": chordsPDF.asset->url,
      },
      chords[]{ _key, key, content },
    }`;
  const post = await client.fetch<Post | null>(query, { slug });
  // The older tracks' audio may live in the hidden document now (ADR-0097), which this untokened
  // read cannot see: their URLs come from one tokened read by exact id, only when there are tracks.
  if (post?._id && post.audioTracks?.length) {
    const hidden = await serverClient.fetch<Array<{ _key?: string; audioFileURL?: string }> | null>(
      `*[_id == $id][0].audioTracks[defined(audioFile.asset)]{ _key, "audioFileURL": audioFile.asset->url }`,
      { id: mixAudioDocId(post._id) },
    );
    post.audioTracks = mergeAudioTrackUrls(post.audioTracks, hidden);
  }
  return post;
}

interface SongHistoryEntry {
  week: string;
  _type: string;
  play_key?: string;
  leaders?: Array<string | null> | null;
  pairedSongs: Array<{ title: string; slug: { current: string }; play_key?: string; cover?: string | null }>;
}

async function getSongHistory(slug: string): Promise<SongHistoryEntry[]> {
  // "Última vez tocada" must reflect PAST plays only. Bound to week < today
  // (America/Mexico_City): a future or this-week setlist has not been played
  // yet — without this bound it would show as the last play with a future date,
  // and an upcoming/draft service would leak its paired-song list to members.
  // (A week bound, not a published-role join: most historical setlists predate
  // role docs, so a role join would erase legitimate play history.)
  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  // Canonical (published-perspective) client so a `drafts.*` setlist overlay
  // never counts as a play. Over-fetch, then canonicalize by target: a duplicate
  // week (ambiguous target) contributes NO rows rather than a false or
  // double-counted play, and only then take the three most recent.
  //
  // Who led joins only a PUBLISHED service document, names through `priv()` (ADR-0095).
  //
  // Keyed by the SLUG, not the song's id, so it runs alongside `getPost` instead of
  // after it: every read crosses the Atlantic (Sanity is in Belgium, the functions
  // in iad1 — ADR-0074). `^._id` is the song inside the setlist filter, `^.^._id`
  // inside a setlist's `songs[]`.
  const query = `
    *[_type == "post" && slug.current == $slug] | order(_id asc)[0] {
      "rows": *[_type in ["featuredSongs", "saturdarSongs"] && references(^._id) && week < $today] | order(week desc)[0..19] {
        week,
        _type,
        "play_key": songs[song._ref == ^.^._id][0].play_key,
        "leaders": *[
          _type == select(^._type == "featuredSongs" => "sunday_role", "saturday_role")
          && week == ^.week
          && published != false
        ][0].Lead[]-> { "name": coalesce(${priv("alias")}, ${priv("member_name")}) }.name,
        "pairedSongs": songs[song._ref != ^.^._id][] {
          "title": song->title,
          "slug": song->slug,
          "cover": ${SONG_COVER_GROQ},
          play_key,
        },
      }
    }.rows`;
  const rows = (await operationalClient.fetch<SongHistoryEntry[] | null>(query, { slug, today })) ?? [];
  return canonicalizePlayHistory(rows, playHistoryTargetKey)
    .filter((entry) => serviceDayKey(entry.week) !== null)
    .slice(0, 3)
    .map((entry) => ({
      ...entry,
      // A dangling song reference projects null title/slug — drop it instead of
      // crashing on `song.slug.current` while rendering the paired list.
      pairedSongs: (Array.isArray(entry.pairedSongs) ? entry.pairedSongs : []).filter(
        (song) => !!song?.slug?.current && !!song?.title,
      ),
    }));
}

export const revalidate = 3600;

// No `generateStaticParams`: `requireWorshipPage` makes this page dynamic (ADR-0020),
// so the build's prerender of every slug only bailed out — and since the song and its
// history are read before the gate settles, each attempt would spend two Sanity reads.

// ─── Sub-components ──────────────────────────────────────────────────────────

// Every section's title is the run sheet's small caps (`SHEET_TITLE`, ADR-0070):
// the song's title is the one big line on the page, so a section needs no
// display-size heading or rail of its own.
//
// Each section wears an icon tile and a hairline (ADR-0088), as Inicio's sections do:
// six small-caps words down a long page were six identical marks, and a reader scrolling
// for «Letra» found it by reading every one. The tile is the accent's own wash — navigation,
// like the bar above — and decoration only: the heading's text is the name.
function SectionHeader({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="mb-4 flex min-h-[1.75rem] items-center gap-3">
      <SectionTitle icon={icon}>{children}</SectionTitle>
      <span aria-hidden="true" className="h-px flex-1 bg-ink/[0.10]" />
    </div>
  );
}

/** The tile and the small caps, apart from the hairline: «Letra» wears them inside its own header. */
function SectionTitle({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <>
      {icon && (
        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/[0.12] text-accent">
          {icon}
        </span>
      )}
      <h2 className={SHEET_TITLE}>{children}</h2>
    </>
  );
}

// The tags as quiet lowercase links (design pass E, 2026-10-22): a reader opens a song for its words
// and its key, and reaches the tags only to browse sideways.
function SongTags({ tags, className }: { tags: Post["tags"] | null | undefined; className: string }) {
  if (!tags?.length) return null;
  return (
    <div {...revealProps(3)} className={`flex-wrap gap-x-3.5 gap-y-1.5 ${className}`}>
      {tags.map((tag) => (
        <Link
          key={tag._id}
          href={`/biblioteca?tag=${encodeURIComponent(tag.slug.current)}`}
          className="py-1 font-label text-[13px] font-semibold lowercase text-accent/70 transition-colors duration-fast ease-out-brand hover:text-accent"
        >
          #{tag.name}
        </Link>
      ))}
    </div>
  );
}

// The sticky bar parks a section below itself: the same inset on every section. One number for both widths:
// the phone's 5rem navbar and the section bar, or the desktop's 4rem one, the same bar and a little air.
const SECTION_SCROLL = "scroll-mt-[calc(8rem+env(safe-area-inset-top)+var(--impersonation-offset))]";
// From `lg` the lyric sits LEFT beside everything else (play a mix, read without
// scrolling); the DOM keeps the nav's order and the grid places it.
const SIDE = `${SECTION_SCROLL} mb-14 lg:col-start-2`;
// No lyric, no left column: the sections stack in one readable column instead of
// sitting in the right half beside an empty 34rem (~15 songs have no lyrics).
const STACKED = `${SECTION_SCROLL} mb-14`;
const LYRIC = `${SECTION_SCROLL} mb-14 lg:col-start-1 lg:row-start-1 lg:row-span-6`;

// ─── Page ─────────────────────────────────────────────────────────────────────

const Page = async ({ params, searchParams }: PageProps) => {
  const { slug } = await params;
  const { tono, lugar } = await searchParams;
  const serviceKey = parseKeyParam(tono);
  const setPlace = parsePlaceParam(lugar);
  // One round trip for the gate, the song and its history, not three in a row:
  // each read crosses the Atlantic (ADR-0074). The reads start first but the gate is
  // awaited first, so its redirect always wins, even over a failed read (the `catch`
  // only keeps that failure from going unhandled while the gate decides). A visitor
  // the gate turns away — a kids-only member, a disabled one — costs two reads that
  // render nothing.
  const reads = Promise.all([getPost(slug), getSongHistory(slug)]);
  reads.catch(() => {});
  const session = await requireWorshipPage(songPageHref(slug, serviceKey, setPlace));
  const [post, history] = await reads;

  if (!post) notFound();

  // «Cordero y León (Lion and The Lamb)»: the Spanish name is the title, the
  // original joins the authors' line (ADR-0070).
  const title = splitSongTitle(post.title);
  // The cover twice (ADR-0088): at record-sleeve size beside the title, and the small tile
  // every list already cached, blurred, as the head's atmosphere.
  const coverHero = songCoverUrl(post.cover, "hero");
  const coverTile = songCoverUrl(post.cover);

  // Preselection only (spec §8.2): the viewer's declared instruments pick which
  // rehearsal row is highlighted. Plain data — this stays a Server Component.
  const myInstruments = post.rehearsalMixes?.length
    ? (await serverClient.fetch<string[] | null>(
        `*[_type == "teamMembers" && _id == $me][0]{ "mine": ${priv("instruments")} }.mine`,
        { me: session.user.sanityId },
      )) ?? []
    : [];

  // `songSections` owns which of the five paint — see its header for why the
  // `body` flag in particular is worth a tested home.
  const sections = songSections(post, history.length);
  const shows = (id: SongSection["id"]) => sections.some((s) => s.id === id);
  const hasRehearsal    = shows("ensayo");
  const hasAudio        = shows("audio");
  const hasInlineChords = (post?.chords?.length ?? 0) > 0;
  // The hero key is a TRANSPOSER only for a ChordPro chart: a plain-text chart
  // carries no bracketed chords to move, so the drawer would shift the readout
  // and nothing else. It has to be the chart `ChordChart` OPENS on (the first, or the
  // one the service's key picks: `openingChart`): only the chart on screen transposes,
  // so a ChordPro chart elsewhere in the list would arm a dial over a chart that cannot move.
  // The dial transposes the CHART, and a chart may be written in a key other
  // than the song's (`post.key`) — a guitar sheet in G for a song sung in Ab.
  // `songSeat` seats the provider on the chart's key so the dial, the drawer's
  // «(original)» hint and the chart's own readout agree; with no transposable
  // chart the song's own key is what the badge shows.
  const { nativeKey: heroKey, semitones: heroSemitones, transposable } = songSeat({
    charts: post.chords ?? [],
    songKey: post.key,
    serviceKey,
  });
  // The schema field is a number, but the interface types it `string` and the
  // catalogue predates both — so parse, and keep an unparsable value VISIBLE as
  // the static pill it has always been rather than dropping the row silently.
  const bpmNumber       = Number(post?.bpm);
  const bpm             = Number.isFinite(bpmNumber) && bpmNumber > 0 ? bpmNumber : null;
  const bpmText         = post?.bpm && bpm === null ? String(post.bpm) : null;
  const hasTutorials    = shows("tutoriales");
  const hasLyrics       = shows("letra");
  const side            = hasLyrics ? SIDE : STACKED;
  // How long the autoscroll should take: every chart's lines when there are
  // charts (the section renders them all), otherwise one PortableText BLOCK per line — an approximation (a long
  // paragraph wraps to several), accepted because the speed is clamped to a
  // readable band either way.
  const lyricLines      = hasInlineChords
    ? (post.chords ?? []).reduce((n, c) => n + countLyricLines(c.content ?? ""), 0)
    : (post?.body?.length ?? 0);
  const hasHistory      = shows("historial");
  const hasRefLinks     = shows("referencia");
  // What «play» means on this page, for the hero and the bar that takes over from it
  // (`useSongAudio`): a mix, else the first track that actually has a file. Plain data — the page is a Server Component (ADR-0028).
  const firstAudio      = (post?.audioTracks ?? []).find((t) => t.audioFileURL);
  const songAudio: SongAudio | null = hasRehearsal || firstAudio
    ? {
        songId: post._id,
        songTitle: post.title,
        songSlug: post.slug.current,
        mixes: post.rehearsalMixes ?? [],
        preselect: myInstruments,
        track: firstAudio ? {
        url: firstAudio.audioFileURL,
        title: firstAudio.title,
        tone: firstAudio.tone,
        songTitle: post.title,
        songSlug: post.slug.current,
        } : null,
      }
    : null;
  const stageSong = { id: post._id, slug: post.slug.current, title: post.title, key: serviceKey, at: setPlace };
  // The key moved here is Atril's, and the other way round.
  const place = keyPlace(post._id, serviceKey);

  return (
    <SongTurnProvider song={stageSong}>
    <div>
      <Navbar title={post?.title} author={post?.author} />
      {/* Tells the assistant bubble which song is on screen (ADR-0060). */}
      <AssistantPageContext label={`Canción: ${post.title}`} refs={[{ kind: "song", id: post._id, label: post.title }]} />

      {/* ONE transposition seat for the whole page (R4 ruling 2): the hero's key
          picker and ChordChart's ± pair write the same value, so the key shown
          above the chart can never disagree with the chart. */}
      {/* Keyed by the service's key: the router keeps this page mounted when only `?tono=` changes. */}
      <TransposeProvider key={serviceKey ?? ""} nativeKey={heroKey} initialSemitones={heroSemitones} place={place}>

      {/* All of the song follows the finger when it was opened from a set; the bar over it does not (ADR-0112). */}
      <SongTurnPages>

      {/* ── Hero: a title on the plain page, as Inicio's greeting (ADR-0070) —
          no painted band, no centred stack; the edit control keeps its corner. */}
      <div id="song-hero" className="relative overflow-x-clip">
        {/* The cover's own colours behind the head (ADR-0088): the small tile, blurred past
            recognition and faded into the page — an atmosphere, never a picture, and never a
            state (ADR-0059's rule is about a day's hue reading as a warning; this is the
            record's). Fainter on the light theme: there a black-and-white sleeve washes the
            page grey, not dark. No cover, no wash: the head is the plain page it was.
            «Bloque con luz» (2.0): the wash starts at the very top of the window, behind the bar
            (clear at the top of a page, glass once the page goes under it), as the apps paint it. */}
        {coverTile && (
          <div
            aria-hidden
            className="pointer-events-none absolute -inset-x-16 -top-40 h-[calc(100%+10rem)] bg-cover bg-center opacity-[0.16] blur-3xl dark:opacity-[0.42] [mask-image:linear-gradient(to_bottom,black_45%,transparent_96%)]"
            style={{ backgroundImage: `url("${coverTile}")` }}
          />
        )}
        <div className="absolute right-4 top-4 z-10 md:right-6 md:top-6">
          <EditSongButton post={post} inline />
        </div>
        {/* On a phone the head is one row: the sleeve beside the name, then the pills. It used to
            take half the screen before the first chord. A larger screen has the room, and keeps it. */}
        <div className={`relative mx-auto grid max-w-7xl items-center gap-x-4 gap-y-4 px-6 pb-5 pt-5 md:gap-x-10 md:gap-y-6 md:pb-12 md:pt-12 ${coverHero ? "grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-1"}`}>
          {coverHero && (
            <div className="md:row-span-2 md:self-end">
              <SongHeroCover src={coverHero} songSlug={post.slug.current} />
            </div>
          )}
          <div className={`min-w-0 md:self-end ${coverHero ? "col-start-2" : ""}`}>
            <h1 {...revealProps(0)} className="max-w-4xl text-balance break-words pr-14 font-display text-[1.75rem] font-semibold leading-[1.02] tracking-tight text-ink md:pr-0 md:text-[4.75rem] md:leading-[0.98]">
              {title.main}
            </h1>

            {(title.original || (post?.authors && post.authors.length > 0) || post?.author) && (
              <p {...revealProps(1)} className="mt-1.5 font-body text-[15px] leading-snug text-ink-muted md:mt-4 md:text-xl">
                {title.original}
                {title.original && ((post?.authors && post.authors.length > 0) || post?.author) ? " · " : ""}
                {post?.authors && post.authors.length > 0
                  ? post.authors.map((a, i) => (
                      <Fragment key={a._id}>
                        {i > 0 && ", "}
                        <Link href={`/biblioteca?author=${encodeURIComponent(a.slug.current)}`} className="transition-colors hover:text-accent">
                          {a.name}
                        </Link>
                      </Fragment>
                    ))
                  : post?.author}
              </p>
            )}
          </div>

          <div className={coverHero ? "col-span-2 md:col-span-1 md:col-start-2 md:self-end" : ""}>
            <SongHeroPills
              keyLabel={heroKey}
              originalKey={serviceKey ? post.key : heroKey}
              bpm={bpm}
              bpmText={bpmText}
              timeSig={post?.timeSig ?? null}
              transposable={transposable}
              mixTones={mixTones(post?.rehearsalMixes ?? [])}
              revealIndex={2}
              trailing={songAudio && <SongHeroPlay audio={songAudio} />}
            />
            <SongTags tags={post.tags} className="mt-5 hidden md:flex" />
          </div>
        </div>
      </div>

      {/* ── Section nav ──────────────────────────────────────────────────── */}
      {sections.length > 1 && (
        <SectionNav
          sections={sections}
          practice={{ title: post.title, bpm, audio: songAudio }}
          words={{ lyric: bodyToLyrics(post.body), charts: post.chords, playKey: serviceKey, songKey: post.key, place }}
        />
      )}

      {/* ── Content ──────────────────────────────────────────────────────── */}
      <div
        className={
          hasLyrics
            ? "mx-auto max-w-7xl px-6 pb-8 pt-5 md:pt-10 lg:grid lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)] lg:items-start lg:gap-x-24"
            : "mx-auto max-w-7xl px-6 pb-8 pt-10 lg:[&>*]:max-w-3xl"
        }
      >

        {/* `sections` is already the list of what will paint, so it answers this
            exactly. A song with no audio, tutorials, references, lyrics or
            history used to render the hero over an empty box — the page looked
            half-loaded rather than empty, and ~15 songs have no lyrics source in
            the catalogue at all, so this is a real state, not a hypothetical. */}
        {sections.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-16 text-ink-muted">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
            </svg>
            <p className="text-center font-body text-[17px] font-semibold text-ink">Esta canción aún no tiene contenido</p>
            <p className="max-w-sm text-center font-body text-sm text-ink-muted">
              Todavía no hay audio, tutoriales, referencias, letra ni historial para mostrar.
            </p>
          </div>
        )}

        {/* Letra / Body — 17 px on the page itself, no panel: it is what a
            member reads mid-rehearsal with one hand busy. */}
        {hasLyrics && (
          <section id="letra" className={LYRIC}>
            <KeepAwake />
            {/* On a phone the bar right above already says «Letra»; beside the other column the title still names it. */}
            <SongReadingHeader
              title={<SectionTitle icon={<LyricsIcon size={15} />}>Letra</SectionTitle>}
              named={sections.length > 1 ? "max-lg:sr-only" : ""}
              chords={hasInlineChords}
              folded={<LyricsAutoscroll targetId="letra" bpm={bpm} lines={lyricLines} />}
            >
              <StageButton song={stageSong} />
            </SongReadingHeader>
            {hasInlineChords ? (
              <ChordChart charts={post.chords!} defaultKey={serviceKey ?? undefined} songKey={post.key ?? undefined} place={place} />
            ) : (
              <div className="max-w-[62ch] font-body text-[length:calc(17px*var(--song-text,1))] leading-relaxed text-ink [&>div:first-child>div:first-child]:!mt-0">
                {groupBySections(post.body).map((group, i) => (
                  <div key={i}>
                    <PortableText value={group} components={myPortableTextComponents} />
                  </div>
                ))}
              </div>
            )}
            {/* Opened from a service, the song of the set that comes after this one. */}
            <div className="mt-6">
              <NextInSet song={stageSong} />
            </div>
          </section>
        )}

        {/* Ensayo */}
        {hasRehearsal && (
          <section id="ensayo" className={side}>
            <SectionHeader icon={<HeadphonesIcon size={15} />}>Ensayo</SectionHeader>
            <RehearsalPlayer
              mixes={post.rehearsalMixes!}
              songId={post._id}
              songTitle={post.title}
              songSlug={post.slug.current}
              preselect={myInstruments}
            />
          </section>
        )}

        {/* Audio */}
        {hasAudio && (
          <section id="audio" className={side}>
            <SectionHeader icon={<MusicNoteIcon size={15} />}>Audio</SectionHeader>
            <SongAudioSection
              tracks={post.audioTracks!}
              songTitle={post.title}
              songSlug={post.slug.current}
            />
          </section>
        )}

        {/* Tutoriales */}
        {hasTutorials && (
          <section id="tutoriales" className={side}>
            <SectionHeader icon={<VideoIcon size={15} />}>Tutoriales</SectionHeader>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              {post.tutorials2!.filter((tutorial) => tutorial.url).map((tutorial, i) => (
                <div key={i} {...revealProps(i)}>
                  <div className="aspect-video overflow-hidden rounded-xl">
                    <TutorialPoster url={tutorial.url} title={tutorial.title} />
                  </div>
                  {tutorial.title && (
                    <p className="mt-2 font-body text-[17px] font-semibold leading-snug text-ink">{tutorial.title}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Reference Links */}
        {hasRefLinks && (
          <section id="referencia" className={side}>
            <SectionHeader icon={<ExternalLinkIcon size={15} />}>Referencia</SectionHeader>
            <ul className="divide-y divide-ink/[0.10] border-y border-ink/[0.10]">
              {(post.musicalReferenceUrl || (post.referenceLinks?.[0]?.url)) && (
                <li>
                  <a href={post.musicalReferenceUrl || post.referenceLinks![0].url}
                    target="_blank" rel="noopener noreferrer"
                    className="press-wide group flex items-center gap-3.5 py-3 text-ink">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/[0.12] text-accent">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-body text-[17px] font-semibold leading-snug transition-colors group-hover:text-accent">Referencia musical</span>
                      <span className="block font-body text-sm text-ink-muted">Para ensayar · músicos</span>
                    </span>
                    <ExternalLinkIcon size={18} className="shrink-0 text-ink-muted" />
                  </a>
                </li>
              )}
              {post.lyricsVideoUrl && (
                <li>
                  <a href={post.lyricsVideoUrl}
                    target="_blank" rel="noopener noreferrer"
                    className="press-wide group flex items-center gap-3.5 py-3 text-ink">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/[0.12] text-accent">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /></svg>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-body text-[17px] font-semibold leading-snug transition-colors group-hover:text-accent">Versión con letra</span>
                      <span className="block font-body text-sm text-ink-muted">Letra en español</span>
                    </span>
                    <ExternalLinkIcon size={18} className="shrink-0 text-ink-muted" />
                  </a>
                </li>
              )}
            </ul>
          </section>
        )}

        {/* Historial — one row per play: the day, the set it shared, the key. */}
        {hasHistory && (
          <section id="historial" className={side}>
            <SectionHeader icon={<ClockIcon size={15} />}>Última vez tocada</SectionHeader>
            {/* One card per play (ADR-0088): the day as the calendar leaf a service card
                wears, in that day's colour, and the set it shared as covers — the songs a
                member will recognise at a glance, each still a link to its own page. */}
            <ol className="space-y-3">
              {history.map((entry, i) => (
                <li key={i} {...revealProps(i)} className="flex gap-3.5 rounded-2xl border border-ink/[0.10] bg-surface-card p-3.5">
                  <DateTile decorative date={serviceDayKey(entry.week)!} tone={SERVICE_TONE[entry._type === "featuredSongs" ? "sun" : "sat"]} />
                  <div className="min-w-0 flex-1">
                    <p className="font-body text-[17px] font-semibold leading-snug text-ink">
                      {entry._type === "featuredSongs" ? "Domingo" : "Sábado"}{" "}
                      {formatHistoryDate(entry.week)}
                    </p>
                    {/* Who led, from that day's published service (the sheet's own join); a setlist
                        older than its service records nobody, and the row then says only its date. */}
                    {ledByLine(entry.leaders) && (
                      <p className="mt-0.5 font-body text-sm leading-snug text-ink-muted">{ledByLine(entry.leaders)}</p>
                    )}
                    {/* The key it was played in, NAMED: a bare pill at the row's end said
                        «D♭» without saying of what. The rose is the key's alone (ADR-0071). */}
                    {entry.play_key && (
                      <p className="mt-0.5 font-body text-sm leading-snug text-ink-muted">
                        Tono <span className="font-semibold text-key-fg">{formatKey(entry.play_key)}</span>
                      </p>
                    )}
                    {entry.pairedSongs?.length > 0 && (
                      <ul aria-label="Canciones del mismo set" className="mt-2.5 flex flex-wrap gap-x-3 gap-y-2">
                        {entry.pairedSongs.map((song, j) => (
                          <li key={j} className="min-w-0 max-w-full">
                            <Link href={`/posts/${song.slug.current}`} className="group flex min-w-0 items-center gap-2 font-body text-sm font-semibold leading-snug text-ink-muted transition-colors hover:text-accent">
                              <SongCover src={songCoverUrl(song.cover)} size="xs" />
                              <span className="truncate">{splitSongTitle(song.title).main}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* On a phone the tags close the page instead of standing before the first chord. */}
        <SongTags tags={post.tags} className="mb-10 flex md:hidden" />

      </div>

      </SongTurnPages>
      </TransposeProvider>
    </div>
    </SongTurnProvider>
  );
};

export default Page;

const myPortableTextComponents: PortableTextComponents = {
  block: {
    // Section names render as an EYEBROW, not a heading: they label blocks of a
    // lyric, while the page's outline is its SHEET_TITLE section headings.
    // No label is added — these are the headings the lyric sheet already carries.
    //
    // A `div`, because the wrapper's `[&>div:first-child>div:first-child]:!mt-0`
    // finds the first group's eyebrow by that shape. See LYRIC_EYEBROW_BLOCK.
    h1: ({ children }) => <div className={LYRIC_EYEBROW_BLOCK}>{children}</div>,
    h2: ({ children }) => <div className={LYRIC_EYEBROW_BLOCK} data-part="">{children}</div>,
    h3: ({ children }) => <div className={LYRIC_EYEBROW_BLOCK} data-part="">{children}</div>,
    h4: ({ children }) => <div className={LYRIC_EYEBROW_BLOCK}>{children}</div>,
    normal: ({ children }) => <p>{dimRepeatMarkers(children)}</p>,
  },
  types: {
    image: ({ value }) => (
      <Image
        src={urlFor(value).width(1400).fit("max").auto("format").url()}
        alt={typeof value?.alt === "string" ? value.alt : ""}
        width={700}
        height={700}
        className="rounded-xl"
      />
    ),
  },
};
