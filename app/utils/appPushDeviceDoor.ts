// The native app's push-device doors (N-P1, spec `docs/superpowers/specs/2026-12-09-native-push-design.md` D4).
// Everything after each route's guard (`requireAppSession(request, { needs: "self" })`) lives here.
//
//   POST   /api/app/v1/me/push-device {token} — register (or claim) this phone's FCM token
//   DELETE /api/app/v1/me/push-device {token} — forget it, only if the caller owns it
//
// They SEND nothing (no import reaches a transport), so their route is not wrapped in
// `withVerificationRunContext`; «Probar notificación» is `appPushTestDoor.ts`.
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

const BodySchema = z.object({ token: z.string().regex(PUSH_TOKEN_RE) }).strict();

export interface PushDeviceDoorDeps {
  register: (input: { memberId: string; grantId: string; origin: string; token: string }) => Promise<DeviceWriteResult>;
  unregister: (input: { memberId: string; token: string }) => Promise<DeviceWriteResult>;
}

export function defaultPushDeviceDoorDeps(): PushDeviceDoorDeps {
  return {
    register: (input) => registerPushDevice(input),
    unregister: (input) => unregisterPushDevice(input),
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

export async function registerDevice(session: AppSession, request: Request, deps: PushDeviceDoorDeps = defaultPushDeviceDoorDeps()): Promise<Response> {
  const token = await tokenOf(request);
  if (token === null) return invalid();
  const r = await deps.register({ memberId: session.sanityId, grantId: session.grantId, origin: session.origin, token });
  if (!r.ok) {
    console.error("[push-device] register failed");
    return appUnavailableResponse();
  }
  return jsonNoStore({ ok: true }, 200);
}

export async function unregisterDevice(session: AppSession, request: Request, deps: PushDeviceDoorDeps = defaultPushDeviceDoorDeps()): Promise<Response> {
  const token = await tokenOf(request);
  if (token === null) return invalid();
  const r = await deps.unregister({ memberId: session.sanityId, token });
  if (!r.ok) {
    console.error("[push-device] unregister failed");
    return appUnavailableResponse();
  }
  return jsonNoStore({ ok: true }, 200);
}
