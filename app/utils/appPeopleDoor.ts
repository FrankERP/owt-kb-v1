import "server-only";

// The native app's «Personas» doors' shared helper (ADR-0091 N-PE1; spec
// `docs/superpowers/specs/2026-12-10-native-people-design.md`). Tokens, the read and its projection, the
// options, the body translation and the Spanish words. It imports NO writer on purpose (D7's module
// layout): each door's own `route.ts` imports its writer and calls `requireRecentSignIn` where D7 asks,
// so `recentSignInCoverage.test.ts` keeps meaning what it says.
//
// D1 — who: a FRESH super-admin only. D2 — no member id crosses: people are
// `memberToken(key, "app-people", id)`, reversed over a fresh read of every member id. D3 — the read is
// `adminMembersQuery(all)` with `all` from the fresh role, PROJECTED field by field (never a spread of a
// stored document: no `passwordHash`, no `_id`, no unavailability). Emails cross: this is the only app door
// that carries other people's emails, super-admin-only and no-store. Logs carry no email and no id (A8).

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appForbiddenResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { MEMBER_TOKEN_RE, memberToken, memberTokenKey, memberTokens, type MemberTokens } from "@/app/mcp/monthProposals/memberTokens";
import {
  ASSIGNABLE_MINISTRY_IDS,
  LEVELED_MINISTRY_IDS,
  MANAGEABLE_MINISTRY_IDS,
  MINISTRIES,
  MINISTRY_LEVELS,
  normalizeMinistries,
  normalizeMinistryRoles,
  type MinistryLevel,
} from "@/app/ministries";
import { DEFAULT_INSTRUMENT_SEATS } from "@/app/components/admin/seatModel";
import { EMAIL_PREF_ROWS } from "@/app/utils/emailPrefRows";
import { MEMBER_TYPES } from "@/app/utils/memberTypes";
import type { MemberAccess } from "@/app/utils/memberAccess";
import { wantsNotification } from "@/app/utils/notifyPrefs";
import { ROLE_LABEL, type OWTRole } from "@/app/utils/roleLabel";
import { appAvatarUrl } from "@/app/utils/appServices";
import { adminMembersQuery } from "@/app/utils/serviceReadQueries";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { MEMBER_PHOTO_VALUE, memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";
import { ACCOUNT_DELETED_REFUSAL, withoutDeletedAccounts } from "@/app/utils/accountDeleted";

export const PEOPLE_TOKEN_ROOT = "app-people";

// ── Who (D1) ─────────────────────────────────────────────────────────────────────────────────────────

/** The fresh access when the caller is STILL a super-admin; else the response to send (403, 401, 503). */
export async function freshSuperAdmin(
  session: AppSession,
): Promise<{ ok: true; access: MemberAccess } | { ok: false; response: Response }> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh;
  if (fresh.access.role !== "super-admin") return { ok: false, response: appForbiddenResponse() };
  return fresh;
}

// ── Tokens (D2) ──────────────────────────────────────────────────────────────────────────────────────

export function peopleTokenKey(): Uint8Array | null {
  const loaded = memberTokenKey(process.env);
  return loaded.ok ? loaded.key : null;
}

/** Every published member id (drafts excluded by the published perspective). Throws on a failed read. */
export async function readMemberIds(): Promise<string[]> {
  const ids: unknown = await operationalClient.fetch(`*[_type == "teamMembers"]._id`);
  if (!Array.isArray(ids)) throw new Error("member ids shape");
  return ids.filter((id): id is string => typeof id === "string" && id !== "");
}

export function peopleTokens(key: Uint8Array, ids: Iterable<string>): MemberTokens {
  return memberTokens(key, PEOPLE_TOKEN_ROOT, ids);
}

export const isPeopleToken = (token: unknown): token is string => typeof token === "string" && MEMBER_TOKEN_RE.test(token);

/**
 * A door's token, reversed over a FRESH roster (plus `extraIds`, D12's pools). 404 for an unknown token,
 * 503 for a missing key or a failed read — both before any write.
 */
export async function resolvePersonToken(
  token: string,
  extraIds: () => Promise<string[]> = async () => [],
): Promise<{ ok: true; id: string } | { ok: false; response: Response }> {
  const key = peopleTokenKey();
  if (!key) return { ok: false, response: appUnavailableResponse() };
  if (!isPeopleToken(token)) return { ok: false, response: personGone() };
  let ids: string[];
  try {
    const [roster, extra] = await Promise.all([readMemberIds(), extraIds()]);
    ids = [...roster, ...extra];
  } catch {
    console.error("[app-people] roster read failed");
    return { ok: false, response: appUnavailableResponse() };
  }
  const id = peopleTokens(key, ids).idOf(token);
  return id ? { ok: true, id } : { ok: false, response: personGone() };
}

// ── The read (D3) ────────────────────────────────────────────────────────────────────────────────────

export interface AppPerson {
  token: string;
  name: string;
  alias: string | null;
  email: string;
  role: OWTRole;
  memberType: string[];
  instruments: string[];
  singsAndPlays: boolean;
  hasPassword: boolean;
  photoUrl: string | null;
  disabled: boolean;
  ministries: string[];
  managesMinistries: string[];
  ministryRoles: { ministry: string; level: MinistryLevel; groups: string[]; leaderOf: string[] }[];
  emailPrefs: Record<string, boolean>;
  self: boolean;
}

/** The fields the person re-read projects (the list's own projection, minus unavailability). */
// Through priv() (ADR-0095); `photoUrl` is a photo marker that `rereadPerson` resolves.
const PERSON_FIELDS = `_id, ${memberFields(["member_name", "alias", "email", "role", "memberType", "instruments", "singsAndPlays", "notifPrefs", "ministries",
  "managesMinistries", "disabled", "ministryRoles"])}, "hasPassword": defined(${priv("passwordHash")}) && ${priv("passwordHash")} != "",
  "photoUrl": ${MEMBER_PHOTO_VALUE}`;

const ROLES: readonly OWTRole[] = ["super-admin", "admin", "content-editor", "member"];
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function projectPerson(row: Record<string, unknown>, tokenOf: (id: string) => string, selfId: string): AppPerson | null {
  const id = text(row._id);
  const name = text(row.member_name).trim();
  if (!id || !name) return null;
  const ministries = normalizeMinistries(row.ministries);
  const role = ROLES.includes(row.role as OWTRole) ? (row.role as OWTRole) : "member";
  return {
    token: tokenOf(id),
    name,
    alias: text(row.alias).trim() || null,
    email: text(row.email),
    role,
    memberType: strings(row.memberType),
    instruments: strings(row.instruments),
    singsAndPlays: row.singsAndPlays === true,
    hasPassword: row.hasPassword === true,
    photoUrl: appAvatarUrl(row.photoUrl),
    disabled: row.disabled === true,
    ministries,
    managesMinistries: strings(row.managesMinistries),
    ministryRoles: normalizeMinistryRoles(row.ministryRoles, ministries).map((r) => ({
      ministry: r.ministry,
      level: r.level,
      groups: r.groups,
      leaderOf: r.leaderOf,
    })),
    emailPrefs: Object.fromEntries(EMAIL_PREF_ROWS.map((r) => [r.field, wantsNotification(row.notifPrefs, r.kind)])),
    self: id === selfId,
  };
}

/**
 * The list for the caller's fresh scope (`all` from the fresh role, never a literal). Throws on a failed read.
 * AD1 D4: the shared read keeps a deleted account's «Exmiembro» placeholder (seats show its name); the list a
 * person browses leaves it out, here, after that read.
 */
export async function readPeopleRows(all: boolean): Promise<Record<string, unknown>[]> {
  const q = adminMembersQuery(all);
  // `adminMembersQuery` projects a photo marker (ADR-0095): resolve it to the URL here.
  const rows: unknown = resolveMemberPhotos(await operationalClient.fetch<unknown>(q.query, q.params));
  if (!Array.isArray(rows)) throw new Error("people shape");
  return withoutDeletedAccounts(rows as Record<string, unknown>[]);
}

/** One person re-read after a write, projected; null when gone or unreadable. Never throws. */
export async function rereadPerson(id: string, selfId: string): Promise<AppPerson | null> {
  const key = peopleTokenKey();
  if (!key) return null;
  try {
    const row: unknown = resolveMemberPhotos(await operationalClient.fetch<unknown>(`*[_type == "teamMembers" && _id == $id][0]{ ${PERSON_FIELDS} }`, { id }));
    if (!row || typeof row !== "object") return null;
    return projectPerson(row as Record<string, unknown>, (m) => memberToken(key, PEOPLE_TOKEN_ROOT, m), selfId);
  } catch {
    return null;
  }
}

/** Every list the phone's form draws (D3, A10): the phone hard-codes none. */
export function peopleOptions() {
  return {
    roles: ROLES.map((value) => ({ value, label: value === "content-editor" ? "Content Editor" : ROLE_LABEL[value] })),
    roleWords: Object.fromEntries(ROLES.map((r) => [r, ROLE_LABEL[r]])),
    types: MEMBER_TYPES.map((value) => ({ value, label: TYPE_WORD[value] ?? value })),
    instruments: [...DEFAULT_INSTRUMENT_SEATS],
    ministries: ASSIGNABLE_MINISTRY_IDS.map((id) => ({ value: id, label: MINISTRIES[id].name })),
    manageable: MANAGEABLE_MINISTRY_IDS.map((id) => ({ value: id, label: MINISTRIES[id].name })),
    leveled: LEVELED_MINISTRY_IDS.map((id) => ({
      value: id,
      label: MINISTRIES[id].name,
      groups: MINISTRIES[id].groups.map((g) => ({ value: g.id, label: g.name })),
    })),
    levels: MINISTRY_LEVELS.map((value) => ({ value, label: LEVEL_WORD[value] })),
    emailPrefs: EMAIL_PREF_ROWS.map((r) => ({ field: r.field, label: r.label, hint: r.hint, adminOnly: r.adminOnly === true })),
  };
}

/** The web panel's row words for a Tipo (`MembersPanel.tsx` `TYPE_ABBR`). */
const TYPE_WORD: Record<string, string> = {
  voz: "Voz", instrumento: "Instrumento", foh: "FOH",
  sunday_lead: "Líder Dom", saturday_lead: "Líder Sáb", support: "Soporte",
};
const LEVEL_WORD: Record<MinistryLevel, string> = { member: "Miembro", leader: "Líder", admin: "Admin" };

// ── The body (D5, D7) ────────────────────────────────────────────────────────────────────────────────

/** The writer's keys the phone may send (D5); anything else is refused. */
const BODY_KEYS = new Set([
  "member_name", "alias", "email", "role", "memberType", "instruments", "singsAndPlays",
  "ministries", "ministryRoles", "managesMinistries", "emailPrefs",
]);

/** D7: a body carrying any of these needs a recent sign-in. */
export const ACCESS_KEYS = ["email", "role", "ministries", "ministryRoles", "managesMinistries"] as const;

const PREF_FIELDS: ReadonlySet<string> = new Set(EMAIL_PREF_ROWS.map((r) => r.field));

/**
 * The phone's body in the writer's keys: unknown keys refused; `emailPrefs` translated, by an allowlist of
 * the five fields, into the flat keys the writer reads (never a spread: `{emailPrefs: {role: …}}` cannot
 * reach `role`). Values are left for the writer to judge.
 */
export function translatePeopleBody(raw: unknown): { ok: true; body: Record<string, unknown> } | { ok: false; response: Response } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, response: badRequest() };
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!BODY_KEYS.has(key)) return { ok: false, response: badRequest() };
    if (key !== "emailPrefs") {
      body[key] = value;
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, response: badRequest() };
    for (const [field, on] of Object.entries(value as Record<string, unknown>)) {
      if (!PREF_FIELDS.has(field) || typeof on !== "boolean") return { ok: false, response: badRequest() };
      body[field] = on;
    }
  }
  return { ok: true, body };
}

export const carriesAccess = (body: Record<string, unknown>): boolean => ACCESS_KEYS.some((k) => k in body);

// ── Words (A4, A11) ──────────────────────────────────────────────────────────────────────────────────

export const PEOPLE_WORDS = {
  gone: "Esta persona ya no existe.",
  badRequest: "No se pudo leer el cambio.",
  noChanges: "No hay cambios que guardar.",
  selfDelete: "No puedes eliminarte a ti mismo.",
  selfSessions: "Esa es tu propia sesión; ciérrala desde Perfil.",
  selfRole: "No puedes quitarte el super admin a ti mismo.",
  passwordShort: "La contraseña debe tener al menos 8 caracteres.",
  revokeFailed: "No se pudo cerrar; intenta de nuevo.",
  unknown: "No sabemos si se guardó. Revisa la lista.",
  notSaved: "No se pudo guardar. Intenta de nuevo.",
} as const;

/**
 * The photo refusals in `setOwnPhoto`'s Spanish sentences, duplicated on purpose (A4): `setOwnPhoto` stays
 * untouched, and the admin writer answers codes the web maps to its English.
 */
export const PHOTO_WORDS: Record<"no_file" | "too_large" | "bad_type" | "bad_content" | "paused" | "gone" | "changed" | "member_deleted", { status: number; error: string }> = {
  no_file: { status: 400, error: "No llegó ninguna imagen." },
  too_large: { status: 413, error: "La imagen no puede superar 5 MB." },
  bad_type: { status: 415, error: "Solo se permiten JPEG, PNG, WebP y GIF." },
  bad_content: { status: 415, error: "El archivo no es una imagen válida." },
  paused: { status: 409, error: "El cambio de foto está en pausa por mantenimiento." },
  gone: { status: 404, error: PEOPLE_WORDS.gone },
  changed: { status: 409, error: "Alguien más cambió a esta persona. Intenta de nuevo." },
  member_deleted: { status: 409, error: ACCOUNT_DELETED_REFUSAL },
};

/** The moved writers' leftover English, in Spanish (A11); their Spanish refusals pass through. */
const WRITER_ENGLISH: Record<string, string> = {
  "Not found": PEOPLE_WORDS.gone,
  "name and email required": "Falta el nombre o el correo.",
  "Invalid role": "Ese rol no existe.",
  "Invalid ministry": "Ese ministerio no existe.",
  "Nothing to update": PEOPLE_WORDS.noChanges,
  "singsAndPlays must be a boolean": PEOPLE_WORDS.badRequest,
};

export function writerRefusal(status: number, body: Record<string, unknown>): Response {
  const error = text(body.error);
  // A refusal wrote nothing, so an empty one is «not saved», never «unknown».
  const word = WRITER_ENGLISH[error] ?? (error || PEOPLE_WORDS.notSaved);
  const code = typeof body.code === "string" ? body.code : undefined;
  return jsonNoStore({ error: word, ...(code ? { code } : {}) }, status === 404 ? 404 : status);
}

export const personGone = () => jsonNoStore({ error: PEOPLE_WORDS.gone, code: "gone" }, 404);
export const badRequest = () => jsonNoStore({ error: PEOPLE_WORDS.badRequest, code: "bad_request" }, 400);
export const unknownOutcome = () => jsonNoStore({ error: PEOPLE_WORDS.unknown, code: "unknown" }, 500);
