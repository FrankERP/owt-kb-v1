// The native app's «Publicación» read (A-W3 spec D2,
// `docs/superpowers/specs/2026-11-30-native-publish-design.md`): what the iPhone shows before an
// admin publishes or unpublishes ONE service, and the revision the write then asserts.
//
// Every field comes from the ONE `loadServiceReadinessSources()` snapshot the door loaded, the
// same snapshot the role `_rev` comes from, so a confirmation never names a service from an older
// read than the revision it sends (review round 1). The verdict is `publishRefusalFor`, the read
// adapter over `publishVerdict`, the one predicate the publish writer runs: nothing here decides
// whether a publish passes. `canPublish`/`canOverride`/`canUnpublish` are DISPLAY gating only,
// deliberately at least as strict as the web's; the writers decide.
//
// Names only on the wire: no member, setlist or proposal id.
//
// Neutral (no client, no `server-only`): the route hands the snapshot and the assembly in.

import type { AssembledService, ServiceReadinessSources } from "./publishReadyBundle";
import type { PublishRefusal } from "@/app/mcp/reads/publishRefusal";
import { validateRole } from "./serviceReadModel";
import { memberDisplayName } from "./seatClashGuard";
import { appServiceTitle } from "./appServices";
import { isServiceTime } from "./serviceTime";

export type AppPublicationKind = "sunday" | "saturday" | "special";

export interface AppPublication {
  service: {
    id: string;
    kind: AppPublicationKind;
    date: string;
    time: string | null;
    title: string;
    leads: string[];
  };
  team: { seat: string; names: string[] }[];
  setlist: "none" | "incomplete" | "ready" | "other";
  state: "draft" | "published";
  rev: string | null;
  ready: boolean;
  canPublish: boolean;
  canOverride: boolean;
  canUnpublish: boolean;
  workflow: { code: string; label: string }[];
  hard: { code: string; label: string }[];
  refusals: { code: string; label: string }[];
  assignees: number;
}

const KINDS: Record<string, AppPublicationKind> = {
  sunday_role: "sunday",
  saturday_role: "saturday",
  special_role: "special",
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function refOf(v: unknown): string | null {
  return isObj(v) ? str(v._ref) : null;
}

/**
 * The role's seats in the app's order, names resolved through the members of the role's record
 * (the lookup `assembleService` does). A reference with no member is left out: it already shows
 * as `dangling_assignment` under `hard`. Empty seats are skipped.
 */
function teamOf(role: Obj, nameById: Map<string, string>): { seat: string; names: string[] }[] {
  const named = (ref: string | null): string | null => (ref ? nameById.get(ref) || null : null);
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const out: { seat: string; names: string[] }[] = [];
  const group = (seat: string, refs: unknown[]) => {
    const names = refs.map((r) => named(refOf(r))).filter((n): n is string => !!n);
    if (names.length > 0) out.push({ seat, names });
  };
  group("Líder", list(role.Lead));
  group("Voces", list(role.BGVs));
  group("Coro", list(role.Chorus));
  for (const row of list(role.instruments)) {
    if (!isObj(row)) continue;
    const name = named(refOf(row.person));
    if (name) out.push({ seat: str(row.instrument)?.trim() ?? "Instrumento", names: [name] });
  }
  for (const row of list(role.foh_team)) {
    if (!isObj(row)) continue;
    const name = named(refOf(row.person));
    if (name) out.push({ seat: str(row.role)?.trim() ?? "Producción", names: [name] });
  }
  return out;
}

function setlistOf(status: string | undefined): AppPublication["setlist"] {
  return status === "none" || status === "incomplete" || status === "ready" ? status : "other";
}

const pairs = (codes: readonly string[], labels: readonly string[] | undefined) =>
  codes.map((code, i) => ({ code, label: labels?.[i] ?? code }));

/**
 * The «Publicación» answer for `roleId`, or null when the snapshot has no canonical role document
 * of a publishable type for it (the door answers 404). `assembled` is `assembleService(sources,
 * roleId)`, `refusal` is `publishRefusalFor(assembled)`.
 */
export function buildAppPublication(
  sources: Pick<ServiceReadinessSources, "rolesById" | "roleSummary">,
  roleId: string,
  assembled: AssembledService,
  refusal: PublishRefusal,
): AppPublication | null {
  const doc = sources.rolesById.get(roleId);
  if (!doc) return null;
  const kind = typeof doc._type === "string" ? KINDS[doc._type] : undefined;
  if (!kind) return null;

  const date = (str(doc.week) ?? str(doc.date) ?? "").slice(0, 10);
  const time = kind === "special" && isServiceTime(doc.time) ? doc.time : null;

  const record =
    sources.roleSummary.targets
      .find((t) => t.canonicalIds.includes(roleId))
      ?.records.find((r) => r.id === roleId) ?? null;
  const nameById = new Map<string, string>();
  for (const member of record?.members ?? []) {
    const name = memberDisplayName(member);
    if (typeof member?._id === "string" && name) nameById.set(member._id, name);
  }
  const team = record ? teamOf(doc, nameById) : [];
  const leads = team.find((t) => t.seat === "Líder")?.names ?? [];

  // The revision: the document's own `_rev`, which `observation.roleRev` is built from
  // (`record.rev`). If the two ever disagree, nothing is safe to assert: every action is off.
  const docRev = str(doc._rev);
  const observation = assembled.observation;
  const rev = observation ? (observation.roleRev === docRev ? docRev : null) : docRev;

  const state: AppPublication["state"] = assembled.readiness.publishState === "draft" ? "draft" : "published";
  const workflow = pairs(refusal.blockers?.workflow ?? [], refusal.blockerCopy?.workflow);
  const hard = pairs(refusal.blockers?.hard ?? [], refusal.blockerCopy?.hard);
  const refusals = pairs(refusal.refusals, refusal.copy);

  const draftWithGuard = state === "draft" && observation !== null && rev !== null;
  const canPublish = draftWithGuard && refusal.ready;
  const canOverride =
    draftWithGuard &&
    hard.length === 0 &&
    workflow.length > 0 &&
    refusal.refusals.length === 1 &&
    refusal.refusals[0] === "not_ready";

  return {
    service: { id: roleId, kind, date, time, title: appServiceTitle(kind, doc.service_name), leads },
    team,
    setlist: setlistOf(assembled.readiness.setlistStatus),
    state,
    rev,
    ready: refusal.ready,
    canPublish,
    canOverride,
    // A1: a role with no observation is one `loadRoleForWrite` always refuses, so the phone never
    // offers an unpublish that cannot succeed.
    canUnpublish: state === "published" && observation !== null && rev !== null,
    workflow,
    hard,
    refusals,
    assignees: observation ? validateRole(observation.role).assignedRefs.length : 0,
  };
}
