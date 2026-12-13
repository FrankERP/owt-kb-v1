import "server-only";

// MA1 (spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` D3, D4, D8): the member-side
// doors after each route's guard. The member is always the session's; the surface is the route's constant; the
// body carries at most `opened` (a role id). Fire-and-forget for the clients: a failure never shows an error.
//
//   POST /api/app/v1/me/activity          {} | { opened }   → 204 (written, unchanged or ignored alike)
//   GET  /api/app/v1/me/activity-notice                     → { show }
//   POST /api/app/v1/me/activity-notice                     → { ok: true } | 503
//   and the web's service-view and notice routes, which share the parsing and the answers.

import { z } from "zod";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { readActivityNoticeShown, recordMemberActivity, type RecordOutcome } from "@/app/utils/memberActivityCommit";
import { ROLE_ID_RE, type ActivityEvent } from "@/app/utils/memberActivityModel";

const AppBody = z.object({ opened: z.string().regex(ROLE_ID_RE).optional() }).strict();
const WebViewBody = z.object({ roleId: z.string().regex(ROLE_ID_RE) }).strict();

/** The app door's body: `{}` or `{ opened }`; anything else is null (400). An empty body reads as `{}`. */
export async function parseAppActivityBody(request: Request): Promise<ActivityEvent | null> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return null;
  }
  let raw: unknown = {};
  if (text.trim() !== "") {
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
  }
  const parsed = AppBody.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data.opened === undefined ? {} : { opened: parsed.data.opened };
}

/** The web service-view body: `{ roleId }`; anything else is null (400). */
export async function parseWebServiceViewBody(request: Request): Promise<string | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return null;
  }
  const parsed = WebViewBody.safeParse(raw);
  return parsed.success ? parsed.data.roleId : null;
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export interface ActivityDoorDeps {
  record: (memberId: string, event: ActivityEvent & { surface: "web" | "app" }) => Promise<RecordOutcome>;
  noticeShown: (memberId: string) => Promise<boolean>;
}

export function defaultActivityDoorDeps(): ActivityDoorDeps {
  return {
    record: (memberId, input) => recordMemberActivity(memberId, input),
    noticeShown: (memberId) => readActivityNoticeShown(memberId),
  };
}

/** POST /api/app/v1/me/activity (after the worship-member guard). */
export async function appRecordActivity(
  session: AppSession,
  request: Request,
  deps: ActivityDoorDeps = defaultActivityDoorDeps(),
): Promise<Response> {
  const event = await parseAppActivityBody(request);
  if (event === null) return jsonNoStore({ error: "invalid_request" }, 400);
  await deps.record(session.sanityId, { ...event, surface: "app" });
  return noContent();
}

/** GET …/activity-notice: `{ show }`, false on any failure. */
export async function activityNoticeAnswer(memberId: string, deps: ActivityDoorDeps = defaultActivityDoorDeps()): Promise<Response> {
  let show = false;
  try {
    show = await deps.noticeShown(memberId);
  } catch {
    show = false;
  }
  return jsonNoStore({ show }, 200);
}

/** POST …/activity-notice: the dismissal. 503 when it did not save, so the client keeps the notice open. */
export async function dismissActivityNotice(
  memberId: string,
  surface: "web" | "app",
  deps: ActivityDoorDeps = defaultActivityDoorDeps(),
): Promise<Response> {
  const outcome = await deps.record(memberId, { noticeSeen: true, surface });
  if (outcome === "written" || outcome === "unchanged") return jsonNoStore({ ok: true }, 200);
  return appUnavailableResponse();
}
