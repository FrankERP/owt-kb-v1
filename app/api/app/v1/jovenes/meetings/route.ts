// POST /api/app/v1/jovenes/meetings — create a Jóvenes meeting from the native planner (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D4): the phone sends the web's form with
// person tokens; `appJovenesPlannerDoor.ts` builds the web's body and calls `createMinistryEvent`, the web route's
// writer. Wrapped in `withVerificationRunContext` because it can send email; the notices go out in `after()`, as
// the web route's.

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { createMeeting, type DoorAnswer } from "@/app/utils/appJovenesPlannerDoor";
import { sendClassNotices, sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// The emails are awaited inside `after()`; each send may take its 20 s timeout (the web route's room).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function sent(out: DoorAnswer): Response {
  // Captured before the response; the callbacks never read the meeting again.
  const notices = out.effects?.notices ?? null;
  const classes = out.effects?.classNotices ?? null;
  if (notices) after(() => sendMinistryEventNotices(notices));
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  return sent(await createMeeting(auth.session, request));
}

export const POST = withVerificationRunContext(postHandler);
