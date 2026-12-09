// POST + DELETE /api/app/v1/me/push-device — the iPhone registers or forgets its FCM token (N-P1, spec
// `docs/superpowers/specs/2026-12-09-native-push-design.md` D4). Everything after the guard lives in
// `appPushDeviceDoor.ts` (which calls the one device writer). They send nothing, so they are not
// wrapped in `withVerificationRunContext`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { registerDevice, unregisterDevice } from "@/app/utils/appPushDeviceDoor";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  return registerDevice(auth.session, request);
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  return unregisterDevice(auth.session, request);
}
