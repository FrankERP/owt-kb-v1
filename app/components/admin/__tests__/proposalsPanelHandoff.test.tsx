/** @vitest-environment jsdom */
// The WIRING between the pure window (`proposalListView.ts`) and the panel.
//
// `proposalListView.test.ts` proves the rules; it cannot prove the panel calls
// them. Both assertions here failed silently before this file existed: deleting
// the `setWindowSteps(widenStepsForTargets(...))` line in `ProposalsPanel.tsx`
// left the whole 4100-test suite green while the handoff consumed its target,
// set the highlight, and rendered no card at all — a scroll to nothing.
//
// The two mutations each test is written to catch:
//   • the handoff widening the window (a target older than the current month is
//     revealed, not silently swallowed);
//   • an approve on a PAST-dated proposal widening it too — the status flips to
//     `approved`, the only windowed status the queue can reach, and without the
//     widen the card vanishes from under the admin right after the toast.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "Today" is pinned so every fixture date below is a literal rather than an
// offset. `vi.hoisted` because the mock factory runs before module scope.
const { TODAY } = vi.hoisted(() => ({ TODAY: "2026-09-02" }));
vi.mock("../serviceReadiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../serviceReadiness")>()),
  serviceTodayIso: () => TODAY,
}));

import ProposalsPanel from "../ProposalsPanel";
import { ToastProvider } from "../../ui/Toast";
import type { ProposalReviewTarget } from "../proposalHandoff";

interface Row {
  _id: string;
  _rev: string;
  service_type: "sunday" | "saturday" | "special";
  service_date: string;
  status: "draft" | "pending" | "approved" | "changes_requested";
  lead_name: string;
  lead_id: string;
  songs: Array<{
    _key: string;
    play_key: string;
    song_id: string;
    title: string;
    author: string;
    key: string;
  }>;
}

function row(over: Partial<Row> & Pick<Row, "_id" | "service_date" | "status" | "lead_name">): Row {
  return {
    _rev: `rev-${over._id}`,
    service_type: "sunday",
    lead_id: `lead-${over._id}`,
    songs: [
      { _key: "s1", play_key: "G", song_id: "song-1", title: "Cuán grande es Él", author: "", key: "G" },
    ],
    ...over,
  } as Row;
}

/** `fetch` over a mutable list: the GET re-reads whatever the PATCH committed. */
function stubApi(rows: Row[]) {
  const list = rows.map((r) => ({ ...r }));
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "PATCH") {
      const id = String(url).split("/").pop();
      const action = JSON.parse(init.body ?? "{}").action as string;
      const hit = list.find((r) => r._id === id);
      if (hit) hit.status = action === "approve" ? "approved" : "changes_requested";
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => list.map((r) => ({ ...r })) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const tab = (label: string) => screen.getByRole("radio", { name: new RegExp(`^${label}`) });

beforeEach(() => {
  vi.unstubAllGlobals();
  // jsdom implements neither; the scroll effect calls both on a focused card.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("ProposalsPanel — the archive window, mounted", () => {
  it("renders the card a handoff points at, even outside the default window", async () => {
    // 2026-01 is eight months behind `TODAY`: three widen steps out, and hidden
    // at every step the panel could be sitting on when the handoff arrives.
    const OLD = row({
      _id: "old-approved",
      service_date: "2026-01-04",
      status: "approved",
      lead_name: "Anel Archivo",
    });
    const NOW = row({
      _id: "next-pending",
      service_date: "2026-09-06",
      status: "pending",
      lead_name: "Beto Pendiente",
    });
    stubApi([OLD, NOW]);

    const target: ProposalReviewTarget = {
      kind: "proposal_review",
      serviceRef: "role-old",
      serviceDate: OLD.service_date,
      serviceType: "sunday_role",
      proposalIds: [OLD._id],
      conflict: null,
      status: "approved",
    };
    const onResolved = vi.fn();
    render(<ToastProvider><ProposalsPanel target={target} onResolved={onResolved} /></ToastProvider>);

    await waitFor(() => expect(onResolved).toHaveBeenCalledWith("focus"));
    // The card itself — not just the filter switch the handoff also performs.
    await waitFor(() => expect(screen.queryByText("Anel Archivo")).not.toBeNull());
    // …and it is the highlighted one, so the scroll had a real node to reach.
    const card = screen.getByText("Anel Archivo").closest("[aria-current]");
    expect(card).not.toBeNull();
  });

  it("keeps a PAST-dated proposal on screen after it is approved", async () => {
    // Approved on 2026-09-02 for a service that already happened on 2026-08-30:
    // the new `approved` status is windowed and 2026-08 is behind the start.
    const PAST = row({
      _id: "past-pending",
      service_date: "2026-08-30",
      status: "pending",
      lead_name: "Anel Pasada",
    });
    stubApi([PAST]);

    render(<ToastProvider><ProposalsPanel /></ToastProvider>);
    await waitFor(() => expect(screen.queryByText("Anel Pasada")).not.toBeNull());
    // The scenario is the Todas tab — the admin watching the whole list.
    fireEvent.click(tab("Todas"));

    fireEvent.click(screen.getByRole("button", { name: "Aprobar" }));

    await waitFor(() => expect(screen.queryByText("Aprobada")).not.toBeNull());
    expect(screen.queryByText("Anel Pasada")).not.toBeNull();
    expect(screen.queryByText(/propuesta.* oculta/)).toBeNull();
  });

  it("widens straight to the newest hidden row, and says how far it jumped", async () => {
    // The button the whole window exists for. Both of its own lines were
    // untested: reverting `setWindowSteps(stepsToShowMore)` to the original
    // `s => s + 1` AND the label back to a fixed `Ver 3 meses más` left every
    // admin test green, so the exact dead-button bug the review caught could be
    // reintroduced without a gate noticing.
    //
    // 2026-01 is eight months behind the 2026-09 window start ⇒ three steps ⇒
    // a nine-month jump. A `+ 1` press would land on 2026-06 and still hide it.
    const OLD = row({
      _id: "old-approved",
      service_date: "2026-01-04",
      status: "approved",
      lead_name: "Anel Archivo",
    });
    stubApi([OLD]);

    render(<ToastProvider><ProposalsPanel /></ToastProvider>);
    // The window is applied AFTER the status filter, so it hides nothing on the
    // default Pendientes tab. Aprobadas is where the archive actually lives.
    await waitFor(() => expect(screen.queryByText("Aprobadas")).not.toBeNull());
    fireEvent.click(tab("Aprobadas"));

    await waitFor(() => expect(screen.queryByText("1 propuesta anterior oculta")).not.toBeNull());
    expect(screen.queryByText("Anel Archivo")).toBeNull();

    // The label states the real jump, not the nominal 3-month step.
    fireEvent.click(screen.getByRole("button", { name: "Ver 9 meses más" }));

    await waitFor(() => expect(screen.queryByText("Anel Archivo")).not.toBeNull());
    expect(screen.queryByText(/propuesta.* oculta/)).toBeNull();
  });
});
