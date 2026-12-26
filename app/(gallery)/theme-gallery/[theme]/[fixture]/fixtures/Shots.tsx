"use client";
// Capturas solo de esta rama: nunca se junta.
import { SessionProvider } from "next-auth/react";
import { useEffect } from "react";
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
    { day: "Sábado", date: "2027-01-09", serviceId: "sat9", time: "19:00", leads: ["Ana"], bgvs: [{ member_name: "Sofía" }] },
    { day: "Jóvenes", date: "2027-01-09", time: "19:30", jovenes: { id: "j1", audience: "RG Medianos", arrival: "19:00", place: "Salón B", seats: [], program: [], notes: null } },
  ],
  "2027-01-10": [{ day: "Domingo", date: "2027-01-10", serviceId: "sun10", time: "11:00", setlist, pastorMessage: "Esta semana empezamos la serie de Adviento. Gracias por servir con alegría.", ...TEAM }],
  "2027-01-15": [{ day: "Noche de adoración", date: "2027-01-15", serviceId: "sp15", roleId: "sp15", time: "20:00", leads: ["Marcos"] }],
  "2027-01-17": [{ day: "Domingo", date: "2027-01-17", serviceId: "sun17", time: "11:00", leads: ["Elena"], instruments: [{ label: "Bajo", person: "Ana" }] }],
  "2027-01-24": [{ day: "Domingo", date: "2027-01-24", serviceId: "sun24", time: "11:00", leads: ["Daniela"] }],
};

function Remember() {
  const { rememberRun } = useStage();
  useEffect(() => rememberRun(RUN), [rememberRun]);
  return null;
}

function Song() {
  const place = keyPlace("s1", "G");
  const song = { id: "s1", slug: "gracia", title: songs[0].title, key: "G", at: 0 };
  return (
    <TransposeProvider nativeKey="A" initialSemitones={-2} place={place}>
      <div id="song-hero" className="pb-5">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4">
          <div className="size-[76px] rounded-xl bg-accent/20" />
          <div>
            <h1 className="font-display text-[1.75rem] font-semibold leading-[1.02] text-ink">Gracia sin fin</h1>
            <p className="mt-1.5 font-body text-[15px] text-ink-muted">Endless Grace · Equipo Oasis</p>
          </div>
          <div className="col-span-2">
            <SongHeroPills keyLabel="A" originalKey="A" bpm={72} timeSig="4/4" transposable mixTones={["A"]} trailing={<SongHeroPlay audio={{ songId: "s1", songTitle: "Gracia sin fin", songSlug: "gracia", mixes: MIXES, preselect: ["BASS"], track: null }} />} />
          </div>
        </div>
      </div>
      <section id="letra">
        <SongReadingHeader title={<h2 className="font-label text-sm text-ink-muted">Letra</h2>} chords>
          <LyricsAutoscroll targetId="letra" bpm={72} lines={14} />
        </SongReadingHeader>
        <ChordChart charts={[{ key: "A", content: CHART }]} defaultKey="G" songKey="A" place={place} toolbarEnd={<StageButton song={song} />} />
        <div className="mt-6"><NextInSet song={song} /></div>
      </section>
      <section className="mt-10"><RehearsalPlayer mixes={MIXES} songId="s1" songTitle="Gracia sin fin" songSlug="gracia" preselect={["BASS"]} /></section>
    </TransposeProvider>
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
        {view === "v-inicio" && <DayCard day="Domingo" date="2027-01-10" time="11:00" serviceId="sun10" isNext hero layout="wide" setlist={setlist} pastorMessage="Esta semana empezamos la serie de Adviento. Gracias por servir con alegría." viewerName="Ana" {...TEAM} />}
        {view === "v-calendario" && <CalendarView activeDays={DAYS} todayStr="2027-01-07" viewerName="Ana" ministryView="all" ministryExtras={["jovenes"]} />}
        {view === "v-propuesta" && <ProposalEditor roleDoc={roleDoc} proposal={proposal("draft")} currentUserId="m1" />}
        {view === "v-cambios" && <ProposalEditor roleDoc={roleDoc} proposal={proposal("changes_requested")} currentUserId="m1" />}
        <StageMode />
      </ToastProvider></CueDialogProvider></StageProvider></PlayerProvider>
    </SessionProvider>
  );
}
