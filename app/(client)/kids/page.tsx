import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireActiveSession, requireMinistryMember } from "@/app/utils/authGuards";
import { getMemberAccess } from "@/app/utils/memberAccess";
import { isMinistryManager } from "@/app/utils/ministryAccess";
import { operationalClient } from "@/sanity/lib/operationalClient";
import Navbar from "@/app/components/Navbar";
import Button from "@/app/components/ui/Button";
import { revealProps } from "@/app/utils/reveal";
import { KIDS_SEATS, KIDS_SEAT_LABELS, type KidsSeat } from "@/app/utils/kidsTypes";
import ScrollToCurrent from "@/app/components/ScrollToCurrent";
import { UNDER_NAVBAR_SCROLL_MT } from "@/app/utils/navbarHeight";
import { kidsSundayPath } from "@/app/utils/serviceLink";
import { serviceDayKey } from "@/app/utils/serviceReadSelect";
import { KIDS_MEMBER_SUNDAYS_QUERY } from "@/app/utils/kidsMemberSundays";
import CardLight from "@/app/components/CardLight";
import { MINE_CHIP, SERVICE_TONE } from "@/app/utils/serviceToneStyle";
import QuietState from "@/app/components/ui/QuietState";
import { CalendarIcon } from "@/app/components/ui/icons";

export const metadata: Metadata = {
  title: "Oasis Kids — Backstage",
  description: "Los próximos domingos de Oasis Kids y las parejas asignadas.",
};

const TZ = "America/Mexico_City";

interface SeatPair {
  _id: string;
  name?: string;
  memberIds?: string[] | null;
}

type KidsScheduleRow = {
  date?: string;
  published?: boolean;
} & Partial<Record<KidsSeat, SeatPair | null>>;

/** Pinned to local noon — a bare `new Date(iso)` flips the day at UTC-6. */
function sundayLabel(day: string): string {
  return new Date(day + "T12:00:00").toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

/** The seats this member is standing in on a given Sunday (usually zero or one). */
function seatsFor(row: KidsScheduleRow, memberId: string): KidsSeat[] {
  return KIDS_SEATS.filter((seat) => {
    const pair = row[seat];
    return Array.isArray(pair?.memberIds) && pair.memberIds.includes(memberId);
  });
}

export default async function KidsPage({ searchParams }: { searchParams?: Promise<{ d?: string | string[] }> }) {
  // `?d=` is one Sunday's address (`kidsSundayPath`): the page opens on it.
  const linkedDay = serviceDayKey((await searchParams)?.d);
  // THE TWO FAILURE CASES ARE SPLIT, and they must stay split. A visitor with no
  // ACTIVE session (no token, or a disabled/deleted member still holding a live
  // cookie — `proxy.ts:26` only proves a token EXISTS) goes to sign-in. Sending
  // them to `/` instead would bounce off `requireWorshipPage`, which sends a
  // kids member straight back here: an infinite `/` ⇄ `/kids` loop.
  const session = await requireActiveSession();
  if (!session) redirect(`/auth/signin?callbackUrl=${linkedDay ? encodeURIComponent(kidsSundayPath(linkedDay)) : "/kids"}`);
  // Active, but not a kids member: `/` is the worship landing and its own gate
  // routes them onward (worship page, or `/me` for a member of neither), so this
  // hop always terminates.
  const kids = await requireMinistryMember("kids");
  if (!kids) redirect("/");

  const { sanityId } = session.user;
  // Free: the same 30s-TTL cache entry `requireMinistryMember` just filled.
  const access = await getMemberAccess(sanityId);
  const managesKids = isMinistryManager(access, "kids");

  const today = new Date().toLocaleDateString("sv", { timeZone: TZ });

  // Member-facing read, so it goes through the published-perspective client: a
  // `drafts.kidsSchedule-…` overlay authored in Studio is never a member's Sunday.
  const rows = await operationalClient.fetch<KidsScheduleRow[]>(KIDS_MEMBER_SUNDAYS_QUERY, { today });

  // A malformed/missing date can neither be sorted nor rendered, so the record is
  // dropped instead of reaching `new Date(...)`.
  const sundays = (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const day = serviceDayKey(row?.date);
      return day ? { day, row, mine: seatsFor(row, sanityId) } : null;
    })
    .filter((s): s is { day: string; row: KidsScheduleRow; mine: KidsSeat[] } => s !== null);

  const linkedShown = sundays.some((s) => s.day === linkedDay);

  return (
    <div>
      <Navbar title="Oasis Kids" />
      <div className="mx-auto max-w-4xl px-6 pt-10 pb-16 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3" {...revealProps(0)}>
          <h2 className="font-display text-2xl md:text-3xl font-semibold">Próximos domingos</h2>
          {managesKids && (
            <Button variant="secondary" size="lg" href="/kids/admin">
              Planear Kids
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </Button>
          )}
        </div>

        {sundays.length === 0 ? (
          <QuietState text="Aún no hay domingos publicados." icon={<CalendarIcon size={24} />} {...revealProps(1)} />
        ) : (
          <div className="space-y-5">
            {linkedShown && <ScrollToCurrent />}
            {/* Past, further than the 8 listed, not published or never there: the same words, so the link says
                nothing about a Sunday that is still a draft. */}
            {linkedDay && !linkedShown && (
              <p role="status" className="font-body text-[17px] text-ink-muted" {...revealProps(1)}>
                Ese domingo no está entre los próximos publicados.
              </p>
            )}
            {sundays.map(({ day, row, mine }, i) => (
              <article
                key={day}
                aria-current={day === linkedDay ? "true" : undefined}
                className={`${UNDER_NAVBAR_SCROLL_MT} brand-surface relative overflow-hidden rounded-2xl p-5 ${day === linkedDay ? "ring-2 ring-accent/60" : ""}`}
                {...revealProps(1 + i)}
              >
                {/* A Kids Sunday is lit in mint from its corner; the reader's own Sunday in green, «tú» (ADR-0111). */}
                <CardLight glow={mine.length > 0 ? "rgb(var(--positive-fg-rgb) / 0.16)" : SERVICE_TONE.kids.glow} />
                <header className="relative flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-display text-lg md:text-xl font-semibold capitalize text-ink">
                    {sundayLabel(day)}
                  </h3>
                  {mine.length > 0 && (
                    <span className={`animate-pop ${MINE_CHIP}`}>
                      Te toca · {mine.map((seat) => KIDS_SEAT_LABELS[seat]).join(" · ")}
                    </span>
                  )}
                </header>

                <dl className="relative mt-4 grid gap-2 sm:grid-cols-2">
                  {KIDS_SEATS.map((seat) => {
                    const pair = row[seat];
                    const isMine = mine.includes(seat);
                    return (
                      <div
                        key={seat}
                        className="flex items-baseline justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2"
                      >
                        <dt className="font-label text-[11px] uppercase tracking-widest text-mono-500">
                          {KIDS_SEAT_LABELS[seat]}
                        </dt>
                        <dd
                          className={`min-w-0 truncate font-body text-sm ${
                            isMine ? "font-semibold text-positive-fg" : pair?.name ? "text-ink-muted" : "text-mono-600 italic"
                          }`}
                        >
                          {pair?.name ?? "Sin asignar"}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
