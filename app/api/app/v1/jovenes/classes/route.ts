// /api/app/v1/jovenes/classes — «Clases del grupo» on the native planner (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D1, D4a):
//   GET  ?group=<id> — one group's class rosters (editor mode, the web page's window; marked days per ADR-0090);
//   POST {token, form} — create one class: the web's form with person tokens → `appJovenesClassesDoor.ts` builds the
//        web's `classBody` and calls `createMinistryEvent`, the web route's writer.
// Every handler is wrapped in `withVerificationRunContext`: this file imports the write door, which can send email.
// No `export const revalidate` (`ministryEventCoverage.test.ts`).

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { createClass } from "@/app/utils/appJovenesClassesDoor";
import { getClasses } from "@/app/utils/appJovenesClassesRead";
import type { DoorAnswer } from "@/app/utils/appJovenesPlannerDoor";
import { sendClassNotices, sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// The emails are awaited inside `after()`; each send may take its 20 s timeout (the web route's room).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function sent(out: DoorAnswer): Response {
  // Captured before the response; the callbacks never read the class again.
  const notices = out.effects?.notices ?? null;
  const classes = out.effects?.classNotices ?? null;
  if (notices) after(() => sendMinistryEventNotices(notices));
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  return getClasses(auth.session, new URL(request.url));
}

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  return sent(await createClass(auth.session, request));
}

export const GET = withVerificationRunContext(getHandler);
export const POST = withVerificationRunContext(postHandler);
