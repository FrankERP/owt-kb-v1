// The one client call that reviews a proposal, shared by «Propuestas» and Inicio's card.
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvedToast, reviewToastTone, sendProposalReview } from "../proposalReviewRequest";
import { proposalLinkTarget, resolveProposalHandoff } from "../proposalHandoff";

afterEach(() => vi.unstubAllGlobals());

describe("sendProposalReview", () => {
  it("PATCHes the action with the reviewed revision and reads the answer", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ idempotent: true }) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendProposalReview("p1", "request_changes", "r3", "Cambia la 2")).toEqual({ kind: "ok", data: { idempotent: true } });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/proposals/p1");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: "request_changes", rev: "r3", adminNotes: "Cambia la 2" });
  });

  it("tells a stale revision from any other refusal, and from no answer at all", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409 }));
    expect(await sendProposalReview("p1", "approve", "r1")).toEqual({ kind: "conflict" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    expect(await sendProposalReview("p1", "approve", "r1")).toEqual({ kind: "refused" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("x")));
    expect(await sendProposalReview("p1", "approve", "r1")).toEqual({ kind: "offline" });
  });

  it("answers ok with nothing to read when the body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error("x"); } }));
    expect(await sendProposalReview("p1", "approve", "r1")).toEqual({ kind: "ok", data: {} });
  });
});

describe("approvedToast", () => {
  it("never calls a draft service published, and says «se avisó» only when it was", () => {
    expect(approvedToast({ servicePublished: false })).toBe("Setlist guardado. El servicio sigue en borrador: todavía no lo ve el equipo.");
    expect(approvedToast({ teamNotified: true })).toBe("Setlist publicado. Se avisó al equipo.");
    expect(approvedToast({})).toBe("Setlist publicado.");
    expect(reviewToastTone({ pastorMessage: "failed" })).toBe("error");
    expect(reviewToastTone({ idempotent: true })).toBe("info");
    expect(reviewToastTone({})).toBe("ok");
  });
});

describe("proposalLinkTarget", () => {
  const ctx = (status: string) => ({ state: "ready" as const, records: [{ id: "p1", status }], currentFilter: "pending" as const });
  it("focuses the named proposal by its exact id", () => {
    expect(resolveProposalHandoff(proposalLinkTarget("p1"), ctx("pending"))).toMatchObject({ outcome: "focus", ids: ["p1"], nextFilter: "pending", changed: false });
  });
  it("says it changed when it no longer waits on the admin, and is not found under another id", () => {
    expect(resolveProposalHandoff(proposalLinkTarget("p1"), ctx("approved"))).toMatchObject({ outcome: "focus", nextFilter: "approved", changed: true });
    expect(resolveProposalHandoff(proposalLinkTarget("p9"), ctx("pending"))).toMatchObject({ outcome: "not_found" });
  });
});
