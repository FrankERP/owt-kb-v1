// GET /api/app/v1/kids — the native app's «Oasis Kids» for every Kids member (ADR-0091 K1; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D1): `/kids`'s next 8 published Sundays with «Te toca»
// decided on the server. Everything after the guard lives in `appKidsRead.ts`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { getKids } from "@/app/utils/appKidsRead";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "member" } });
  if (!auth.ok) return auth.response;
  return getKids(auth.session);
}
