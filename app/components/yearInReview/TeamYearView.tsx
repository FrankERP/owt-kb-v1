"use client";

// «El equipo en el año»: the team's year-end summary for admins (the «Main» mock; Frank left it as
// drawn on 2026-12-14). Everything is computed on the server (`/admin/resumen`); this only opens
// and closes: the whole song list, each seat's people, and, for the super-admin only, one person's own
// year as they will see it (the preview Frank asked for: «quiero verlo yo antes que los demás»).

import { useState } from "react";
import Button from "@/app/components/ui/Button";
import Select from "@/app/components/ui/Select";
import SongCover from "@/app/components/service/SongCover";
import Face from "@/app/components/service/Face";
import MemberYearCards from "./MemberYearCards";
import { songCoverUrl } from "@/app/utils/songCover";
import { SHEET_TITLE } from "@/app/utils/homeHero";
import { breakdownWords, monthName, YEAR_SEAT_LABEL, type MemberYear, type TeamYear, type YearSeat } from "@/app/utils/yearInReview";
import { waitWords, type TeamAppFacts } from "@/app/utils/yearInReviewApp";

const SEAT_BAR: Record<YearSeat, string> = {
  lead: "bg-chart-lead",
  voices: "bg-chart-bgv",
  instruments: "bg-chart-instr",
  foh: "bg-chart-foh",
};

const SECTION = "border-t border-ink/[0.10] pt-8";
const STAT = "font-display text-[44px] font-semibold leading-none tabular-nums text-accent sm:text-[56px]";
const TOP_SONGS = 5;

function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return `${d.getDate()} de ${monthName(d.getMonth() + 1)}`;
}

export default function TeamYearView({
  team,
  members,
  app,
}: {
  team: TeamYear;
  /** Every member's own year for the preview; empty (and the section left out) unless the viewer may see them. */
  members: MemberYear[];
  /** Null: «Actividad»'s read failed, and the card says so rather than showing zeros. */
  app: TeamAppFacts | null;
}) {
  const [allSongs, setAllSongs] = useState(false);
  const [openSeat, setOpenSeat] = useState<YearSeat | null>(null);
  const [personIndex, setPersonIndex] = useState("");
  const songs = allSongs ? team.songs : team.songs.slice(0, TOP_SONGS);
  const maxSeat = Math.max(1, ...team.seats.map((s) => s.people.length));
  const maxMonth = Math.max(1, ...team.servicesByMonth);
  const breakdown = breakdownWords(team.breakdown);
  const person = personIndex === "" ? null : members[Number(personIndex)] ?? null;

  return (
    <div className="space-y-10">
      <div className="grid grid-cols-3 gap-4">
        <div>
          <p className={STAT}>{team.services}</p>
          <p className="mt-2 font-body text-sm text-ink-muted">servicios</p>
        </div>
        <div>
          <p className={STAT}>{team.distinctSongs}</p>
          <p className="mt-2 font-body text-sm text-ink-muted">canciones distintas</p>
        </div>
        <div>
          <p className={STAT}>{team.peopleServed}</p>
          <p className="mt-2 font-body text-sm text-ink-muted">personas sirvieron</p>
        </div>
      </div>
      <div className="-mt-4 space-y-1 font-body text-[15px] text-ink-muted">
        {breakdown && <p>{breakdown}.</p>}
        {team.firstServiceDate && (
          <p>
            Los servicios y las personas cuentan desde el {longDate(team.firstServiceDate)}, el primer servicio armado en la app. Las
            canciones cuentan todo el año.
          </p>
        )}
      </div>

      <section className={SECTION}>
        <h2 className={`${SHEET_TITLE} mb-4`}>Las más cantadas</h2>
        {team.songs.length === 0 ? (
          <p className="font-body text-[15px] text-ink-muted">Aún no hay setlists en {team.year}.</p>
        ) : (
          <>
            <ol>
              {songs.map((s, i) => (
                <li key={s.id} className="flex items-center gap-3 border-b border-ink/[0.10] py-2.5">
                  <SongCover src={songCoverUrl(s.cover)} size="sm" n={i + 1} />
                  <span className="min-w-0 flex-1 truncate font-body text-[15px] text-ink">{s.title}</span>
                  <span className="shrink-0 font-body text-sm tabular-nums text-ink-muted">
                    {s.count} {s.count === 1 ? "vez" : "veces"}
                  </span>
                </li>
              ))}
            </ol>
            {team.songs.length > TOP_SONGS && (
              <Button variant="ghost" size="sm" className="mt-2 -ml-3 text-accent" onClick={() => setAllSongs((v) => !v)}>
                {allSongs ? "Ver menos" : `Ver las ${team.songs.length}`}
              </Button>
            )}
          </>
        )}
      </section>

      <section className={SECTION}>
        <h2 className={`${SHEET_TITLE} mb-4`}>Quién sirvió y dónde</h2>
        <ul className="space-y-1">
          {team.seats.map(({ seat, people }) => (
            <li key={seat}>
              <button
                type="button"
                aria-expanded={openSeat === seat}
                onClick={() => setOpenSeat((v) => (v === seat ? null : seat))}
                className="flex w-full items-center gap-3 rounded-lg py-2 text-left"
              >
                <span className="w-28 shrink-0 font-body text-[15px] text-ink">{YEAR_SEAT_LABEL[seat]}</span>
                <span className="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/[0.06]">
                  <span className={`absolute inset-y-0 left-0 rounded-full ${SEAT_BAR[seat]}`} style={{ width: `${(people.length / maxSeat) * 100}%` }} />
                </span>
                <span className="w-8 shrink-0 text-right font-body text-[15px] tabular-nums text-ink">{people.length}</span>
              </button>
              {openSeat === seat && (
                <ul className="mb-3 ml-1 border-l border-ink/[0.10] pl-4">
                  {people.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 py-1.5">
                      <Face name={p.name} photo={p.photoUrl} size="sm" />
                      <span className="min-w-0 flex-1 truncate font-body text-[15px] text-ink">{p.name}</span>
                      <span className="shrink-0 font-body text-sm tabular-nums text-ink-muted">
                        {p.count} {p.count === 1 ? "servicio" : "servicios"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 font-body text-sm text-ink-muted">Personas distintas por lugar. Toca uno para ver a cada quien con sus servicios.</p>
      </section>

      <section className={SECTION}>
        <h2 className={`${SHEET_TITLE} mb-4`}>Servicios por mes</h2>
        <div className="flex h-32 items-end gap-1.5" role="img" aria-label={team.servicesByMonth.map((n, i) => `${monthName(i + 1)}: ${n}`).join(", ")}>
          {team.servicesByMonth.map((n, i) => (
            <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              {n > 0 && <span className="font-label text-[10px] tabular-nums text-ink-muted">{n}</span>}
              <span className="w-full rounded-t-md bg-accent/70" style={{ height: `${(n / maxMonth) * 100}%`, minHeight: n > 0 ? 4 : 0 }} />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-1.5">
          {team.servicesByMonth.map((_, i) => (
            <span key={i} className="min-w-0 flex-1 text-center font-label text-[10px] uppercase text-ink-muted">
              {monthName(i + 1).slice(0, 3)}
            </span>
          ))}
        </div>
      </section>

      <section className={SECTION}>
        <h2 className={`${SHEET_TITLE} mb-4`}>La app</h2>
        {app ? (
          <ul className="space-y-2 font-body text-[17px] text-ink">
            <li>
              <span className="font-semibold tabular-nums">{app.activeThisMonth}</span> de {app.members} entraron este mes
            </li>
            {app.avisos && app.avisos.total > 0 && (
              <li>
                <span className="font-semibold tabular-nums">{Math.round((app.avisos.read / app.avisos.total) * 100)}%</span> de los avisos se leyeron
              </li>
            )}
            {app.medianReadMinutes !== null && (
              <li>
                <span className="font-semibold tabular-nums">{waitWords(app.medianReadMinutes)}</span> tardan en abrir un aviso, a la mitad
              </li>
            )}
          </ul>
        ) : (
          <p className="font-body text-[15px] text-ink-muted">No se pudo leer la actividad de la app. Recarga la página en un momento.</p>
        )}
        <p className="mt-3 font-body text-sm text-ink-muted">Desde diciembre, cuando la app empezó a guardar esto.</p>
      </section>

      {members.length > 0 && (
        <section className={SECTION}>
          <h2 className={`${SHEET_TITLE} mb-4`}>Ver a cada persona</h2>
          <p className="mb-4 font-body text-[15px] text-ink-muted">Así verá cada quien su año cuando se abra para todos.</p>
          <Select label="Persona" id="year-person" value={personIndex} onChange={(e) => setPersonIndex(e.target.value)}>
            <option value="">Elige a alguien</option>
            {members.map((m, i) => (
              <option key={m.person.id} value={String(i)}>
                {m.person.name}
              </option>
            ))}
          </Select>
          {person && (
            <div className="mt-6 max-w-xl">
              <MemberYearCards data={person} year={team.year} preview />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
