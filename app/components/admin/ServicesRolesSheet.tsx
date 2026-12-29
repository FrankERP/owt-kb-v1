"use client";

// «Roles del mes» on the web. Frank, 2026-12-26: «quiero ver los integrantes de voces de cada servicio y poder
// ver al menos un mes completo de forma sencilla»; and on 2026-12-27, with a picture of cards beside the first
// version (a table of voices, the band behind a switch): «algo así pero más pulido, me gusta más». So: one card
// per service, the day on its left, who sings as names by seat (the leaders in the voices' lilac, «Bloque con luz»), the band along
// the foot, and «Falta» in the warning colour where nobody is. One under another on a phone, as many across as fit on a wide screen.
// The apps draw the same cards (`MonthRolesViews.swift`, `MonthRolesScreen.kt`).
//
// It only reads. A card is a button because it leads to that service's card on the board behind.

import { CalendarOffIcon } from "@/app/components/ui/icons";
import CardLight from "@/app/components/CardLight";
import { CARD_STYLE } from "./serviceCardModel";
import type { OverviewColumn, OverviewPerson, ServicesOverviewModel } from "./servicesOverviewModel";

const VOICES = [
  { id: "lead", label: "Líderes", name: "font-semibold text-team-voces" },
  { id: "bgv", label: "BGVs", name: "text-ink" },
  { id: "coro", label: "Coro", name: "text-ink" },
] as const;

/** The band every service is read against, in the order it is said: whoever is missing shows. */
const BAND = [
  { id: "instrumento:Drums", label: "Batería" },
  { id: "instrumento:Bass", label: "Bajo" },
  { id: "instrumento:EG", label: "Eléctrica" },
  { id: "instrumento:AG", label: "Acústica" },
  { id: "instrumento:Keys", label: "Keys" },
] as const;

/** The light the day throws in the card's corner; `low`, because a month of cards is dense. */
const GLOW: Record<OverviewColumn["type"], string> = {
  sunday_role: "var(--day-sun-glow)",
  saturday_role: "var(--day-sat-glow)",
  special_role: "var(--day-special-glow)",
};

const LEAF: Record<OverviewColumn["type"], string> = {
  sunday_role: "bg-day-sun-fill text-on-day",
  saturday_role: "bg-day-sat-fill text-on-day",
  special_role: "bg-day-special-fill text-on-day",
};

/**
 * A fifth of a card is narrow (59 px on a phone): a word that would not fit its seat is written smaller instead of cut in
 * two. The seat is the query container, and a letter of this face is about 0.6 em wide.
 */
function fitted(text: string, rem: number, extra = 0) {
  const letters = Math.max(...text.split(/\s+/).map((word) => word.length)) + extra;
  return { fontSize: `clamp(9px, ${(100 / (letters * 0.6)).toFixed(1)}cqi, ${rem}rem)` };
}

function monthTitle(ym: string): string {
  const text = new Date(`${ym}-01T12:00:00`).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** «7 servicios · todos sin publicar»: said once here, so the cards carry the mark only in a mixed month. */
export function monthCount(services: number, drafts: number): string {
  const count = `${services} servicio${services === 1 ? "" : "s"}`;
  if (drafts === 0) return count;
  if (drafts < services) return `${count} · ${drafts} sin publicar`;
  return `${count} · ${services === 1 ? "sin publicar" : "todos sin publicar"}`;
}

export default function ServicesRolesSheet({
  model,
  today,
  onOpen,
}: {
  model: ServicesOverviewModel;
  /** A service already past is drawn quieter. */
  today: string;
  /** Leaves this view for the service's card. */
  onOpen: (serviceId: string) => void;
}) {
  const away = model.columns.some((c) => model.rows.some((r) => model.people(c.id, r.id)?.some((p) => p.away)));
  return (
    <div className="space-y-6">
      {model.months.map(({ month }) => {
        const columns = model.columns.filter((c) => c.date.startsWith(month));
        const drafts = columns.filter((c) => c.draft).length;
        return (
          <section key={month} aria-label={`Roles de ${monthTitle(month)}`}>
            <h3 data-roles-month={month} className="font-display text-2xl text-ink">{monthTitle(month)}</h3>
            <p className="font-body text-sm text-ink-muted">{monthCount(columns.length, drafts)}</p>
            <ul className="mt-3 grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(22rem,1fr))]">
              {columns.map((column) => (
                <li key={column.id} className={`min-w-0 ${column.date < today ? "opacity-60" : ""}`}>
                  <ServiceCard column={column} model={model} mixed={drafts > 0 && drafts < columns.length} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {away && (
        <p className="flex items-center gap-1.5 font-body text-sm text-ink-dim">
          <CalendarOffIcon size={14} className="shrink-0 text-availability-fg" /> Marcó que no puede ese día
        </p>
      )}
    </div>
  );
}

function ServiceCard({
  column,
  model,
  mixed,
  onOpen,
}: {
  column: OverviewColumn;
  model: ServicesOverviewModel;
  /** Some of the month is published and some is not, so each draft says so. */
  mixed: boolean;
  onOpen: (serviceId: string) => void;
}) {
  const date = new Date(`${column.date}T12:00:00`);
  const title = [column.serviceName, column.time].filter(Boolean).join(" · ");
  const known = new Set<string>(BAND.map((seat) => seat.id));
  // A «Sax», or the booth: only once somebody is in it, since no service is expected to have one.
  const others = model.rows
    .filter((row) => row.category !== "voz" && !known.has(row.id))
    .map((row) => ({ id: row.id, label: row.label, people: model.people(column.id, row.id) ?? [] }))
    .filter((seat) => seat.people.length > 0)
    // The band's own first, as the apps have it.
    .sort((a, b) => Number(a.id.startsWith("foh:")) - Number(b.id.startsWith("foh:")));
  const band = BAND.map((seat) => ({ ...seat, people: model.people(column.id, seat.id) ?? [] }));
  // Nobody at all is one thing missing, not five.
  const seats = band.some((seat) => seat.people.length > 0) ? [...band, ...others] : [{ id: "band", label: "Banda", people: [] }, ...others];
  return (
    <button
      type="button"
      data-roles-service={column.id}
      onClick={() => onOpen(column.id)}
      className="brand-surface relative flex h-full w-full flex-col overflow-hidden rounded-[var(--brand-radius-panel)] p-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <CardLight glow={GLOW[column.type]} low />
      <span className="relative flex w-full items-start gap-3">
        <span className="flex w-[3.25rem] shrink-0 flex-col items-center">
          <span className="w-full overflow-hidden rounded-xl border border-ink/[0.12] bg-surface-base/60 text-center">
            <span className={`block py-0.5 font-label text-[11px] font-semibold uppercase tracking-widest ${LEAF[column.type]}`}>
              {date.toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "")}
            </span>
            <span className="block py-1.5 font-display text-[1.75rem] leading-none text-ink">{date.getDate()}</span>
          </span>
          {column.draft && (
            <span data-roles-draft="" className={mixed ? "mt-1 font-body text-[11px] text-warning-strong" : "sr-only"}>
              Borrador
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1 space-y-1.5">
          {title && <span className={`block font-body text-sm font-semibold ${column.type === "special_role" ? "text-day-special" : "text-ink"} ${CARD_STYLE.longText}`}>{title}</span>}
          {VOICES.map((voice) => {
            const people = model.people(column.id, voice.id);
            if (people === null) return null;
            return (
              // The row WRAPS: at a large text size the names go under their label, whole, instead of
              // breaking a letter a line in what the label leaves.
              <span key={voice.id} className="flex flex-wrap items-start gap-x-2">
                <span className="w-14 shrink-0 font-body text-sm text-ink-dim">{voice.label}</span>
                <span className="flex min-w-[min(100%,7rem)] flex-1 flex-wrap gap-x-3 gap-y-0.5">
                  {people.length === 0 ? (
                    <span className="font-body text-sm font-semibold text-warning-fg">Falta</span>
                  ) : (
                    people.map((p, i) => <Voice key={`${p.name}-${i}`} person={p} tone={voice.name} />)
                  )}
                </span>
              </span>
            );
          })}
        </span>
      </span>
      <span className="relative mt-3 grid w-full grid-cols-5 gap-x-1.5 gap-y-2 border-t border-ink/[0.08] pt-2">
        {seats.map((seat) => (
          <span key={seat.id} data-roles-seat={seat.label} className={`min-w-0 font-body [container-type:inline-size] ${CARD_STYLE.longText}`}>
            <span className="block text-xs text-ink-dim" style={fitted(seat.label, 0.75)}>{seat.label}</span>
            {seat.people.length === 0 ? (
              <span className="block text-sm font-semibold text-warning-fg">Falta</span>
            ) : (
              seat.people.map((p, i) => (
                <span key={`${p.name}-${i}`} data-roles-mine={p.mine ? "" : undefined} className={`block text-sm font-semibold ${p.mine ? "text-positive-fg" : "text-ink"}`} style={fitted(p.name, 0.875, p.away ? 2 : 0)}>
                  {p.name}
                  <Marks person={p} sign="text-availability-fg" />
                </span>
              ))
            )}
          </span>
        ))}
      </span>
    </button>
  );
}

/** A singer, as a name: the leaders in the voices' lilac, the rest in ink, «tú» in the one green. */
function Voice({ person, tone }: { person: OverviewPerson; tone: string }) {
  return (
    <span data-roles-mine={person.mine ? "" : undefined} className={`font-body text-sm ${CARD_STYLE.longText} ${person.mine ? "font-semibold text-positive-fg" : tone}`}>
      {person.name}
      <Marks person={person} sign="text-availability-fg" />
    </span>
  );
}

/** What the colours say, for whoever does not see them; the sign shows for everybody. */
function Marks({ person, sign = "" }: { person: OverviewPerson; /** Its own colour, where no ring says it. */ sign?: string }) {
  return (
    <>
      {person.mine && <span className="sr-only"> (tú)</span>}
      {person.away && (
        <span data-roles-away="">
          <CalendarOffIcon size={12} className={`ml-1 inline-block align-[-1px] ${sign}`} />
          <span className="sr-only"> (marcó que no puede)</span>
        </span>
      )}
      <span className="sr-only">, </span>
    </>
  );
}
