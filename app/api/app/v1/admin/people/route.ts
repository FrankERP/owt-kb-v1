// GET  /api/app/v1/admin/people — the iPhone's «Personas» list (ADR-0091 N-PE1 D3): every person the
//      fresh super-admin reads, projected (emails included; no id, no password hash), plus the form's lists.
// POST /api/app/v1/admin/people — «Agregar» (D4): `createMember`, after a recent sign-in (D7: a new person
//      carries an email and a role, and sign-in is by email).
// Fresh super-admin only (D1). Every handler is wrapped: this file imports `memberCommit` (a `*Commit`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import {
  freshSuperAdmin,
  peopleOptions,
  peopleTokenKey,
  peopleTokens,
  projectPerson,
  readPeopleRows,
  rereadPerson,
  translatePeopleBody,
  unknownOutcome,
  writerRefusal,
} from "@/app/utils/appPeopleDoor";
import { createMember } from "@/app/utils/memberCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = withVerificationRunContext(getHandler);
export const POST = withVerificationRunContext(postHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  const key = peopleTokenKey();
  if (!key) return appUnavailableResponse();
  let rows: Record<string, unknown>[];
  try {
    rows = await readPeopleRows(fresh.access.role === "super-admin");
  } catch {
    console.error("[app-people] list read failed");
    return appUnavailableResponse();
  }
  const ids = rows.map((r) => (typeof r._id === "string" ? r._id : "")).filter(Boolean);
  const tokens = peopleTokens(key, ids);
  const people = rows.flatMap((row) => {
    const person = projectPerson(row, (id) => tokens.tokenOf(id), auth.session.sanityId);
    return person ? [person] : [];
  });
  return jsonNoStore({ people, options: peopleOptions() });
}

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  // D7: before anything is read or judged.
  const recent = await requireRecentSignIn(auth.session);
  if (!recent.ok) return recent.response;
  const parsed = translatePeopleBody(await request.json().catch(() => null));
  if (!parsed.ok) return parsed.response;
  let outcome: Awaited<ReturnType<typeof createMember>>;
  try {
    outcome = await createMember(parsed.body);
  } catch {
    console.error("[app-people] create failed");
    return unknownOutcome();
  }
  if (!outcome.ok) return writerRefusal(outcome.status, outcome.body as Record<string, unknown>);
  const person = await rereadPerson(outcome.effects.id, auth.session.sanityId);
  return jsonNoStore({ person }, 201);
}
