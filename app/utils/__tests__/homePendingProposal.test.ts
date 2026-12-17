// app/utils/__tests__/homePendingProposal.test.ts — Inicio's «Propuesta de setlist por revisar»
// (Frank, 2026-12-16): matched to the hero by the service document's id, only `pending` rows read,
// nothing on a malformed answer, and the card's second line.
import { describe, expect, it } from "vitest";
import { evaluate, parse } from "groq-js";
import { SEAL_MODES, sealMembers } from "@/app/utils/__tests__/__fixtures__/sealMembers";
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

// The Lead's name is read where the member's data lives (ADR-0095): on the member today, on its hidden
// profile after the seal, with the same answer.
describe.each(SEAL_MODES)("HOME_PENDING_PROPOSALS_GROQ on %s members", (mode) => {
  const base = [
    { _id: "m1", _type: "teamMembers", _rev: "r1", member_name: "Anel Luján", alias: "Anel" },
    { _id: "m2", _type: "teamMembers", _rev: "r2", member_name: "Beto Ruiz" },
    { _id: "p1", _type: "setlistProposal", status: "pending", service_ref: { _ref: "sunday_role.a" }, lead: { _ref: "m1" }, songs: [{}, {}] },
    { _id: "p2", _type: "setlistProposal", status: "pending", service_ref: { _ref: "sunday_role.b" }, lead: { _ref: "m2" }, songs: [] },
    { _id: "p3", _type: "setlistProposal", status: "draft", service_ref: { _ref: "sunday_role.c" }, lead: { _ref: "m1" } },
  ];
  const dataset = mode === "sealed" ? sealMembers(base) : base;

  it("names the Lead by alias, else by name", async () => {
    const rows = await (await evaluate(parse(HOME_PENDING_PROPOSALS_GROQ), { dataset })).get();
    expect(rows).toEqual([
      { service: "sunday_role.a", lead: "Anel", songs: 2 },
      { service: "sunday_role.b", lead: "Beto Ruiz", songs: 0 },
    ]);
  });
});
