// The words that say EXACTLY what changed (Frank, 2026-12-27: «Tiene que decir "cambió el tono de esta canción de
// X a Y" y así para todas»; ADR-0106). Pure and neutral: no reads, no "use client", no "server-only". The callers hand
// over a before and an after they already trust (the outbox's snapshot against live state, or a writer's pre-commit
// state against what it stored) and the names they resolved.
//
// One change is one phrase as it reads mid-sentence: no final period, no capital but a name's own. `composeChange`
// turns the phrases of a notice into its two texts: the push's (short, one paragraph, whole phrases only) and the
// bell's (one line each).

import { formatKey } from "./formatKey";
import type { OutboxSongRow } from "./outboxNotice";

/** The push's body: about four lines of a phone's banner. */
export const PUSH_BODY_MAX = 170;
/** The bell's body. A whole new setlist or a month's team edit fits; past it, «y N cambios más». */
export const DETAIL_BODY_MAX = 900;
const TITLE_MAX = 40;
/** Past this, a phrase that lists songs is said in the push by its count. */
const LIST_PHRASE_MAX = 110;

export interface ChangeText {
  /** The push's body. */
  body: string;
  /** The bell's body, when it says more than `body`. */
  detail?: string;
}

export const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «A», «A y B», «A, B y C»; «e» before an i sound. */
export function listWords(items: readonly string[]): string {
  if (items.length < 2) return items[0] ?? "";
  const last = items[items.length - 1];
  const and = /^[«"]?(i|hi(?![ae]))/i.test(last.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) ? "e" : "y";
  return `${items.slice(0, -1).join(", ")} ${and} ${last}`;
}

/** One change, or one thing that changed: `short` is what the push says when the whole of it is long. */
export type Phrase = string | { short: string; full: string };
/** The whole of a phrase, for a place with room (the bell, the email). */
export const fullOf = (p: Phrase) => (typeof p === "string" ? p : p.full);
const shortOf = (p: Phrase) => (typeof p === "string" ? p : p.short);

const CHANGE_NOUN = ["cambio", "cambios"] as const;
const SERVICE_NOUN = ["servicio", "servicios"] as const;

/**
 * The two texts of one notice. `head` says which service («Domingo 27 dic») and each phrase is one of its changes; a
 * null `head` is a notice about several services, each phrase one of them with its own day. The push keeps whole
 * phrases while they fit and counts the rest, never cutting one in half; its first phrase always goes.
 */
export function composeChange(head: string | null, phrases: readonly Phrase[]): ChangeText {
  const [one, many] = head === null ? SERVICE_NOUN : CHANGE_NOUN;
  const more = (n: number) => `y ${n} ${n === 1 ? one : many} más`;
  const opening = head === null ? "" : `${head}: `;
  if (phrases.length === 0) return { body: `${head ?? ""}.` };

  const pushText = (parts: readonly string[]) => {
    const left = phrases.length - parts.length;
    return upperFirst(`${opening}${parts.join("; ")}${left > 0 ? `, ${more(left)}` : ""}.`);
  };
  const kept = [shortOf(phrases[0])];
  for (const phrase of phrases.slice(1)) {
    if (pushText([...kept, shortOf(phrase)]).length > PUSH_BODY_MAX) break;
    kept.push(shortOf(phrase));
  }
  const body = pushText(kept);
  if (phrases.length === 1) {
    const whole = upperFirst(`${opening}${fullOf(phrases[0])}.`);
    return whole === body ? { body } : { body, detail: whole };
  }

  const lines: string[] = [];
  let size = 0;
  for (const phrase of phrases) {
    const full = fullOf(phrase);
    if (lines.length > 0 && size + full.length > DETAIL_BODY_MAX) break;
    lines.push(`• ${upperFirst(full)}`);
    size += full.length + 3;
  }
  const left = phrases.length - lines.length;
  if (left > 0) lines.push(`• ${upperFirst(more(left))}`);
  const count = `${phrases.length} ${many}`;
  return { body, detail: `${head === null ? count : `${head}, ${count}`}:\n${lines.join("\n")}` };
}

// ── A setlist ───────────────────────────────────────────────────────────────

export interface ChangeNames {
  /** Song id → title. */
  songs: ReadonlyMap<string, string>;
  /** Member id → the name the app shows. */
  people: ReadonlyMap<string, string>;
}
export const NO_NAMES: ChangeNames = { songs: new Map(), people: new Map() };

type Row = OutboxSongRow & { id: string };

/** Each row with an identity of its own: the same song twice in a list is two rows. */
function identified(rows: readonly OutboxSongRow[]): Row[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = seen.get(r.ref) ?? 0;
    seen.set(r.ref, n + 1);
    return { ...r, id: `${r.ref}#${n}` };
  });
}

function groupsOf(rows: readonly Row[]): Row[][] {
  const by = new Map<number, Row[]>();
  for (const r of rows) if (r.group !== null) by.set(r.group, [...(by.get(r.group) ?? []), r]);
  return [...by.values()].filter((g) => g.length > 1);
}

/** The rows to lift out so the rest keep their order (what is left of the longest increasing run). */
function movedIds(common: readonly string[], beforeIndex: ReadonlyMap<string, number>): string[] {
  const idx = common.map((id) => beforeIndex.get(id) as number);
  const best = idx.map(() => 1);
  const prev = idx.map(() => -1);
  for (let i = 0; i < idx.length; i++) {
    for (let j = 0; j < i; j++) if (idx[j] < idx[i] && best[j] + 1 > best[i]) { best[i] = best[j] + 1; prev[i] = j; }
  }
  const keep = new Set<number>();
  let at = best.indexOf(Math.max(0, ...best));
  while (at >= 0) { keep.add(at); at = prev[at]; }
  return common.filter((_, i) => !keep.has(i));
}

/** Every change between two setlists, as phrases: songs in and out, keys, who leads, the order, the medleys. */
export function setlistChanges(before: readonly OutboxSongRow[], after: readonly OutboxSongRow[], names: ChangeNames): Phrase[] {
  const was = identified(before);
  const now = identified(after);
  const wasIndex = new Map(was.map((r, i) => [r.id, i]));
  const nowIndex = new Map(now.map((r, i) => [r.id, i]));
  const title = (r: Row) => {
    const t = (names.songs.get(r.ref) ?? "").replace(/\s+/g, " ").trim();
    if (!t) return "una canción";
    return `«${t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t}»`;
  };
  const keyed = (r: Row) => (formatKey(r.key) ? `${title(r)} (tono ${formatKey(r.key)})` : title(r));
  const people = (ids: readonly string[] | undefined) =>
    listWords((ids ?? []).map((id) => (names.people.get(id) ?? "").trim()).filter(Boolean));

  const phrases: Phrase[] = [];
  /** A phrase that lists songs, with what the push says instead when the list is long. */
  const listed = (full: string, short: string): Phrase => (full.length > LIST_PHRASE_MAX ? { short, full } : full);

  // Songs in and out. A song that took another's place, in a list of the same length, is said as one change.
  const came = now.filter((r) => !wasIndex.has(r.id));
  const left = was.filter((r) => !nowIndex.has(r.id));
  if (came.length + left.length > 6) {
    if (came.length) phrases.push(listed(`${came.length === 1 ? "entró" : "entraron"} ${listWords(came.map(title))}`, `entraron ${came.length} canciones`));
    if (left.length) phrases.push(listed(`${left.length === 1 ? "salió" : "salieron"} ${listWords(left.map(title))}`, `salieron ${left.length} canciones`));
  } else {
    const replaced = new Set<string>();
    for (const r of came) {
      const old = was.length === now.length ? was[nowIndex.get(r.id) as number] : undefined;
      if (old && !nowIndex.has(old.id)) {
        replaced.add(old.id);
        phrases.push(`entró ${keyed(r)} en lugar de ${title(old)}`);
      } else phrases.push(`entró ${keyed(r)}`);
    }
    for (const r of left) if (!replaced.has(r.id)) phrases.push(`salió ${title(r)}`);
  }

  for (const r of now) {
    const old = was[wasIndex.get(r.id) ?? -1];
    if (!old) continue;
    const from = formatKey(old.key);
    const to = formatKey(r.key);
    if (from === to) continue;
    if (from && to) phrases.push(`cambió el tono de ${title(r)} de ${from} a ${to}`);
    else if (to) phrases.push(`${title(r)} ahora va en ${to}`);
    else phrases.push(`${title(r)} ya no lleva un tono propio (iba en ${from})`);
  }

  for (const r of now) {
    const old = was[wasIndex.get(r.id) ?? -1];
    if (!old || (old.leads ?? []).join() === (r.leads ?? []).join()) continue;
    const from = people(old.leads);
    const to = people(r.leads);
    if (from && to && from !== to) phrases.push(`cambió quién dirige ${title(r)}: de ${from} a ${to}`);
    else if (!r.leads?.length) phrases.push(`${title(r)} ya no tiene quién la dirija${from ? ` (la dirigía ${from})` : ""}`);
    else if (!old.leads?.length && to) phrases.push(`${title(r)} la dirige ${to}`);
    else phrases.push(`cambió quién dirige ${title(r)}${to ? `: ahora ${to}` : ""}`);
  }

  // The order, judged on the songs both lists hold: a song that came or left moves nobody.
  const common = now.filter((r) => wasIndex.has(r.id)).map((r) => r.id);
  const moved = movedIds(common, wasIndex);
  if (moved.length) {
    const rowOf = (id: string) => now[nowIndex.get(id) as number];
    const place = (id: string) => [(wasIndex.get(id) as number) + 1, (nowIndex.get(id) as number) + 1] as const;
    const swapped = common.filter((id) => place(id)[0] !== place(id)[1]);
    const [from, to] = place(moved[0]);
    if (was.length === now.length && came.length === 0 && swapped.length === 2) {
      phrases.push(`${listWords(swapped.map((id) => title(rowOf(id))))} cambiaron de lugar entre sí`);
    } else if (moved.length === 1 && from !== to) {
      phrases.push(`${title(rowOf(moved[0]))} pasó del lugar ${from} al ${to}`);
    } else {
      phrases.push(listed(`el orden ahora es ${listWords(now.map(title))}`, "cambió el orden de las canciones"));
    }
  }

  // Medleys: which songs are played as one. The order inside one is the order above.
  const wasGroups = groupsOf(was);
  const nowGroups = groupsOf(now);
  const shares = (a: Row[], b: Row[]) => a.some((x) => b.some((y) => y.id === x.id));
  const sameSongs = (a: Row[], b: Row[]) => a.length === b.length && a.every((x) => b.some((y) => y.id === x.id));
  for (const g of nowGroups) {
    if (wasGroups.some((w) => sameSongs(w, g))) continue;
    const prior = wasGroups.filter((w) => shares(w, g));
    const alone = prior.length === 1 && nowGroups.filter((x) => shares(prior[0], x)).length === 1;
    phrases.push(listed(`ahora van en medley ${listWords(g.map(title))}${alone ? ` (antes ${listWords(prior[0].map(title))})` : ""}`, `hay un medley de ${g.length} canciones`));
  }
  for (const w of wasGroups) {
    if (nowGroups.some((g) => shares(w, g))) continue;
    const still = w.filter((r) => nowIndex.has(r.id));
    if (still.length > 1) phrases.push(listed(`${listWords(still.map(title))} ya no van en medley`, `${still.length} canciones ya no van en medley`));
  }
  return phrases;
}

// ── A person's seats ────────────────────────────────────────────────────────

/** Seat labels as said once each; a slot stored with no label (Studio allows it) is left out. */
const seatList = (labels: readonly string[]) => [...new Set(labels.filter((l) => typeof l === "string" && l.trim()))];
const inParens = (before: string, seats: readonly string[]) => (seats.length ? ` (${before}${listWords(seats)})` : "");

function seatDiff(before: readonly string[], after: readonly string[]) {
  const was = seatList(before);
  const now = seatList(after);
  return {
    was, now,
    lost: was.filter((x) => !now.includes(x)),
    gained: now.filter((x) => !was.includes(x)),
    kept: now.filter((x) => was.includes(x)),
  };
}

/** The reader's own change: «pasaste de BGV a Líder», «ya no estás en el servicio (tu lugar era BGV)». */
export function ownSeatChange(before: readonly string[], after: readonly string[], deleted = false): string {
  const { was, lost, gained, kept } = seatDiff(before, after);
  if (deleted) return `se eliminó el servicio${inParens("tu lugar era ", was)}`;
  if (!after.length) return `ya no estás en el servicio${inParens("tu lugar era ", was)}`;
  const stays = kept.length ? ` y sigues en ${listWords(kept)}` : "";
  if (lost.length && gained.length) return `pasaste de ${listWords(lost)} a ${listWords(gained)}${stays}`;
  if (gained.length) return `ahora también estás en ${listWords(gained)}`;
  if (lost.length) return `ya no estás en ${listWords(lost)}${stays}`;
  return "cambió tu lugar en el servicio";
}

/** The same change told to an admin, with the person's name. */
export function personSeatChange(name: string | undefined, before: readonly string[], after: readonly string[]): string {
  const who = name?.trim() || "una persona";
  const { was, now, lost, gained, kept } = seatDiff(before, after);
  if (!before.length) return `entró ${who}${inParens("", now)}`;
  if (!after.length) return `salió ${who}${inParens("", was)}`;
  const stays = kept.length ? ` y sigue en ${listWords(kept)}` : "";
  if (lost.length && gained.length) return `${who} pasó de ${listWords(lost)} a ${listWords(gained)}${stays}`;
  if (gained.length) return `${who} ahora también está en ${listWords(gained)}`;
  if (lost.length) return `${who} ya no está en ${listWords(lost)}${stays}`;
  return `${who} cambió de lugar`;
}
