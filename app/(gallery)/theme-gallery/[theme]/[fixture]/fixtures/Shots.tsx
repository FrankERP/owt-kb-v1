"use client";
// Capturas solo de esta rama: nunca se junta.
import { SessionProvider } from "next-auth/react";
import ProposalEditor from "@/app/(client)/me/propose/[roleId]/ProposalEditor";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import { PlayerProvider } from "@/app/context/PlayerContext";
import { StageProvider } from "@/app/context/StageContext";

const songs = [
  { _id: "s1", title: "Gracia sin fin (Endless Grace)", author: "Equipo Oasis", key: "A", play_key: "Bb" },
  { _id: "s2", title: "Ven a reinar", author: "Coro Abierto", key: "D", play_key: "D" },
  { _id: "s3", title: "Fuego nuevo", author: "Coro Abierto", key: "E", play_key: "E" },
  { _id: "s4", title: "Mi refugio y mi fortaleza en la tormenta", author: "Casa de Luz", key: "C", play_key: "Bb" },
];
const proposal = {
  _id: "p1", _rev: "r1", status: "draft",
  reviewed_at: null, team_notes: "", contributors: [{ id: "m1", name: "Ana" }], messages: [],
  songs: songs.map((s) => ({ song_id: s._id, title: s.title, author: s.author, key: s.key, play_key: s.play_key, previous_keys: ["G", "A"] })),
} as never;
const roleDoc = { _id: "role-1", _type: "sunday_role", week: "2027-01-10", service_type: "sunday" as const, service_date: "2027-01-10" };

export function Shots({ view }: { view: string }) {
  return (
    <SessionProvider session={{ user: { name: "Ana", alias: "Ana", role: "member", sanityId: "m1" }, expires: "2099-01-01" } as never} refetchOnWindowFocus={false}>
      <PlayerProvider><StageProvider><CueDialogProvider><ToastProvider>
        {view === "v-tonos" && <ProposalEditor roleDoc={roleDoc} proposal={proposal} currentUserId="m1" />}
      </ToastProvider></CueDialogProvider></StageProvider></PlayerProvider>
    </SessionProvider>
  );
}
