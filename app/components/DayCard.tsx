"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Setlist, SetlistSong } from "../utils/interface";
import { buildRuns } from "../utils/medley";
import { ChainLinkIcon } from "./ChainLinkIcon";
import { StageSetButton } from "./song/StageButton";
import PracticePlaylistButton from "./PracticePlaylistButton";
import Button from "./ui/Button";
import LitFollow from "@/app/components/ui/LitFollow";
import { usePlayer } from "@/app/context/PlayerContext";
import { useStage } from "@/app/context/StageContext";
import type { SetRun } from "@/app/utils/stage";
import { useSession } from "next-auth/react";
import { SetlistEditor } from "./admin/SetlistEditor";
import ServiceMessagesDialog from "./admin/ServiceMessagesDialog";
import { useRouter } from "next/navigation";
import { isThreadOpen } from "@/app/utils/proposalThread";
import CueDialog from "./ui/CueDialog";
import { themeColour } from "@/app/utils/themeColour";
import { paintsDayCard } from "@/app/utils/paintsDayCard";
import { daysUntil } from "@/app/utils/daysUntil";
import { serviceStartTime } from "@/app/utils/calendarFeed";
import { myNameFromSession, mySeats, seatSectionOf, serviceTone } from "@/app/utils/agenda";
import { normalizeSeatName } from "./admin/seatModel";
import { SEAT_TO_FAMILY } from "@/app/utils/rehearsalMixes";
import { formatLeadNames } from "@/app/utils/songLeads";
import { CountdownChip } from "./service/ServiceCountdown";
import QuickActions, { type QuickAction } from "./ui/QuickActions";
import useLongPress from "./ui/useLongPress";
import { useToast } from "./ui/Toast";
import { confirmLeaveIfUnsaved } from "@/app/utils/useUnsavedGuard";
import { recordServiceView } from "./recordServiceView";
import TeamSections from "./TeamSections";
import { formatKey } from "@/app/utils/formatKey";
import { sameKey } from "@/app/utils/transpose";
import { servicePath } from "@/app/utils/serviceLink";
import { songPageHref } from "@/app/utils/songOpening";
// The sheet's one small-caps title lives in a NEUTRAL module (ADR-0028): the home
// page is a Server Component and reads it as a string, which an export from this
// "use client" file would not be there.
import { SHEET_TITLE } from "@/app/utils/homeHero";
import CardLight from "./CardLight";
import { MINE_CHIP, SERVICE_BLOCK } from "@/app/utils/serviceToneStyle";
import { songCoverUrl } from "@/app/utils/songCover";
import CopyLinkButton from "./service/CopyLinkButton";
import SongCover from "./service/SongCover";
import SeatIcon from "./service/SeatIcon";
import Link from "next/link";
import { pendingProposalDetail, type HomePendingProposal } from "@/app/utils/homePendingProposal";
import { ChevronRightIcon, ClockIcon, MegaphoneIcon, MessageIcon, MetronomeIcon, MusicNoteIcon } from "./ui/icons";

export interface DayCardProps {
  day: string;
  date?: string;
  /** "HH:mm" for a same-day set; rendered after the date. Display only. */
  time?: string | null;
  setlist?: Setlist | null;
  /**
   * The service's «Mensaje del pastor» (ADR-0065, 2026-10-24): one text per
   * service, set by an admin, shown to the whole team above the team note.
   */
  pastorMessage?: string | null;
  leads?: string[];
  /** Titles of the songs the viewing member leads (worship nights). */
  myLeadSongs?: string[];
  instruments?: Array<{ label: string; person: string }>;
  fohTeam?: Array<{ label: string; person: string }>;
  bgvs?: Array<{ member_name: string; alias?: string }>;
  chorus?: Array<{ member_name: string; alias?: string }>;
  roleId?: string;
  /**
   * The service document's own `_id` (role doc for a special, or the
   * `sunday_role`/`saturday_role` doc for a weekend card). `DayCardDisclosure`
   * uses it for the `.ics` UID so a weekend service gets one UID rather than
   * a `${date}-${day}` string it shares with nothing else on record.
   */
  serviceId?: string;
  isNext?: boolean;
  /**
   * `card` is the stacked card every surface has always rendered. `wide` is the
   * run sheet on home (spec §12.1): setlist and team side by side from `lg`, so
   * the next service fits one screen instead of scrolling past the seats.
   */
  layout?: "card" | "wide";
  /**
   * The card is the page's hero: it carries ONE primary action, `Ensayar`, in
   * the header — and therefore drops the inline practice pill on the Setlist
   * rail, so the same affordance never appears twice on one card.
   */
  hero?: boolean;
  /** `false`: this hero was put here by the page, nobody opened it, so it is not «Visto». Ignored without `hero`. */
  seen?: boolean;
  /**
   * The service card's BODY without a head of its own (ADR-0088): the songs with their
   * covers, the team as faces, the sheet's titles — what an open «Después» card draws,
   * since `DayCardDisclosure` already frames and names the service. `hero` implies it.
   */
  sheet?: boolean;
  /**
   * Whether a `hero` draws its own frame and head (the date leaf, the day as title, the
   * clock, «Tú · EG»). `false` when the host already names the service — the calendar's
   * day sheet titles itself with the date (2026-10-24) — so it is not said twice and the
   * body is drawn alone. Ignored without `hero`.
   */
  identity?: boolean;
  /**
   * The ONE light pass around the card's border (`.brand-lit-card`, MOTION.md "The beam"):
   * Inicio's next service only (ADR-0088). Ignored unless the card draws its own frame
   * (`hero` with `identity`).
   */
  lit?: boolean;
  /** Display-name key → photo URL for the team's faces (`seatPhotos`). Absent:
   *  initials for everyone and no «+ foto» (see `TeamSections`). */
  photos?: Record<string, string>;
  /** The viewer's Tipo, so a member with no seat here still opens their section. */
  viewerTypes?: string[] | null;
  /** The viewer's display name as the SERVER read it. A server page passes it so
   *  the member's own section is open in the first paint; the bare client
   *  `SessionProvider` only has the session after hydration, and the card would
   *  otherwise jump open under the reader. */
  viewerName?: string;
  /** Whether the viewer is an admin (super-admin or admin), as the SERVER read
   *  it — same first-paint reason as `viewerName`. Admins see every team section
   *  open (Frank, 2026-10-21): they read the whole team, not their own seat. */
  viewerIsAdmin?: boolean;
  /**
   * The service's setlist proposal that waits on an admin (Frank, 2026-12-16), as the home page
   * read it for an admin only (`homePendingProposal`). Drawn under the head of Inicio's framed
   * hero, as a link to «Propuestas»; hidden while the client session is not an admin's (an
   * admin viewing as a member).
   */
  pendingProposal?: HomePendingProposal | null;
}

/* The day's identity is ONE device: since «Bloque con luz» (2.0) the solid block the service
   opens with (`SERVICE_BLOCK`); the `card` layout takes only the light that block throws (`CardLight`), no rail (ADR-0111). Until 2026-10-20 each day also tinted
   the border, the shadow, the header ground, the date, every section label, the
   song keys, the medley spine and the instrument chips — Saturday in the `warning`
   family, so the most-seen card in the app read as an alert, and one card carried
   amber, green and cyan at once. Everything else on the card is neutral now; cyan
   is for what can be pressed, green for «tú» (the «premium» audit, approved by Frank
   as "superficies y color"; ADR-0059). */

/** The neutral the card's quiet chrome (the medley spine) is drawn in. */
const NEUTRAL = "--ink-dim-rgb";

export function DayCard({ day, date, time, setlist, pastorMessage, leads, myLeadSongs, instruments, fohTeam, bgvs, chorus, roleId, serviceId, isNext, layout = "card", hero = false, seen = true, sheet: sheetProp = false, identity = true, lit = false, photos, viewerTypes, viewerName, viewerIsAdmin, pendingProposal }: DayCardProps) {
  const { openSheet } = usePlayer();
  const { rememberRun } = useStage();
  // The set as a song opened from it needs it: what comes next, and Atril (`utils/stage.ts`).
  const songs = setlist?.songs;
  const dayRun = useMemo<SetRun>(
    () => ({
      songs: (songs ?? []).map((s) => ({ id: s._id, slug: s.slug?.current ?? null, title: s.title, key: s.play_key || null })),
    }),
    [songs],
  );
  const openFromSet = useCallback(
    (song: SetlistSong) => {
      rememberRun(dayRun);
      // By the row, not by the id: a song sung twice in a set has a place for each time.
      openSheet(song._id, song.play_key || undefined, songs?.indexOf(song));
    },
    [dayRun, openSheet, rememberRun, songs],
  );
  const { data: session } = useSession();
  const { toast } = useToast();
  const [editSetlist, setEditSetlist] = useState(false);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [setlistSaving, setSetlistSaving] = useState(false);

  // ONE quick-actions sheet for the whole card, never one per row — the same rule
  // `LibraryIndex` follows (R7): a mounted `QuickActions` subscribes to the
  // CueDialog layer context, so a sheet per setlist row would re-render every row
  // each time any dialog anywhere opened or closed. The rows only report the press.
  //
  // Song and OPEN flag are separate state on purpose: `CueDialog` keeps its
  // children mounted through the exit animation, so clearing the song on close
  // would blank the sheet's title while it slides away.
  const [actionsFor, setActionsFor] = useState<SetlistSong | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const onQuickActions = useCallback((song: SetlistSong) => {
    setActionsFor(song);
    setActionsOpen(true);
  }, []);

  // «Visto por servicio» (MA1 D3): a hero card is an opened service. The service document's
  // id is `serviceId` on a weekend card and `roleId` on a special. The server keeps a view of
  // any published worship service; the admin read shows only the service's own seat holders.
  const viewedId = hero && seen ? serviceId || roleId || null : null;
  useEffect(() => {
    recordServiceView(viewedId);
  }, [viewedId]);

  const sheet = hero || sheetProp;
  const hasRole     = !!(leads?.length || instruments?.length || fohTeam?.length || bgvs?.length || chorus?.length);
  const hasSetlist  = !!(setlist?.songs?.length);

  // The display name used in role cards is alias || member_name — the same helper
  // the agenda reads (`myNameFromSession`), so the two surfaces can never disagree.
  // The client session wins once it exists; until then, the server's reading.
  const myName = myNameFromSession(session?.user) || viewerName || "";

  // The instrument the viewer plays in THIS service, for «Ensayar»'s «al frente» mix:
  // their first seat that HAS a mix family (a Lead who also plays Keys gets Keys).
  const mySeat = mySeats({ leads, bgvs, chorus, instruments, fohTeam }, myName.toLowerCase().trim())
    .map(normalizeSeatName)
    .find((seat) => SEAT_TO_FAMILY[seat]) ?? null;

  if (!paintsDayCard({ setlist, leads, instruments, fohTeam, bgvs, chorus })) return null;

  const tone = serviceTone({ day, roleId });
  const blockStyle = SERVICE_BLOCK[tone];
  // The service card with a head of its own (ADR-0088): the date as a calendar leaf, the
  // day as the card's title, the clock, «Tú · EG». A sheet whose host already names the
  // service (the calendar's day sheet, an open «Después» card) draws the body alone.
  const framed = hero && identity;
  const myServiceSeats = mySeats({ leads, bgvs, chorus, instruments, fohTeam }, myName.toLowerCase().trim());
  const canEdit = ["super-admin", "admin"].includes(session?.user?.role as string);
  // The client session wins once it exists (an impersonating admin reads as the
  // member they view); until then, the server's reading.
  const openAllSections = session?.user ? canEdit : !!viewerIsAdmin;
  // Same reading for the pending proposal: the server sends it to an admin only, and an admin
  // who switches to viewing as a member stops seeing it once the client session says so.
  const showPendingProposal = framed && !!pendingProposal && openAllSections;
  // «Mensajes» (ADR-0065): admins write to this service's leads — what the pastor
  // shared, say — from the card itself. Needs the service document's id (absent
  // on the planner's preview cards) and a service that has not happened yet.
  const messageRoleId = serviceId || roleId || null;
  const canMessage = canEdit && !!messageRoleId && !!date && isThreadOpen({ serviceDate: date });
  const setlistType: "sunday" | "saturday" | "special" =
    roleId ? "special" : day === "Sábado" ? "saturday" : day === "Domingo" ? "sunday" : "special";

  const shortDate = date
    ? new Date(date.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" })
    : "";
  const days = date ? daysUntil(date) : null;
  // The next service's pill carries the clock too — «En 3 días · 11:00» (design
  // pass D, 2026-10-22). WEEKENDS ONLY, at the team's standing hour by the feed's
  // rule (`serviceStartTime`): a special's own `time` already sits after its date
  // in the heading (or it is all-day and has no clock), so the pill never repeats
  // it. `roleId` is only ever set for a special — the `DayCardDisclosure` rule.
  const startTime = roleId || time ? null : serviceStartTime("weekend", day, null);
  // The two-column rail only earns its keep when both columns have content —
  // a setlist with no team to show beside it should stack like `card`, not
  // reserve a 20rem rail for nothing.
  const wide = layout === "wide" && hasSetlist && hasRole;

  // Group songs into medley runs
  const runs = hasSetlist ? buildRuns(setlist!.songs) : [];
  // «Pendiente» is a promise about a service still to come: a past one with no songs
  // stored simply has none (the calendar's day sheet opens old services too).
  const setlistPending = sheet && !hasSetlist && !(days !== null && days < 0);

  // «Abrir» is the row's own tap, named; «Practicar» is deliberately absent because
  // the player exposes ONE song entry point and «Abrir» already calls it. The link
  // action only appears when the row carries a slug — the home page's setlist
  // projection does, but `DayCard` is also handed rows from elsewhere.
  const actionSlug = actionsFor?.slug?.current;
  const quickActions: QuickAction[] = actionsFor
    ? [
        { label: "Abrir", onSelect: () => openFromSet(actionsFor) },
        ...(actionSlug
          ? [
              {
                label: "Copiar enlace",
                onSelect: async () => {
                  try {
                    await navigator.clipboard.writeText(`${window.location.origin}${songPageHref(actionSlug, actionsFor.play_key)}`);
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

  // The message and the songs, rendered ONCE: the run sheet wraps them as its
  // left column, a stacked card lays them straight into its flow.
  const runSheetMain = (
    <>
      {/* Keyed by the text: `CalendarView` keys its cards by index, so the
          same instance can be handed another day's note — which must arrive
          folded, not inheriting the «Leer todo» the reader opened before. */}
      {pastorMessage && <TeamNote key={pastorMessage} title="Mensaje del pastor" pastor text={pastorMessage} />}
      {setlist?.team_notes && <TeamNote key={setlist.team_notes} text={setlist.team_notes} />}

      {/* Setlist */}
      {hasSetlist && (
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h4 className={sheet ? SHEET_TITLE : "font-label text-xs md:text-sm lg:text-base uppercase tracking-widest text-surface-ink-l70-d50"}>
              Setlist{sheet && <span className="text-ink-dim"> · {setlist!.songs.length}</span>}
            </h4>
            <div className="ml-auto flex items-center gap-3">
              <StageSetButton run={dayRun} />
              {!hero && <PracticePlaylistButton songs={setlist!.songs} mySeat={mySeat} accentVar="--accent-rgb" />}
              {canEdit && date && (
                <button
                  onClick={() => setEditSetlist(true)}
                  className="flex items-center gap-1 font-body font-semibold leading-tight text-xs text-mono-500 hover:text-accent transition-colors"
                >
                  <PencilIcon />
                  Editar
                </button>
              )}
            </div>
          </div>
          <ol className={sheet ? "space-y-0.5" : "divide-y divide-ink-dim/[0.06]"}>
            {runs.map((run) => {
              // Single-song medley groups render as plain singles
              if (run.kind === "single" || (run.kind === "medley" && run.songs.length === 1)) {
                const { song, n } = run.kind === "single" ? run : run.songs[0];
                return (
                  <li key={`${song._id}-${n}`}>
                    <SongRow song={song} n={n} onOpen={openFromSet} onQuickActions={onQuickActions} sheet={sheet} />
                  </li>
                );
              }
              // On the sheet a medley is ONE object: its songs share a tinted panel under a
              // chain-link label, so «these two run together» is seen as a shape (ADR-0088).
              if (sheet) {
                return (
                  <li key={`${run.songs[0].song._id}-${run.songs[0].n}_m`} className="my-1.5 rounded-2xl border border-ink/[0.08] bg-ink/[0.03] px-2 pb-1 pt-2">
                    <div className="mb-0.5 flex items-center gap-1.5 px-1.5 text-ink-dim">
                      <ChainLinkIcon opacity={0.8} />
                      <span className="font-label text-[10px] uppercase tracking-[0.18em]">Medley · {run.songs.length} canciones seguidas</span>
                    </div>
                    {run.songs.map(({ song, n }) => (
                      <SongRow key={`${song._id}-${n}`} song={song} n={n} onOpen={openFromSet} onQuickActions={onQuickActions} dense sheet inset />
                    ))}
                  </li>
                );
              }
              // Multi-song medley group — left-spine bracket, no box
              return (
                <li key={`${run.songs[0].song._id}-${run.songs[0].n}_m`} className="relative pl-4 my-0.5">
                  {/* vertical accent spine */}
                  <span
                    aria-hidden
                    className="absolute left-1 top-6 bottom-2 w-[2px] rounded-full"
                    style={{ background: `linear-gradient(to bottom, ${themeColour(NEUTRAL, 0)}, ${themeColour(NEUTRAL, 0.3333)} 12%, ${themeColour(NEUTRAL, 0.3333)} 88%, ${themeColour(NEUTRAL, 0)})` }}
                  />
                  {/* MEDLEY label */}
                  {/* `color` on the wrapper, not on the icon: ChainLinkIcon strokes with
                      `currentColor` by default, and `var()` is NOT substituted inside an SVG
                      presentation attribute — a token passed as `color` would be dropped
                      silently. The sibling span sets its own colour, so it is unaffected. */}
                  <div className="flex items-center gap-1 pl-2 -ml-2 mb-0.5" style={{ color: themeColour(NEUTRAL) }}>
                    <ChainLinkIcon opacity={0.65} />
                    <span className="font-label text-[10px] uppercase tracking-[0.18em]" style={{ color: `${themeColour(NEUTRAL, 0.8)}` }}>Medley</span>
                  </div>
                  {run.songs.map(({ song, n }, si) => (
                    <div key={`${song._id}-${n}`}>
                      {si > 0 && (
                        <span className="block w-4 text-center font-label text-[11px] leading-none -my-0.5" style={{ color: `${themeColour(NEUTRAL, 0.6)}` }}>+</span>
                      )}
                      <SongRow song={song} n={n} onOpen={openFromSet} onQuickActions={onQuickActions} dense />
                    </div>
                  ))}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* The usual mid-week state: the team is published, the songs are not. The
          card says so in the setlist's own place — without it the body opened
          straight on «Equipo» and read as if the service had no music. Every sheet,
          framed or not: an open «Después» card has just folded away the
          `ServiceFacts` that said it. */}
      {setlistPending && (
        <section>
          <h4 className={SHEET_TITLE}>Setlist</h4>
          <p className="mt-2 flex items-center gap-3 rounded-2xl border border-dashed border-ink/[0.14] px-3.5 py-3 font-body text-[15px] text-ink-muted">
            <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink/[0.07]">
              <MusicNoteIcon size={16} />
            </span>
            Setlist pendiente
          </p>
        </section>
      )}
    </>
  );

  // The card's actions, under its head: the ONE primary action («Ensayar el setlist»), what
  // the member leads on a worship night, and an admin's «Mensajes». Only «Ensayar» is the
  // hero's alone (every other sheet has it inline on the Setlist title): «Diriges» and
  // «Mensajes» belong to ANY sheet, or an open «Después» card loses both — and keeps a
  // mounted messages dialog with nothing to open it.
  const heroPractice = hero && hasSetlist;
  // «Copiar enlace»: every sheet is one service with one address, whoever reads it.
  const linkId = sheet ? serviceId || roleId || null : null;
  const hasActions = heroPractice || canMessage || !!linkId || !!myLeadSongs?.length;
  const heroActions = hasActions ? (
    <div className="space-y-3">
      {myLeadSongs && myLeadSongs.length > 0 && <p className="font-body text-sm text-accent">Diriges: {myLeadSongs.join(", ")}</p>}
      {(heroPractice || canMessage || linkId) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* Capped from `md`: full width on a phone is the thumb's target, but the
              same button across a 56rem desktop page read as a banner (D). */}
          {heroPractice && (
            <div className="w-full md:w-auto md:min-w-[22rem] md:max-w-md">
              <PracticePlaylistButton variant="hero" songs={setlist!.songs} mySeat={mySeat} accentVar="--accent-rgb" />
            </div>
          )}
          {canMessage && (
            <Button variant="ghost" size="sm" onClick={() => setMessagesOpen(true)}>
              <ChatIcon />
              Mensajes
            </Button>
          )}
          {linkId && <CopyLinkButton path={servicePath(linkId)} />}
        </div>
      )}
    </div>
  ) : null;

  // The sheet's body: the message and the songs, then the team — side by side from `lg`
  // on Inicio's run sheet (`wide`): the seats in a fixed rail (22rem, 24rem from `xl`: two
  // faces with their names to a row). The message sits INSIDE the left column (Frank,
  // 2026-10-22) — spanning both columns it pushed the whole sheet down by its own height
  // on a big screen. `space-y-6` is the stacked gap and has to go once the two are
  // columns, or the rail starts a row lower than the setlist.
  const sheetBody = (
    <div className={wide ? "space-y-6 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8 lg:space-y-0 xl:grid-cols-[minmax(0,1fr)_24rem]" : "space-y-6"}>
      {/* The left column exists only on the run sheet: a stacked card has no column
          to fill. */}
      {wide ? <div className="space-y-6" data-run-sheet-main="">{runSheetMain}</div> : runSheetMain}
      {hasRole && (
        <section>
          <h4 className={`${SHEET_TITLE} mb-2`}>Equipo</h4>
          <TeamSections
            team={{ leads, bgvs, chorus, instruments, fohTeam }}
            myName={myName}
            photos={photos}
            viewerTypes={viewerTypes}
            openAll={openAllSections}
            openAllFrom={wide ? "lg" : undefined}
            sheet
          />
        </section>
      )}
    </div>
  );

  // The day's block: the head of the framed card, and (rounded, alone) of the service in a
  // host that already frames it, like the calendar's day sheet.
  const blockHead = (round: string, clock = true) => (
              <header className={`relative flex items-center gap-4 overflow-hidden px-5 py-4 text-on-day md:gap-5 md:px-6 md:py-5 ${blockStyle.block} ${round}`}>
                <span aria-hidden data-block-sheen="" className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/[0.14] via-transparent to-black/[0.10]" />
                {date && (
                  <span aria-hidden className="relative font-display text-[56px] font-semibold leading-[0.85] tabular-nums md:text-[72px]">
                    {Number(date.slice(8, 10))}
                  </span>
                )}
                {/* The number and the month are drawn for the eye; a screen reader gets the date whole. */}
                {date && (
                  <time dateTime={date.slice(0, 10)} className="sr-only">
                    {new Date(date.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "long" })}
                  </time>
                )}
                <div className="relative min-w-0 flex-1">
                  {date && (
                    <p aria-hidden className="font-label text-[12px] uppercase tracking-[0.22em] md:text-[13px]">
                      {new Date(date.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", { month: "short" }).replace(".", "")}
                    </p>
                  )}
                  <h3 className="break-words font-display text-[26px] font-semibold uppercase leading-none tracking-[0.02em] md:text-[36px]">
                    {day}
                  </h3>
                </div>
                {clock && (time || startTime) && (
                  <p className="relative flex shrink-0 items-center gap-1.5 font-body text-[17px] leading-snug">
                    <ClockIcon size={15} className="shrink-0" />
                    <span className="font-semibold tabular-nums">{time || startTime}</span>
                  </p>
                )}
              </header>
  );

  return (
    <>
      {sheet ? (
        // THE SERVICE AS A CARD (ADR-0088, which supersedes ADR-0070's frameless sheet):
        // one object with an edge — the date as a calendar leaf, the day as its title, the
        // clock and «Tú · EG» as icon chips, the day's colour on the rail and the leaf's
        // band — then the songs with their covers and the team as faces. `framed` is that
        // card; without it (a host that already names the service) only the body is drawn.
        framed ? (
          <Lit on={lit}>
            <article
              aria-label={`${day}${shortDate ? `, ${shortDate}` : ""}`}
              className="brand-surface relative overflow-hidden rounded-[var(--brand-radius-panel)]"
            >
              {/* THE BLOCK («Bloque con luz», 2.0): the service opens with a solid block of its
                  day's colour, the date's number large on it, in dark words (`on-day`, 5:1 or
                  more on the three fills, the same in both themes). It replaces the rail and
                  the date leaf: the day is said once, by the whole head, and by its words
                  («SÁBADO»), never by colour alone. A touch more light on the number's side. */}
              {blockHead("")}
              {/* THE LIGHT: the block throws its colour on what is under it and it dies out in
                  the card. Decorative; every word over it was measured on the lit ground. */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 h-56"
                style={{ background: `radial-gradient(120% 100% at 0% 0%, ${blockStyle.glow}, transparent 70%)` }}
              />
              {(((isNext && days !== null) || myServiceSeats.length > 0) || showPendingProposal || heroActions) && (
                <div className="relative space-y-4 px-5 pt-4 md:px-6 md:pt-5">
                  {((isNext && days !== null) || myServiceSeats.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isNext && days !== null && (
                        <CountdownChip date={date!} time={time || startTime} />
                      )}
                      {myServiceSeats.length > 0 && (
                        <span className={MINE_CHIP}>
                          <SeatIcon seat={myServiceSeats[0]} section={seatSectionOf({ instruments, fohTeam }, myServiceSeats[0])} size={11} />
                          Tú · {myServiceSeats.join(", ")}
                        </span>
                      )}
                    </div>
                  )}
                  {showPendingProposal && pendingProposal && <PendingProposalLink proposal={pendingProposal} />}
                  {heroActions}
                </div>
              )}
              <div className="relative px-5 py-5 md:px-6 md:py-6">{sheetBody}</div>
            </article>
          </Lit>
        ) : (
          <div className="relative">
            {hero && (
              <>
                {/* The host's own line already says the clock («11:00 · En 2 días»). */}
                <div className="mb-5">{blockHead("rounded-2xl", false)}</div>
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 top-16 -z-10 h-56"
                  style={{ background: `radial-gradient(60% 100% at 50% 0%, ${blockStyle.glow}, transparent 70%)` }}
                />
              </>
            )}
            {heroActions}
            <div className={hero ? (heroActions ? "mt-6" : "") : heroActions ? "mt-5 pb-1" : "mt-1 pb-1"}>{sheetBody}</div>
          </div>
        )
      ) : (
      <div className="brand-facet-panel brand-surface overflow-hidden rounded-[var(--brand-radius-panel)]">
        <CardLight glow={SERVICE_BLOCK[tone].glow} />
        {/* Header — day · date with the countdown on the right (next service
            only). §18 keeps one eyebrow per surface, so the `Servicio` label and
            the long date are gone; the date the header already shows is the date. */}
        <div className="border-b border-ink/[0.08] px-5 py-4">
          {/* THE ROW WRAPS. It was written for title + countdown + «Ensayar» side by
              side, verified in the iOS Simulator at every preset: with no wrap, a
              long title collapsed to one letter per line at «Máximo» or painted
              over the controls. «Ensayar» moved below the row on 2026-10-21, but an
              editor-authored service name beside the countdown pill can still run
              out of room, and a second line is the only thing that gives without
              losing content. `ml-auto` keeps the pill right-aligned, because a lone
              item on a wrapped `justify-between` line falls back to flex-start. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h3 className="font-display text-2xl font-semibold uppercase leading-none text-ink md:text-3xl break-words">
                {day}{shortDate && <span className="text-ink-dim font-normal"> · {shortDate}</span>}{time && <span className="text-ink-dim font-normal tabular-nums"> · {time}</span>}
              </h3>
              {myLeadSongs && myLeadSongs.length > 0 && <p className="mt-1 font-label text-xs text-accent">Diriges: {myLeadSongs.join(", ")}</p>}
            </div>
            {/* NO `shrink-0` here, and it wraps too: a pinned block hung out past
                a 314px card at «Máximo», where `overflow-hidden` cut it in half. */}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {isNext && days !== null && (
                <CountdownChip date={date!} time={time || startTime}>
                  {startTime && <span className="tabular-nums"> · {startTime}</span>}
                </CountdownChip>
              )}
              {canMessage && (
                <Button variant="ghost" size="sm" onClick={() => setMessagesOpen(true)}>
                  <ChatIcon />
                  Mensajes
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-5 p-5 md:p-6">
          <div className="space-y-5">
            {runSheetMain}
            {hasRole && (
              <section className={hasSetlist ? "border-t border-ink-dim/[0.12] pt-2" : ""}>
                <TeamSections
                  team={{ leads, bgvs, chorus, instruments, fohTeam }}
                  myName={myName}
                  photos={photos}
                  viewerTypes={viewerTypes}
                  openAll={openAllSections}
                />
              </section>
            )}
          </div>
        </div>
      </div>
      )}

      <QuickActions
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title={actionsFor?.title ?? ""}
        subtitle={actionsFor?.author || undefined}
        actions={quickActions}
      />

      {canMessage && (
        <DayCardMessages
          open={messagesOpen}
          roleId={messageRoleId}
          title={`Mensajes · ${day} ${shortDate}`}
          viewerId={session?.user?.sanityId ?? null}
          onClose={() => setMessagesOpen(false)}
        />
      )}

      {/* Setlist editor modal */}
      {editSetlist && date && (
        <CueDialog
          open
          title={`Setlist - ${day} ${shortDate}`}
          label={`Setlist - ${day} ${shortDate}`}
          mode="sheet"
          size="lg"
          // A save in flight keeps the editor mounted on failure so it can
          // show the error; dismissing here would destroy that surface and the
          // lead's whole setlist with it. Same guard as the Servicios dialog.
          // Unsaved songs ask first (Fable review 2026-12-23): on a phone the whole header is a
          // drag grip, and one pull too far used to throw a setlist away.
          onDismiss={() => { if (!setlistSaving && confirmLeaveIfUnsaved()) setEditSetlist(false); }}
        >
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-6">
              <DayCardSetlistEditor
                week={date.slice(0, 10)}
                type={setlistType}
                roleId={roleId}
                onBusyChange={setSetlistSaving}
                onClose={() => setEditSetlist(false)}
              />
            </div>
        </CueDialog>
      )}
    </>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

/**
 * «Mensaje para el equipo», folded to three lines (design pass D, 2026-10-22).
 * The pastor's note on the hero ran eight lines on a phone and pushed the
 * setlist — what the card is for — below the fold. The fold is REAL, not a
 * guess from the text's length: the paragraph is measured clamped
 * (`scrollHeight > clientHeight`) and re-measured whenever its box changes (a
 * text-size change, a rotated phone) and once the web fonts land (a swap
 * re-wraps the lines without changing the clamped box, so the observer alone
 * would miss it), so a two-line note never grows a «Leer todo» that does
 * nothing. Measured only while clamped: once open the paragraph no longer
 * overflows, and the toggle must stay so the reader can fold it back.
 */
/**
 * The «Mensajes» dialog as a DayCard opens it: when a save changed what this card
 * shows (the pastor's message, the team note), the page is refreshed on close so
 * the card behind it does not keep the old text. Its own component so the router
 * is only asked for where an admin can open it.
 */
/**
 * The setlist editor as a DayCard opens it. The card's songs are a server prop, so after a save
 * the page is refreshed and a toast says it worked; before, the sheet closed and the card still
 * showed the old songs, and an admin on Sunday morning reasonably edited again (Fable review
 * 2026-12-23). Same reason as `DayCardMessages` below for being its own component.
 */
function DayCardSetlistEditor({ onClose, ...props }: Omit<React.ComponentProps<typeof SetlistEditor>, "onSaved">) {
  const router = useRouter();
  const { toast } = useToast();
  return (
    <SetlistEditor
      {...props}
      onClose={onClose}
      onSaved={() => {
        onClose();
        toast({ message: "Setlist guardado.", tone: "ok" });
        router.refresh();
      }}
    />
  );
}

function DayCardMessages(props: Omit<React.ComponentProps<typeof ServiceMessagesDialog>, "onChanged">) {
  const router = useRouter();
  return <ServiceMessagesDialog {...props} onChanged={() => router.refresh()} />;
}

function TeamNote({
  text,
  title = "Mensaje para el equipo",
  pastor = false,
}: {
  text: string;
  title?: string;
  /** The pastor's message: the same fold, in the accent so it reads as the pastor's. */
  pastor?: boolean;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    // A 1px tolerance: a clamped box and its content can differ by a subpixel
    // of line-height rounding without a fourth line existing.
    let live = true;
    const measure = () => {
      if (live) setOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    // Optional chaining on `fonts`: jsdom has no Font Loading API.
    document.fonts?.ready.then(measure, () => {});
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [expanded, text]);
  return (
    // An icon tile in the note's own colour (ADR-0088): the pastor's word is found by its
    // megaphone and the accent, the team's note by its bubble — before the small caps over
    // either are read. No rail down its edge: inside a card the left rail is the DAY's
    // device, and a cyan one here was a second Sunday rail.
    <section
      className={`flex gap-3 rounded-2xl border px-3.5 py-3 ${
        pastor ? "border-ink/[0.16] bg-accent/5" : "border-ink/[0.08] bg-ink/[0.03]"
      }`}
    >
      <span aria-hidden className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${pastor ? "bg-accent/[0.14] text-accent" : "bg-ink/[0.07] text-ink-muted"}`}>
        {pastor ? <MegaphoneIcon size={15} /> : <MessageIcon size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className={`font-label text-[11px] uppercase tracking-widest mb-1 ${pastor ? "text-accent" : "text-mono-400"}`}>{title}</p>
        <p ref={ref} id={id} className={`max-w-[70ch] font-body text-sm text-ink-muted/90 whitespace-pre-wrap${expanded ? "" : " line-clamp-3"}`}>
          {text}
        </p>
        {(overflows || expanded) && (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3 mt-1"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Leer menos" : "Leer todo"}
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * «Propuesta de setlist por revisar» under the hero's head (Frank, 2026-12-16): one row that
 * names who sent it and how many songs it has, and opens «Propuestas», which lists the pending
 * ones first. Cyan because it is pressed (ADR-0059), the same box as «Setlist pendiente».
 */
function PendingProposalLink({ proposal }: { proposal: HomePendingProposal }) {
  const detail = pendingProposalDetail(proposal);
  return (
    <Link
      href="/admin?tab=proposals"
      className="press-wide flex items-center gap-3 rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-2.5 font-body text-[15px] leading-snug text-ink transition-colors hover:bg-accent/[0.16] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent md:max-w-md"
    >
      <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
        <MusicNoteIcon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Propuesta de setlist por revisar</span>
        {detail && <span className="block text-[13px] text-ink-muted">{detail}</span>}
      </span>
      <ChevronRightIcon size={16} className="shrink-0 text-accent" />
    </Link>
  );
}

/** The one light pass around the card's border and, with a mouse, the light that follows it
 *  (`LitFollow`, ADR-0110), or nothing: the wrapper clips and opens the
 *  1 px gap the light shows through (`brand.css`), so only a card told to be `lit` wears it. */
function Lit({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? (
    <div className="brand-lit-card" data-lit="">
      {children}
      <LitFollow />
    </div>
  ) : (
    <>{children}</>
  );
}

/**
 * One run-sheet row: order · title · artist · key · BPM (spec §12.1). The single
 * and medley branches carried a byte-identical copy of this markup each, which is
 * exactly how a new column lands in one of them and not the other. `dense` is the
 * only real difference: a medley's members sit tighter because the `+` between
 * them already spaces the run.
 *
 * The row is a `<button>` rather than the house `Button`: the ROW is the
 * affordance, edge to edge, the same exemption `LibraryRow` takes.
 *
 * A long press (F3) REPORTS the row through `onQuickActions` and opens nothing
 * itself — the card owns the one sheet. Before this a hold on a phone selected the
 * row's text instead of doing anything, which is what `select-none` (and the
 * hook's own `user-select` style) now prevents.
 */
function SongRow({ song, n, onOpen, onQuickActions, dense = false, sheet = false, inset = false }: {
  song: SetlistSong;
  n: number;
  onOpen: (song: SetlistSong) => void;
  // Stable (the card's `useCallback`) — a new identity per render would re-arm
  // the hook's timer mid-press.
  onQuickActions?: (song: SetlistSong) => void;
  dense?: boolean;
  /** The service card's run sheet (ADR-0088): the song's picture with its place in the
   *  set on the corner, a 17 px title, the artist and the tempo under it, the key as a
   *  hairline pill. */
  sheet?: boolean;
  /** Inside a medley's panel, which already has its own padding: no negative margin. */
  inset?: boolean;
}) {
  const longPress = useLongPress(() => onQuickActions?.(song));
  const leadNames = formatLeadNames(song.leads);
  const original = song.play_key && song.key && !sameKey(song.play_key, song.key) ? formatKey(song.key) : null;
  if (sheet) {
    return (
      <button
        {...longPress}
        onClick={() => onOpen(song)}
        className={`group ${inset ? "" : "-mx-2 w-[calc(100%+1rem)]"} flex ${inset ? "w-full" : ""} cursor-pointer select-none items-center gap-3.5 rounded-xl px-2 ${dense ? "py-1.5" : "py-2"} text-left transition-[background-color,transform] duration-fast ease-out-brand hover:bg-accent/[0.055]`}
      >
        <SongCover src={songCoverUrl(song.cover)} n={n} />
        <div className="min-w-0 flex-1">
          {/* The song's place in the set, for a screen reader: the number on the cover's
              corner is inside a decorative tile. Its own element, so the title stays the
              title. */}
          <span className="sr-only">Canción {n}: </span>
          <span className="block truncate font-body text-[17px] font-semibold leading-snug transition-colors group-hover:text-accent">{song.title}</span>
          {(song.author || song.bpm || original) && (
            <span className="flex min-w-0 items-center gap-2 font-body text-sm text-ink-muted">
              {song.author && <span className="truncate">{song.author}</span>}
              {song.bpm && (
                <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-ink-dim">
                  <MetronomeIcon size={12} className="text-tempo-fg" />
                  {song.bpm}
                </span>
              )}
              {/* In this line and not beside the key: on a phone it cut a title as short as «Fuego nuevo». */}
              {original && <span className="shrink-0 text-ink-dim">orig. {original}</span>}
            </span>
          )}
          {leadNames && <span className="block truncate font-body text-sm text-ink-muted">Dirige: {leadNames}</span>}
        </div>
        <span className="min-w-[2.25rem] shrink-0 rounded-[10px] bg-key-fill px-2.5 py-1 text-center font-label text-sm font-semibold text-on-day">{formatKey(song.play_key || song.key)}</span>
      </button>
    );
  }
  return (
    <button
      {...longPress}
      onClick={() => onOpen(song)}
      className={`group -mx-2 flex w-full cursor-pointer select-none items-center gap-3 rounded-lg px-2 ${dense ? "py-2" : "py-2.5"} text-left transition-colors hover:bg-accent/[0.055]`}
    >
      <span className="font-label text-xs text-mono-400 w-4 shrink-0 text-right tabular-nums">{n}</span>
      <div className="flex-1 min-w-0">
        <div className="min-w-0 flex items-baseline gap-1.5">
          <span className="truncate font-body text-base font-semibold transition-colors group-hover:text-accent md:text-lg">{song.title}</span>
          {song.author && <span className="text-mono-500 text-xs truncate hidden sm:inline">· {song.author}</span>}
        </div>
        {leadNames && <span className="block truncate font-label text-[11px] text-mono-500">Dirige: {leadNames}</span>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {original && (
          <span className="font-label text-[11px] px-1.5 py-0.5 rounded border border-mono-700 bg-mono-800/50 text-mono-500 leading-tight">orig. {original}</span>
        )}
        <span className="font-label text-xs font-semibold text-ink">{formatKey(song.play_key || song.key)}</span>
        {song.bpm && <span className="hidden w-10 text-right font-label text-[11px] text-mono-500 tabular-nums sm:inline">{song.bpm}</span>}
      </div>
    </button>
  );
}

function PencilIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}
