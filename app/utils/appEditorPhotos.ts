// The faces of the native app's team editors (A-W4 «Editar equipo», A-M3 «Editar mes»; Frank
// 2026-12-10: «al editar el equipo de un servicio, no aparecen las fotos de las personas al querer
// seleccionar a alguien»). The saved-month editor answers people as tokens and names, never photos,
// and the phone used to draw faces from the stored service's photos by name — so a candidate, and
// anyone a change brings in, showed only initials.
//
// This adds `photo` to each person the PHONE's check answer names: every board member and every
// candidate, looked up by token over the editor's own member read (`adminMembersQuery` already
// projects `photoUrl`, the same `coalesce(profilePhoto, googlePhotoUrl)` the services read sends).
// It is applied only by the app doors' calls (`app_check_team_edit`, `app_check_month_edit`); the chat
// card's answer is unchanged. A photo is display only: no member id crosses, and a token with no
// member (someone who left) or no photo gets none, never another person's.

import type { CallToolResult } from "@modelcontextprotocol/server";
import { appAvatarUrl } from "./appServices";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

type PhotoOf = (token: string) => string | null;

function withPhoto(person: unknown, photoOf: PhotoOf): unknown {
  if (!isRecord(person) || typeof person.token !== "string") return person;
  const photo = photoOf(person.token);
  return photo ? { ...person, photo } : person;
}

/** The answer with `photo` on its board members and candidates (a non-record answer is returned as is). */
export function withMemberPhotos(result: CallToolResult, photoOf: PhotoOf): CallToolResult {
  const content = result.structuredContent;
  if (!isRecord(content)) return result;
  const next: Record<string, unknown> = { ...content };
  if (Array.isArray(content.board)) {
    next.board = content.board.map((service) => {
      if (!isRecord(service) || !Array.isArray(service.seats)) return service;
      return {
        ...service,
        seats: service.seats.map((seat) =>
          isRecord(seat) && Array.isArray(seat.members) ? { ...seat, members: seat.members.map((m) => withPhoto(m, photoOf)) } : seat,
        ),
      };
    });
  }
  if (Array.isArray(content.candidates)) next.candidates = content.candidates.map((c) => withPhoto(c, photoOf));
  return { ...result, structuredContent: next };
}

/** A token → photo lookup over the editor's members (`_id`, `photoUrl`) and its token map. */
export function photoLookup(
  members: ReadonlyArray<{ _id: string }>,
  idOf: (token: string) => string | null,
): PhotoOf {
  const byId = new Map<string, string>();
  for (const m of members) {
    const url = (m as { photoUrl?: unknown }).photoUrl;
    // The app's one face size (144 px, a crop the image cache shares with the service card's faces).
    const face = typeof url === "string" && /^https:\/\//.test(url) ? appAvatarUrl(url) : null;
    if (face) byId.set(m._id, face);
  }
  return (token) => {
    const id = idOf(token);
    return id ? (byId.get(id) ?? null) : null;
  };
}
