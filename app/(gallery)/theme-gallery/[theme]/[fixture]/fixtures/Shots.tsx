"use client";
// Capturas solo de esta rama: nunca se junta.
import { SessionProvider } from "next-auth/react";
import { useEffect, useState } from "react";
import SectionNav from "@/app/components/SectionNav";
import { InstrumentRuleForm } from "@/app/components/admin/InstrumentRuleForm";
import type { InstrumentRule } from "@/app/components/admin/plannerModel";
import ServicesOverview from "@/app/components/admin/ServicesOverview";
import ProgramOrder from "@/app/components/jovenes/ProgramOrder";
import ChordChart from "@/app/components/ChordChart";
import CalendarView, { type ActiveDay } from "@/app/components/CalendarView";
import { DayCard } from "@/app/components/DayCard";
import ProposalEditor from "@/app/(client)/me/propose/[roleId]/ProposalEditor";
import NextInSet from "@/app/components/song/NextInSet";
import SongHeroPills from "@/app/components/song/SongHeroPills";
import SongHeroPlay from "@/app/components/song/SongHeroPlay";
import SongReadingHeader from "@/app/components/song/SongReadingHeader";
import StageButton from "@/app/components/song/StageButton";
import StageMode from "@/app/components/song/StageMode";
import LyricsAutoscroll from "@/app/components/song/LyricsAutoscroll";
import RehearsalPlayer from "@/app/components/song/RehearsalPlayer";
import { TransposeProvider } from "@/app/components/song/TransposeProvider";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import { PlayerProvider } from "@/app/context/PlayerContext";
import { StageProvider, useStage } from "@/app/context/StageContext";
import { keyPlace } from "@/app/utils/songKeys";

const CHART = `# Verso 1
[A]Tu gracia me en[E/G#]contró
cuando [F#m]nadie más me [D]vio
[A]Tu luz en la [E]noche
[F#m]me volvió a le[D]vantar

# Coro
[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
que me le[A]vanta y me hace vi[E]vir
[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
hoy [Bm]vengo a can[E]tar para [A]ti

# Puente
[Bm]Nada me sepa[D]ra
[F#m]nada me hace [E]falta
[Bm]todo lo que [D]soy
[E]te lo doy a [E/G#]ti`;
const PEAKS = Array.from({ length: 600 }, (_, i) => (i > 20 ? 40 + Math.round(200 * Math.abs(Math.sin(i / 9))) : 8));
const MIXES = [
  { _key: "g-full", kind: "full" as const, tone: "A", sourceHash: "gallery" },
  { _key: "g-b", kind: "up" as const, track: "BASS", family: "bass", tone: "A", bpm: 72, peaks: PEAKS, active: [], sourceHash: "gallery" },
];
const songs = [
  { _id: "s1", title: "Gracia sin fin (Endless Grace)", author: "Equipo Oasis", slug: { current: "gracia" }, key: "A", play_key: "G", bpm: "72" },
  { _id: "s2", title: "Ven a reinar", author: "Coro Abierto", slug: { current: "ven" }, key: "D", play_key: "D", bpm: "128", medley_tag: "m1" },
  { _id: "s3", title: "Fuego nuevo", author: "Coro Abierto", slug: { current: "fuego" }, key: "E", play_key: "Db", bpm: "130", medley_tag: "m1" },
  { _id: "s4", title: "Mi refugio", author: "Casa de Luz", slug: { current: "refugio" }, key: "C", play_key: "Bb", bpm: "68" },
];
const RUN = { songs: songs.map((s) => ({ id: s._id, slug: s.slug.current, title: s.title, key: s.play_key })) };
const TEAM = {
  leads: ["Daniela", "Marcos"],
  instruments: [{ label: "Bajo", person: "Ana" }, { label: "EG", person: "Iván" }, { label: "Batería", person: "Pablo" }],
  fohTeam: [{ label: "Consola", person: "Lucía" }],
  bgvs: [{ member_name: "Sofía" }, { member_name: "Elena" }],
  chorus: [],
};
const setlist = { songs, week: "2027-01-10", team_notes: "Ensayo el sábado a las 17:00. Lleguen 15 minutos antes para la prueba de sonido." } as never;
const DAYS: Record<string, ActiveDay[]> = {
  "2027-01-09": [
    { day: "Sábado", date: "2027-01-09", serviceId: "sat9", leads: ["Ana"], bgvs: [{ member_name: "Sofía" }] },
    { day: "Jóvenes", date: "2027-01-09", time: "19:30", jovenes: { id: "j1", audience: "RG Medianos", arrival: "19:00", place: "Salón B", seats: [], program: [], notes: null } },
  ],
  "2027-01-10": [{ day: "Domingo", date: "2027-01-10", serviceId: "sun10", setlist, pastorMessage: "Esta semana empezamos la serie de Adviento. Gracias por servir con alegría.", ...TEAM }],
  "2027-01-15": [{ day: "Noche de adoración", date: "2027-01-15", serviceId: "sp15", roleId: "sp15", time: "20:00", leads: ["Marcos"] }],
  "2027-01-17": [{ day: "Domingo", date: "2027-01-17", serviceId: "sun17", leads: ["Elena"], instruments: [{ label: "Bajo", person: "Ana" }] }],
  "2027-01-24": [{ day: "Domingo", date: "2027-01-24", serviceId: "sun24", leads: ["Daniela"] }],
};

function Remember() {
  const { rememberRun } = useStage();
  useEffect(() => rememberRun(RUN), [rememberRun]);
  return null;
}

const LONG = CHART + `

# Verso 2
[A]Cuando el camino se [E/G#]pierde
tu voz me vuelve a lla[D]mar

# Coro
[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
hoy [Bm]vengo a can[E]tar para [A]ti

# Coro final con todas las voces
[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
hoy [Bm]vengo a can[E]tar para [A]ti`;
const LONG_CHARTS = [{ key: "A", content: LONG }];

function Song() {
  const place = keyPlace("s1", "G");
  const song = { id: "s1", slug: "gracia", title: songs[0].title, key: "G", at: 0 };
  return (
    <TransposeProvider nativeKey="A" initialSemitones={-2} place={place}>
      <div id="song-hero" className="pb-5">
        <h1 className="font-display text-[1.75rem] font-semibold leading-[1.02] text-ink">Gracia sin fin</h1>
        <p className="mt-1.5 mb-3 font-body text-[15px] text-ink-muted">Endless Grace · Equipo Oasis</p>
        <SongHeroPills keyLabel="A" originalKey="A" bpm={72} timeSig="4/4" transposable mixTones={["A"]} trailing={<SongHeroPlay audio={{ songId: "s1", songTitle: "Gracia sin fin", songSlug: "gracia", mixes: MIXES, preselect: ["BASS"], track: null }} />} />
      </div>
      <div className="contents [&>div]:-mx-5">
      <SectionNav
        sections={[{ id: "letra", label: "Letra" }, { id: "ensayo", label: "Ensayo" }, { id: "tutoriales", label: "Tutoriales" }, { id: "historial", label: "Historial" }] as never}
        practice={{ title: "Gracia sin fin", bpm: 72, audio: null } as never}
        words={{ charts: LONG_CHARTS, playKey: "G", songKey: "A", place }}
      />
      </div>
      <section id="letra" className="mt-6">
        <SongReadingHeader title={<h2 className="font-label text-sm text-ink-muted">Letra</h2>} named="max-lg:sr-only" chords folded={<LyricsAutoscroll targetId="letra" bpm={72} lines={22} />}>
          <StageButton song={song} />
        </SongReadingHeader>
        <ChordChart charts={LONG_CHARTS} defaultKey="G" songKey="A" place={place} />
        <div className="mt-6"><NextInSet song={song} /></div>
      </section>
      <section id="ensayo" className="mt-10"><RehearsalPlayer mixes={MIXES} songId="s1" songTitle="Gracia sin fin" songSlug="gracia" preselect={["BASS"]} /></section>
      <section id="tutoriales" className="mt-10 h-96">Tutoriales</section>
      <section id="historial" className="mt-10 h-96">Historial</section>
    </TransposeProvider>
  );
}

const person = (id: string, name: string, instruments: string[] = []) => ({ _id: id, member_name: name, alias: name, memberType: ["instrumento"], instruments });
const PLAYERS = [person("a", "Ana", ["EG", "AG"]), person("b", "Bruno", ["EG"]), person("c", "Carla", ["EG", "Bass"]), person("d", "Diego", ["Bass"]), person("e", "Maximiliano de la Vega", ["EG"])];
let ids = 0;
function Rules() {
  const [rules, setRules] = useState<InstrumentRule[]>([]);
  const add = (r: InstrumentRule) => setRules((old) => [...old, r]);
  return (
    <div className="max-w-xl space-y-6">
      <h2 className="font-display text-xl text-ink">Regla de instrumentos</h2>
      <InstrumentRuleForm key={rules.length} members={PLAYERS} siblings={rules} newId={() => `in-${ids++}`} onAdd={add} onCancel={() => {}} />
      <pre className="whitespace-pre-wrap text-xs text-ink-muted">{JSON.stringify(rules)}</pre>
    </div>
  );
}

const seat = (name: string) => ({ _id: name, member_name: name, alias: name });
const NAMES = ["Ana", "Bruno", "Carla", "Diego", "Elena", "Fabián", "Gina", "Hugo", "Iván", "Julia"];
const at = (i: number) => seat(NAMES[i % NAMES.length]);
const monthRole = (date: string, type: string, i: number, extra: object = {}) => ({
  _id: `r-${date}`, _rev: "1", _type: type, date, published: i < 5,
  leads: [at(i), at(i + 1)], bgvs: [at(i + 2), at(i + 3), at(i + 4)], chorus: type === "sunday_role" ? [at(i + 5), at(i + 6), at(i + 7), at(i + 8)] : [],
  instruments: ["Bass", "Keys", "Drums", "EG"].map((instrument, k) => ({ _key: `k${k}`, instrument, person: k === 1 && i === 2 ? null : at(i + k) })),
  foh: [{ _key: "f1", role: "Console", person: at(i + 9) }], songs: [], ...extra,
});
const MONTH = [
  monthRole("2027-01-02", "saturday_role", 0), monthRole("2027-01-03", "sunday_role", 1), monthRole("2027-01-09", "saturday_role", 2), monthRole("2027-01-10", "sunday_role", 3),
  monthRole("2027-01-15", "special_role", 4, { service_name: "Noche de adoración", format: "worship_night" }),
  monthRole("2027-01-16", "saturday_role", 5), monthRole("2027-01-17", "sunday_role", 6, { leads: [] }), monthRole("2027-01-23", "saturday_role", 7), monthRole("2027-01-24", "sunday_role", 8), monthRole("2027-01-30", "saturday_role", 9), monthRole("2027-01-31", "sunday_role", 10),
] as never[];

function Program() {
  const [steps, setSteps] = useState(["Bienvenida", "Dinámica", "Alabanza", "Plática", "Grupos chicos con los líderes de cada mesa", "", "Avisos"].map((label, i) => ({ ref: `s${i}`, label })));
  return (
    <div className="max-w-xl">
      <h2 className="font-display text-xl text-ink">Orden del programa</h2>
      <ProgramOrder steps={steps} onMove={(from, to) => setSteps((old) => { const next = [...old]; const [x] = next.splice(from, 1); next.splice(to, 0, x); return next; })} />
    </div>
  );
}

const proposal = (status: "draft" | "changes_requested") => ({
  _id: "p1", _rev: "r1", status,
  reviewed_at: "2026-12-26T10:00:00Z",
  team_notes: "", contributors: [{ id: "m1", name: "Ana" }],
  messages: status === "draft" ? [] : [{ _key: "a", kind: "admin_change_request", body: "Cambien Mi refugio por una más rápida para cerrar.", at: "2026-12-26T10:00:00Z", author: { _id: "m2", name: "Daniela" } }],
  songs: songs.map((s) => ({ song_id: s._id, title: s.title, author: s.author, key: s.key, play_key: s.play_key, medley_tag: s.medley_tag })),
}) as never;
const roleDoc = { _id: "role-1", _type: "sunday_role", week: "2027-01-10", service_type: "sunday" as const, service_date: "2027-01-10" };

export function Shots({ view }: { view: string }) {
  return (
    <SessionProvider session={{ user: { name: "Ana", alias: "Ana", role: "member", sanityId: "m1" }, expires: "2099-01-01" } as never} refetchOnWindowFocus={false}>
      <PlayerProvider><StageProvider><CueDialogProvider><ToastProvider>
        <Remember />
        {view === "v-cancion" && <Song />}
        {view === "v-reglas" && <Rules />}
        {view === "v-roles" && <ServicesOverview roles={MONTH} title="Enero 2027" onClose={() => {}} onOpenService={() => {}} />}
        {view === "v-programa" && <Program />}
        {view === "v-inicio" && <DayCard day="Domingo" date="2027-01-10" serviceId="sun10" isNext hero layout="wide" setlist={setlist} pastorMessage="Esta semana empezamos la serie de Adviento. Gracias por servir con alegría." viewerName="Ana" {...TEAM} />}
        {view === "v-calendario" && <CalendarView activeDays={DAYS} todayStr="2027-01-07" viewerName="Ana" ministryView="all" ministryExtras={["jovenes"]} />}
        {view === "v-propuesta" && <ProposalEditor roleDoc={roleDoc} proposal={proposal("draft")} currentUserId="m1" />}
        {view === "v-cambios" && <ProposalEditor roleDoc={roleDoc} proposal={proposal("changes_requested")} currentUserId="m1" />}
        <StageMode />
      </ToastProvider></CueDialogProvider></StageProvider></PlayerProvider>
    </SessionProvider>
  );
}
