// «Probar notificación» (N-P1, spec `docs/superpowers/specs/2026-12-09-native-push-design.md` D4): after the
// route's guard, one push to the CALLER's own live native devices (`sendTestPush`), answered as
// `{ok: true, sent, failures}` or `{ok: false, problem}`. Writes nothing except the send path's prune.

import "server-only";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { sendTestPush, type TestPushAnswer } from "@/app/utils/push";

export async function testPush(
  session: AppSession,
  send: (memberId: string) => Promise<TestPushAnswer> = sendTestPush,
): Promise<Response> {
  return jsonNoStore(await send(session.sanityId), 200);
}
