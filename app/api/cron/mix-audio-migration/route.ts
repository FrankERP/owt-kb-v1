import { NextRequest, NextResponse } from "next/server";

import { bearerMatches } from "@/app/api/cron/member-private-migration/route";
import {
  parseMixMigrationBody,
  runMixMigration,
  type MixMigrationDeps,
  type MixReader,
  type MixWriter,
} from "@/app/utils/mixAudioMigration";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { writeClient } from "@/sanity/lib/serverClient";

// Moves rehearsal-mix audio references off the public posts (ADR-0097), called only by
// `.github/workflows/mix-audio-migration.yml`. The logic is in `app/utils/mixAudioMigration.ts`.
//
// Same arrangement as the member private data migration route, for the same reasons: production
// only (`CRON_SECRET` exists only there, and preview shares the dataset), POST with a JSON body (the
// options choose what gets written and must not land in access logs), the bearer in the header only,
// and an answer of counts (the workflow prints it into public Actions logs).
export const maxDuration = 60;

function realDeps(): MixMigrationDeps {
  return {
    // Published perspective with the token: the hidden documents are dotted.
    read: operationalClient as unknown as MixReader,
    write: writeClient as unknown as MixWriter,
  };
}

export async function handleMixMigration(req: Request, deps: () => MixMigrationDeps = realDeps): Promise<NextResponse> {
  if (!bearerMatches(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: false, error: "production_only" }, { status: 403 });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "body_not_json" }, { status: 400 });
  }
  const parsed = parseMixMigrationBody(raw);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  try {
    const answer = await runMixMigration(parsed.body, deps());
    return NextResponse.json(answer.body, { status: answer.status });
  } catch (err) {
    console.error("[mix-audio-migration] failed", err instanceof Error ? err.name : "error");
    return NextResponse.json({ ok: false, mode: parsed.body.mode, error: "internal" }, { status: 500 });
  }
}

export const POST = (req: NextRequest) => handleMixMigration(req);
