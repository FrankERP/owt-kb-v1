// The native app's «Editar setlist» doors (A-W5, spec `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md`):
// `GET` and `PUT /api/app/v1/admin/setlists/[roleId]`. Everything after each route's own guard
// (`requireAppSession(request, { needs: "manager" })` and the content-editor 403) lives here.
//
// D1 — the web's writer. The phone holds the whole list like `/admin`'s editor, so the save builds
//   the web editor's body and calls `saveSetlist` (`setlistSaveCommit.ts`), with its notices. It
//   adopts ONE gate from the chat's tool (E4: every song a published `post`), because no other gate
//   catches a song deleted between the read and the save.
// D3 — who. A canonical id (404 before any read), then ONE fresh access read: the token's level is
//   up to 30 s old.
// D4 — which target. The service names it: kind and week come from the stored role, never from the
//   phone. The phone's `date` must still be the role's date, or a weekend's `none` would CREATE a
//   setlist at a week the admin never saw.
// D6 — the gates, in order: body, role, the writer's own loader (observation first, then E1), E4,
//   leaders, the writer. Nothing is written before the writer runs.
// D7 — a throw from the writer is `outcome_unknown` (the commit may have landed); the phone settles
//   it by reading again, never by guessing.
//
// This module imports `saveSetlist`, so it is a delivery-capable import for the SR-verification scan
// (`DELIVERY_CAPABLE_IMPORTS`) and one of the writer's pinned callers (`serviceCommitCallers.test.ts`).

import "server-only";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import { isCanonicalDocumentId, storedRoleDate } from "@/app/utils/roleWriteRequest";
import { loadCanonicalRole, loadMemberNamesByIds, type StoredRole } from "@/app/utils/roleWriteOps";
import { loadSpecialSetlistTarget, loadWeekendSetlistTarget } from "@/app/utils/serviceWriteTargets";
import { compareObservedTarget, setlistTypeForKind } from "@/app/utils/setlistWriteRequest";
import { setlistContentState } from "@/app/utils/serviceReadModel";
import { serviceErrorStatus, type ServiceErrorCode } from "@/app/utils/serviceMutation";
import { saveSetlist } from "@/app/utils/setlistSaveCommit";
import { readSetlistEditor, readSpecialRoleForEditor, type SetlistEditorKind } from "@/app/utils/setlistEditorRead";
import { isWorshipNight } from "@/app/utils/serviceFormat";
import { leadSeatIds } from "@/app/utils/songLeads";
import { previousKeysFor } from "@/app/utils/songPreviousKeys";
import { derivePublishState } from "@/app/components/admin/serviceReadiness";
import { appServiceTitle } from "@/app/utils/appServices";
import { loadSongTitles } from "@/app/mcp/reads/songTitles";
import {
  APP_SETLIST_SAVE_BODY,
  appSetlistAnswer,
  buildAppSetlistEditor,
  editorSongIds,
  keyTooLongPosition,
  leadersOutsideRoster,
  setlistRefusal,
  setlistWriterBody,
  type AppSetlistAnswer,
} from "@/app/utils/appSetlistEdit";

const KIND_OF: Record<string, SetlistEditorKind> = {
  sunday_role: "sunday",
  saturday_role: "saturday",
  special_role: "special",
};

const send = (answer: AppSetlistAnswer) => jsonNoStore(answer.body, answer.status);

const writerRefusal = (code: ServiceErrorCode, details: unknown): AppSetlistAnswer => {
  const detail = details && typeof details === "object" ? (details as { detail?: unknown }).detail : undefined;
  return setlistRefusal(serviceErrorStatus(code), code, typeof detail === "string" ? { detail } : {});
};

/** Mexico City's today, as the server reckons it (CLAUDE.md invariant). */
function cdmxToday(): string {
  return new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
}

type Located =
  | { ok: true; role: StoredRole; kind: SetlistEditorKind; week: string }
  | { ok: false; response: Response };

/** D3 after the route's guard: the canonical id (before any read), then ONE fresh access read. */
async function admit(session: AppSession, roleId: string): Promise<Response | null> {
  if (!isCanonicalDocumentId(roleId)) return send(setlistRefusal(404, "not_found"));
  const fresh = await freshAdminAccess(session.sanityId);
  return fresh.ok ? null : fresh.response;
}

/** D4: the ONE canonical service role, its kind and its date. A failed read is a 503. */
async function locate(roleId: string): Promise<Located> {
  let lookup: Awaited<ReturnType<typeof loadCanonicalRole>>;
  try {
    lookup = await loadCanonicalRole(roleId);
  } catch {
    return { ok: false, response: appUnavailableResponse() };
  }
  const role = lookup.state === "single" ? lookup.role : null;
  const kind = role ? KIND_OF[role._type] : undefined;
  if (!role || !kind) return { ok: false, response: send(setlistRefusal(404, "not_found")) };
  const week = storedRoleDate(role);
  if (!week) return { ok: false, response: send(setlistRefusal(409, "integrity_conflict", { detail: "date" })) };
  return { ok: true, role, kind, week };
}

// ── GET: the editor's read (D5) ─────────────────────────────────────────────

export async function readAppSetlistEditor(session: AppSession, params: Promise<{ roleId: string }>): Promise<Response> {
  const { roleId } = await params;
  const refused = await admit(session, roleId);
  if (refused) return refused;
  const located = await locate(roleId);
  if (!located.ok) return located.response;
  const { role, kind, week } = located;
  const worshipNight = kind === "special" && isWorshipNight(role);
  try {
    let specialRole = null;
    if (kind === "special") {
      const resolved = await readSpecialRoleForEditor(roleId, week);
      // The role was just found by id; this is a race with a delete or a date change.
      if (!resolved.ok) return send(setlistRefusal(409, "integrity_conflict", { detail: resolved.code }));
      specialRole = resolved.role;
    }
    const read = await readSetlistEditor({ type: kind, week, specialRole });
    const outside = worshipNight ? leadersOutsideRoster(read) : [];
    const [names, previousKeys] = await Promise.all([
      loadMemberNamesByIds(outside),
      previousKeysFor(editorSongIds(read), cdmxToday()),
    ]);
    return jsonNoStore(
      buildAppSetlistEditor({
        role: {
          id: role._id,
          kind,
          date: week,
          title: appServiceTitle(kind, role.service_name),
          published: derivePublishState(role.published) === "published",
          worshipNight,
        },
        read,
        names,
        previousKeys,
      }),
    );
  } catch {
    return appUnavailableResponse();
  }
}

// ── PUT: the save (D6, D7) ──────────────────────────────────────────────────

export async function saveAppSetlistEdit(
  request: Request,
  session: AppSession,
  params: Promise<{ roleId: string }>,
): Promise<Response> {
  const { roleId } = await params;
  const refused = await admit(session, roleId);
  if (refused) return refused;

  // ── 2. The body, before any read ─────────────────────────────────────────
  const raw = await readJsonBody(request);
  if ("response" in raw) return send(setlistRefusal(400, "invalid_request"));
  const parsed = APP_SETLIST_SAVE_BODY.safeParse(raw.raw);
  if (!parsed.success) return send(setlistRefusal(400, "invalid_request"));
  const body = parsed.data;
  const longKey = keyTooLongPosition(body);
  if (longKey !== null) return send(setlistRefusal(400, "key_too_long", { position: longKey }));

  // ── 3. The role, and the date the phone read ─────────────────────────────
  const located = await locate(roleId);
  if (!located.ok) return located.response;
  const { role, kind, week } = located;
  if (body.date !== week) return send(setlistRefusal(409, "date_changed"));
  const worshipNight = kind === "special" && isWorshipNight(role);

  // ── 4–6. The stored content, the songs, the leaders ──────────────────────
  try {
    const setlistType = setlistTypeForKind(kind);
    const load = setlistType ? await loadWeekendSetlistTarget(setlistType, week) : await loadSpecialSetlistTarget(roleId, week);
    if (!load.ok) return send(writerRefusal(load.failure.code, load.failure.details));
    const { server, record } = load.target;
    // The observation first, as the writer and the chat's tool order it: a stale phone hears «stale».
    const mismatch = compareObservedTarget(body.observed, server);
    if (mismatch) return send(setlistRefusal(409, "stale_revision", { detail: mismatch }));

    // E1 and E4 answered by ONE song read, over the stored and the sent ids.
    const stored: unknown = record?.songs ?? [];
    const ids = new Set<string>();
    for (const item of Array.isArray(stored) ? stored : []) {
      const ref = (item as { song?: { _ref?: unknown } } | null)?.song?._ref;
      if (typeof ref === "string") ids.add(ref);
    }
    for (const row of body.songs) ids.add(row.songId);
    const titles = await loadSongTitles([...ids]);
    if (!titles.ok) return send(setlistRefusal(503, "unavailable"));
    if (setlistContentState(stored, (id) => titles.byId.has(id)) === "invalid") {
      return send(setlistRefusal(409, "invalid_content"));
    }
    const unknown = body.songs.findIndex((row) => !titles.byId.has(row.songId));
    if (unknown >= 0) return send(setlistRefusal(409, "unknown_song", { position: unknown + 1 }));

    const withLeaders = body.songs.findIndex((row) => (row.leadIds ?? []).length > 0);
    if (!worshipNight && withLeaders >= 0) return send(setlistRefusal(400, "leads_not_allowed", { position: withLeaders + 1 }));
    if (worshipNight) {
      const lead = leadSeatIds(role.Lead);
      const stale = body.songs.findIndex((row) => (row.leadIds ?? []).some((id) => !lead.has(id)));
      if (stale >= 0) return send(setlistRefusal(409, "lead_changed", { position: stale + 1 }));
    }
  } catch {
    return send(setlistRefusal(503, "unavailable"));
  }

  // ── 7. The writer ────────────────────────────────────────────────────────
  try {
    const outcome = await saveSetlist(setlistWriterBody(kind, week, roleId, body));
    return send(appSetlistAnswer(outcome));
  } catch {
    // The commit may have landed: the phone reads again before it says anything (D8).
    return send(setlistRefusal(503, "outcome_unknown"));
  }
}
