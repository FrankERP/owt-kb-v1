// One member's year, as a column of cards (the «Miembro» mock Frank answered on 2026-12-14): how
// many times they served, the songs that sounded most in their services, who they served with
// most, and their busiest month. «Dónde estuviste más» is out on purpose (his words: «no pongas la
// de dónde estuvo más»), and so is the app use card, which his list left out.
//
// NEUTRAL module (no hooks, no "use client"): `/me/resumen` (a Server Component) and the team
// page's preview (a client one) both render it. Its client children (`Face`, `SongCover`,
// `ShareYearButton`) are rendered as JSX, never called (ADR-0028).

import Face from "@/app/components/service/Face";
import SongCover from "@/app/components/service/SongCover";
import ShareYearButton from "./ShareYearButton";
import { songCoverUrl } from "@/app/utils/songCover";
import { breakdownWords, greetingName, monthName, shareText, type MemberYear } from "@/app/utils/yearInReview";

const CARD = "rounded-3xl border border-ink/[0.10] bg-surface-raised px-6 py-7 sm:px-8";
const KICKER = "font-label text-[11px] uppercase tracking-widest text-ink-muted";
const BIG = "font-display text-[64px] font-semibold leading-none tabular-nums text-accent sm:text-[80px]";

function times(n: number): string {
  return `${n} ${n === 1 ? "vez" : "veces"}`;
}

export default function MemberYearCards({
  data,
  year,
  preview = false,
}: {
  data: MemberYear;
  year: number;
  /** The team page's look at someone else's year: no share button, and «su» wording stays «tu». */
  preview?: boolean;
}) {
  const name = greetingName(data.person);

  if (data.services === 0) {
    return (
      <div className={CARD}>
        <p className={KICKER}>Tu {year} en Alabanza</p>
        <h2 className="mt-3 font-display text-3xl font-semibold text-ink">{name ? `${name}, ` : ""}aún no hay servicios tuyos en {year}</h2>
        <p className="mt-3 font-body text-[17px] text-ink-muted">Cuando sirvas en un servicio publicado, aquí verás tu resumen.</p>
      </div>
    );
  }

  const [top, ...rest] = data.topSongs;
  const breakdown = breakdownWords(data.breakdown);

  return (
    <div className="space-y-4">
      <section className={CARD}>
        <p className={KICKER}>Tu {year} en Alabanza</p>
        <h2 className="mt-3 font-display text-3xl font-semibold leading-tight text-ink">{name ? `${name}, este fue tu año` : "Este fue tu año"}</h2>
        <p className={`mt-6 ${BIG}`}>{data.services}</p>
        <p className="mt-2 font-body text-[17px] text-ink">{data.services === 1 ? "servicio en el que serviste" : "servicios en los que serviste"}</p>
        {breakdown && <p className="mt-1 font-body text-[15px] text-ink-muted">{breakdown}.</p>}
      </section>

      {top && (
        <section className={CARD}>
          <p className={KICKER}>Tus canciones del año</p>
          <div className="mt-4 flex items-center gap-4">
            <SongCover src={songCoverUrl(top.cover)} size="lg" />
            <div className="min-w-0">
              <p className="font-display text-2xl font-semibold leading-tight text-ink">{top.title}</p>
              <p className="mt-1 font-body text-[15px] text-ink-muted">{times(top.count)} en tus servicios</p>
            </div>
          </div>
          {rest.length > 0 && (
            <ol className="mt-5 border-t border-ink/[0.10]">
              {rest.map((s, i) => (
                <li key={s.id} className="flex items-center gap-3 border-b border-ink/[0.10] py-2.5">
                  <SongCover src={songCoverUrl(s.cover)} size="sm" n={i + 2} />
                  <span className="min-w-0 flex-1 truncate font-body text-[15px] text-ink">{s.title}</span>
                  <span className="shrink-0 font-body text-sm tabular-nums text-ink-muted">{times(s.count)}</span>
                </li>
              ))}
            </ol>
          )}
          <p className="mt-4 font-body text-[15px] text-ink-muted">
            En tus servicios sonaron {data.distinctSongs} {data.distinctSongs === 1 ? "canción" : "canciones distintas"}.
          </p>
        </section>
      )}

      {data.partners.length > 0 && (
        <section className={CARD}>
          <p className={KICKER}>Con quien más serviste</p>
          <ul className="mt-4 space-y-3">
            {data.partners.map((p) => (
              <li key={p.id} className="flex items-center gap-3">
                <Face name={p.name} photo={p.photoUrl} size="lg" />
                <span className="min-w-0 flex-1 truncate font-body text-[17px] text-ink">{p.name}</span>
                <span className="shrink-0 font-body text-[15px] tabular-nums text-ink-muted">{times(p.count)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.busiestMonth && (
        <section className={CARD}>
          <p className={KICKER}>Tu mes más intenso</p>
          <p className="mt-3 font-display text-4xl font-semibold capitalize text-ink">{monthName(data.busiestMonth.month)}</p>
          <p className="mt-2 font-body text-[17px] text-ink-muted">
            Serviste {data.busiestMonth.services} {data.busiestMonth.services === 1 ? "vez" : "veces"}
            {data.longestStreakWeeks >= 2 ? `, y tu racha más larga del año fue de ${data.longestStreakWeeks} semanas seguidas.` : "."}
          </p>
        </section>
      )}

      {!preview && <ShareYearButton text={shareText(data, year)} />}
    </div>
  );
}
