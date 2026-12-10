// The native app's «Jóvenes» body (ADR-0091 J1; spec `docs/superpowers/specs/2026-12-10-native-jovenes-design.md`
// D2): what `GET /api/app/v1/jovenes` answers, built from the meetings `readMinistryEvents` returned in MEMBER
// mode and the Saturday setlists. Pure and neutral — types only from the reader — so the contract test runs it.
//
// It builds with the SAME functions the web's Inicio, Calendario and meeting page build with
// (`jovenesDayEntry`, `mySeats`, `partViews`/`writableParts`, `showsProgramEditor`, `homeSections`,
// `filterOptions`, `meetingsLede`, `audienceBadges`), so a pastor reads the same thing on both.
//
// What NEVER crosses (D2): the meeting's dotted id (the UUID token only), any member id, the creator, the
// lesson. A person crosses as what the web's card draws: name, photo URL, `mine`. `appJovenesBody.test.ts`
// scans a body built from views that carry all of those.

import type { JovenesDayStep } from "../components/CalendarView";
import { MINISTRIES } from "../ministries";
import { mySeats } from "./agenda";
import { jovenesDayEntry, type JovenesDaySongs } from "./calendarMinistry";
import { eventHeading, meetingsLede } from "./jovenesEventView";
import { audienceBadges, groupMonogram } from "./jovenesGroupStyle";
import { homeSections } from "./jovenesHomeModel";
import { filterOptions } from "./jovenesMeetingList";
import { joinNames, meetingToken, partGaps, partViews, writableParts } from "./jovenesPartView";
import { showsProgramEditor } from "./jovenesPlannerModel";
import type { MinistryEventView } from "./ministryEventReads";
import { MEETING_PARTS, MUSIC_WORDS, PART_ASK, PART_FORM_WORDS, PART_LIMITS, PART_MUSIC, type PartId, type PartMusic } from "./ministryParts";

export type AppJovenesPerson = { name: string | null; photo: string | null; mine: boolean };

export type AppJovenesStep = {
  key: string;
  label: string;
  name: string | null;
  photo: string | null;
  mine: boolean;
  note: string | null;
  /** A fixed part («alabanza», «oracion», …) or null for a free line. */
  part: string | null;
  people: AppJovenesPerson[];
  /** The music chip in words («Track», «Pide alabanza»), or null. */
  music: string | null;
  helpers: string | null;
  /** Alabanza only: the Saturday's published songs, or null (none published). Null on every other step. */
  songs: Array<{ title: string; key: string | null }> | null;
  /** A part of the reader's that still owes its description or music (`partPending`). */
  pending: boolean;
};

export type AppJovenesForm = {
  part: PartId;
  label: string;
  /** The reader is this part's responsable. */
  mine: boolean;
  /** Who answers for it, for an editor filling someone else's («Pau y Mkz»), or null. */
  who: string | null;
  note: string | null;
  music: PartMusic | null;
  helpers: string | null;
  /** It still lacks its description or its music (`partGaps`, the reminder emails' rule). */
  owes: boolean;
};

export type AppJovenesMeeting = {
  token: string;
  /** The revision a form sends back as `_rev`; null when the meeting has no form for this reader (A4). */
  rev: string | null;
  date: string;
  time: string | null;
  arrival: string | null;
  place: string | null;
  heading: string;
  published: boolean;
  audience: Array<{ key: string; label: string; monogram: string | null }>;
  seats: Array<{ key: string; label: string; name: string | null; photo: string | null; mine: boolean }>;
  program: AppJovenesStep[];
  notes: string | null;
  mine: string[];
  /** «Editar el programa» (a web link until J2): the card's rule, only a meeting still to come. */
  editsProgram: boolean;
  /**
   * The native program editor from the meeting screen (J2a D3): the web meeting page's rule, `showsProgramEditor`,
   * with NO date cut (the page has none); `editsProgram` above keeps the card's cut.
   */
  programEditable: boolean;
  forms: AppJovenesForm[];
};

export type AppJovenesPartWords = {
  id: PartId;
  label: string;
  ask: string;
  noteLabel: string;
  notePlaceholder: string;
  noteLimit: number;
  helpers: boolean;
  helpersLabel: string;
  helpersPlaceholder: string;
  helpersLimit: number;
  musicLabel: string;
  /** `chip`: the words the program step shows for that choice (`musicChip`), so the phone can show a saved choice
   *  before its reload (A11) without wording it itself. */
  music: Array<{ value: PartMusic; short: string; option: string; chip: string }> | null;
};

export type AppJovenesBody = {
  today: string;
  plans: boolean;
  lede: { count: string; mine: string | null };
  groups: Array<{ id: string; name: string; monogram: string }>;
  parts: AppJovenesPartWords[];
  filters: Array<{ value: string; label: string; count: number }>;
  home: {
    next: string | null;
    upcoming: string[];
    later: number;
    turns: string[];
    turnsTotal: number;
    previous: string | null;
  };
  meetings: AppJovenesMeeting[];
};

/** The form's words, one entry per fixed part (D6). */
export function appJovenesPartWords(): AppJovenesPartWords[] {
  return MEETING_PARTS.map((spec) => {
    const musical = spec.id === "oracion" || spec.id === "platica" ? spec.id : null;
    return {
      id: spec.id,
      label: spec.label,
      ask: PART_ASK[spec.id],
      noteLabel: PART_FORM_WORDS.noteLabel[spec.id],
      notePlaceholder: PART_FORM_WORDS.notePlaceholder[spec.id],
      noteLimit: PART_LIMITS.note,
      helpers: spec.helpers,
      helpersLabel: PART_FORM_WORDS.helpersLabel,
      helpersPlaceholder: PART_FORM_WORDS.helpersPlaceholder,
      helpersLimit: PART_LIMITS.helpers,
      musicLabel: PART_FORM_WORDS.musicLabel,
      music:
        spec.music && musical
          ? PART_MUSIC.map((value) => ({
              value,
              short: PART_FORM_WORDS.musicShort[musical][value],
              option: MUSIC_WORDS[musical][value].option,
              chip: MUSIC_WORDS[musical][value].chip,
            }))
          : null,
    };
  });
}

function stepOf(s: JovenesDayStep): AppJovenesStep {
  return {
    key: s.key,
    label: s.label,
    name: s.name,
    photo: s.photo,
    mine: s.mine,
    note: s.note,
    part: s.part ?? null,
    people: (s.people ?? []).map((p) => ({ name: p.name, photo: p.photo, mine: p.mine })),
    music: s.music ?? null,
    helpers: s.helpers ?? null,
    songs: s.part === "alabanza" && s.songs ? s.songs.map((x) => ({ title: x.title, key: x.key })) : null,
    pending: s.pending === true,
  };
}

/**
 * The body. `events` came from `readMinistryEvents` in member mode for this reader, ordered by date; `sets`
 * from `readSaturdaySets`. `isManager` and `plans` are the session's access (cosmetic: the writer decides).
 */
export function buildJovenesBody(
  events: readonly MinistryEventView[],
  sets: ReadonlyMap<string, JovenesDaySongs>,
  opts: { today: string; isManager: boolean; plans: boolean },
): AppJovenesBody {
  const { today, isManager } = opts;
  const meetings: AppJovenesMeeting[] = events.map((e) => {
    // Every Saturday meeting's songs were read: a date missing from `sets` is «por definir» (null).
    const songs = e.kind === "saturday" ? (sets.get(e.date) ?? null) : undefined;
    const entry = jovenesDayEntry(e, songs);
    const editor = showsProgramEditor(e, isManager);
    const forms = writableParts(partViews(e), { editsProgram: editor, published: e.published }).map((p) => ({
      part: p.id,
      label: p.label,
      mine: p.mine,
      who: joinNames(p.people.map((x) => x.name).filter((n): n is string => !!n)) || null,
      note: p.note,
      music: p.music,
      helpers: p.helpers,
      owes: partGaps(p).length > 0,
    }));
    return {
      token: meetingToken(e._id),
      rev: forms.length > 0 ? e.rev : null,
      date: e.date,
      time: e.time,
      arrival: e.arrival,
      place: e.place,
      heading: eventHeading(e),
      published: e.published,
      audience: audienceBadges(e.audience).map((b) => ({ key: b.key, label: b.label, monogram: b.monogram })),
      seats: entry.seats.map((s) => ({ key: s.key, label: s.label, name: s.name, photo: s.photo, mine: s.mine })),
      program: entry.program.map(stepOf),
      notes: entry.notes,
      mine: mySeats({ jovenes: entry }, ""),
      editsProgram: e.date >= today && editor,
      programEditable: editor,
      forms,
    };
  });

  const placed = (m: AppJovenesMeeting) => ({ date: m.date, mine: m.mine.length > 0 });
  const sections = homeSections(meetings, today, placed);
  const coming = meetings.filter((m) => m.date >= today);
  // The Calendario's filters, over the meetings still to come (`meetings[i]` is `events[i]`).
  const listed = events
    .map((e, i) => ({ id: meetings[i].token, date: e.date, audience: e.audience, mine: meetings[i].mine.length > 0 }))
    .filter((m) => m.date >= today);

  return {
    today,
    plans: opts.plans,
    lede: meetingsLede(coming.map(placed)),
    groups: MINISTRIES.jovenes.groups.map((g) => ({ id: g.id, name: g.name, monogram: groupMonogram(g.name) })),
    parts: appJovenesPartWords(),
    filters: filterOptions(listed).map((o) => ({ value: o.value, label: o.label, count: o.count })),
    home: {
      next: sections.next?.token ?? null,
      upcoming: sections.upcoming.map((m) => m.token),
      later: sections.later,
      turns: sections.turns.map((m) => m.token),
      turnsTotal: sections.turnsTotal,
      previous: sections.previous?.token ?? null,
    },
    meetings,
  };
}
