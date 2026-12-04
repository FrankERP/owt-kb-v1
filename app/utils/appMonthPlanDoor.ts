// The two «Generar mes» doors' shared steps after their guard (A-M1 D2–D3): the fresh access read
// that binds the principal, the JSON read, the door's schema. Each door's first statement stays its
// own `requireAppSession` (appAuthStatic.test.ts).

import { z } from "zod";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { jsonNoStore } from "@/app/appAuth/responses";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import type { MonthPrincipal } from "@/app/mcp/monthProposals/principal";

/** The apply door's body: the proposal only. Never `waivers` — the phone never edits a proposal (D2). */
export const APP_APPLY_MONTH_INPUT = z.object({ proposal: z.string().max(64) }).strict();

export type MonthPlanOpened<T> = { ok: true; principal: MonthPrincipal; args: T } | { ok: false; response: Response };

export async function openMonthPlanDoor<T>(request: Request, session: AppSession, schema: z.ZodType<T>): Promise<MonthPlanOpened<T>> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh;
  const read = await readJsonBody(request);
  if ("response" in read) return { ok: false, response: read.response };
  const parsed = schema.safeParse(read.raw);
  if (!parsed.success) {
    const issues = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "payload")))];
    return { ok: false, response: jsonNoStore({ error: "invalid_request", conflict: false, details: { issues: issues.length ? issues : ["payload"] } }, 400) };
  }
  // D3 (A-W4 D3): every ministry's members only for a LIVE super-admin, never the token's level.
  const principal: MonthPrincipal = { sub: session.sanityId, origin: session.origin, allMembers: fresh.access.role === "super-admin" };
  return { ok: true, principal, args: parsed.data };
}
