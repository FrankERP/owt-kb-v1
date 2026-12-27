import { NextRequest } from "next/server";

import { serverClient } from "@/sanity/lib/serverClient";
import { MEMBER_ACCESS_PROJECTION, accessFromDoc, type MemberAccessDoc } from "@/app/utils/memberAccess";
import { feedScopeFromSearch, feedWindow, isCanonicalFeedSearch } from "@/app/utils/calendarFeed";
import { feedMinistries } from "@/app/utils/calendarFeedMinistries";
import { readFeedICS } from "@/app/utils/calendarFeedRead";
import {
  FEED_TOKEN_RE,
  calendarFeedDocId,
  feedSecret,
  hasReadToken,
  parseStoredGeneration,
  parseUrlGeneration,
  stripIcsSuffix,
  verifyFeedToken,
} from "@/app/utils/calendarFeedToken";

/**
 * GET /api/calendar/<memberId>/<generation>/<token>[.ics][?solo=mios] — a member's calendar
 * subscription (docs/superpowers/specs/2026-10-15-member-calendar-feed-design.md, ADR-0057).
 *
 * PUBLIC: calendar apps (Google's servers, iOS) fetch it with no session, so it is excluded from
 * the `proxy.ts` matcher and this handler is its own gate. The order is the contract (D3):
 *
 *   secret + read token configured → shapes → HMAC (NO I/O) → one combined read
 *   (member + stored generation) → active, with a ministry the feed carries, generation current →
 *   the reads of those ministries (`calendarFeedRead.ts`).
 *
 * A caller without a valid signature costs one HMAC and zero Sanity requests — the dataset is on
 * the Free plan and shared with the production app. Every refusal after the configuration checks
 * is the same 404.
 *
 * `getMemberAccess` is deliberately not used: its cache is keyed by the caller's id and never
 * evicted, and the feed needs a fresh answer anyway. Its projection and normalization ARE used, so
 * «disabled», a level and a group mean here what they mean to every guard: a person moved out of a
 * Jóvenes group stops receiving its meetings at the next uncached fetch.
 */
export const dynamic = "force-dynamic";

const plain = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
const NOT_FOUND = () => plain("Not found", 404);
const UNAVAILABLE = () => plain("Unavailable", 503);

type Gate = {
  member: MemberAccessDoc | null;
  generation?: unknown;
} | null;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ memberId: string; generation: string; token: string }> },
) {
  const secret = feedSecret();
  if (!secret || !hasReadToken()) return UNAVAILABLE();

  const { memberId, generation: rawGeneration, token: rawToken } = await params;
  const generation = parseUrlGeneration(rawGeneration);
  const token = stripIcsSuffix(rawToken ?? "");
  // ONE spelling per URL: the `.ics` suffix is required and the query is empty or exactly
  // `?solo=mios`. The edge cache keys on the full URL, so any other spelling would be a free way
  // for a URL holder to bypass it and spend uncached Sanity reads (spec D5 budget).
  if (!rawToken?.endsWith(".ics") || !isCanonicalFeedSearch(req.nextUrl.search)) return NOT_FOUND();
  if (!memberId || generation === null || !FEED_TOKEN_RE.test(token)) return NOT_FOUND();
  if (!verifyFeedToken(secret, memberId, generation, token)) return NOT_FOUND();
  // Next decodes dynamic params, so `%2Eics` or a percent-encoded token character would verify
  // too. Pin the RAW path to the one spelling `feedUrls` mints (still zero I/O), and refuse a bare
  // trailing `?` (its `search` is "" but the edge cache key may differ).
  const canonicalPath = `/api/calendar/${encodeURIComponent(memberId)}/${generation}/${token}.ics`;
  if (req.nextUrl.pathname !== canonicalPath) return NOT_FOUND();
  if (req.nextUrl.search === "" && req.url.includes("?")) return NOT_FOUND();

  let gate: Gate;
  try {
    gate = await serverClient.fetch<Gate>(
      `{
        "member": *[_type == "teamMembers" && _id == $id][0]${MEMBER_ACCESS_PROJECTION},
        "generation": *[_id == $feedId][0].generation
      }`,
      { id: memberId, feedId: calendarFeedDocId(memberId) },
    );
  } catch {
    return UNAVAILABLE();
  }
  const access = accessFromDoc(gate?.member ?? null);
  if (feedMinistries(access).length === 0) return NOT_FOUND(); // unknown, disabled or deleted too
  const stored = parseStoredGeneration(gate?.generation);
  if (stored === null) return UNAVAILABLE(); // a corrupt counter is refused, never read as 0
  if (stored !== generation) return NOT_FOUND();

  const scope = feedScopeFromSearch(req.nextUrl.searchParams);
  let ics: string;
  try {
    // The UID domain is never renamed (not even in the 2026-11-10 «Backstage» rename): a subscriber's
    // calendar matches events by UID, so a new one would show every service twice until the old copies age out.
    ics = await readFeedICS(access, memberId, scope, feedWindow(), "owt-backstage");
  } catch {
    return UNAVAILABLE(); // never a 200 with one ministry missing (`readFeedEvents`)
  }

  return new Response(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="owt.ics"',
      // Browsers and shared proxies: private. Vercel's edge: one hour, keyed by the full secret
      // URL (one spelling per URL, enforced above) — so a URL costs at most 24 uncached reads a
      // day, and a rotation takes effect within the hour (spec D5, post-approval change 2).
      "Cache-Control": "private, max-age=300",
      "Vercel-CDN-Cache-Control": "max-age=3600",
    },
  });
}
