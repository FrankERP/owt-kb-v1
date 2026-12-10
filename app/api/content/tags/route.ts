import { NextRequest, NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { serverClient } from "@/sanity/lib/serverClient";
import { ensureTag } from "@/app/utils/songSaveCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export async function GET() {
  if (!await requireActiveManager()) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const tags = await serverClient.fetch(
    `*[_type == "tag"] | order(name asc) { _id, name, slug }`
  );

  return NextResponse.json(tags);
}

// Wrapped because the module it calls is a `*Commit` (`srVerificationRunContext.test.ts` scans by
// import); creating a tag sends nothing, and an unmarked request behaves as before.
export const POST = withVerificationRunContext(postHandler);

/**
 * Create a tag, or return the one with the same slug: `ensureTag` (`songSaveCommit.ts`, N-S1 D8), which
 * the iPhone's tag door calls too.
 */
async function postHandler(req: NextRequest) {
  if (!await requireActiveManager()) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    raw = null;
  }
  const outcome = await ensureTag(raw);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
