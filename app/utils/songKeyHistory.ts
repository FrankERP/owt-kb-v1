// «Ver tonos» (Frank, 2026-12-27): what a lead needs to know to choose a song's key. The keys it was
// played in and how many times each, in which ones THEY led it and with whom, and the same for whoever
// leads this service with them. NEUTRAL module (no client, no I/O): `songKeyHistoryRead.ts` reads, this
// counts, and the web and the native apps only draw the answer, so the three can never count differently.
// The words that say it are `songKeyHistoryCopy` below, mirrored by both apps over
// `native/contract/song-key-history.json`.
//
// What the data can and cannot say:
//  - the key of a service is stored since 2022, but its service document (and so who led) only since April
//    2026: `known` says for how many of the plays we know, and the screen says it too, so «no apareces» is
//    never read as «nunca la dirigiste»;
//  - a service stores its leaders, not who took each song: «la dirigiste» is «dirigiste ese día». Only a
//    «Noche de alabanza» stores a leader per song, and there a song with none is unknown, because its Lead
//    seat holds everybody who led something that night;
//  - no member id goes out, as in `appServices.ts`: names, and which list a play is in.

import { sameKey } from "./transpose";
import { isWorshipNight } from "./serviceFormat";
import { canonicalizePlayHistory, playHistoryTargetKey, serviceDayKey } from "./serviceReadSelect";

export type KeyHistoryPerson = { id?: string | null; name?: string | null } | null;
/** One past service as the read projects it: its songs among those asked about, and who led. */
export type KeyHistoryService = {
  _id?: string | null;
  _type?: string | null;
  week?: string | null;
  format?: string | null;
  songs?: Array<{ songId?: string | null; play_key?: string | null; leadIds?: Array<string | null> | null } | null> | null;
  /** A special service's own Lead seat. */
  own?: KeyHistoryPerson[] | null;
  /** The published service documents of a weekend setlist's day: one, none (before April 2026) or an ambiguous more. */
  roles?: Array<{ leads?: KeyHistoryPerson[] | null } | null> | null;
};

export type LedPlay = { key: string | null; date: string; with: string[] };
export type LedPlays = { plays: LedPlay[]; /** Older ones not listed. */ more: number };
export type SongKeyHistory = {
  slug: string | null;
  /** Past services it was played at. */
  total: number;
  /** Of those, with no key stored. */
  unkeyed: number;
  /** Of those, how many say who led. */
  known: number;
  /** Most played first. `run` is how many of the latest plays in a row were in it (0 for a key that is not the latest, or the only one). */
  keys: { key: string; count: number; run: number }[];
  mine: LedPlays;
  /** Whoever leads this service with the reader and has led the song. */
  partners: ({ name: string } & LedPlays)[];
  /** The last time each of them led it was in a different key. */
  apart: { mine: string; name: string; theirs: string } | null;
};

/** How many of a person's plays are listed, newest first. */
export const LED_PLAYS_MAX = 4;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

type Leader = { id: string; name: string };
function peopleOf(rows: KeyHistoryPerson[] | null | undefined): Leader[] {
  const out: Leader[] = [];
  for (const p of Array.isArray(rows) ? rows : []) {
    const id = p ? text(p.id) : null;
    if (id && !out.some((o) => o.id === id)) out.push({ id, name: text(p!.name) ?? "Sin nombre" });
  }
  return out;
}

/** Who led this song at this service, or `null` when nothing stored says it. */
function leadersOf(service: KeyHistoryService, leadIds: Array<string | null> | null | undefined): Leader[] | null {
  const special = service._type === "special_role";
  const roles = Array.isArray(service.roles) ? service.roles : [];
  // Two service documents for one day: neither is picked.
  const seat = peopleOf(special ? service.own : roles.length === 1 ? roles[0]?.leads : null);
  if (special && isWorshipNight(service)) {
    const ids = new Set((leadIds ?? []).filter(Boolean));
    const led = seat.filter((p) => ids.has(p.id));
    return led.length ? led : null;
  }
  return seat.length ? seat : null;
}

type Play = { date: string; key: string | null; leaders: Leader[] | null };

function ledBy(plays: Play[], id: string): LedPlays & { latestKey: string | null } {
  const led = plays.filter((p) => p.leaders?.some((l) => l.id === id));
  return {
    plays: led.slice(0, LED_PLAYS_MAX).map((p) => ({
      key: p.key,
      date: p.date,
      with: p.leaders!.filter((l) => l.id !== id).map((l) => l.name),
    })),
    more: Math.max(0, led.length - LED_PLAYS_MAX),
    // The last time itself: an older key would contradict a newest play that kept none.
    latestKey: led[0]?.key ?? null,
  };
}

/**
 * The answer for each asked song, played or not. `services` newest first; `me` and `partners` are the
 * leads of the service being prepared.
 */
export function buildSongKeyHistories(input: {
  songIds: readonly string[];
  services: KeyHistoryService[] | null | undefined;
  slugs: ReadonlyMap<string, string | null>;
  me: string;
  partners: readonly Leader[];
}): Record<string, SongKeyHistory> {
  const playsBySong = new Map<string, Play[]>();
  for (const service of canonicalizePlayHistory(input.services, playHistoryTargetKey)) {
    const date = serviceDayKey(service.week);
    if (!date) continue;
    const counted = new Set<string>();
    for (const song of Array.isArray(service.songs) ? service.songs : []) {
      const songId = song ? text(song.songId) : null;
      // A song repeated in one set was played at one service: its first row speaks for it, as in its history.
      if (!songId || counted.has(songId)) continue;
      counted.add(songId);
      const plays = playsBySong.get(songId) ?? [];
      plays.push({ date, key: text(song!.play_key), leaders: leadersOf(service, song!.leadIds) });
      playsBySong.set(songId, plays);
    }
  }

  const out: Record<string, SongKeyHistory> = {};
  for (const songId of input.songIds) {
    const plays = (playsBySong.get(songId) ?? []).sort((a, b) => b.date.localeCompare(a.date));
    const keyed = plays.filter((p) => p.key);
    // One key under two names is one key; it goes by the name it was last stored under.
    const keys: SongKeyHistory["keys"] = [];
    for (const p of keyed) {
      const found = keys.find((k) => sameKey(k.key, p.key!));
      if (found) found.count += 1;
      else keys.push({ key: p.key!, count: 1, run: 0 });
    }
    // A play with no key ends the run: «las últimas 3» are three plays in a row, not three with a key.
    if (keys.length > 1) keys[0].run = plays.findIndex((p) => !p.key || !sameKey(p.key, keys[0].key));
    // A stable sort: between two keys played as often, the latest goes first.
    keys.sort((a, b) => b.count - a.count);

    const { latestKey, ...mine } = ledBy(plays, input.me);
    const partners: SongKeyHistory["partners"] = [];
    let apart: SongKeyHistory["apart"] = null;
    for (const person of input.partners) {
      if (person.id === input.me) continue;
      const { latestKey: theirs, ...led } = ledBy(plays, person.id);
      if (!led.plays.length) continue;
      partners.push({ name: person.name, ...led });
      if (!apart && latestKey && theirs && !sameKey(latestKey, theirs)) apart = { mine: latestKey, name: person.name, theirs };
    }
    out[songId] = {
      slug: input.slugs.get(songId) ?? null,
      total: plays.length,
      unkeyed: plays.length - keyed.length,
      known: plays.filter((p) => p.leaders).length,
      keys,
      mine,
      partners,
      apart,
    };
  }
  return out;
}

// ─── The words ──────────────────────────────────────────────────────────────────

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const times = (n: number): string => (n === 1 ? "1 vez" : `${n} veces`);
const joined = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;

export const songKeyHistoryCopy = {
  button: "Ver tonos",
  never: "Aún no se toca aquí",
  /** «Tú» apart: it wears its green. */
  mine: ["Cuando dirigiste", "tú"] as const,
  partner: (name: string): string => `${name}, que dirige contigo`,
  /** Around the two keys, which wear the key's rose. */
  apart: (name: string): readonly [string, string, string] => ["La última vez tú la dirigiste en ", ` y ${name} en `, "."],
  openPlays: "Ver las últimas veces tocada",
  done: "Listo",
  /** The button's second half, «29 veces». */
  times,
  title: (h: SongKeyHistory): string => `Se ha tocado ${times(h.total)}`,
  /** Beside a key's count: the latest run says more than the original, which the head already names. */
  tag: (run: number, original: boolean): string | null => (run > 1 ? `las últimas ${run}` : original ? "original" : null),
  unkeyed: (h: SongKeyHistory): string | null =>
    h.unkeyed === 0 ? null : h.unkeyed === 1 ? "1 vez no tiene tono guardado." : `${h.unkeyed} veces no tienen tono guardado.`,
  /** «15 nov 2026, con Ximena». */
  play: (p: LedPlay): string => {
    const [y, m, d] = p.date.split("-").map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}${p.with.length ? `, con ${joined(p.with)}` : ""}`;
  },
  more: (n: number): string | null => (n > 0 ? `y ${times(n)} más` : null),
  /** Under «Cuando dirigiste tú» when no play lists the reader: as far as we know, never «nunca». */
  notMine: (h: SongKeyHistory): string => {
    if (h.known === 0) return "No sabemos quién la dirigió: eso se guarda desde abril de 2026.";
    const seen = h.known === 1 ? "No apareces en la vez que sabemos quién dirigió." : `No apareces en las ${h.known} veces que sabemos quién dirigió.`;
    const rest = h.total - h.known;
    return rest === 0 ? seen : `${seen} ${rest === 1 ? "De la otra" : `De las otras ${rest}`} no hay dato.`;
  },
  /** Where the leaders' data ends; nothing when it covers every play, or none (`notMine` says that one). */
  foot: (h: SongKeyHistory): string | null =>
    h.known === 0 || h.known === h.total ? null : `Quién dirigió se guarda desde abril de 2026: lo sabemos en ${h.known} de las ${h.total} veces.`,
};
