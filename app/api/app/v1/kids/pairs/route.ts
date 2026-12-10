// POST /api/app/v1/kids/pairs — create a Kids pair from the native planner (ADR-0091 K2; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D4b): two `app-kids` tokens reversed over the fresh Kids
// roster, then `createKidsPair`, the web route's writer. Wrapped because this file imports the write door.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { createPair } from "@/app/utils/appKidsDoor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "manager" } });
  if (!auth.ok) return auth.response;
  return createPair(auth.session, request);
}

export const POST = withVerificationRunContext(postHandler);
