// GET /api/app/v1/jovenes — the native app's «Jóvenes» for every pastor (ADR-0091 J1; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-design.md`): Inicio, the Calendario and each meeting's page,
// read in MEMBER mode through the one reader (ADR-0081). Everything after the guard lives in `appJovenesDoor.ts`.
//
// No `export const revalidate` here on purpose: a file that imports the meetings' reader may not carry one
// (`ministryEventCoverage.test.ts`, R6) — the answer is one person's.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { getJovenes } from "@/app/utils/appJovenesDoor";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "member" } });
  if (!auth.ok) return auth.response;
  return getJovenes(auth.session);
}
