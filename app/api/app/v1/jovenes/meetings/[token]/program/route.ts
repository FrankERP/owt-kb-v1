// /api/app/v1/jovenes/meetings/[token]/program — the native program editor (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D3, D4):
//   GET   ?date=YYYY-MM-DD — the editor's fresh read (people bare, never a marked day);
//   PATCH the program lines (the web's form, person tokens) → `updateMinistryEventProgram`, the web route's writer.
// Every handler is wrapped in `withVerificationRunContext`: this file imports the write door, which can send email
// (the SR-verification scan reads route sources). No `export const revalidate` (`ministryEventCoverage.test.ts`).

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { saveProgram } from "@/app/utils/appJovenesPlannerDoor";
import { getProgram } from "@/app/utils/appJovenesPlannerRead";
import { sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// The emails are awaited inside `after()`; each send may take its 20 s timeout (the web route's room).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

async function getHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "member" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  return getProgram(auth.session, token, new URL(request.url));
}

async function patchHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "member" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  const out = await saveProgram(auth.session, token, request);
  // Captured before the response; the callback never reads the meeting again. A program write owes no class notice.
  const notices = out.effects?.notices ?? null;
  if (notices) after(() => sendMinistryEventNotices(notices));
  return out.response;
}

export const GET = withVerificationRunContext(getHandler);
export const PATCH = withVerificationRunContext(patchHandler);
