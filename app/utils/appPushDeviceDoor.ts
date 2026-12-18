// The native app's push-device doors (N-P1, spec `docs/superpowers/specs/2026-12-09-native-push-design.md` D4).
// Everything after each route's guard (`requireAppSession(request, { needs: "self" })`) lives here.
//
//   POST   /api/app/v1/me/push-device {token, platform?} — register (or claim) this phone's FCM token
//          (`platform` is "ios" or "android"; the iPhone sends none, which reads as "ios")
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
  PUSH_PLATFORMS,
  PUSH_TOKEN_RE,
  registerPushDevice,
  type PushPlatform,
  unregisterPushDevice,
  type DeviceWriteResult,
} from "@/app/utils/appPushDeviceCommit";

const BodySchema = z.object({ token: z.string().regex(PUSH_TOKEN_RE), platform: z.enum(PUSH_PLATFORMS).optional() }).strict();
const DeleteSchema = z.object({ token: z.string().regex(PUSH_TOKEN_RE) }).strict();

export interface PushDeviceDoorDeps {
  register: (input: { memberId: string; grantId: string; origin: string; token: string; platform?: PushPlatform }) => Promise<DeviceWriteResult>;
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

async function bodyOf(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export async function registerDevice(session: AppSession, request: Request, deps: PushDeviceDoorDeps = defaultPushDeviceDoorDeps()): Promise<Response> {
  const parsed = BodySchema.safeParse(await bodyOf(request));
  if (!parsed.success) return invalid();
  const { token, platform } = parsed.data;
  const r = await deps.register({
    memberId: session.sanityId,
    grantId: session.grantId,
    origin: session.origin,
    token,
    // Omitted rather than defaulted here, so the iPhone's call is exactly what it was before Android.
    ...(platform ? { platform } : {}),
  });
  if (!r.ok) {
    console.error("[push-device] register failed");
    return appUnavailableResponse();
  }
  return jsonNoStore({ ok: true }, 200);
}

export async function unregisterDevice(session: AppSession, request: Request, deps: PushDeviceDoorDeps = defaultPushDeviceDoorDeps()): Promise<Response> {
  const parsed = DeleteSchema.safeParse(await bodyOf(request));
  if (!parsed.success) return invalid();
  const token = parsed.data.token;
  const r = await deps.unregister({ memberId: session.sanityId, token });
  if (!r.ok) {
    console.error("[push-device] unregister failed");
    return appUnavailableResponse();
  }
  return jsonNoStore({ ok: true }, 200);
}
