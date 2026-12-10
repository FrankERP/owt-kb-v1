// POST /api/app/v1/me/password `{ current?, next }` — set or change the person's own password (N-PF1 D2).
// ALWAYS needs a sign-in in the last 10 minutes first (D3, `requireRecentSignIn`, 403 `reauth_required`),
// then `setOwnPassword` (`memberPasswordCommit.ts`), the web's writer: 8+ characters, the current password
// when one is stored, five wrong answers per 15 minutes (429), a pinned hash write. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { setOwnPassword } from "@/app/utils/memberPasswordCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;

  const recent = await requireRecentSignIn(session);
  if (!recent.ok) return recent.response;

  const raw = (await request.json().catch(() => null)) as { current?: unknown; next?: unknown } | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return jsonNoStore({ error: "Cuerpo inválido." }, 400);
  }
  const outcome = await setOwnPassword(session.sanityId, {
    currentPassword: raw.current,
    newPassword: raw.next,
  });
  return jsonNoStore(outcome.body, outcome.status);
}
