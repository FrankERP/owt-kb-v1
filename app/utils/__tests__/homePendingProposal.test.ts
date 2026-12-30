// app/utils/__tests__/homePendingProposal.test.ts — Inicio's «Propuesta de setlist por revisar»
// (Frank, 2026-12-16): matched to the hero by the service document's id, only `pending` rows read,
// nothing on a malformed answer, and the card's second line.
import { describe, expect, it } from "vitest";
import { evaluate, parse } from "groq-js";
import { SEAL_MODES, sealMembers } from "@/app/utils/__tests__/__fixtures__/sealMembers";
import {
  HOME_PENDING_PROPOSALS_GROQ,
  canApproveFromHome,
  pendingProposalDetail,
  proposalReviewHref,
  proposalSongRows,
  pendingProposalFor,
} from "@/app/utils/homePendingProposal";

const EMPTY = { id: null, rev: null, list: [], pastorMessage: false, teamNotes: false };

describe("pendingProposalFor", () => {
  const rows = [
    {
      service: "sunday_role.2026-12-20", id: "setlistProposal.a", rev: "r7", lead: "Anel", songs: 2,
      list: [{ title: "Uno", key: "A", medley: null }, { title: null, key: " ", medley: "x" }],
      pastorMessage: true, teamNotes: false,
    },
    { service: "special_role.x", lead: null, songs: 0 },
  ];

  it("finds the pending proposal of the hero's service by its id, with what the card shows", () => {
    expect(pendingProposalFor(rows, "sunday_role.2026-12-20")).toEqual({
      id: "setlistProposal.a", rev: "r7", lead: "Anel", songs: 2,
      list: [{ title: "Uno", key: "A", medley: null }, { title: "Canción sin título", key: null, medley: "x" }],
      pastorMessage: true, teamNotes: false,
    });
    expect(pendingProposalFor(rows, "special_role.x")).toEqual({ ...EMPTY, lead: null, songs: 0 });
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
    expect(pendingProposalFor([{ service: "a", lead: "  ", songs: "4" }], "a")).toEqual({ ...EMPTY, lead: null, songs: 0 });
    expect(pendingProposalFor([{ service: "a", lead: "Luis", songs: 2.7 }], "a")).toEqual({ ...EMPTY, lead: "Luis", songs: 2 });
  });

  it("counts the songs it lists, and says a message comes only on a real `true`", () => {
    const p = pendingProposalFor([{ service: "a", songs: 9, list: [{ title: "Uno" }], pastorMessage: "sí", teamNotes: 1 }], "a");
    expect(p?.songs).toBe(1);
    expect(p?.pastorMessage).toBe(false);
    expect(p?.teamNotes).toBe(false);
  });

  it("reads only the proposals that wait on an admin", () => {
    expect(HOME_PENDING_PROPOSALS_GROQ).toContain('_type == "setlistProposal" && status == "pending"');
    expect(HOME_PENDING_PROPOSALS_GROQ).toContain("service_ref._ref");
  });
});

describe("canApproveFromHome", () => {
  const full = { id: "p", rev: "r", lead: "Anel", songs: 1, list: [{ title: "Uno", key: "A", medley: null }], pastorMessage: false, teamNotes: false };
  it("needs the document, the revision on screen and every song listed", () => {
    expect(canApproveFromHome(full)).toBe(true);
    expect(canApproveFromHome({ ...full, rev: null })).toBe(false);
    expect(canApproveFromHome({ ...full, id: null })).toBe(false);
    expect(canApproveFromHome({ ...full, songs: 0, list: [] })).toBe(false);
  });
});

describe("proposalReviewHref", () => {
  it("opens «Propuestas» on that proposal, or on the tab when the id is unknown", () => {
    expect(proposalReviewHref({ id: "setlistProposal.a b" })).toBe("/admin?tab=proposals&proposal=setlistProposal.a%20b");
    expect(proposalReviewHref({ id: null })).toBe("/admin?tab=proposals");
  });
});

describe("proposalSongRows", () => {
  it("numbers the songs and marks a medley only where neighbours share a tag", () => {
    const rows = proposalSongRows([
      { title: "A", key: "G", medley: null },
      { title: "B", key: "D", medley: "x" },
      { title: "C", key: "D", medley: "x" },
      { title: "D", key: "E", medley: "y" },
    ]);
    expect(rows.map((r) => [r.n, r.inMedley, r.joinsPrevious])).toEqual([
      [1, false, false],
      [2, true, false],
      [3, true, true],
      [4, false, false],
    ]);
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
    { _id: "s1", _type: "post", title: "Uno" },
    { _id: "p1", _type: "setlistProposal", _rev: "rp1", status: "pending", service_ref: { _ref: "sunday_role.a" }, lead: { _ref: "m1" }, pastor_message: "Hola", team_notes: "", songs: [{ song: { _ref: "s1" }, play_key: "A" }, { song: { _ref: "gone" }, play_key: "D", medley_tag: "x" }] },
    { _id: "p2", _type: "setlistProposal", _rev: "rp2", status: "pending", service_ref: { _ref: "sunday_role.b" }, lead: { _ref: "m2" }, team_notes: "Entramos sin intro", songs: [] },
    { _id: "p3", _type: "setlistProposal", status: "draft", service_ref: { _ref: "sunday_role.c" }, lead: { _ref: "m1" } },
  ];
  const dataset = mode === "sealed" ? sealMembers(base) : base;

  it("names the Lead by alias, else by name, and reads the songs, the revision and which messages come", async () => {
    const rows = await (await evaluate(parse(HOME_PENDING_PROPOSALS_GROQ), { dataset })).get();
    expect(rows).toEqual([
      {
        service: "sunday_role.a", id: "p1", rev: "rp1", lead: "Anel", songs: 2,
        list: [{ title: "Uno", key: "A", medley: null }, { title: null, key: "D", medley: "x" }],
        pastorMessage: true, teamNotes: false,
      },
      { service: "sunday_role.b", id: "p2", rev: "rp2", lead: "Beto Ruiz", songs: 0, list: [], pastorMessage: false, teamNotes: true },
    ]);
    // The texts of the messages never leave the server for Inicio.
    expect(JSON.stringify(rows)).not.toContain("Entramos");
  });
});
