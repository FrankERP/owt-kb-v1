// app/utils/__tests__/homePendingProposal.test.ts — Inicio's «Propuesta de setlist por revisar»
// (Frank, 2026-12-16): matched to the hero by the service document's id, only `pending` rows read,
// nothing on a malformed answer, and the card's second line.
import { describe, expect, it } from "vitest";
import {
  HOME_PENDING_PROPOSALS_GROQ,
  pendingProposalDetail,
  pendingProposalFor,
} from "@/app/utils/homePendingProposal";

describe("pendingProposalFor", () => {
  const rows = [
    { service: "sunday_role.2026-12-20", lead: "Anel", songs: 5 },
    { service: "special_role.x", lead: null, songs: 0 },
  ];

  it("finds the pending proposal of the hero's service by its id", () => {
    expect(pendingProposalFor(rows, "sunday_role.2026-12-20")).toEqual({ lead: "Anel", songs: 5 });
    expect(pendingProposalFor(rows, "special_role.x")).toEqual({ lead: null, songs: 0 });
  });

  it("is null for another service, a missing id or a malformed answer", () => {
    expect(pendingProposalFor(rows, "saturday_role.2026-12-19")).toBeNull();
    expect(pendingProposalFor(rows, undefined)).toBeNull();
    expect(pendingProposalFor(rows, "")).toBeNull();
    expect(pendingProposalFor(null, "special_role.x")).toBeNull();
    expect(pendingProposalFor({ service: "special_role.x" }, "special_role.x")).toBeNull();
    expect(pendingProposalFor([null, 3], "special_role.x")).toBeNull();
  });

  it("never trusts a song count that is not a positive number", () => {
    expect(pendingProposalFor([{ service: "a", lead: "  ", songs: "4" }], "a")).toEqual({ lead: null, songs: 0 });
    expect(pendingProposalFor([{ service: "a", lead: "Luis", songs: 2.7 }], "a")).toEqual({ lead: "Luis", songs: 2 });
  });

  it("reads only the proposals that wait on an admin", () => {
    expect(HOME_PENDING_PROPOSALS_GROQ).toContain('_type == "setlistProposal" && status == "pending"');
    expect(HOME_PENDING_PROPOSALS_GROQ).toContain("service_ref._ref");
  });
});

describe("pendingProposalDetail", () => {
  it("says who sent it and how many songs, each only when known", () => {
    expect(pendingProposalDetail({ lead: "Anel", songs: 5 })).toBe("De Anel · 5 canciones");
    expect(pendingProposalDetail({ lead: "Anel", songs: 1 })).toBe("De Anel · 1 canción");
    expect(pendingProposalDetail({ lead: null, songs: 3 })).toBe("3 canciones");
    expect(pendingProposalDetail({ lead: "Luis", songs: 0 })).toBe("De Luis");
    expect(pendingProposalDetail({ lead: null, songs: 0 })).toBe("");
  });
});
