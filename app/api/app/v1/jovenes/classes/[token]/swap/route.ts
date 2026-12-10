// POST /api/app/v1/jovenes/classes/[token]/swap — «Cambiar con…» from the native planner (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D4f): `{rev, seenDate, with: {token, rev,
// seenDate}}` → `swapMinistryLessons`, the web route's writer, under both revisions. Wrapped in
// `withVerificationRunContext` because it can send email.

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { swapClasses } from "@/app/utils/appJovenesClassesDoor";
import { sendClassNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

async function postHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  const out = await swapClasses(auth.session, token, request);
  // Captured before the response; the callback never reads a class again.
  const classes = out.effects?.classNotices ?? null;
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

export const POST = withVerificationRunContext(postHandler);
