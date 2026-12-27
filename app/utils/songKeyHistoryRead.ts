import "server-only";

// The reads behind «Ver tonos» (`songKeyHistory.ts` counts them). Two doors call this one helper: the web
// editor's `GET /api/me/song-keys` and the native app's `GET /api/app/v1/songs/key-history`.
//
// This module imports `operationalClient` itself and runs every fetch, rather than taking a client: the
// protected-read audit records a site only where a file fetches through a client it imports.

import { operationalClient } from "@/sanity/lib/operationalClient";
import { priv } from "./memberPrivateGroq";
import { pickUnique } from "./serviceReadSelect";
import { buildSongKeyHistories, type KeyHistoryPerson, type KeyHistoryService, type SongKeyHistory } from "./songKeyHistory";

const PERSON = `"id": _id, "name": coalesce(${priv("alias")}, ${priv("member_name")})`;

/** The service being prepared, only for someone in its Lead seat, as the proposal editor's own read. */
export const KEY_HISTORY_ROLE_QUERY = `*[_id == $roleId && (_type == "sunday_role" || _type == "saturday_role" || _type == "special_role") && $me in Lead[]._ref && published != false] {
      "leads": Lead[]->{ ${PERSON} }
    }`;

/**
 * Every past service with one of the songs. The same plays «Tonos anteriores» counts (`songPreviousKeys.ts`):
 * weekend setlists bounded by the week (ADR-0005) and published specials. Who led joins only a PUBLISHED service.
 */
export const KEY_HISTORY_SERVICES_QUERY = `*[
      (
        (_type in ["featuredSongs", "saturdarSongs"] && week < $today) ||
        (_type == "special_role" && date < $today && published != false)
      ) && count(songs[song._ref in $songIds]) > 0
    ] | order(coalesce(week, date) desc) {
      _id, _type, format, "week": coalesce(week, date),
      "songs": songs[song._ref in $songIds] { "songId": song._ref, play_key, "leadIds": leads[]._ref },
      "own": Lead[]->{ ${PERSON} },
      "roles": *[
        _type == select(^._type == "featuredSongs" => "sunday_role", ^._type == "saturdarSongs" => "saturday_role")
        && week == ^.week && published != false
      ] { "leads": Lead[]->{ ${PERSON} } }
    }`;

const SLUGS_QUERY = `*[_type == "post" && _id in $songIds] { _id, "slug": slug.current }`;

/** `null` when the caller does not lead that published service. A failed read throws. */
export async function songKeyHistoriesFor(
  songIds: readonly string[],
  roleId: string,
  me: string,
  today: string,
): Promise<Record<string, SongKeyHistory> | null> {
  const ids = [...songIds];
  const [roles, services, songs] = await Promise.all([
    operationalClient.fetch<Array<{ leads?: KeyHistoryPerson[] | null }>>(KEY_HISTORY_ROLE_QUERY, { roleId, me }),
    operationalClient.fetch<KeyHistoryService[]>(KEY_HISTORY_SERVICES_QUERY, { songIds: ids, today }),
    operationalClient.fetch<Array<{ _id: string; slug?: string | null }>>(SLUGS_QUERY, { songIds: ids }),
  ]);
  const role = pickUnique(roles);
  if (!role) return null;
  return buildSongKeyHistories({
    songIds: ids,
    services,
    slugs: new Map(songs.map((s) => [s._id, s.slug ?? null])),
    me,
    partners: (role.leads ?? []).flatMap((p) => (p?.id ? [{ id: p.id, name: p.name?.trim() || "Sin nombre" }] : [])),
  });
}
