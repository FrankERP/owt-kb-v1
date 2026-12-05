// The «Editar mes» doors' shared steps after their guard (A-M3 D2–D3, D11): the fresh access read
// that binds the principal (A-W4 D3), the JSON read, the door's schema and narrowing; and the two
// fairness doors' server-side work (the Equidad sheet's read, «Registrar elegibilidad»). Each door's
// first statement stays its own `requireAppSession` (appAuthStatic.test.ts).

import "server-only";

import type { z } from "zod";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { jsonNoStore } from "@/app/appAuth/responses";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import type { MonthPrincipal } from "@/app/mcp/monthProposals/principal";
import { memberTokenKey } from "@/app/mcp/monthProposals/memberTokens";
import { monthMemberTokens } from "@/app/mcp/monthProposals/changeSetTokens";
import { loadV3Ledger, readAdminRoles, readMembers, readRules } from "@/app/utils/v3MonthPlanReads";
import { commitFairnessMonths } from "@/app/utils/fairnessMonthCommit";
import { fairnessProjection, registerBody } from "@/app/utils/appMonthEdit";
import type { EligibilityMember } from "@/app/utils/fairnessEligibility";

export const invalidBody = (issues: string[]) =>
  jsonNoStore({ error: "invalid_request", conflict: false, details: { issues: issues.length ? issues : ["payload"] } }, 400);

export type MonthEditOpened<T> = { ok: true; principal: MonthPrincipal; args: T } | { ok: false; response: Response };

/** Fresh access (the principal from the LIVE role), the JSON body, the schema, the door's narrowing. */
export async function openMonthEditDoor<T>(
  request: Request,
  session: AppSession,
  schema: z.ZodType<T>,
  issuesOf: (args: T) => string[] = () => [],
): Promise<MonthEditOpened<T>> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh;
  const read = await readJsonBody(request);
  if ("response" in read) return { ok: false, response: read.response };
  const parsed = schema.safeParse(read.raw);
  if (!parsed.success) return { ok: false, response: invalidBody([...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "payload")))]) };
  const issues = issuesOf(parsed.data);
  if (issues.length) return { ok: false, response: invalidBody(issues) };
  // A-W4 D3: every ministry's members only for a LIVE super-admin, never the token's level.
  const principal: MonthPrincipal = { sub: session.sanityId, origin: session.origin, allMembers: fresh.access.role === "super-admin" };
  return { ok: true, principal, args: parsed.data };
}

/**
 * The Equidad sheet (D5): the web GET's own ledger call (`loadV3Ledger` → `loadFairnessLedger`,
 * horizon 1), the saved rules and members, the month's stored services, projected with the month's
 * member tokens. Throws on any failed read (the door answers 503).
 */
export async function monthFairnessView(month: string, principal: MonthPrincipal) {
  const key = memberTokenKey(process.env);
  if (!key.ok) throw new Error("no_secret");
  const [ledger, rules, members, roles] = await Promise.all([
    loadV3Ledger([month]),
    readRules(),
    readMembers({ allMembers: principal.allMembers }),
    readAdminRoles(),
  ]);
  const tokens = monthMemberTokens(key.key, month, [...members.map((m) => m._id), ...ledger.people.map((p) => p.memberId)]);
  return fairnessProjection({
    month,
    ledger,
    config: rules.config,
    members: members as unknown as Array<EligibilityMember & { unavailableDates?: string[] }>,
    storedServices: roles.filter((r) => r.date.slice(0, 7) === month),
    tokenOf: (id) => tokens.tokenOf(id),
  });
}

/**
 * «Registrar elegibilidad» (D11): the body built HERE from fresh reads of the saved rules and the
 * members (never the phone), then the web route's own call. `null` = an outcome nobody can know.
 */
export async function registerMonth(
  month: string,
  expectedRev: string | null,
  principal: MonthPrincipal,
): Promise<{ status: number; body: unknown } | { eligibility: string[] } | null> {
  const [rules, members] = await Promise.all([readRules(), readMembers({ allMembers: principal.allMembers })]);
  const built = registerBody({ month, config: rules.config, members: members as unknown as EligibilityMember[], expectedRev });
  if (!built.ok) return { eligibility: built.lines };
  try {
    const outcome = await commitFairnessMonths(built.body, { recordedBy: principal.sub });
    return { status: outcome.status, body: outcome.body };
  } catch {
    console.error("[app-month-edit] register threw");
    return null;
  }
}
