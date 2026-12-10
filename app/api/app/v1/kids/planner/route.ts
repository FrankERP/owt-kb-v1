// GET /api/app/v1/kids/planner?month=YYYY-MM — «Planear Kids» on the native app (ADR-0091 K2; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D2): the month's saved Sundays (drafts included, through
// `kidsScheduleReads.ts`), the published history, the pairs and the Kids volunteers as `app-kids` tokens.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { getKidsPlanner } from "@/app/utils/appKidsRead";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "manager" } });
  if (!auth.ok) return auth.response;
  return getKidsPlanner(auth.session, new URL(request.url));
}
