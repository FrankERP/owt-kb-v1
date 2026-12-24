// app/utils/__tests__/adminProposalsRead.test.ts — the admin list read moved out of
// `GET /api/admin/proposals` (A-W1 D2): the web query is the route's old string byte for byte, and
// the app's read filters to the queue plus today-or-later and adds only the special's name.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fetch = vi.fn();
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => fetch(...a) } }));

import { THREAD_MESSAGES } from "@/app/utils/proposalMessageRead";
import { serviceThreadMessagesOf } from "@/app/utils/serviceThread";
import { priv } from "@/app/utils/memberPrivateGroq";
import {
  monthAfter,
  readAdminProposals,
  readAdminProposalsForApp,
  readApprovedHistoryForApp,
} from "@/app/utils/adminProposalsRead";

// The literal the route sent before the move, copied from it (names now through priv(), ADR-0095).
const BEFORE = `
    *[_type == "setlistProposal"] | order(service_date asc) {
      _id,
      _rev,
      service_type,
      service_date,
      status,
      lead_notes,
      team_notes,
      pastor_message,
      admin_notes,
      submitted_at,
      reviewed_at,
      approval_receipt,
      last_transition,
      "service_ref": service_ref._ref,
      "lead_name": lead->{ "v": coalesce(${priv("alias")}, ${priv("member_name")}) }.v,
      ${THREAD_MESSAGES},
      "earlier_messages": ${serviceThreadMessagesOf("^.service_ref._ref")},
      "lead_id": lead->_id,
      "contributors": contributors[]{ "id": person->_id, "name": person->{ "v": coalesce(${priv("alias")}, ${priv("member_name")}) }.v },
      songs[] {
        _key,
        play_key,
        medley_tag,
        "song_id": song._ref,
        "title": song->title,
        "author": song->author,
        "key": song->key
      },
      "service_published": select(defined(service_ref->_id) => service_ref->published != false, null)
    }
  `;

beforeEach(() => fetch.mockReset().mockResolvedValue([]));

describe("adminProposalsRead", () => {
  it("sends the web route's pinned query", async () => {
    await readAdminProposals();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe(BEFORE);
    expect(fetch.mock.calls[0]).toHaveLength(1);
  });

  it("filters the app's read to the queue plus today or later, with the special's name", async () => {
    await readAdminProposalsForApp("2026-11-27");
    const [query, params] = fetch.mock.calls[0];
    expect(params).toEqual({ today: "2026-11-27" });
    expect(query).toContain(
      '*[_type == "setlistProposal" && (status in ["pending", "changes_requested"] || service_date >= $today)] | order(service_date asc)',
    );
    expect(query).toContain('"service_name": service_ref->service_name');
    // Same fields as the web's projection.
    expect(query).toContain(THREAD_MESSAGES);
    expect(query).toContain(serviceThreadMessagesOf("^.service_ref._ref"));
  });

  it("answers [] for a null read", async () => {
    fetch.mockResolvedValue(null);
    expect(await readAdminProposalsForApp("2026-11-27")).toEqual([]);
    expect(await readApprovedHistoryForApp("2026-11", "2026-12-01")).toEqual([]);
  });

  it("the history read: approved only, one month, already past, newest first, same fields", async () => {
    await readApprovedHistoryForApp("2026-11", "2026-12-01");
    const [query, params] = fetch.mock.calls[0];
    expect(params).toEqual({ start: "2026-11-01", end: "2026-12-01", today: "2026-12-01" });
    expect(query).toContain(
      '*[_type == "setlistProposal" && status == "approved" && service_date >= $start && service_date < $end && service_date < $today] | order(service_date desc)',
    );
    expect(query).toContain('"service_name": service_ref->service_name');
    expect(query).toContain(THREAD_MESSAGES);
    expect(query).toContain(serviceThreadMessagesOf("^.service_ref._ref"));
  });

  it("monthAfter rolls the year over", () => {
    expect(monthAfter("2026-11")).toBe("2026-12-01");
    expect(monthAfter("2026-12")).toBe("2027-01-01");
  });
});
