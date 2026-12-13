// GET + POST /api/app/v1/me/availability — the iPhone's «Mi disponibilidad» (M-D1, spec
// `docs/superpowers/specs/2026-12-08-native-my-availability-design.md`): the member's OWN days they cannot
// serve, read and saved by changes. Everything after the guard lives in `myAvailabilityDoor.ts`; the POST
// writes through `memberAvailabilityCommit.ts`, the web PATCH's writer.
//
// Guard: any active member (`needs: "self"`, ministry-neutral, as the web page). Both handlers are wrapped
// in `withVerificationRunContext`: this file imports the availability proposals' member trigger
// (`memberTick`, ADR-0079), which may email admins after a save, so the SR-verification scan requires every
// request-taking handler here to carry the run's markers (A-M5's shape, `appAuthStatic.test.ts`).

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { memberTick } from "@/app/utils/availabilityFixCommit";
import { recordAppActivityIfWorship } from "@/app/utils/memberActivityGate";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { getMyAvailability, saveMyAvailability } from "@/app/utils/myAvailabilityDoor";

// The member trigger runs in `after()` and may sweep this member's conflicts (ADR-0079): the web PATCH's room.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  return getMyAvailability(auth.session);
}

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const startedAt = Date.now();
  const memberId = auth.session.sanityId;
  const { response, delta } = await saveMyAvailability(auth.session, request);
  // As the web PATCH: a date this member serves on, added or cleared, may open a sweep of THIS member's
  // conflicts. After the response; a failure is logged, never answered.
  if (delta && (delta.added.length || delta.removed.length)) {
    const { added: addedDates, removed: removedDates } = delta;
    const access = auth.session.access;
    after(async () => {
      // MA1 D3/D4: «Disponibilidad actualizada», as the web PATCH: when the days changed, worship members only
      // (this door stays ministry-neutral). Never throws; first, so a failing sweep cannot drop it.
      await recordAppActivityIfWorship(memberId, access, { availabilityChanged: true });
      try {
        await memberTick({ memberId, addedDates, removedDates, startedAt });
      } catch {
        console.error("[availability-sweep] member trigger failed");
      }
    });
  }
  return response;
}
