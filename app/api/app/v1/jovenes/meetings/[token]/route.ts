// /api/app/v1/jovenes/meetings/[token] — one Jóvenes meeting for the native app (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D3b, D4):
//   GET    ?date=YYYY-MM-DD — the meeting in the web meeting page's mode (drafts for a planner), J1's body shape;
//   PATCH  the planner's edit (the web's form, person tokens) → `updateMinistryEvent`;
//   DELETE under the revision the phone saw → `deleteMinistryEvent`.
// Every handler is wrapped in `withVerificationRunContext`: this file imports the write door, which can send email
// (the SR-verification scan reads route sources). No `export const revalidate` (`ministryEventCoverage.test.ts`).

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { deleteMeeting, updateMeeting, type DoorAnswer } from "@/app/utils/appJovenesPlannerDoor";
import { getMeeting } from "@/app/utils/appJovenesPlannerRead";
import { sendClassNotices, sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// The emails are awaited inside `after()`; each send may take its 20 s timeout (the web route's room).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

function sent(out: DoorAnswer): Response {
  // Captured before the response; the callbacks never read the meeting again.
  const notices = out.effects?.notices ?? null;
  const classes = out.effects?.classNotices ?? null;
  if (notices) after(() => sendMinistryEventNotices(notices));
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

async function getHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "member" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  return getMeeting(auth.session, token, new URL(request.url));
}

async function patchHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  return sent(await updateMeeting(auth.session, token, request));
}

async function deleteHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  return sent(await deleteMeeting(auth.session, token, request));
}

export const GET = withVerificationRunContext(getHandler);
export const PATCH = withVerificationRunContext(patchHandler);
export const DELETE = withVerificationRunContext(deleteHandler);
