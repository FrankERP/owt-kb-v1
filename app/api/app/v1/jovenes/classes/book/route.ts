// POST /api/app/v1/jovenes/classes/book — «Nuevo libro» from the native planner (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D4d): `{form, tokens, from}` creates one chunk
// of at most 10 rows of the web's `bookRows`, each through `createMinistryEvent` with its own token and
// `announce: false`; the phone drives the chunks and resumes at `created`. Nothing is sent (a book is quiet). Wrapped
// in `withVerificationRunContext` because it imports the write door.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { createBook } from "@/app/utils/appJovenesClassesDoor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// A chunk of creates stays inside the door's 50 s budget (D4d).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  return (await createBook(auth.session, request)).response;
}

export const POST = withVerificationRunContext(postHandler);
