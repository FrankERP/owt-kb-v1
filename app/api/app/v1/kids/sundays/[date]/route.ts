// PUT /api/app/v1/kids/sundays/[date] — save one Kids Sunday from the native planner (ADR-0091 K2; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D4a): the day must be a Sunday and still be what the phone
// saw, then `saveKidsSunday`, the web route's writer. Wrapped because this file imports the write door, which
// reaches a `*Commit`; the Kids writers send nothing.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { saveSunday } from "@/app/utils/appKidsDoor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

async function putHandler(request: Request, { params }: { params: Promise<{ date: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "manager" } });
  if (!auth.ok) return auth.response;
  const { date } = await params;
  return saveSunday(auth.session, date, request);
}

export const PUT = withVerificationRunContext(putHandler);
