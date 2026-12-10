import "server-only";

import { writeClient } from "@/sanity/lib/serverClient";
import { isThemePref, VALID_THEMES, type ThemePref } from "@/app/utils/themePref";

/**
 * A member's own theme preference (`themePref`) — moved verbatim out of `PATCH /api/me/theme`
 * (N-PF1 D1); called by that route and by the native app's `POST /api/app/v1/me/theme`. One value
 * per person: the web and the phone follow the same choice.
 *
 * No `revalidate*`, deliberately: `themePref` is per-member chrome that no ISR page renders (see the
 * route's note). It sends nothing; listed in `DELIVERY_CAPABLE_IMPORTS` only because every `*Commit` is.
 */

export interface ThemeOutcome {
  status: number;
  body: Record<string, unknown>;
}

export async function setOwnTheme(memberId: string, theme: unknown): Promise<ThemeOutcome> {
  if (!isThemePref(theme)) {
    return { status: 400, body: { error: `theme must be one of: ${VALID_THEMES.join(", ")}` } };
  }
  await writeClient
    .patch(memberId)
    .set({ themePref: theme satisfies ThemePref })
    .commit();
  return { status: 200, body: { themePref: theme } };
}
