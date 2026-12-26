import type { Metadata } from "next";
import { cookies } from "next/headers";
import { operationalClient } from "@/sanity/lib/operationalClient";
import Navbar from "@/app/components/Navbar";
import CalendarView, { ActiveDay } from "@/app/components/CalendarView";
import { SundayRole, SaturdayRole, Setlist, SpecialRole, SetlistSong } from "@/app/utils/interface";
import { parseMonthParam, windowBounds, WINDOW_MONTHS } from "@/app/utils/scheduleMonths";
import { indexUniqueByKey, serviceDayKey } from "@/app/utils/serviceReadSelect";
import { parseServiceParam } from "@/app/utils/serviceLink";
import { requireWorshipPage } from "@/app/utils/worshipPageGate";
import { seatPhotos } from "@/app/utils/teamSections";
import { SONG_COVER_GROQ } from "@/app/utils/songCover";
import { memberFields, priv, MEMBER_PHOTO_VALUE } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";
import { myNameFromSession } from "@/app/utils/agenda";
import { pastorMessageBodyOf } from "@/app/utils/serviceThread";
import { getMemberAccess } from "@/app/utils/memberAccess";
import { isMinistryMember } from "@/app/utils/ministryAccess";
import { KIDS_SEATS } from "@/app/utils/kidsTypes";
import {
  CALENDAR_VIEW_COOKIE,
  jovenesActiveDay,
  kidsActiveDay,
  parseCalendarView,
  type ExtraCalendarMinistry,
  type KidsCalendarRow,
} from "@/app/utils/calendarMinistry";
import { MinistryEventReadUnavailable, readMinistryEvents, type MinistryEventView } from "@/app/utils/ministryEventReads";
import { rolloutAllows } from "@/app/utils/rollout";
import { readSaturdaySets } from "@/app/utils/jovenesWorshipSet";
import { meetingPageOpens } from "@/app/utils/jovenesPartView";

export const metadata: Metadata = {
  title: "Calendario — Backstage",
  description: "Próximos servicios, eventos y asignaciones de tus ministerios.",
};

// No `revalidate` export: the page reads the session (it was already dynamic, so the old
// `revalidate = 60` was inert), and since PR D it reads Jóvenes meetings, one person's view
// that must never be cached (ADR-0081 R6, `ministryEventCoverage.test.ts`).

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TZ = "America/Mexico_City";

function localToday(): string {
  return new Date().toLocaleDateString("sv", { timeZone: TZ });
}

// ─── Query ────────────────────────────────────────────────────────────────────

const SETLIST_FRAGMENT = `songs[]{
  play_key,
  medley_tag,
  "title": song->title, "slug": song->slug, "_id": song->_id,
  "author": song->author, "timeSig": song->timeSig, "bpm": song->bpm, "key": song->key,
  "cover": ${SONG_COVER_GROQ}
}, week, team_notes`;

// `photo` per seat: the faces in the day sheet's team sections, the same
// projection home and /me use (uploaded photo, else the Google picture).
// Member fields through priv() (ADR-0095); `photo` is a photo marker, resolved to its URL
// right after the fetch (`resolveMemberPhotos`).
const PHOTO = MEMBER_PHOTO_VALUE;
const PERSON_PHOTO = `person->{ "v": ${MEMBER_PHOTO_VALUE} }.v`;
const PERSON_NAME = `person->{ "v": coalesce(${priv("alias")}, ${priv("member_name")}) }.v`;
const SEAT_MEMBER = `${memberFields(["member_name", "alias"])}, "photo": ${PHOTO}`;
const ROLE_FIELDS = `_id, week,
  Lead[]->{ ${SEAT_MEMBER} },
  instruments[]{ instrument, "person": ${PERSON_NAME}, "photo": ${PERSON_PHOTO} },
  foh_team[]{ role, "person": ${PERSON_NAME}, "photo": ${PERSON_PHOTO} },
  BGVs[]->{ ${SEAT_MEMBER} },
  Chorus[]->{ ${SEAT_MEMBER} },
  "pastor_message": ${pastorMessageBodyOf("^._id")}`;

// Oasis Kids Sundays, for a member of Kids too (`$withKids` false reads nothing, so a
// worship-only reader never receives another ministry's days). Published only, and the
// FILTER is `published == true` like every member-facing `kidsSchedule` read
// (ADR-0022). Whether the reader is in a seat's pair is decided by member id here;
// `coalesce` because an empty seat dereferences to null and `$me in null` is null.
const KIDS_SEAT = (seat: string) => `"${seat}": ${seat}->{ name, "mine": coalesce($me in members[]._ref, false) }`;
const KIDS_FRAGMENT = `"kids": *[_type == "kidsSchedule" && $withKids && published == true && date >= $from && date <= $limit] | order(date asc) {
    date, ${KIDS_SEATS.map(KIDS_SEAT).join(", ")}
  }`;

const SCHEDULE_QUERY = `{
  "sundays":     *[_type == "sunday_role"   && week >= $from && week <= $limit && published != false] | order(week asc)  { ${ROLE_FIELDS} },
  "saturdays":   *[_type == "saturday_role" && week >= $from && week <= $limit && published != false] | order(week asc)  { ${ROLE_FIELDS} },
  "sunSetlists": *[_type == "featuredSongs" && week >= $from && week <= $limit] | order(week asc)  { ${SETLIST_FRAGMENT} },
  "satSetlists": *[_type == "saturdarSongs" && week >= $from && week <= $limit] | order(week asc)  { ${SETLIST_FRAGMENT} },
  "specials":    *[_type == "special_role"  && date >= $from && date <= $limit && published != false] | order(date asc, time asc) {
    _id, date, time, service_name, team_notes,
    songs[]{ play_key, medley_tag, "title": song->title, "slug": song->slug, "_id": song->_id, "author": song->author, "bpm": song->bpm, "key": song->key, "cover": ${SONG_COVER_GROQ}, "leads": leads[]->{ ${memberFields(["member_name", "alias"])} } },
    ${ROLE_FIELDS}
  },
  "viewer": *[_type == "teamMembers" && _id == $me][0]{ ${memberFields(["memberType"])} },
  ${KIDS_FRAGMENT}
}`;

/** `fetchFrom` / `weekStart` are where the agenda starts (weekends / specials and the other ministries);
 *  `readFrom` is where the READ starts: the rolling view reads from the month's first day too, because the
 *  desktop's big month draws that month whole. What the agenda leaves out travels apart (`earlierDays`). */
type ScheduleWindow = { fetchFrom: string; limit: string; weekStart: string; readFrom: string };

/** The page's date window, computed once so the worship read and the Jóvenes read share it. */
function scheduleWindow(viewMonth: string | null, today: string): ScheduleWindow {
  let fetchFrom: string;
  let limit: string;
  let weekStart: string;

  if (viewMonth) {
    // Browse mode: a WINDOW_MONTHS window starting at the selected month
    // (day 1 of the anchor → last day of the final month), incl. the current
    // month, so already-past services this month are reachable. `today` (the
    // real CDMX today) plays no part in this boundary — it only marks the
    // strip/agenda's "today" and gates the countdown pill.
    const { from, to } = windowBounds(viewMonth, WINDOW_MONTHS);
    fetchFrom = from;
    limit = to;
    weekStart = from;
  } else {
    // Default mode: rolling today → +95 days (unchanged).
    fetchFrom = today;
    const [y, m, d] = today.split("-").map(Number);
    limit = new Date(Date.UTC(y, m - 1, d + 95)).toISOString().slice(0, 10);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const daysToMon = dow === 0 ? -6 : 1 - dow;
    weekStart = new Date(Date.UTC(y, m - 1, d + daysToMon)).toISOString().slice(0, 10);
  }
  const monthStart = viewMonth ? fetchFrom : `${today.slice(0, 7)}-01`;
  return { fetchFrom, limit, weekStart, readFrom: monthStart < weekStart ? monthStart : weekStart };
}

async function getScheduleData({ limit, readFrom }: ScheduleWindow, me: string, withKids: boolean) {
  // Canonical (published-perspective) client: a `drafts.*` overlay is never a
  // live calendar entry. Application draft gating (`published != false`) stays in
  // the role filters above — it is a separate, member-visibility concern.
  const data = await operationalClient.fetch<{
    sundays: SundayRole[];
    saturdays: SaturdayRole[];
    sunSetlists: Setlist[];
    satSetlists: Setlist[];
    specials: SpecialRole[];
    viewer: { memberType?: string[] } | null;
    kids: KidsCalendarRow[];
  }>(SCHEDULE_QUERY, { from: readFrom, limit, me, withKids });
  return resolveMemberPhotos(data);
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string; d?: string; s?: string }>;
}) {
  const session = await requireWorshipPage("/schedule");
  const params = await searchParams;
  // ONE `today`: computed here, once, and threaded both into the fetch (which
  // uses it only in the default rolling view — a browsed month's boundary is
  // the window, not `today`) and into `CalendarView` as `todayStr`, so the
  // strip's marker and the agenda's countdowns can never read a different
  // "now" than the data they describe.
  const today = localToday();
  // `?d=` (Inicio's «Tu próxima fecha») opens the calendar on that day's sheet; a day outside the
  // rolling window brings its month.
  const openDay = serviceDayKey(params.d);
  const outside = !!openDay && (openDay < today || openDay > scheduleWindow(null, today).limit);
  const viewMonth = parseMonthParam(params.m) ?? (outside ? parseMonthParam(openDay.slice(0, 7)) : null);
  // The page is worship-gated, so a Kids member here is in both ministries: they get
  // the Kids Sundays and the filter. The access read is the 30s-TTL entry the gate
  // just filled.
  const access = await getMemberAccess(session.user.sanityId);
  const withKids = isMinistryMember(access, "kids");
  // Jóvenes joins once its meetings' rollout reaches this person, on the same snapshot as the
  // gate (ADR-0081). A Jóvenes-only pastor never gets here: the worship gate sends them to
  // /jovenes, which is their calendar.
  const withJovenes = rolloutAllows("jovenesEvents", access) && isMinistryMember(access, "jovenes");
  const extras: ExtraCalendarMinistry[] = [...(withKids ? ["kids" as const] : []), ...(withJovenes ? ["jovenes" as const] : [])];
  const ministryView = extras.length ? parseCalendarView((await cookies()).get(CALENDAR_VIEW_COOKIE)?.value, extras) : undefined;
  const span = scheduleWindow(viewMonth, today);

  // The ONE reader, in member mode: published meetings for the whole ministry or one of the
  // reader's groups, over the same window as the specials (R1, R8). It runs beside the worship
  // read, not after it: each is a round trip to Sanity in Europe.
  const readJovenes = async (): Promise<{ events: MinistryEventView[]; unavailable: boolean }> => {
    if (!withJovenes) return { events: [], unavailable: false };
    try {
      const events = await readMinistryEvents(access, { me: session.user.sanityId, ministry: "jovenes", from: span.readFrom, to: span.limit, mode: "member" });
      return { events, unavailable: false };
    } catch (e) {
      // No read token: say so under the calendar, never show «no meetings» (R4).
      if (!(e instanceof MinistryEventReadUnavailable)) throw e;
      return { events: [], unavailable: true };
    }
  };
  const [{ sundays, saturdays, sunSetlists, satSetlists, specials, viewer, kids }, { events: jovenes, unavailable: jovenesUnavailable }] =
    await Promise.all([getScheduleData(span, session.user.sanityId, withKids), readJovenes()]);

  // Fail closed on an ambiguous weekend target. A duplicate canonical role or
  // setlist for the same week yields NO entry for that week rather than a
  // last-write-wins pick, and a malformed/missing date drops the record instead
  // of crashing `.slice()` or the calendar's date math.
  const sunSetlistMap = indexUniqueByKey(sunSetlists, (s) => serviceDayKey(s.week));
  const satSetlistMap = indexUniqueByKey(satSetlists, (s) => serviceDayKey(s.week));
  const sundayMap = indexUniqueByKey(sundays, (r) => serviceDayKey(r.week));
  const saturdayMap = indexUniqueByKey(saturdays, (r) => serviceDayKey(r.week));

  const activeDays: Record<string, ActiveDay[]> = {};
  const earlierDays: Record<string, ActiveDay[]> = {};

  // Where the agenda starts is the rule it always had: a weekend service from today on, anything else from
  // this week's Monday. Earlier days of the month go only to the big month.
  const push = (dateStr: string, entry: ActiveDay) => {
    const weekend = !entry.roleId && !entry.kids && !entry.jovenes;
    const days = dateStr >= (weekend ? span.fetchFrom : span.weekStart) ? activeDays : earlierDays;
    days[dateStr] = [...(days[dateStr] ?? []), entry];
  };

  sundayMap.forEach((sun, dateStr) => {
    push(dateStr, {
      day: "Domingo",
      date: dateStr,
      serviceId: sun._id,
      leads: sun.Lead?.map((m) => m.alias || m.member_name) ?? [],
      setlist: sunSetlistMap.get(dateStr),
      pastorMessage: sun.pastor_message,
      instruments: sun.instruments?.map((s) => ({ label: s.instrument, person: s.person })),
      fohTeam: sun.foh_team?.map((s) => ({ label: s.role, person: s.person })),
      bgvs: sun.BGVs,
      chorus: sun.Chorus,
    });
  });

  saturdayMap.forEach((sat, dateStr) => {
    push(dateStr, {
      day: "Sábado",
      date: dateStr,
      serviceId: sat._id,
      leads: sat.Lead?.map((m) => m.alias || m.member_name) ?? [],
      setlist: satSetlistMap.get(dateStr),
      pastorMessage: sat.pastor_message,
      instruments: sat.instruments?.map((s) => ({ label: s.instrument, person: s.person })),
      fohTeam: sat.foh_team?.map((s) => ({ label: s.role, person: s.person })),
      bgvs: sat.BGVs,
      chorus: sat.Chorus,
    });
  });

  // A special service is its own target (keyed by role id), so two specials may
  // legitimately share a date; only a malformed date drops the record.
  (Array.isArray(specials) ? specials : []).forEach((sp) => {
    const dateStr = serviceDayKey(sp.date);
    if (!dateStr) return;
    const setlist = sp.songs?.length
      ? ({ songs: sp.songs as SetlistSong[], week: dateStr, team_notes: sp.team_notes } satisfies Setlist)
      : undefined;
    push(dateStr, {
      day: sp.service_name || "Servicio Especial",
      date: dateStr,
      time: sp.time ?? null,
      roleId: sp._id,
      serviceId: sp._id,
      leads: sp.Lead?.map((m) => m.alias || m.member_name) ?? [],
      setlist,
      pastorMessage: sp.pastor_message,
      instruments: sp.instruments?.map((s) => ({ label: s.instrument, person: s.person })),
      fohTeam: sp.foh_team?.map((s) => ({ label: s.role, person: s.person })),
      bgvs: sp.BGVs,
      chorus: sp.Chorus,
    });
  });

  // One Kids entry per Sunday: a duplicate date fails closed, like the weekend reads.
  if (withKids) {
    const kidsDays = indexUniqueByKey(
      (Array.isArray(kids) ? kids : []).map(kidsActiveDay).filter((d): d is ActiveDay => d !== null),
      (d) => d.date,
    );
    kidsDays.forEach((entry, dateStr) => push(dateStr, entry));
  }

  // Each meeting is its own entry (keyed by id), so two on one day both show.
  // Alabanza's songs on a Saturday meeting (ADR-0089): the same published setlist, titles and keys.
  const jovenesSets = await readSaturdaySets(jovenes.filter((e) => e.kind === "saturday").map((e) => e.date));
  for (const e of jovenes) {
    // This page browses past months; the meeting's page opens only so far back.
    const entry = jovenesActiveDay(e, e.kind === "saturday" ? (jovenesSets.get(e.date) ?? null) : undefined, meetingPageOpens(e.date, today));
    if (entry) push(entry.date, entry);
  }

  return (
    <div>
      <Navbar title="Calendario" />
      <div className="mx-auto max-w-4xl px-6 pb-16 pt-6 lg:max-w-7xl">
        {/* No page heading: `ScheduleHeader`'s month IS the route's heading (R2
            Task 4). `todayStr` is the same `today` the fetch above computed —
            in browse mode the fetch's own boundary is the WINDOW, not `today`,
            so here `todayStr` only marks today on the strip and gates the
            countdown pill. */}
        <CalendarView
          activeDays={activeDays}
          viewMonth={viewMonth}
          openDay={openDay}
          openService={parseServiceParam(params.s)}
          earlierDays={Object.keys(earlierDays).length ? earlierDays : undefined}
          todayStr={today}
          photos={seatPhotos([...(sundays ?? []), ...(saturdays ?? []), ...(Array.isArray(specials) ? specials : [])])}
          viewerTypes={viewer?.memberType ?? null}
          viewerName={myNameFromSession(session.user)}
          viewerIsAdmin={["super-admin", "admin"].includes(session.user.role)}
          ministryView={ministryView}
          ministryExtras={extras}
        />
        {jovenesUnavailable && (
          <p role="alert" className="mt-6 text-center font-body text-sm text-ink-muted">
            No pudimos leer las reuniones de Jóvenes en este momento.
          </p>
        )}
      </div>
    </div>
  );
}
