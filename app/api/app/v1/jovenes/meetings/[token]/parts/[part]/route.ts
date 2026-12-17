// PATCH /api/app/v1/jovenes/meetings/[token]/parts/[part] — «Mi parte» from the native app (ADR-0091 J1; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-design.md` D3). The app's door to the SAME writer the web's
// `PATCH /api/ministries/[ministry]/events/[token]/parts/[part]` calls (`updateMinistryEventPart`, ADR-0089 W10):
// who may fill which part, the stored revision, the one-line change to `program` and the emails it owes are the
// writer's, unchanged. This handler adds only:
//
//  1. `requireAppSession` (a Jóvenes member, or a super-admin), then the rollout (404, before the body);
//  2. the body narrowed to the four keys the writer reads (`_rev`, `note`, `music`, `helpers`); anything that is
//     not a JSON object goes on as `null`, so the writer answers `invalid_body`;
//  3. the notices in `after()`, captured before the response, exactly as the web route;
//  4. the answer translated: `{ ok, rev }` and fixed codes, never the meeting's dotted id; a writer that
//     finds the person inactive answers `account_disabled` like every app door; a throw is 503 (unknown outcome).
//
// Wrapped in `withVerificationRunContext` because it can send email (the SR-verification scan); no `revalidate`
// export (it reaches the meetings' reader through the writer, `ministryEventCoverage.test.ts`).

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore, inactiveAppResponse } from "@/app/appAuth/responses";
import { jovenesRolloutClosed } from "@/app/utils/appJovenesDoor";
import { EVENT_ERROR, updateMinistryEventPart } from "@/app/utils/ministryEventCommit";
import { sendMinistryEventNotices } from "@/app/utils/ministryEventNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// The emails are awaited inside `after()`; each send may take its 20 s timeout (the web route's room).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** The only keys the writer reads (E6); the door forwards these and nothing else. */
const PART_BODY_KEYS = ["_rev", "note", "music", "helpers"] as const;

/** Spanish for the writer's 400 codes (D3). */
const INVALID_WORDS: Record<string, string> = {
  [EVENT_ERROR.invalidPart]: "Revisa lo que escribiste.",
  [EVENT_ERROR.nothingToUpdate]: "No hay cambios que guardar.",
  [EVENT_ERROR.revRequired]: "Vuelve a abrir la reunión e intenta de nuevo.",
  [EVENT_ERROR.invalidBody]: "Vuelve a abrir la reunión e intenta de nuevo.",
  [EVENT_ERROR.invalidProgram]: "La reunión ya tiene demasiadas partes; avísale a quien la organiza.",
};
const NOT_SAVED = "No se pudo guardar.";

/** The request's JSON narrowed to the writer's four keys, or `null` when it is not a JSON object. */
async function partBody(request: Request): Promise<Record<string, unknown> | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const k of PART_BODY_KEYS) if (Object.hasOwn(raw, k)) out[k] = (raw as Record<string, unknown>)[k];
  return out;
}

function errorText(body: unknown): string | null {
  const e = (body as { error?: unknown } | null)?.error;
  return typeof e === "string" ? e : null;
}

async function patchHandler(
  request: Request,
  { params }: { params: Promise<{ token: string; part: string }> },
): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "jovenes", as: "member" } });
  if (!auth.ok) return auth.response;
  const closed = jovenesRolloutClosed(auth.session);
  if (closed) return closed;

  const { token, part } = await params;
  const body = await partBody(request);

  let outcome: Awaited<ReturnType<typeof updateMinistryEventPart>>;
  try {
    outcome = await updateMinistryEventPart(auth.session.sanityId, "jovenes", token, part, body);
  } catch (err) {
    console.error("[app/v1/jovenes/parts] write failed", err instanceof Error ? err.name : "unknown");
    return appUnavailableResponse();
  }

  if (outcome.ok) {
    // Captured before the response; the callback never reads the meeting again.
    const notices = outcome.effects.notices;
    if (notices) after(() => sendMinistryEventNotices(notices));
    return jsonNoStore({ ok: true, rev: outcome.effects.rev });
  }

  const error = errorText(outcome.body);
  switch (outcome.status) {
    case 404:
      return jsonNoStore({ error: "gone" }, 404);
    case 409:
      return jsonNoStore({ error: "stale" }, 409);
    case 403:
      if (error === EVENT_ERROR.inactive || error === EVENT_ERROR.deleted) return inactiveAppResponse({ deleted: error === EVENT_ERROR.deleted });
      return jsonNoStore({ error: "part_forbidden", message: error === EVENT_ERROR.partForbidden ? error : NOT_SAVED }, 403);
    case 400:
      return jsonNoStore({ error: error ?? "invalid", message: (error && Object.hasOwn(INVALID_WORDS, error) ? INVALID_WORDS[error] : null) ?? NOT_SAVED }, 400);
    default:
      return jsonNoStore({ error: "not_saved", message: NOT_SAVED }, outcome.status >= 500 ? 503 : outcome.status);
  }
}

export const PATCH = withVerificationRunContext(patchHandler);
