// The two «Editar equipo» doors' shared steps after their guard (A-W4 D2–D4): the canonical id, the
// fresh access read that binds the member-read scope (D3), the JSON read, the editor's own zod
// schema, and the door's one-service narrowing. Each door's first statement stays its own
// `requireAppSession` (appAuthStatic.test.ts); nothing here reads before the id is checked.

import type { z } from "zod";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { jsonNoStore } from "@/app/appAuth/responses";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import type { MonthPrincipal } from "@/app/mcp/monthProposals/principal";

const invalid = (issues: string[]) =>
  jsonNoStore({ error: "invalid_request", conflict: false, details: { issues } }, 400);

export type TeamEditOpened<T> = { ok: true; roleId: string; principal: MonthPrincipal; args: T } | { ok: false; response: Response };

export async function openTeamEditDoor<T>(
  request: Request,
  session: AppSession,
  params: Promise<{ roleId: string }>,
  schema: z.ZodType<T>,
  issuesOf: (args: T, roleId: string) => string[],
): Promise<TeamEditOpened<T>> {
  const { roleId } = await params;
  if (!isCanonicalDocumentId(roleId)) return { ok: false, response: jsonNoStore({ error: "not_found" }, 404) };
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh;
  const read = await readJsonBody(request);
  if ("response" in read) return { ok: false, response: read.response };
  const parsed = schema.safeParse(read.raw);
  if (!parsed.success) {
    const issues = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "payload")))];
    return { ok: false, response: invalid(issues.length ? issues : ["payload"]) };
  }
  const issues = issuesOf(parsed.data, roleId);
  if (issues.length) return { ok: false, response: invalid(issues) };
  // D3: the editor reads every ministry's members only for a LIVE super-admin, never the token's level.
  const principal: MonthPrincipal = { sub: session.sanityId, origin: session.origin, allMembers: fresh.access.role === "super-admin" };
  return { ok: true, roleId, principal, args: parsed.data };
}
