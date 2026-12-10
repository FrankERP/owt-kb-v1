// PATCH /api/app/v1/jovenes/classes/[token] — edit one class from the native planner (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D4b): the web's form with person tokens →
// `appJovenesClassesDoor.ts` reads the stored class, builds the web's `classBody` (keeping the responsable's key) and
// calls `updateMinistryEvent`, the web route's writer. A class's delete is J2a's `DELETE …/meetings/[token]` (D4g).
// Wrapped in `withVerificationRunContext` because it can send email.

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { updateClass } from "@/app/utils/appJovenesClassesDoor";
import { sendClassNotices, sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

async function patchHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  const out = await updateClass(auth.session, token, request);
  // Captured before the response; the callbacks never read the class again.
  const notices = out.effects?.notices ?? null;
  const classes = out.effects?.classNotices ?? null;
  if (notices) after(() => sendMinistryEventNotices(notices));
  if (classes) after(() => sendClassNotices(classes));
  return out.response;
}

export const PATCH = withVerificationRunContext(patchHandler);
