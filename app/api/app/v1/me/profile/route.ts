// POST /api/app/v1/me/profile `{ alias?, email? }` — the person's own alias and login email (N-PF1 D2).
// The writer is `patchOwnProfile` (`memberCommit.ts`, ADR-0082), the same as the web's `PATCH /api/me`.
//
// D3: an email that DIFFERS from the stored one (both trimmed and lower-cased, as the writer stores it)
// needs a sign-in in the last 10 minutes (`requireRecentSignIn`, 403 `reauth_required`). An empty email
// is dropped first, as the writer ignores it. Without a recent sign-in an unchanged email is STRIPPED
// before the write, so a change made elsewhere between this read and the writer's is never written back.
// The answer carries only `alias` and `email` — never the stored document. Wrapped (D1: a `*Commit` import).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { patchOwnProfile } from "@/app/utils/memberCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { serverClient } from "@/sanity/lib/serverClient";
import { priv } from "@/app/utils/memberPrivateGroq";

export const dynamic = "force-dynamic";

const normalizedEmail = (value: unknown): string => (typeof value === "string" ? value.trim().toLowerCase() : "");

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;

  const raw = (await request.json().catch(() => null)) as { alias?: unknown; email?: unknown } | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return jsonNoStore({ error: "Cuerpo inválido." }, 400);
  }

  const input: { alias?: string; email?: string } = {};
  if (typeof raw.alias === "string") input.alias = raw.alias;

  const wanted = normalizedEmail(raw.email);
  if (wanted) {
    let stored: string | null;
    try {
      // The profile holds a moved member's email (ADR-0095); the stub has none after the seal.
      stored = await serverClient.fetch<string | null>(
        `*[_type == "teamMembers" && _id == $id][0]{ "email": ${priv("email")} }.email`, {
        id: session.sanityId,
      });
    } catch {
      return appUnavailableResponse();
    }
    if (wanted !== normalizedEmail(stored)) {
      const recent = await requireRecentSignIn(session);
      if (!recent.ok) return recent.response;
      input.email = raw.email as string;
    }
  }

  if (Object.keys(input).length === 0) {
    return jsonNoStore({ error: "No hay cambios que guardar." }, 400);
  }

  const outcome = await patchOwnProfile(session.sanityId, input);
  if (!outcome.ok) return jsonNoStore(outcome.body, outcome.status);
  const doc = outcome.body as { alias?: unknown; email?: unknown };
  return jsonNoStore({
    alias: typeof doc.alias === "string" ? doc.alias : null,
    email: typeof doc.email === "string" ? doc.email : null,
  });
}
