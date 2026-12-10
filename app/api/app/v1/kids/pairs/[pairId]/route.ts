// PATCH /api/app/v1/kids/pairs/[pairId] — edit a Kids pair from the native planner (ADR-0091 K2; spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md` D4c): only the fields sent (name, room, members as
// `app-kids` tokens, active), then `patchKidsPair`, the web route's writer. Wrapped because this file imports the
// write door.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { editPair } from "@/app/utils/appKidsDoor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

async function patchHandler(request: Request, { params }: { params: Promise<{ pairId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "kids", as: "manager" } });
  if (!auth.ok) return auth.response;
  const { pairId } = await params;
  return editPair(auth.session, pairId, request);
}

export const PATCH = withVerificationRunContext(patchHandler);
