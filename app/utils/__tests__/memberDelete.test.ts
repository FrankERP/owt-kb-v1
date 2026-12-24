import { describe, expect, it } from "vitest";

import {
  interpretMemberDeleteResponse,
  isSanityReferentialIntegrityError,
  memberDeleteBlockers,
  memberHasReferencesMessage,
  memberIdInSolverPools,
  MEMBER_DELETE_ERROR,
  MEMBER_HAS_REFERENCES_MESSAGE,
  MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
  solverPoolCleanupPatch,
} from "@/app/utils/memberDelete";

describe("isSanityReferentialIntegrityError", () => {
  it("recognizes referential delete rejection by message", () => {
    expect(
      isSanityReferentialIntegrityError({
        statusCode: 409,
        message: 'Document "m1" cannot be deleted as there are references to it from "role-1"',
      }),
    ).toBe(true);
  });

  it("recognizes referential delete rejection by mutation item type", () => {
    expect(
      isSanityReferentialIntegrityError({
        statusCode: 409,
        details: {
          type: "mutationError",
          items: [{ error: { type: "referenceConstraintError", description: "blocked" } }],
        },
      }),
    ).toBe(true);
  });

  it("does not treat revision conflicts as referential integrity", () => {
    expect(
      isSanityReferentialIntegrityError({
        statusCode: 409,
        details: {
          type: "mutationError",
          items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }],
        },
      }),
    ).toBe(false);
  });

  it("rejects unrelated errors", () => {
    expect(isSanityReferentialIntegrityError(new Error("network"))).toBe(false);
    expect(isSanityReferentialIntegrityError({ statusCode: 401 })).toBe(false);
  });
});

describe("solver pool cleanup helpers", () => {
  const doc = {
    sundayLeads: ["a", "b"],
    saturdayLeads: ["b"],
    support: ["c"],
  };

  it("detects member id in any pool", () => {
    expect(memberIdInSolverPools(doc, "b")).toBe(true);
    expect(memberIdInSolverPools(doc, "z")).toBe(false);
  });

  it("returns null patch when id absent from pools", () => {
    expect(solverPoolCleanupPatch(doc, "z")).toBeNull();
  });

  it("removes id from all three pools", () => {
    expect(solverPoolCleanupPatch(doc, "b")).toEqual({
      sundayLeads: ["a"],
      saturdayLeads: [],
      support: ["c"],
    });
  });
});

describe("memberDeleteBlockers (what refused the delete)", () => {
  it("counts history per document, a draft and its published twin once", () => {
    const rows = [
      { _id: "r1", _type: "sunday_role" }, { _id: "drafts.r1", _type: "sunday_role" }, { _id: "r2", _type: "special_role" },
      { _id: "t1", _type: "serviceThread" }, { _id: "k1", _type: "kidsPair" }, { _id: "k2", _type: "kidsPair" },
      { _id: "loginEvent.a", _type: "loginEvent" },
    ];
    const b = memberDeleteBlockers(rows);
    expect(b).toEqual({ history: ["2 servicios", "1 servicio con mensajes suyos", "2 parejas de Kids"], onlySignIns: false });
    expect(memberHasReferencesMessage(b.history)).toContain("en el sistema: 2 servicios, 1 servicio con mensajes suyos y 2 parejas de Kids.");
  });

  it("never blames a weak record, and sees a sign-in alone as something to retry", () => {
    expect(memberDeleteBlockers([{ _id: "calendarFeed.m", _type: "calendarFeed" }, { _id: "loginEvent.a", _type: "loginEvent" }]))
      .toEqual({ history: [], onlySignIns: true });
    expect(memberDeleteBlockers([{ _id: "fairnessMonth.2026-11", _type: "fairnessMonth" }])).toEqual({ history: [], onlySignIns: false });
  });

  it("falls back to the generic message when nothing can be named or the read failed", () => {
    for (const raw of [[], null, undefined, [null, { _type: 3 }]]) {
      const b = memberDeleteBlockers(raw);
      expect(b).toEqual({ history: [], onlySignIns: false });
      expect(memberHasReferencesMessage(b.history)).toBe(MEMBER_HAS_REFERENCES_MESSAGE);
    }
  });
});

describe("interpretMemberDeleteResponse", () => {
  it("maps success", () => {
    expect(interpretMemberDeleteResponse(true, {})).toEqual({ kind: "success" });
  });

  it("maps R8 referential integrity", () => {
    expect(
      interpretMemberDeleteResponse(false, {
        error: MEMBER_DELETE_ERROR.HAS_REFERENCES,
        message: MEMBER_HAS_REFERENCES_MESSAGE,
      }),
    ).toEqual({
      kind: "references",
      message: MEMBER_HAS_REFERENCES_MESSAGE,
    });
  });

  it("shows the words of a refused self delete", () => {
    expect(interpretMemberDeleteResponse(false, { error: MEMBER_DELETE_ERROR.IS_SELF, message: "No puedes eliminarte a ti mismo." }))
      .toEqual({ kind: "references", message: "No puedes eliminarte a ti mismo." });
  });

  it("maps R9b partial delete with list refresh", () => {
    expect(
      interpretMemberDeleteResponse(false, {
        error: MEMBER_DELETE_ERROR.POOL_CLEANUP_FAILED,
        message: MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
        deleted: true,
      }),
    ).toEqual({
      kind: "partial",
      message: MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
      refreshList: true,
    });
  });

  it("maps generic failure", () => {
    expect(interpretMemberDeleteResponse(false, { error: "other" })).toEqual({ kind: "generic" });
  });
});
