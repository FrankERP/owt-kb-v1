// POST /api/app/v1/me/email-prefs `{ emailAssigned?, emailRemoved?, emailRoleChanged?, emailSetlist?,
// emailProposals? }` — the person's own email switches (N-PF1 D2/D6), through `setOwnNotifPrefs`
// (`notifPrefsCommit.ts`), the web's writer. Only the five per-kind fields: anything else is a 400, so
// the phone never touches the legacy or push categories. Answers the five, resolved. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { EMAIL_PREF_FIELDS, setOwnNotifPrefs } from "@/app/utils/notifPrefsCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;

  const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return jsonNoStore({ error: "Cuerpo inválido." }, 400);
  }
  const allowed = new Set<string>(EMAIL_PREF_FIELDS);
  const keys = Object.keys(raw);
  if (keys.length === 0 || keys.some((k) => !allowed.has(k) || typeof raw[k] !== "boolean")) {
    return jsonNoStore({ error: "Preferencia no válida." }, 400);
  }

  const outcome = await setOwnNotifPrefs(auth.session.sanityId, raw);
  if (outcome.status !== 200) return jsonNoStore(outcome.body, outcome.status);
  return jsonNoStore(Object.fromEntries(EMAIL_PREF_FIELDS.map((f) => [f, outcome.body[f] === true])));
}
