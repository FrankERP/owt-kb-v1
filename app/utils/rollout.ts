// THE rollout registry: how far a feature that is built but not yet for everyone has reached
// (ADR-0081; plan `docs/superpowers/plans/2026-10-30-jovenes-events-access.md` §7, G6). One entry
// per feature, keyed by a FEATURE name (never a Sanity type name, so this file stays outside the
// type's coverage guard). Moving a stage is a one-line PR through the release order, like any code.
//
// The stages widen in order:
//   hidden     — nobody; the pages answer 404, the routes refuse, the nav shows nothing.
//   superAdmin — the super-admin only.
//   admins     — plus the ministry's admins (in Jóvenes, the `admin` level; in Alabanza, the `admin` role).
//   all        — everyone the page's own guard lets in.
//
// `rolloutAllows` is the SERVER decision every page and route of the feature calls, on the same
// access snapshot as its guard. `navRolloutAllows` is the nav's COSMETIC copy over the session,
// which carries no ministry level: at `admins` the nav shows the feature to the super-admin only,
// and a ministry admin opens it by its address, except where the way in already sits behind an
// admin-only surface (AdminPanel's link to the year summary, inside the admins-only «Actividad» tab). Neutral module (no "use client", no server-only):
// the nav imports it.

import type { MinistryId } from "@/app/ministries";
import type { MemberAccess } from "./memberAccess";
import { isMinistryManager, isMinistryMember } from "./ministryAccess";

export const ROLLOUT_STAGES = ["hidden", "superAdmin", "admins", "all"] as const;
export type RolloutStage = (typeof ROLLOUT_STAGES)[number];

type Feature = { ministry: MinistryId; stage: RolloutStage };

// Typed as the wide stage on purpose: a literal type would make each later stage's code
// unreachable to the compiler, and moving a stage would then turn into a type error.
export const ROLLOUT: Record<"jovenesEvents" | "yearInReviewTeam" | "yearInReviewMember", Feature> = {
  // Jóvenes' meetings: `/jovenes`, Planear Jóvenes and its write routes. Open to every pastor since
  // 2026-11-12 (Frank's call, once the accounts, per-group leadership and the card design were in
  // production). Each page's and route's own guard still decides who gets in.
  jovenesEvents: { ministry: "jovenes", stage: "all" },
  // The year-end summary (Frank, 2026-12-14: «quiero verlo yo antes que los demás»). The team's
  // summary (`/admin/resumen`) and each member's own (`/me/resumen`) start with the super-admin
  // only; Frank says when each one opens (the team's to `admins`, the members' to `all`).
  // 2026-12-15, Frank: «Que el resumen sea solo para los admins por ahora y dejemos lo de por miembro por
  // ahora»: the team's opens to Alabanza's admins; each member's own stays with the super-admin, and so does
  // the team page's «Ver a cada persona» preview (decided in `/admin/resumen`).
  yearInReviewTeam: { ministry: "worship", stage: "admins" },
  yearInReviewMember: { ministry: "worship", stage: "superAdmin" },
};

export type RolloutFeature = keyof typeof ROLLOUT;

type Access = Pick<MemberAccess, "active" | "role" | "ministries" | "managesMinistries" | "ministryRoles">;

/** One stage judged for one person. Pure; exported so the test walks every stage. */
export function stageAllows(stage: RolloutStage, ministry: MinistryId, access: Access): boolean {
  if (stage === "hidden" || !access.active) return false;
  if (access.role === "super-admin") return true;
  if (stage === "superAdmin") return false;
  if (stage === "admins") return ministry === "worship" ? isWorshipAdmin(access) : isMinistryManager(access, ministry);
  return true;
}

/**
 * Alabanza's admins for the `admins` stage. Worship's level is the legacy `role` (ministryAccess.ts), and no
 * worship admin carries `managesMinistries: ["worship"]` (checked in production 2026-12-15), so
 * `isMinistryManager(_, "worship")` would admit the super-admin alone. An `admin` who is in Alabanza; never a
 * content-editor (the «Actividad» audience).
 */
function isWorshipAdmin(access: Access): boolean {
  return access.role === "admin" && isMinistryMember(access, "worship");
}

/** The server gate, on the same access snapshot as the page's or route's own guard. */
export function rolloutAllows(feature: RolloutFeature, access: Access): boolean {
  const { stage, ministry } = ROLLOUT[feature];
  return stageAllows(stage, ministry, access);
}

/** The nav's cosmetic copy: no level in the session, so `admins` reads as the super-admin only. */
export function navRolloutAllows(feature: RolloutFeature, isSuper: boolean): boolean {
  const { stage } = ROLLOUT[feature];
  if (stage === "hidden") return false;
  if (stage === "all") return true;
  return isSuper;
}
