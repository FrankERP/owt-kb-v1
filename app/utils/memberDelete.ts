/**
 * Member hard-delete helpers (P2): referential-integrity classification,
 * solver-pool cleanup fields, and client outcome parsing for AdminPanel.
 */

import { sanityConflictKind } from "./roleWriteRequest";
import { RECORD_LIMITS } from "./fairnessVocabulary";
import { rulePersonNamesMember } from "./memberRuleNames";

export const MEMBER_DELETE_ERROR = {
  HAS_REFERENCES: "member_has_references",
  POOL_CLEANUP_FAILED: "member_deleted_pool_cleanup_failed",
} as const;

export type MemberDeleteErrorCode =
  (typeof MEMBER_DELETE_ERROR)[keyof typeof MEMBER_DELETE_ERROR];

export const MEMBER_HAS_REFERENCES_MESSAGE =
  "No se puede eliminar porque tiene historial en el sistema (servicios, propuestas u otros registros). Puedes quitarle el «Tipo» para que deje de ser asignable.";

export const MEMBER_POOL_CLEANUP_FAILED_MESSAGE =
  "El miembro fue eliminado, pero su id puede seguir en los pools del planificador. Reintenta la eliminación o limpia los pools manualmente.";

const REF_INTEGRITY_RE =
  /cannot be deleted|references to it|referenced by|reference constraint|referenc/i;

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object";
}

/**
 * True when Sanity rejected a delete because other documents still reference
 * the target. Revision conflicts from `sanityConflictKind` are excluded.
 */
export function isSanityReferentialIntegrityError(err: unknown): boolean {
  if (!isObj(err)) return false;

  const message = typeof err.message === "string" ? err.message : "";
  if (REF_INTEGRITY_RE.test(message)) return true;

  const details = isObj(err.details) ? err.details : null;
  if (details) {
    const description = typeof details.description === "string" ? details.description : "";
    if (REF_INTEGRITY_RE.test(description)) return true;

    const items = Array.isArray(details.items) ? details.items : [];
    for (const item of items) {
      const inner = isObj(item) && isObj(item.error) ? item.error : null;
      if (!inner) continue;
      if (typeof inner.type === "string" && /reference/i.test(inner.type)) return true;
      if (typeof inner.description === "string" && REF_INTEGRITY_RE.test(inner.description)) {
        return true;
      }
    }
  }

  const kind = err.statusCode === 409 ? sanityConflictKind(err) : null;
  if (kind === "revision_mismatch" || kind === "already_exists") return false;
  return false;
}

export interface StoredSolverPools {
  sundayLeads?: unknown;
  saturdayLeads?: unknown;
  support?: unknown;
}

export function memberIdInSolverPools(doc: StoredSolverPools, memberId: string): boolean {
  for (const field of ["sundayLeads", "saturdayLeads", "support"] as const) {
    const arr = doc[field];
    if (Array.isArray(arr) && arr.some((id) => id === memberId)) return true;
  }
  return false;
}

/** Pool arrays with `memberId` removed, or null when no pool contained it. */
export function solverPoolCleanupPatch(
  doc: StoredSolverPools,
  memberId: string,
): { sundayLeads: string[]; saturdayLeads: string[]; support: string[] } | null {
  if (!memberIdInSolverPools(doc, memberId)) return null;
  const without = (raw: unknown) =>
    Array.isArray(raw)
      ? raw.filter((id): id is string => typeof id === "string" && id !== memberId)
      : [];
  return {
    sundayLeads: without(doc.sundayLeads),
    saturdayLeads: without(doc.saturdayLeads),
    support: without(doc.support),
  };
}

/** The stored rules as the account deletion reads them (raw arrays, items with their `_key`). */
export interface StoredRulesForCleanup extends StoredSolverPools {
  restrictions?: unknown;
  conflicts?: unknown;
  presence?: unknown;
  /** `"id"` (ADR-0092): rules name people by `_id`; otherwise by name or alias. */
  personTokens?: unknown;
}

/** How a rule names the person being removed: by id (id mode) or by name/alias (names mode). */
export interface RulePersonMatch {
  memberId: string;
  member_name: string | null;
  alias: string | null;
}

export interface RuleCleanupFields {
  sundayLeads?: string[];
  saturdayLeads?: string[];
  support?: string[];
  restrictions?: unknown[];
  conflicts?: unknown[];
  presence?: unknown[];
}

/**
 * AD1 B.1: the rule fields with one person taken out, or `null` when no rule names them. Pure.
 *
 * Pools lose the id (`solverPoolCleanupPatch`); a restriction whose `person` is the person goes; a
 * conflict naming them on either side goes; a presence loses them from `persons`, and a presence then
 * under `RECORD_LIMITS.presenceMembersMin` goes whole (Auto refuses it, `presence_members`). Every
 * other item keeps its bytes and its `_key`. Only the changed fields are returned.
 *
 * WHY a targeted change and not the rules writer's full chain: the chain re-parses every rule, so any
 * OTHER broken rule would refuse the write and block a deletion Apple requires to work.
 */
export function memberRuleCleanupPatch(stored: StoredRulesForCleanup, match: RulePersonMatch): RuleCleanupFields | null {
  const idMode = stored.personTokens === "id";
  const names = (p: unknown): boolean => {
    if (typeof p !== "string") return false;
    if (idMode) return p === match.memberId;
    if (!match.member_name) return false;
    return rulePersonNamesMember(p, { member_name: match.member_name, ...(match.alias ? { alias: match.alias } : {}) });
  };
  const out: RuleCleanupFields = {};

  // Pools always hold ids (E12), whatever the rules' person tokens are.
  const pools = solverPoolCleanupPatch(stored, match.memberId);
  if (pools) {
    for (const f of ["sundayLeads", "saturdayLeads", "support"] as const) {
      const before = Array.isArray(stored[f]) ? (stored[f] as unknown[]) : [];
      if (before.length !== pools[f].length) out[f] = pools[f];
    }
  }

  const items = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : []);
  const field = (o: unknown, k: string): unknown => (isObj(o) ? o[k] : undefined);

  const restrictions = items(stored.restrictions);
  const keptRestrictions = restrictions.filter((r) => !names(field(r, "person")));
  if (keptRestrictions.length !== restrictions.length) out.restrictions = keptRestrictions;

  const conflicts = items(stored.conflicts);
  const keptConflicts = conflicts.filter((c) => !names(field(c, "personA")) && !names(field(c, "personB")));
  if (keptConflicts.length !== conflicts.length) out.conflicts = keptConflicts;

  const presence = items(stored.presence);
  let presenceChanged = false;
  const keptPresence: unknown[] = [];
  for (const p of presence) {
    const persons = field(p, "persons");
    if (!Array.isArray(persons) || !persons.some(names)) {
      keptPresence.push(p);
      continue;
    }
    presenceChanged = true;
    const left = persons.filter((x) => !names(x));
    if (left.length < RECORD_LIMITS.presenceMembersMin) continue;
    keptPresence.push({ ...(p as Record<string, unknown>), persons: left });
  }
  if (presenceChanged) out.presence = keptPresence;

  return Object.keys(out).length ? out : null;
}

export type MemberDeleteClientOutcome =
  | { kind: "success" }
  | { kind: "references"; message: string }
  | { kind: "partial"; message: string; refreshList: true }
  | { kind: "generic" };

/** Maps a DELETE response into the modal/toast contract AdminPanel uses. */
export function interpretMemberDeleteResponse(
  ok: boolean,
  body: { error?: string; message?: string; deleted?: boolean },
): MemberDeleteClientOutcome {
  if (ok) return { kind: "success" };
  if (
    body.error === MEMBER_DELETE_ERROR.POOL_CLEANUP_FAILED ||
    body.deleted === true
  ) {
    return {
      kind: "partial",
      message: body.message ?? MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
      refreshList: true,
    };
  }
  if (body.error === MEMBER_DELETE_ERROR.HAS_REFERENCES) {
    return {
      kind: "references",
      message: body.message ?? MEMBER_HAS_REFERENCES_MESSAGE,
    };
  }
  return { kind: "generic" };
}
