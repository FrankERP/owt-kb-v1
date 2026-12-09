// The native app's push doors (N-P1, spec `docs/superpowers/specs/2026-12-09-native-push-design.md` D4).
// Everything after each route's guard (`requireAppSession(request, { needs: "self" })`) lives here.
//
//   POST   /api/app/v1/me/push-device {token} — register (or claim) this phone's FCM token
//   DELETE /api/app/v1/me/push-device {token} — forget it, only if the caller owns it
//   POST   /api/app/v1/me/push-test           — «Probar notificación»: the caller's own devices only
//
// Member, grant and origin come from the session, never from the body. Nothing here logs a token.

import "server-only";

import { z } from "zod";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import {
  PUSH_TOKEN_RE,
  registerPushDevice,
  unregisterPushDevice,
  type DeviceWriteResult,
} from "@/app/utils/appPushDeviceCommit";
import { sendTestPush, type TestPushAnswer } from "@/app/utils/push";

const BodySchema = z.object({ token: z.string().regex(PUSH_TOKEN_RE) }).strict();

export interface PushDoorDeps {
  register: (input: { memberId: string; grantId: string; origin: string; token: string }) => Promise<DeviceWriteResult>;
  unregister: (input: { memberId: string; token: string }) => Promise<DeviceWriteResult>;
  test: (memberId: string) => Promise<TestPushAnswer>;
}

export function defaultPushDoorDeps(): PushDoorDeps {
  return {
    register: (input) => registerPushDevice(input),
    unregister: (input) => unregisterPushDevice(input),
    test: (memberId) => sendTestPush(memberId),
  };
}

function invalid(): Response {
  return jsonNoStore({ error: "invalid_request" }, 400);
}

async function tokenOf(request: Request): Promise<string | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return null;
  }
  const parsed = BodySchema.safeParse(raw);
  return parsed.success ? parsed.data.token : null;
}

export async function registerDevice(session: AppSession, request: Request, deps: PushDoorDeps = defaultPushDoorDeps()): Promise<Response> {
  const token = await tokenOf(request);
  if (token === null) return invalid();
  const r = await deps.register({ memberId: session.sanityId, grantId: session.grantId, origin: session.origin, token });
  if (!r.ok) {
    console.error("[push-device] register failed");
    return appUnavailableResponse();
  }
  return jsonNoStore({ ok: true }, 200);
}

export async function unregisterDevice(session: AppSession, request: Request, deps: PushDoorDeps = defaultPushDoorDeps()): Promise<Response> {
  const token = await tokenOf(request);
  if (token === null) return invalid();
  const r = await deps.unregister({ memberId: session.sanityId, token });
  if (!r.ok) {
    console.error("[push-device] unregister failed");
    return appUnavailableResponse();
  }
  return jsonNoStore({ ok: true }, 200);
}

export async function testPush(session: AppSession, deps: PushDoorDeps = defaultPushDoorDeps()): Promise<Response> {
  const answer = await deps.test(session.sanityId);
  return jsonNoStore(answer, 200);
}
