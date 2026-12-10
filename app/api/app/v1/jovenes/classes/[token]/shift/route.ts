// /api/app/v1/jovenes/classes/[token]/shift — «No hubo clase: recorrer» from the native planner (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D3, D4e):
//   GET  — the preview by the web's own `shiftPreview` (moves as meeting tokens, collisions, a fresh marker);
//   POST {rev, seenDate, marker, moves} → `shiftMinistryLesson`, the web route's writer (its L3 handshake decides).
// Every handler is wrapped in `withVerificationRunContext`: this file imports the write door, which can send email.

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { shiftClass } from "@/app/utils/appJovenesClassesDoor";
import { getShiftPreview } from "@/app/utils/appJovenesClassesRead";
import { sendClassNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

async function getHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  return getShiftPreview(auth.session, token);
}

async function postHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  const out = await shiftClass(auth.session, token, request);
  // Captured before the response; the callback never reads a class again.
  const classes = out.effects?.classNotices ?? null;
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

export const GET = withVerificationRunContext(getHandler);
export const POST = withVerificationRunContext(postHandler);
