import { createHash, timingSafeEqual } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { prepareMemberPhoto } from "@/app/utils/memberPhotoCommit";
import { memberChecks } from "@/app/utils/memberPrivateChecks";
import {
  parseMigrationBody,
  runMigration,
  type MigrationDeps,
  type MigrationReader,
  type MigrationWriter,
} from "@/app/utils/memberPrivateMigration";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { dataset, projectId } from "@/sanity/env";
import { operationalClient, rawIntegrityClient } from "@/sanity/lib/operationalClient";
import { writeClient } from "@/sanity/lib/serverClient";

// The member private data migration (plan 2026-12-16-member-private-data §7), called only by
// `.github/workflows/member-private-migration.yml`. All the logic is in
// `app/utils/memberPrivateMigration.ts`; this handler checks the caller, the environment and the
// body, and wires the real clients in.
//
// WHY PRODUCTION ONLY: `CRON_SECRET` exists only on Production, and preview shares the production
// dataset (plan §2), so a second deployment able to run the move would only be a second way to run
// it by mistake. Any other `VERCEL_ENV` (or none) is refused before the body is read.
//
// WHY POST WITH A BODY, NEVER A QUERY: the options choose what gets written, and a query string
// lands in access logs; the bearer travels only in the header for the same reason (no `?secret=`
// fallback, unlike the older cron routes).
//
// `/api/cron/*` is excluded from the session matcher (`proxy.ts`, `routeMatcher.ts`): the bearer is
// this route's authentication.
export const maxDuration = 60;

/** Constant-time bearer check; fails closed when the secret is not configured. */
export function bearerMatches(header: string | null, configured: string | undefined): boolean {
  if (!configured) return false;
  const presented = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!presented) return false;
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(configured).digest();
  return timingSafeEqual(a, b);
}

const CDN_ORIGIN = "https://cdn.sanity.io/";
/** A stored member photo is at most 5 MB (`PHOTO_MAX_BYTES`); anything larger is not one. */
const MAX_FETCH_BYTES = 10 * 1024 * 1024;

/** The bytes of a Sanity CDN asset. Only the CDN: the URL comes from the dataset, never from the caller. */
async function fetchBytes(url: string): Promise<Uint8Array> {
  if (!url.startsWith(CDN_ORIGIN)) throw new Error("not a Sanity CDN URL");
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_FETCH_BYTES) throw new Error("too large");
  return buf;
}

/** The status a server-side GET of a deleted asset's CDN URL answers (purge's check). */
async function fetchStatus(url: string): Promise<number> {
  if (!url.startsWith(CDN_ORIGIN)) return 0;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  await res.body?.cancel().catch(() => {});
  return res.status;
}

function realDeps(): MigrationDeps {
  return {
    // Members, profiles and backups are read in the published perspective, with the token (§7).
    read: operationalClient as unknown as MigrationReader,
    raw: rawIntegrityClient as unknown as MigrationReader,
    write: writeClient as unknown as MigrationWriter,
    preparePhoto: prepareMemberPhoto,
    fetchBytes,
    fetchStatus,
    env: process.env,
    now: () => new Date(),
    random: Math.random,
    projectId,
    dataset,
    // `writecheck` and `selfcheck` call the app's own read paths and writer helper, which use the
    // Sanity clients directly (`app/utils/memberPrivateChecks.ts`).
    checks: memberChecks,
  };
}

/** The handler, with its dependencies injectable for the route tests. */
export async function handleMigration(req: Request, deps: () => MigrationDeps = realDeps): Promise<NextResponse> {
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
  const parsed = parseMigrationBody(raw);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  try {
    const answer = await runMigration(parsed.body, deps());
    return NextResponse.json(answer.body, { status: answer.status });
  } catch (err) {
    // The error's message can carry an id or a value; the log line names only its kind.
    console.error("[member-private-migration] failed", err instanceof Error ? err.name : "error");
    return NextResponse.json({ ok: false, mode: parsed.body.mode, error: "internal" }, { status: 500 });
  }
}

// WHY THE RUN CONTEXT: the route imports `memberPhotoCommit` (for `prepareMemberPhoto` only), and the
// checks module reads the notification audiences, which puts it in the SR-verification scan
// (`deliveryCapableImports.ts`). It delivers nothing; the wrapper is transparent and keeps the scan's
// rule simple.
export const POST = withVerificationRunContext((req: NextRequest) => handleMigration(req));
