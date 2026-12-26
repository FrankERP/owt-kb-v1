import type { Metadata } from "next";
import { requireActiveSession } from "@/app/utils/authGuards";
import { getMemberAccess } from "@/app/utils/memberAccess";
import { redirect } from "next/navigation";
import { serverClient } from "@/sanity/lib/serverClient";
import { operationalClient } from "@/sanity/lib/operationalClient";
import Navbar from "@/app/components/Navbar";
import { DayCard, type DayCardProps } from "@/app/components/DayCard";
import DayCardDisclosure from "@/app/components/DayCardDisclosure";
import MeHeader from "@/app/components/MeHeader";
import ApprovedStamp from "@/app/components/ApprovedStamp";
import Button from "@/app/components/ui/Button";
import AccountList, { AccountLinkRow } from "@/app/components/account/AccountList";
import DownloadCalendarRow from "@/app/components/account/DownloadCalendarRow";
import { ArrowRightIcon, CalendarIcon, CalendarOffIcon, ClockIcon, GearIcon, MessageIcon, MusicNoteIcon, PlusIcon, WarningIcon } from "@/app/components/ui/icons";
import { rolloutAllows } from "@/app/utils/rollout";
import { SHEET_TITLE } from "@/app/utils/homeHero";
import { SONG_COVER_GROQ } from "@/app/utils/songCover";
import { serviceStartTime } from "@/app/utils/calendarFeed";
import { UNDER_NAVBAR_SCROLL_MT } from "@/app/utils/navbarHeight";
import { Setlist, SetlistSong, ProposalStatus } from "@/app/utils/interface";
import { describeContributors } from "@/app/utils/proposalContributors";
import { pickUnique, serviceDayKey } from "@/app/utils/serviceReadSelect";
import { orderProposals } from "@/app/utils/serviceReadModel";
import { nextSeatLine, seatLabel } from "@/app/utils/myWeek";
import { paintsDayCard } from "@/app/utils/paintsDayCard";
import { seatPhotos } from "@/app/utils/teamSections";
import { myNameFromSession } from "@/app/utils/agenda";
import { compareServiceTime } from "@/app/utils/serviceTime";
import { pastorMessageBodyOf } from "@/app/utils/serviceThread";
import { revealProps } from "@/app/utils/reveal";
import { MEMBER_PHOTO_VALUE, memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";
import { horizon } from "./queries";
import { KIDS_SEATS, KIDS_SEAT_LABELS, type KidsSeat } from "@/app/utils/kidsTypes";

export const metadata: Metadata = {
  title: "Mi perfil — Backstage",
  description: "Tus próximos servicios y tu disponibilidad.",
};

export const revalidate = 60;

const STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "Continuar propuesta",
  pending: "Propuesta pendiente",
  approved: "Setlist aprobada",
  changes_requested: "Ver comentarios",
};

// One glyph per state, after the label (design pass C, 2026-10-22): the CTA is
// the house `Button` now, so the state is said by its icon and its words, not by
// a border colour of its own — the four hand-coloured borders this replaced were
// the only buttons on the member pages that did not look like the rest.
const STATUS_ICON: Record<Exclude<ProposalStatus, "approved">, React.ReactNode> = {
  draft: <ArrowRightIcon size={12} />,
  pending: <ClockIcon size={12} />,
  changes_requested: <MessageIcon size={12} />,
};

/**
 * The member's own next Oasis Kids Sundays. Same published contract as `/kids`:
 * the FILTER is `published == true` (a `kidsSchedule` carries the field from
 * birth, and `null == true` is false, which excludes a field-less document — the
 * safe direction). The seat flags are coalesced because an empty seat
 * dereferences to null and `$id in null` is null, not false.
 */
const KIDS_ME_QUERY = `*[_type == "kidsSchedule" && published == true && date >= $today && (
    $id in ensenanza->members[]._ref ||
    $id in chiquitos->members[]._ref ||
    $id in medianos->members[]._ref ||
    $id in grandes->members[]._ref
  )] | order(date asc) [0...3] {
    date,
    "ensenanza": coalesce($id in ensenanza->members[]._ref, false),
    "chiquitos": coalesce($id in chiquitos->members[]._ref, false),
    "medianos":  coalesce($id in medianos->members[]._ref, false),
    "grandes":   coalesce($id in grandes->members[]._ref, false)
  }`;

// Member reads through priv() (ADR-0095): a moved member's fields live in its profile.
// A crew member as a card shows them (Lead/BGVs/Chorus after `->`).
const CREW_PERSON = `{ ${memberFields(["member_name", "alias"])}, "photo": ${MEMBER_PHOTO_VALUE} }`;
// A seat's person (instruments/foh) as its display name and photo.
const SEAT_PERSON_NAME = `person->{ "v": coalesce(${priv("alias")}, ${priv("member_name")}) }.v`;
const SEAT_PERSON_PHOTO = `person->{ "v": ${MEMBER_PHOTO_VALUE} }.v`;

type KidsMeRow = { date?: string } & Partial<Record<KidsSeat, boolean>>;

/** Pinned to local noon — a bare `new Date(iso)` flips the day at UTC-6. */
function kidsDayLabel(day: string): string {
  return new Date(day + "T12:00:00").toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export default async function MePage() {
  const session = await requireActiveSession();
  if (!session) redirect("/auth/signin?callbackUrl=/me");

  const { sanityId } = session.user;

  // Ministry membership decides which halves of this page exist at all, so it is
  // resolved BEFORE the reads: a kids-only member must not even query worship.
  // `getMemberAccess` is the 30s-TTL entry `requireActiveSession` already filled,
  // so both checks are free.
  const access = await getMemberAccess(sanityId);
  const { ministries } = access;
  const inWorship = ministries.includes("worship");
  // «Tu año» (the year-end summary): a row only once its rollout reaches this person — Frank alone
  // until he opens it (`rollout.ts`). The page itself answers 404 to anyone else.
  const showYear = inWorship && rolloutAllows("yearInReviewMember", access);
  const yearLabel = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" }).slice(0, 4);
  const inKids = ministries.includes("kids");

  // What this page still needs, and nothing else. `unavailableDates` survives the
  // F3 split for ONE reason: the count on the link to `/me/disponibilidad`. The
  // profile fields (`email`, `role`, `notifPrefs`, `hasPassword`) went with the
  // settings card to `/me/ajustes`, which reads them with `MEMBER_PROFILE_QUERY`;
  // `photoUrl` and `memberType` stay because the header paints the avatar and the
  // Tipo chips. `_rev` is not here either — the save precondition belongs to the
  // page that renders the calendar, and carrying a revision this page never
  // writes with would only invite a future editor to write with it.
  const memberRead = serverClient.fetch<{
    _id: string;
    member_name: string;
    alias?: string;
    memberType?: string[] | null;
    unavailableDates?: string[] | null;
    photoUrl?: string;
  } | null>(
    `*[_type == "teamMembers" && _id == $id][0] {
      _id, ${memberFields(["member_name", "alias", "memberType", "unavailableDates"])},
      "photoUrl": ${MEMBER_PHOTO_VALUE}
    }`,
    { id: sanityId }
  ).then((r) => resolveMemberPhotos(r));

  const { today, limit } = horizon();

  const memberFilter = `(
    $id in Lead[]._ref ||
    $id in BGVs[]._ref ||
    $id in Chorus[]._ref ||
    $id in instruments[].person._ref ||
    $id in foh_team[].person._ref
  )`;

  // The two worship reads in the `Promise.all` below touch protected service types,
  // so they go through the canonical (published-perspective) client — a `drafts.*`
  // overlay is never a member's assignment, proposal, or calendar date. The member's
  // OWN profile read above stays on `serverClient`: it needs the read token and
  // `teamMembers` is not a protected service type. Weekend setlists are fetched as arrays and
  // collapsed with `pickUnique` below, never `[0]`.
  //
  // Both are WORSHIP reads and are skipped entirely for a member who is not in
  // that ministry — nothing downstream of them renders for such a member (spec
  // §5.1: worship surfaces are "none"), so querying and discarding would be pure
  // cost. The calendar's service-date read left with the calendar (F3); it lives
  // on `/me/disponibilidad`, which is where its ministry-neutrality is recorded.
  //
  // Every read on this page goes out at once — the profile, both worship reads and
  // the kids read — because each one crosses the Atlantic (ADR-0074).
  const [member, data, proposals, kidsRows] = await Promise.all([
    memberRead,
    inWorship ? operationalClient.fetch(
      `{
        "sundays": *[_type == "sunday_role" && week >= $today && week <= $limit && published != false && ${memberFilter}] | order(week asc) {
          _id, week,
          "isLead": $id in Lead[]._ref,
          "isBGV": $id in BGVs[]._ref,
          "isChorus": $id in Chorus[]._ref,
          "myInstrument": instruments[person._ref == $id][0].instrument,
          "myFohRole": foh_team[person._ref == $id][0].role,
          Lead[]-> ${CREW_PERSON},
          instruments[] { instrument, "person": ${SEAT_PERSON_NAME}, "photo": ${SEAT_PERSON_PHOTO} },
          foh_team[] { role, "person": ${SEAT_PERSON_NAME}, "photo": ${SEAT_PERSON_PHOTO} },
          BGVs[]-> ${CREW_PERSON},
          Chorus[]-> ${CREW_PERSON},
          "pastor_message": ${pastorMessageBodyOf("^._id")},
          "setlistCandidates": *[_type == "featuredSongs" && week == ^.week] {
            songs[] {
              play_key,
              medley_tag,
              "title": song->title, "slug": song->slug, "_id": song->_id,
              "author": song->author, "bpm": song->bpm, "key": song->key,
              "cover": ${SONG_COVER_GROQ},
            },
            week,
            team_notes,
          }
        },
        "saturdays": *[_type == "saturday_role" && week >= $today && week <= $limit && published != false && ${memberFilter}] | order(week asc) {
          _id, week,
          "isLead": $id in Lead[]._ref,
          "isBGV": $id in BGVs[]._ref,
          "isChorus": $id in Chorus[]._ref,
          "myInstrument": instruments[person._ref == $id][0].instrument,
          "myFohRole": foh_team[person._ref == $id][0].role,
          Lead[]-> ${CREW_PERSON},
          instruments[] { instrument, "person": ${SEAT_PERSON_NAME}, "photo": ${SEAT_PERSON_PHOTO} },
          foh_team[] { role, "person": ${SEAT_PERSON_NAME}, "photo": ${SEAT_PERSON_PHOTO} },
          BGVs[]-> ${CREW_PERSON},
          Chorus[]-> ${CREW_PERSON},
          "pastor_message": ${pastorMessageBodyOf("^._id")},
          "setlistCandidates": *[_type == "saturdarSongs" && week == ^.week] {
            songs[] {
              play_key,
              medley_tag,
              "title": song->title, "slug": song->slug, "_id": song->_id,
              "author": song->author, "bpm": song->bpm, "key": song->key,
              "cover": ${SONG_COVER_GROQ},
            },
            week,
            team_notes,
          }
        },
        "specials": *[_type == "special_role" && date >= $today && date <= $limit && published != false && ${memberFilter}] | order(date asc, time asc) {
          _id, date, time, service_name, team_notes,
          "isLead": $id in Lead[]._ref,
          "isBGV": $id in BGVs[]._ref,
          "isChorus": $id in Chorus[]._ref,
          "myInstrument": instruments[person._ref == $id][0].instrument,
          "myFohRole": foh_team[person._ref == $id][0].role,
          Lead[]-> ${CREW_PERSON},
          instruments[] { instrument, "person": ${SEAT_PERSON_NAME}, "photo": ${SEAT_PERSON_PHOTO} },
          foh_team[] { role, "person": ${SEAT_PERSON_NAME}, "photo": ${SEAT_PERSON_PHOTO} },
          BGVs[]-> ${CREW_PERSON},
          Chorus[]-> ${CREW_PERSON},
          "pastor_message": ${pastorMessageBodyOf("^._id")},
          songs[] {
            play_key,
            medley_tag,
            "title": song->title, "slug": song->slug, "_id": song->_id,
            "author": song->author, "bpm": song->bpm, "key": song->key,
            "cover": ${SONG_COVER_GROQ},
            "leads": leads[]->{ ${memberFields(["member_name", "alias"])} },
          },
          "myLeadSongs": songs[$id in leads[]._ref]{ "title": song->title }
        }
      }`,
      { today, limit, id: sanityId }
    ).then((r) => resolveMemberPhotos(r)) : null,
    inWorship ? operationalClient.fetch(
      // One shared proposal per service I lead. Contributors drive the "compartida
      // · con Anel" hint so a lead sees, where they already look, that a co-lead is
      // in the shared setlist too. `_createdAt` is projected so a stray duplicate
      // resolves deterministically (see `proposalMap` below) instead of by
      // whichever row happened to arrive last.
      `*[_type == "setlistProposal" && service_date >= $today &&
         $id in service_ref->Lead[]._ref] {
        _id, _createdAt, status,
        "service_ref": service_ref._ref,
        "contributors": contributors[]{ "id": person->_id, "name": ${SEAT_PERSON_NAME} }
      }`,
      { id: sanityId, today }
    ) : [],
    // Oasis Kids: only for members whose ministries include it, so a worship-only
    // member pays no query and sees nothing new.
    inKids
      ? operationalClient.fetch<KidsMeRow[]>(KIDS_ME_QUERY, { today, id: sanityId })
      : ([] as KidsMeRow[]),
  ]);
  const kidsAssignments = (Array.isArray(kidsRows) ? kidsRows : [])
    .map((row) => {
      const day = serviceDayKey(row?.date);
      return day ? { day, seats: KIDS_SEATS.filter((seat) => row[seat] === true) } : null;
    })
    .filter((a): a is { day: string; seats: KidsSeat[] } => a !== null);

  // One shared proposal per service, keyed by service_ref (= role doc _id). No
  // author filter — the shared doc may have been created by any co-lead. If a
  // stray duplicate ever exists for one service, resolve it by the canonical
  // display order (pending, changes_requested, draft, approved, then oldest
  // `_createdAt`) instead of last-write-wins, so the CTA a lead sees is stable
  // across renders.
  const rawProposals = (Array.isArray(proposals) ? proposals : []) as Array<{
    _id: string; _createdAt?: string; status: ProposalStatus;
    service_ref: string; contributors?: Array<{ id: string; name: string }>;
  }>;
  const proposalsByService = new Map<string, typeof rawProposals>();
  for (const p of rawProposals) {
    if (!p?.service_ref) continue;
    const list = proposalsByService.get(p.service_ref);
    if (list) list.push(p);
    else proposalsByService.set(p.service_ref, [p]);
  }
  const proposalMap = new Map<string, { _id: string; status: ProposalStatus; hint: string }>();
  for (const [serviceRef, list] of proposalsByService) {
    const [winner] = orderProposals(
      list.map((p) => ({ ...p, createdAt: p._createdAt ?? null })),
    );
    if (!winner) continue;
    proposalMap.set(serviceRef, {
      _id: winner._id, status: winner.status,
      hint: describeContributors(winner.contributors, sanityId),
    });
  }

  type RoleDoc = {
    _id: string;
    week?: string;
    date?: string;
    time?: string | null;
    service_name?: string;
    isLead?: boolean;
    isBGV?: boolean;
    isChorus?: boolean;
    myInstrument?: string;
    myFohRole?: string;
    Lead?: Array<{ member_name: string; alias?: string }>;
    instruments?: Array<{ instrument: string; person: string }>;
    foh_team?: Array<{ role: string; person: string }>;
    BGVs?: Array<{ member_name: string; alias?: string }>;
    Chorus?: Array<{ member_name: string; alias?: string }>;
    setlist?: Setlist;
    setlistCandidates?: Setlist[];
    songs?: SetlistSong[];
    myLeadSongs?: { title?: string }[] | null;
    team_notes?: string;
    pastor_message?: string | null;
  };

  // Fail closed on an ambiguous weekend setlist target: a duplicate canonical
  // `featuredSongs`/`saturdarSongs` for the same week yields no setlist on the
  // card rather than an arbitrary `[0]`.
  const withSetlist = (d: RoleDoc): RoleDoc => ({
    ...d,
    setlist: pickUnique(d.setlistCandidates) ?? undefined,
  });

  // A malformed/missing service date can neither be sorted nor rendered, so the
  // record is dropped here instead of throwing on `localeCompare` or date math.
  // `kind` is the document's, never read back from the label: a special named
  // «Sábado» is still a special (its own time, its own `roleId`).
  // `start` is the service's clock by the feed's ONE rule (`serviceStartTime`): a
  // weekend at the team's standing hour, a special at its own valid `time`, else
  // all-day. Computed once here because three readers below must agree on it —
  // the sort, the header's pill and the `.ics` rows (design pass D, 2026-10-22).
  const asAssignment = (dateValue: unknown, day: string, doc: RoleDoc, kind: "weekend" | "special") => {
    const dateKey = serviceDayKey(dateValue);
    return dateKey ? { dateKey, day, doc, kind, start: serviceStartTime(kind, day, doc.time) } : null;
  };

  const roleDocs = (v: unknown): RoleDoc[] => (Array.isArray(v) ? (v as RoleDoc[]) : []);

  type Assignment = { dateKey: string; day: string; doc: RoleDoc; kind: "weekend" | "special"; start: string | undefined };
  const allAssignments: Assignment[] = [
    ...roleDocs(data?.sundays).map((d) => asAssignment(d.week, "Domingo", withSetlist(d), "weekend")),
    ...roleDocs(data?.saturdays).map((d) => asAssignment(d.week, "Sábado", withSetlist(d), "weekend")),
    ...roleDocs(data?.specials).map((d) => asAssignment(d.date, d.service_name || "Servicio Especial", d, "special")),
  ]
    .filter((a): a is Assignment => a !== null)
    // Same-day order by `start`, not by the raw `doc.time`: a weekend doc carries
    // no `time`, and `compareServiceTime` sorts an untimed set LAST — so a Sunday
    // 11:00 service fell behind a 17:00 special that day, the header named the
    // special as next and its pill said 17:00 while the `.ics` rows said 11:00.
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || compareServiceTime(a.start, b.start));

  // The `DayCardProps` for one assignment, so the hero and the collapsed rows
  // below it are fed from ONE place — they were two copies of the same nine
  // props, and the R1 split is exactly where a drift between them would hide.
  // The team's faces (the Inicio redesign, 2026-10-21), and who "you" are before
  // the client session arrives — the same three props home passes.
  const viewer = {
    photos: seatPhotos(allAssignments.map((a) => a.doc)),
    viewerTypes: member?.memberType ?? null,
    viewerName: myNameFromSession(session.user),
    viewerIsAdmin: ["super-admin", "admin"].includes(session.user.role),
  };
  const cardProps = ({ day, doc, dateKey }: (typeof allAssignments)[number]): DayCardProps => ({
    ...viewer,
    day,
    date: dateKey,
    time: doc.time ?? null,
    roleId: day !== "Domingo" && day !== "Sábado" ? doc._id : undefined,
    serviceId: doc._id,
    setlist: doc.setlist ?? (doc.songs?.length ? { songs: doc.songs, week: dateKey, team_notes: doc.team_notes } : undefined),
    pastorMessage: doc.pastor_message,
    leads: doc.Lead?.map((m) => m.alias || m.member_name),
    instruments: doc.instruments?.map((s) => ({ label: s.instrument, person: s.person })),
    fohTeam: doc.foh_team?.map((s) => ({ label: s.role, person: s.person })),
    bgvs: doc.BGVs,
    chorus: doc.Chorus,
    myLeadSongs: (doc.myLeadSongs ?? []).map((s) => s.title).filter((t): t is string => !!t),
  });

  // Only the assignments whose card will actually paint something reach the
  // header/hero split below — same guard, same reason as the home page's own
  // `paintsDayCard` filter (`app/(client)/page.tsx`): a published role whose
  // seats were all cleared is a normal stored state, not a corrupt one, and a
  // header naming a service that renders nothing would be worse than silence.
  const visibleAssignments = allAssignments.filter((a) => {
    const { setlist, leads, instruments, fohTeam, bgvs, chorus } = cardProps(a);
    return paintsDayCard({ setlist, leads, instruments, fohTeam, bgvs, chorus });
  });

  // The hero is the earliest visible assignment (the list is already sorted by
  // `dateKey` above); everything after it collapses to a `DayCardDisclosure` row.
  const heroAssignment = visibleAssignments[0] ?? null;
  const restAssignments = visibleAssignments.slice(1);

  // The link to the calendar carries ONE number: how many dates the member has
  // marked from today on. A count that included the past would read "3 fechas
  // marcadas" forever, which is not what the line is answering.
  const upcomingUnavailable = (member?.unavailableDates ?? []).filter((d) => d >= today).length;

  const navbarTitle = member?.alias?.trim() || "Mi perfil";

  // The header's one line: which service is next and which seat the member holds
  // in it. `nextSeatLine`/`seatLabel` live in the NEUTRAL `app/utils/myWeek.ts`
  // precisely so this Server Component may call them (ADR-0028) — `MeHeader` is a
  // client module and receives the result as data, never a function.
  // The header's countdown carries the start time (D, 2026-10-22) by the same rule
  // the `.ics` rows below use, so «En 3 días · 11:00» and the calendar agree.
  const nextSeat = nextSeatLine(
    visibleAssignments.map(({ dateKey, day, doc, start }) => ({ dateKey, day, seat: seatLabel(doc), time: start })),
  );

  // Timed by the feed's one rule (`serviceStartTime`): a weekend at the team's
  // standing start time, a special at its own valid `time`, else all-day. Until
  // 2026-10-22 this download was all-day for every service while the feed already
  // said 18:00 / 11:00 — the same Saturday landed at two different times
  // depending on which button you pressed.
  const calendarServices = visibleAssignments.map(({ dateKey, day, doc, start }) => {
    const role = seatLabel(doc);
    return {
      uid: doc._id,
      date: dateKey,
      time: start,
      title: role ? `${day} · Oasis Worship (${role})` : `${day} · Oasis Worship`,
      description: role ? `Tu rol: ${role}` : undefined,
    };
  });

  // "compartida · con Anel" — a persistent cue that a co-lead is in the same
  // shared setlist. Rendered under the CTA (or standalone on an approved card).
  function contributorHint(hint: string) {
    if (!hint) return null;
    return (
      <p className="mt-2 flex items-center gap-1.5 font-body text-xs text-accent/80">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
        <span className="min-w-0 truncate">Propuesta compartida · {hint}</span>
      </p>
    );
  }

  // One CTA per service reflecting the SHARED proposal status (not "mine vs
  // theirs"), plus the contributor hint.
  function renderProposalCta(doc: RoleDoc) {
    if (!doc.isLead) return null;
    const proposal = proposalMap.get(doc._id);

    if (!proposal) {
      return (
        <Button href={`/me/propose/${doc._id}`} variant="secondary" size="sm" className="mt-4 w-full md:max-w-md">
          <PlusIcon size={12} />
          Proponer setlist
        </Button>
      );
    }

    // Approved is not an action — nothing to open — so it is a stamp, not a button.
    if (proposal.status === "approved") {
      return (
        <>
          <p className="mt-4 text-center">
            <ApprovedStamp proposalId={proposal._id} label={STATUS_LABEL.approved} />
          </p>
          {contributorHint(proposal.hint)}
        </>
      );
    }

    // The one state that waits on this member says so in its own colour; its editor opens on the
    // reviewer's comment.
    const waitsOnYou = proposal.status === "changes_requested";
    return (
      <>
        {waitsOnYou && (
          <p className="mt-4 flex items-center gap-1.5 font-label text-xs uppercase tracking-widest text-warning-strong">
            <WarningIcon size={12} />
            Cambios solicitados
          </p>
        )}
        <Button href={`/me/propose/${doc._id}`} variant="secondary" size="sm" className={`${waitsOnYou ? "mt-2" : "mt-4"} w-full md:max-w-md`}>
          {STATUS_LABEL[proposal.status]}
          {STATUS_ICON[proposal.status]}
        </Button>
        {contributorHint(proposal.hint)}
      </>
    );
  }

  return (
    <div>
      {/* `cue={false}`: `MeHeader` already carries the next-service countdown. */}
      <Navbar title={navbarTitle} cue={false} />
      <div className="mx-auto max-w-4xl space-y-14 px-6 pb-16 pt-8">
        {/* The theme-rollout announcement used to sit here. It was retired on
            2026-09-13 — see ADR-0033. Do not reintroduce it with a client-side
            dismissal. */}

        {/* The page's heading, and the only place the empty state is said: the two
            `h2`s ("Mis próximos servicios" / "Próximos servicios") are gone, and
            «Sin servicios asignados próximamente» moved INTO this line. `inWorship`
            is passed so that a kids-only volunteer still gets no worship copy —
            the empty state is itself a worship surface (spec §5.1). Tipo chips are
            worship copy too — a member's Tipo is the worship eligibility axis, so a
            kids-only volunteer sees no chips either.

            Both lines are gated HERE as well as by the reads above (which a
            kids-only member never runs). That is deliberate belt-and-braces: the
            header is the one surface that claims "this is what you have to do", so
            it must stay correct if a read ever stops being ministry-skipped. */}
        <div {...revealProps(0)}>
          <MeHeader
            // A null profile read is reported by its own panel below; the header
            // still renders, falling back to the session's name.
            name={member?.member_name || session.user.name || "Mi perfil"}
            alias={member?.alias}
            photoUrl={member?.photoUrl}
            memberTypes={inWorship ? member?.memberType : undefined}
            next={inWorship ? nextSeat : null}
            kidsNext={inKids ? (kidsAssignments[0]?.day ?? null) : null}
            inWorship={inWorship}
          />
        </div>

        {/* Upcoming WORSHIP services — hidden outright for a member who is not in
            that ministry, and absent entirely when there are none: the header says
            so, so an empty column here would say it twice. The next service is the
            full hero; every other one is a folded `DayCardDisclosure` card (R1),
            each still followed by its own proposal CTA.

            The hero renders as `<DayCard {...} hero />` directly, WITHOUT `isNext`
            — the header above already carries the one countdown pill for this
            service (`next`/`nextSeat`), and `isNext` is what makes `DayCard` draw
            its OWN countdown pill. Passing both would put two countdowns for the
            same date on one page; the header owns it, the hero card just shows the
            "Ensayar" action. */}
        {inWorship && heroAssignment && (
          <div className="space-y-14" {...revealProps(1)}>
            {/* «Próximo»: the page's sections carry the small-caps titles of the
                «millones» pass (2026-10-24); under this one the next service is the
                framed service card (ADR-0088), the same one Inicio opens on. */}
            <section key={heroAssignment.doc._id} aria-labelledby="me-proximo">
              <h2 id="me-proximo" className={`${SHEET_TITLE} mb-5`}>Próximo</h2>
              <DayCard {...cardProps(heroAssignment)} hero />
              {renderProposalCta(heroAssignment.doc)}
            </section>
            {restAssignments.length > 0 && (
              // «Después»: the other services as folded cards (`DayCardDisclosure`,
              // home's own stack, ADR-0088), each still followed by its proposal CTA.
              <section aria-labelledby="me-despues">
                <h2 id="me-despues" className={SHEET_TITLE}>Después</h2>
                <div className="mt-4 space-y-4">
                  {restAssignments.map((assignment) => (
                    <div key={assignment.doc._id}>
                      <DayCardDisclosure {...cardProps(assignment)} />
                      {renderProposalCta(assignment.doc)}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Oasis Kids — only for members of that ministry */}
        {inKids && (
          <section aria-labelledby="mis-roles-kids" {...revealProps(2)}>
            {/* A section of the same run sheet (the «millones» pass): small-caps
                title, hairline rows — the day at 17 px, the seats under it. */}
            <h2 id="mis-roles-kids" className={SHEET_TITLE}>Oasis Kids</h2>
            {kidsAssignments.length === 0 ? (
              <p className="mt-3 font-body text-[17px] text-ink-dim">
                No tienes domingos asignados en Oasis Kids por ahora.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-ink/[0.10] border-y border-ink/[0.10]">
                {kidsAssignments.map(({ day, seats }) => (
                  <li key={day} className="py-4">
                    <span className="block font-body text-[17px] font-semibold capitalize text-ink">
                      {kidsDayLabel(day)}
                    </span>
                    <span className="block font-body text-sm text-ink-muted">
                      {seats.map((seat) => KIDS_SEAT_LABELS[seat]).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Button href="/kids" variant="secondary" size="sm" className="mt-4">
              Ver Oasis Kids
              <ArrowRightIcon size={12} />
            </Button>
          </section>
        )}

        {/* «Tu cuenta» — where a member goes about themselves (design pass C,
            2026-10-22): Disponibilidad with its count as the answer to "did I
            already tell them?", the one-shot `.ics` download (worship only — it
            exports the assignments this page read), Calendario (the subscription,
            which lives under Ajustes because it is ministry-neutral), Ajustes.
            Before this the page ended on one bordered «Disponibilidad» link and
            the rest was only in the avatar menu. Rendered by a Server Component,
            which is legal: `AccountList` is neutral and `DownloadCalendarRow` is
            rendered as JSX, never called (ADR-0028).

            A null member read is not an empty state: every signed-in member has
            a document, so null means the read did not find theirs — it is said
            out loud, and only the row that needs the document is dropped. */}
        {/* `#tu-cuenta` is a link target (Ajustes › Calendario's «Descargar una sola
            vez»), so it clears the navbar like every anchored section does. */}
        <section id="tu-cuenta" aria-labelledby="tu-cuenta-title" className={`${UNDER_NAVBAR_SCROLL_MT} space-y-2`} {...revealProps(3)}>
          <h2 id="tu-cuenta-title" className={SHEET_TITLE}>
            Tu cuenta
          </h2>
          {!member && (
            /* No live-region role: this is server-rendered and present at first
               paint, so nothing is being INSERTED for a live region to announce,
               and screen readers treat already-present live content
               inconsistently. The heading carries the message. */
            <div className="rounded-xl border border-negative-strong/30 bg-negative-surface-deepest/35 px-5 py-6 text-center">
              <h3 className="font-display text-lg uppercase text-negative-fg">No pudimos cargar tu perfil</h3>
              <p className="font-body text-sm text-mono-500 mt-1">
                Tu disponibilidad no está disponible ahora mismo.
                Recarga la página; si sigue igual, avísale a un administrador.
              </p>
            </div>
          )}
          <AccountList labelledBy="tu-cuenta-title">
            {showYear && (
              <AccountLinkRow
                href="/me/resumen"
                icon={<MusicNoteIcon size={17} />}
                title={`Tu ${yearLabel}`}
                status="Tu año en Alabanza"
              />
            )}
            {member && (
              <AccountLinkRow
                href="/me/disponibilidad"
                icon={<CalendarOffIcon size={17} />}
                title="Disponibilidad"
                status={
                  upcomingUnavailable === 0
                    ? "Sin fechas marcadas"
                    : `${upcomingUnavailable} fecha${upcomingUnavailable === 1 ? "" : "s"} marcada${upcomingUnavailable === 1 ? "" : "s"}`
                }
              />
            )}
            {/* Both calendar rows are worship's: the download exports the
                assignments this page read, and the subscription panel answers a
                kids-only member «solo para el equipo de alabanza»
                (`calendarFeedState`) — a row promising it would lead nowhere. */}
            {inWorship && <DownloadCalendarRow services={calendarServices} />}
            {inWorship && (
              <AccountLinkRow
                href="/me/ajustes#calendario"
                icon={<CalendarIcon size={17} />}
                title="Calendario"
                status="Suscribirte a tus servicios"
              />
            )}
            <AccountLinkRow
              href="/me/ajustes"
              icon={<GearIcon size={17} />}
              title="Ajustes"
              status="Tema, tamaño de texto, perfil"
            />
          </AccountList>
        </section>
      </div>
    </div>
  );
}
