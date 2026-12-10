// POST /api/app/v1/kids/people/[token]/availability — a Kids manager marks a volunteer's days from the native planner
// (ADR-0091 K2; spec `docs/superpowers/specs/2026-12-10-native-kids-design.md` D4d): CHANGES by day applied to a fresh
// read, then `setKidsAvailability`, the web route's writer, with one re-apply on a lost race. Wrapped because this
// file imports the write door.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { saveAbsences } from "@/app/utils/appKidsDoor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

async function postHandler(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "manager" } });
  if (!auth.ok) return auth.response;
  const { token } = await params;
  return saveAbsences(auth.session, token, request);
}

export const POST = withVerificationRunContext(postHandler);
