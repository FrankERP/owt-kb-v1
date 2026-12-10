// POST /api/app/v1/jovenes/classes/[token]/done — «Hecho» from the native planner (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D4c): `{rev, seenDate, done}` →
// `appJovenesClassesDoor.ts` builds the web's `toggleDone` body from the STORED lesson and calls `updateMinistryEvent`.
// Wrapped in `withVerificationRunContext` because it imports the write door, which can send email.

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { setClassDone } from "@/app/utils/appJovenesClassesDoor";
import { sendClassNotices, sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

async function postHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  const out = await setClassDone(auth.session, token, request);
  // A «Hecho» flip owes nothing today (`differs` ignores `done`); both are sent anyway, as the web's PATCH route does,
  // if the writer ever says otherwise.
  const notices = out.effects?.notices ?? null;
  const classes = out.effects?.classNotices ?? null;
  if (notices) after(() => sendMinistryEventNotices(notices));
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

export const POST = withVerificationRunContext(postHandler);
