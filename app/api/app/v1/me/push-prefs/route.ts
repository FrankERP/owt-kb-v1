// POST /api/app/v1/me/push-prefs `{ assignments?, proposals?, reminders?, setlist?, jovenes…? }` — the person's
// own push switches (Alabanza's four; N-N2 adds Jóvenes' five, `JOVENES_PUSH_FIELDS`) (N-N1 D9, spec `docs/superpowers/specs/2026-12-11-member-notices-design.md`), through
// `setOwnNotifPrefs` (`notifPrefsCommit.ts`), the web's writer (`setlist: true|false` is stored
// `"all"|"off"`). Booleans only: any other key, a non-boolean or an empty body is a 400, so the phone never
// touches the email fields through it (`email-prefs` keeps refusing these four). Answers every switch, resolved
// as `sendPush` reads them (`resolvedPushPrefs`). A switch decides only whether the phone buzzes; the aviso
// is kept either way (D2). Wrapped (`notifPrefsCommit` is a `*Commit`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { setOwnNotifPrefs } from "@/app/utils/notifPrefsCommit";
import { PUSH_PREF_FIELDS } from "@/app/utils/pushPrefs";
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
  const allowed = new Set<string>(PUSH_PREF_FIELDS);
  const keys = Object.keys(raw);
  if (keys.length === 0 || keys.some((k) => !allowed.has(k) || typeof raw[k] !== "boolean")) {
    return jsonNoStore({ error: "Preferencia no válida." }, 400);
  }

  const outcome = await setOwnNotifPrefs(auth.session.sanityId, raw);
  if (outcome.status !== 200) return jsonNoStore(outcome.body, outcome.status);
  return jsonNoStore(Object.fromEntries(PUSH_PREF_FIELDS.map((f) => [f, outcome.body[f] === true])));
}
