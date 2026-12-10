// POST /api/app/v1/admin/band-copy — the iPhone's «Copiar la banda» (N-SV1, spec
// `docs/superpowers/specs/2026-12-10-native-services-extras-design.md` D3, D4): exactly
// `{ source: { id, rev }, target: { id, rev } }`, passed unchanged to the web's copy writer
// (`copyInstrumentsCommit.ts`), which notifies the people the copy adds or drops on a published target.
// Admins only (`freshAdminAccess`).
//
// Wrapped like the web route (A3 §3: delivery evidence carries the verification run's markers); the
// handler's first statement is its guard.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { copyAppBand } from "@/app/utils/appBandCopyDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return copyAppBand(request, auth.session);
}
