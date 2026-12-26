// app/components/jovenes/MeetingBody.tsx
// The inside of a Jóvenes meeting: its team as faces, its program as a numbered timeline, its
// notes as a note. ONE body for the two places a pastor reads a meeting, the Calendario's day
// sheet (`JovenesDayCard`) and the cards on `/jovenes`, so a seat can never be worded or coloured
// differently between them. «Tú» is the app's one green, decided by member id on the server.
//
// Until 2026-11-12 these were hairline rows, label left and name right. With eight meetings on
// one page that read as one long table of text (Frank), so each part now has its own SHAPE: a
// person is a circle with a name, a program line is a numbered step on a line, a note is a
// tinted block (ADR-0086).
//
// Since ADR-0089 a step may be one of the meeting's FIXED PARTS (Alabanza, Oración, the two
// dinámicas, Plática): it then shows its one or two people under its name, what its responsable
// wrote, who helps, the music it asks for, and — Alabanza — that Saturday's songs. A part that is
// yours links to the meeting's page, where you fill it.
//
// NEUTRAL — no hooks — so either side of the boundary can render it.
import Link from "next/link";
import { meetingPath } from "../../utils/jovenesPartView";
import { formatKey } from "../../utils/formatKey";
import { SHEET_TITLE } from "../../utils/homeHero";
import { NoteIcon } from "../ui/icons";
import type { JovenesDayEntry, JovenesDayPerson } from "../CalendarView";
import PersonAvatar from "./PersonAvatar";

const ROLE = "font-label text-[10px] uppercase tracking-[0.16em] text-ink-dim";

/** «Tú · Frank» in green, a name in ink, or «Sin asignar» for a seat nobody holds. */
function personName(p: Pick<JovenesDayPerson, "name" | "mine">): { text: string; className: string } {
  if (p.mine) return { text: `Tú · ${p.name ?? ""}`, className: "font-semibold text-positive-fg" };
  if (p.name) return { text: p.name, className: "font-semibold text-ink" };
  return { text: "Sin asignar", className: "italic text-ink-muted" };
}

function Seat({ person }: { person: JovenesDayPerson }) {
  const name = personName(person);
  return (
    <li className="flex min-w-0 items-center gap-2.5">
      <PersonAvatar name={person.name} photo={person.photo} mine={person.mine} />
      <div className="min-w-0">
        <p className={ROLE}>
          {person.label}
          {/* «+ foto» only on your own face, as the worship team block: it links to the upload in
              Ajustes, which only you can use. The profile is the person's, not a ministry's. */}
          {person.mine && !person.photo && (
            <>
              {" · "}
              <Link href="/me/ajustes" className="font-semibold text-accent underline-offset-2 hover:underline">
                {/* A no-break space: «+» alone at a line's end read as a stray mark. */}
                +{"\u00a0"}foto
              </Link>
            </>
          )}
        </p>
        <p className={`break-words font-body text-[16px] leading-tight ${name.className}`}>{name.text}</p>
      </div>
    </li>
  );
}

const CHIP = "rounded-full border border-ink/[0.16] px-2 py-0.5 font-label text-[10px] uppercase tracking-widest text-ink-muted";

/** A step's people as faces and names that wrap: a part's one or two, a free line's several. */
function PeopleList({ people }: { people: NonNullable<JovenesDayEntry["program"][number]["people"]> }) {
  return (
    <ul className="flex flex-wrap gap-x-3.5 gap-y-1.5">
      {people.map((p, i) => {
        const who = personName(p);
        return (
          <li key={i} className="flex min-w-0 items-center gap-1.5">
            <PersonAvatar name={p.name} photo={p.photo} mine={p.mine} size="sm" />
            <span className={`min-w-0 break-words font-body text-[15px] leading-snug ${who.className}`}>{who.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** What a fixed part shows under its name: its people, or the songs, then what its responsable filled. */
function PartDetail({ line, href }: { line: JovenesDayEntry["program"][number]; href: string | null }) {
  const people = line.people ?? [];
  const mine = people.some((p) => p.mine);
  return (
    <div className="min-w-0 space-y-1.5 pt-[3px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="break-words font-body text-[16px] font-semibold leading-snug text-ink">{line.label}</p>
        {line.music && <span className={CHIP}>{line.music}</span>}
      </div>
      {line.part === "alabanza" ? (
        line.songs && line.songs.length > 0 ? (
          <ol className="space-y-0.5">
            {line.songs.map((s, i) => (
              <li key={`${i}-${s.title}`} className="flex items-baseline gap-2 font-body text-[15px] leading-snug text-ink-muted">
                <span className="min-w-0 break-words">{s.title}</span>
                {/* Rose is the musical key, here as everywhere (ADR-0071). */}
                {s.key && <span className="shrink-0 font-label text-[11px] font-semibold text-key-fg">{formatKey(s.key)}</span>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="font-body text-[15px] italic leading-snug text-ink-muted">Setlist por definir</p>
        )
      ) : people.length > 0 ? (
        <PeopleList people={people} />
      ) : (
        <p className="font-body text-[15px] italic leading-snug text-ink-muted">Sin asignar</p>
      )}
      {line.note && <p className="whitespace-pre-line break-words font-body text-[14px] leading-snug text-ink-muted">{line.note}</p>}
      {line.helpers && (
        <p className="break-words font-body text-[14px] leading-snug text-ink-muted">
          <span className="text-ink-dim">Apoyan: </span>
          {line.helpers}
        </p>
      )}
      {mine && href && (
        <p>
          <Link href={href} className="font-body text-[14px] font-semibold text-accent underline-offset-2 hover:underline">
            {line.pending ? "Llenar mi parte" : "Editar mi parte"}
            {"\u00a0"}→
          </Link>
        </p>
      )}
    </div>
  );
}

function Step({
  line,
  index,
  last,
  partHref,
}: {
  line: JovenesDayEntry["program"][number];
  index: number;
  last: boolean;
  /** Where «Llenar mi parte» goes, or null on the meeting's own page. */
  partHref: string | null;
}) {
  const who = line.name || line.mine ? personName(line) : null;
  const mine = line.mine || (line.people ?? []).some((p) => p.mine);
  return (
    <li className={`relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 ${last ? "" : "pb-4"}`}>
      {/* The line that joins this step to the next one. */}
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-[0.8125rem] top-7 w-px bg-ink/[0.14]" />}
      <span
        aria-hidden="true"
        className={`flex h-7 w-7 items-center justify-center rounded-full border font-label text-[11px] tabular-nums ${
          mine ? "border-positive-fg bg-positive-fg/10 text-positive-fg" : "border-ink/[0.18] bg-surface-base/60 text-ink-muted"
        }`}
      >
        {index + 1}
      </span>
      {line.part ? (
        <PartDetail line={line} href={partHref} />
      ) : line.people && line.people.length > 1 ? (
        // A free line of several people (2026-12-10): all of them under its name, like a part's.
        <div className="min-w-0 space-y-1.5 pt-[3px]">
          <p className="break-words font-body text-[16px] font-semibold leading-snug text-ink">{line.label}</p>
          <PeopleList people={line.people} />
          {line.note && <p className="break-words font-body text-[14px] leading-snug text-ink-muted">{line.note}</p>}
        </div>
      ) : (
        // The name keeps its place on the right whatever the note's length: the note wraps under
        // the label, never pushing the person to a line of their own.
        <div className="flex min-w-0 items-start justify-between gap-x-4 pt-[3px]">
          <div className="min-w-0">
            <p className="break-words font-body text-[16px] font-semibold leading-snug text-ink">{line.label}</p>
            {line.note && <p className="break-words font-body text-[14px] leading-snug text-ink-muted">{line.note}</p>}
          </div>
          {who && (
            <div className="flex max-w-[55%] shrink-0 items-center gap-1.5">
              {line.name && <PersonAvatar name={line.name} photo={line.photo} mine={line.mine} size="sm" />}
              <p className={`min-w-0 truncate font-body text-[15px] leading-snug ${who.className}`}>{who.text}</p>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export default function JovenesMeetingBody({
  entry,
  teamTitle,
  level = 4,
  columns = false,
  partLinks = true,
}: {
  entry: JovenesDayEntry;
  /** A title over the seats, where no meeting name sits right above them (a card on `/jovenes`). */
  teamTitle?: string;
  /** The heading level of the section titles: one under whatever heads the meeting. */
  level?: 3 | 4;
  /** Team and program side by side from `md` (the wide card on `/jovenes`); never in a sheet. */
  columns?: boolean;
  /** «Llenar mi parte» under a part that is the reader's. Off on the meeting's own page, which holds the form. */
  partLinks?: boolean;
}) {
  const Title = level === 3 ? "h3" : "h4";
  const hasSeats = entry.seats.length > 0;
  const hasProgram = entry.program.length > 0;
  const split = columns && hasSeats && hasProgram;
  return (
    <div className="space-y-5">
      {(hasSeats || hasProgram) && (
        <div className={split ? "space-y-5 md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-x-8 md:space-y-0" : "space-y-5"}>
          {hasSeats && (
            <div>
              {teamTitle && <Title className={`${SHEET_TITLE} pb-3`}>{teamTitle}</Title>}
              <ul className={split ? "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-4 gap-y-3.5 md:grid-cols-1" : "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-4 gap-y-3.5"}>
                {entry.seats.map((s) => (
                  <Seat key={s.key} person={s} />
                ))}
              </ul>
            </div>
          )}
          {hasProgram && (
            <div>
              <Title className={`${SHEET_TITLE} pb-3`}>Programa</Title>
              <ol>
                {entry.program.map((l, i) => (
                  <Step key={l.key} line={l} index={i} last={i === entry.program.length - 1} partHref={partLinks && entry.partLinks !== false ? meetingPath(entry.id) : null} />
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
      {entry.notes && (
        <p className="flex gap-2.5 rounded-xl bg-ink/[0.05] px-3.5 py-3 font-body text-[15px] leading-snug text-ink-muted">
          <NoteIcon size={15} className="mt-[3px] shrink-0 text-ink-dim" />
          <span className="min-w-0 whitespace-pre-line break-words">{entry.notes}</span>
        </p>
      )}
    </div>
  );
}
