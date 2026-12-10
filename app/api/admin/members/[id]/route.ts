import { NextRequest, NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { deleteMember, patchMember } from "@/app/utils/memberCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// Wrapped because the module it calls is a `*Commit` (`srVerificationRunContext.test.ts` scans by
// import); a people write sends nothing, and an unmarked request behaves as before.
export const PATCH = withVerificationRunContext(patchHandler);
export const DELETE = withVerificationRunContext(deleteHandler);

/**
 * Edit a person. Everything after authorization is `patchMember` (`app/utils/memberCommit.ts`), which
 * the MCP `save_member_changes` shares: the same validation, plus D5 (a repeated email), D12 (a
 * repeated name or alias) and D6 (a renamed person's solver rules move with them, in one transaction).
 */
async function patchHandler(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // PATCH is super-admin only
  if (session.user.role !== "super-admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id } = await params;
  const outcome = await patchMember(id, await req.json(), session.user.sanityId ?? "");
  return NextResponse.json(outcome.body, { status: outcome.status });
}

async function deleteHandler(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // DELETE is super-admin only
  if (session.user.role !== "super-admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  // Everything after authorization is `deleteMember` (`memberCommit.ts`, N-PE1 D12), shared with the
  // native app's Personas door: the W9 pin, the delete, the referenced-person refusal and the pool cleanup.
  const outcome = await deleteMember(id);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
