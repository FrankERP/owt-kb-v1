// GET /api/app/v1/jovenes/planner?month=YYYY-MM — the native app's «Planear Jóvenes» month (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D1): the page's own gate (`plansInMinistry`),
// read in EDITOR mode through the one reader (ADR-0081). Everything after the guard lives in `appJovenesPlannerRead.ts`.
//
// No `export const revalidate` here on purpose: a file that imports the meetings' reader may not carry one
// (`ministryEventCoverage.test.ts`, R6) — the answer is one person's.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { getPlanner } from "@/app/utils/appJovenesPlannerRead";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } });
  if (!auth.ok) return auth.response;
  return getPlanner(auth.session, new URL(request.url));
}
