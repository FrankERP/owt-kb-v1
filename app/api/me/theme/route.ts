import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { setOwnTheme } from "@/app/utils/themePrefCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

/**
 * A member writes their own theme preference.
 *
 * Shaped after `app/api/me/notif-prefs/route.ts` — the repo's only other
 * member-writes-own-preference route — for its 401 / 400 / self-id-from-session
 * structure. (D7's named precedent is a different thing: the TextSizeControl /
 * textZoom / TextScaleBootstrap *plumbing*, followed elsewhere in Child E.)
 *
 * No `revalidate*` call, and that is deliberate. CLAUDE.md's cache invariant
 * covers routes that mutate CONTENT; `themePref` is per-member chrome that no ISR
 * page renders — `/me` carries `revalidate = 60` but the control initialises from
 * ThemeBootstrap's client-side fetch, not from the server-rendered page. Calling
 * revalidateServiceViews() here would invalidate the whole schedule for a colour.
 * Stated rather than omitted, because "a mutating route with no revalidate" is
 * exactly the shape that invariant exists to catch.
 */
export const PATCH = withVerificationRunContext(patchHandler);

async function patchHandler(req: NextRequest) {
  const session = await requireActiveSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // DELIBERATELY STRICTER THAN `PATCH /api/me`, which happily writes alias and
  // email to the impersonated member's record. This is not an inconsistency to
  // harmonise: impersonation rewrites `session.user.sanityId` to the target
  // (auth.ts:182), so without this a super-admin toggling the theme while
  // impersonating would persist it to SOMEONE ELSE's document from a UI action
  // that looks entirely local. A name correction is plausibly something an admin
  // makes on a member's behalf; their theme is not.
  if (session.user.isImpersonating) {
    return NextResponse.json(
      { error: "No theme writes while impersonating" },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => null) as { theme?: unknown } | null;
  const theme: unknown = body?.theme;

  // Self-write only: the id comes from the session, never from the body. Validation (the literal
  // set, `isThemePref`) and the write are `setOwnTheme` (`app/utils/themePrefCommit.ts`, N-PF1 D1),
  // shared with the native app's `POST /api/app/v1/me/theme`.
  const outcome = await setOwnTheme(session.user.sanityId, theme);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
