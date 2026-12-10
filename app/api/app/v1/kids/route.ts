// GET /api/app/v1/kids — the native app's «Oasis Kids» for every Kids member (ADR-0091 K1; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D1): `/kids`'s next 8 published Sundays with «Te toca»
// decided on the server. Everything after the guard lives in `appKidsRead.ts`. With `?month=YYYY-MM`, every published
// Sunday of the Calendario's window instead (N-C1, `appCalendarMonth.ts`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { getKids } from "@/app/utils/appKidsRead";
import { readCalendarMonth } from "@/app/utils/appCalendarMonth";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "member" } });
  if (!auth.ok) return auth.response;
  const asked = readCalendarMonth(request);
  if (!asked.ok) return asked.response;
  return getKids(auth.session, undefined, asked.month ? { from: asked.from, to: asked.to } : null);
}
