// POST /api/app/v1/kids/generate — «Generar mes» / «Otra opción» on the native app (ADR-0091 K2; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D3): `proposeKidsMonth` as the web route calls it.
// READ-ONLY: nothing is stored until a Sunday is saved.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { generateKids } from "@/app/utils/appKidsRead";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "manager" } });
  if (!auth.ok) return auth.response;
  return generateKids(auth.session, request);
}
