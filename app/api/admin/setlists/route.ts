import { NextRequest, NextResponse } from "next/server";

// The post-commit `after()` fan-out queues the debounced setlist notice and (from
// Task 11) hosts a sweep; give it room to finish past the response.
export const maxDuration = 60;

import { requireActiveManager } from "@/app/utils/authGuards";
import { isValidServiceDate } from "@/app/utils/serviceReadModel";
import { serviceError } from "@/app/utils/serviceMutation";
import { readSetlistEditor, readSpecialRoleForEditor, type EditorSetlistDoc } from "@/app/utils/setlistEditorRead";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { saveSetlist } from "@/app/utils/setlistSaveCommit";

function reject(res: { status: number; body: unknown }) {
  return NextResponse.json(res.body, { status: res.status });
}

const SERVICE_KINDS = ["sunday", "saturday", "special"] as const;
type ServiceKind = (typeof SERVICE_KINDS)[number];

// ── GET /api/admin/setlists?week=YYYY-MM-DD&type=sunday|saturday|special&roleId=ID
// Additive canonical read contract (A1 §4): the pre-existing `setlistId`,
// `songs` and `recentSongs` fields are preserved on every success branch, plus
// an explicit `targetState`. Request identity is validated BEFORE any target is
// queried, so a malformed/mismatched request is a 400 and never `targetState:
// "none"`. Ambiguity (duplicate / draft overlay / malformed record) is an
// explicit non-editable state, never an arbitrary `[0]` pick.
// A3 §3: outbound-delivery evidence emitted anywhere under this handler — including
// its post-commit `after()` fan-out — carries the in-flight verification run's markers.
// An unmarked ordinary request establishes nothing and behaves exactly as before.
export const GET = withVerificationRunContext(getHandler);

async function getHandler(req: NextRequest) {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // Restricted to admin and super-admin (not content-editor)
  if (session.user.role === "content-editor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = req.nextUrl;
  const week = searchParams.get("week");
  const rawType = searchParams.get("type");
  const roleId = searchParams.get("roleId");

  // ── 1. Request identity validation (before any target read) ───────────────
  if (!rawType || !(SERVICE_KINDS as readonly string[]).includes(rawType)) {
    return NextResponse.json(
      { error: "type must be one of sunday, saturday, special", code: "invalid_type" },
      { status: 400 },
    );
  }
  const type = rawType as ServiceKind;

  if (!isValidServiceDate(week)) {
    return NextResponse.json(
      { error: "week must be a valid YYYY-MM-DD service date", code: "invalid_service_date" },
      { status: 400 },
    );
  }
  const serviceDate: string = week;

  if (type === "special" && !roleId) {
    return NextResponse.json(
      { error: "roleId is required for a special service", code: "missing_role_id" },
      { status: 400 },
    );
  }

  try {
    // For a special service the role document IS the setlist target, so
    // resolving it both validates request identity and carries the content.
    // The read itself is `app/utils/setlistEditorRead.ts`, shared with the native
    // app's door (A-W5) so the two answer from the very same read.
    let specialRole: EditorSetlistDoc | null = null;
    if (type === "special" && roleId) {
      const resolved = await readSpecialRoleForEditor(roleId, serviceDate);
      if (!resolved.ok) {
        return NextResponse.json(
          resolved.code === "special_role_unresolved"
            ? { error: "roleId must resolve to exactly one canonical special_role", code: "special_role_unresolved" }
            : { error: "roleId does not match the requested service date", code: "special_role_date_mismatch" },
          { status: 400 },
        );
      }
      specialRole = resolved.role;
    }

    return NextResponse.json(await readSetlistEditor({ type, week: serviceDate, specialRole }));
  } catch (err) {
    console.error("[admin/setlists] canonical read failed:", err);
    return NextResponse.json({ error: "Setlist read failed" }, { status: 500 });
  }
}

/**
 * Manual live-setlist save (A2 §5).
 *
 * Body: `{ week, type, roleId?, observed, songs: [{ songId, play_key?, medley_tag?, leadIds? }] }`
 * where `observed` is A1's UNCHANGED observed state from the GET above.
 *
 * - An observed singleton requires the SAME target id and `_rev`.
 * - An observed `none` permits only deterministic creation at
 *   `featuredSongs.<week>` / `saturdarSongs.<week>` — the deterministic id is the
 *   mutex, so a concurrent creation loses with `409` instead of duplicating the
 *   target.
 * - A duplicate group, a raw `drafts.*` overlay, an invalid target, a stale
 *   identity/revision, or a concurrent creation all return `409` with NO write.
 * - A weekend save asserts/heartbeats the owned weekend target lock in the SAME
 *   transaction; a special save revision-guards the special role document.
 *
 * This handler authorizes and parses JSON only. Everything after that is
 * `saveSetlist` (`app/utils/setlistSaveCommit.ts`), the one setlist writer the MCP
 * `edit_setlist` tool calls too; its outcome's `body` and `status` are sent as-is.
 */
// A3 §3: outbound-delivery evidence emitted anywhere under this handler — including
// its post-commit `after()` fan-out — carries the in-flight verification run's markers.
// An unmarked ordinary request establishes nothing and behaves exactly as before.
export const PUT = withVerificationRunContext(putHandler);

async function putHandler(req: NextRequest) {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // Restricted to admin and super-admin (not content-editor)
  if (session.user.role === "content-editor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return reject(serviceError("invalid_request", { details: { issues: ["json"] } }));
  }
  const outcome = await saveSetlist(raw);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
