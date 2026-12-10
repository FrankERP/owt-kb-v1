// POST /api/app/v1/me/theme `{ theme: "system" | "light" | "dark" }` — the person's own theme (N-PF1 D7),
// through `setOwnTheme` (`themePrefCommit.ts`), the web's writer: one value per person, so the web
// follows it too. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { setOwnTheme } from "@/app/utils/themePrefCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;

  const raw = (await request.json().catch(() => null)) as { theme?: unknown } | null;
  const outcome = await setOwnTheme(auth.session.sanityId, raw?.theme);
  return jsonNoStore(outcome.body, outcome.status);
}
