// POST /api/app/v1/me/push-test — «Probar notificación» (N-P1, spec
// `docs/superpowers/specs/2026-12-09-native-push-design.md` D4): one push to the CALLER's own live native
// devices, no body. A route that can send, so the handler is wrapped in `withVerificationRunContext` and its
// first statement is the guard (the W1 addendum's shape, `appAuthStatic.test.ts`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { testPush } from "@/app/utils/appPushTestDoor";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  return testPush(auth.session);
}
