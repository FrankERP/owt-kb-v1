// GET /api/app/v1/me/settings — «Tu perfil»'s one read (N-PF1 D2, spec
// `docs/superpowers/specs/2026-12-10-native-profile-design.md`): the person's own alias, email, photo,
// whether a password is set (a boolean, never the hash), theme, the five email switches RESOLVED through
// `wantsNotification`, the four push switches resolved as `sendPush` reads them (N-N1 D9), the calendar
// feed's state (signed URLs and what they carry, in words), their live devices on this deployment (the calling one marked
// `current`), and whether they signed in recently (D3).
// Answers `no-store`: the calendar URLs are per-person secrets (A9). Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { recentSignInState } from "@/app/appAuth/recentSignIn";
import { listLiveAppGrants } from "@/app/appAuth/grantStore";
import { loadCalendarFeedState } from "@/app/utils/calendarFeedState";
import { resolvedEmailPrefs } from "@/app/utils/notifyPrefs";
import { resolvedPushPrefs } from "@/app/utils/pushPrefs";
import { isThemePref } from "@/app/utils/themePref";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { serverClient } from "@/sanity/lib/serverClient";
import { MEMBER_PHOTO_VALUE, memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface SettingsRow {
  member_name: string | null;
  alias: string | null;
  email: string | null;
  photoUrl: string | null;
  hasPassword: boolean | null;
  themePref: unknown;
  notifPrefs: unknown;
}

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;

  let row: SettingsRow | null;
  try {
    // Through priv() (ADR-0095).
    row = resolveMemberPhotos(await serverClient.fetch<SettingsRow | null>(
      `*[_type == "teamMembers" && _id == $id][0]{
        ${memberFields(["member_name", "alias", "email"])},
        "photoUrl": ${MEMBER_PHOTO_VALUE},
        "hasPassword": defined(${priv("passwordHash")}) && ${priv("passwordHash")} != "",
        ${memberFields(["themePref", "notifPrefs"])}
      }`,
      { id: session.sanityId },
    ));
  } catch {
    return appUnavailableResponse();
  }
  if (!row) return appUnavailableResponse();

  const recent = await recentSignInState(session);
  if (!recent.ok) return recent.response;

  let calendar;
  try {
    calendar = await loadCalendarFeedState({ sanityId: session.sanityId });
  } catch {
    calendar = { kind: "unavailable" as const, message: "El calendario no está disponible en este momento." };
  }

  // A failed device list is shown as «no se pudo cargar», never as «no devices».
  const listed = await listLiveAppGrants(session.sanityId, session.origin);
  const devices = listed.ok
    ? listed.grants.map((g) => ({
        id: g._id,
        platform: g.label === "ios" || g.label === "android" ? g.label : null,
        createdAt: g.createdAt,
        lastUsedAt: g.lastRefreshAt,
        current: g._id === session.grantId,
      }))
    : null;

  return jsonNoStore({
    name: row.member_name ?? null,
    alias: row.alias ?? null,
    email: row.email ?? null,
    photoUrl: row.photoUrl ?? null,
    hasPassword: row.hasPassword === true,
    themePref: isThemePref(row.themePref) ? row.themePref : "system",
    emailPrefs: resolvedEmailPrefs(row.notifPrefs),
    pushPrefs: resolvedPushPrefs(row.notifPrefs),
    calendar:
      calendar.kind === "ready"
        ? { kind: "ready", urls: calendar.urls, preview: calendar.preview === true, intro: calendar.intro }
        : { kind: "unavailable", message: calendar.message },
    devices,
    recentSignIn: recent.recent,
    recentUntil: recent.until,
  });
}
