// AD1 D7 (spec 2026-12-15-account-deletion-design.md D3 step B): every field a member's profile can
// carry is classified by the account deletion. SET and KEPT are the only fields the «Exmiembro»
// placeholder keeps; anything else, schema or not, is erased by the key-driven unset. A new member
// field or profile field lands in «erased» by default, and this test fails if it is put in both
// lists or if the lists name a field the schema no longer has.

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));

import { memberPrivate } from "@/sanity/schemas/worshipTeam";
import { MEMBER_FIELDS, STUB_FIELD, memberPrivateId } from "../memberPrivateGroq";
import {
  ACCOUNT_DELETION_FIXED_UNSET,
  ACCOUNT_DELETION_KEPT_FIELDS,
  ACCOUNT_DELETION_SET_FIELDS,
  accountDeletionSet,
  accountDeletionUnset,
  addAccountDeletion,
  type MemberLocation,
} from "../memberPrivateWrite";

/** The profile's own fields as the schema declares them (memberId, photo and the member fields). */
const PROFILE_SCHEMA_FIELDS: string[] = (memberPrivate as unknown as { fields: { name: string }[] }).fields.map((f) => f.name);

/** Every name the test classifies: the member fields, the profile's own `memberId` and `photo`, and the profile schema. */
const ALL_FIELDS = [...new Set<string>([...MEMBER_FIELDS, "memberId", "photo", ...PROFILE_SCHEMA_FIELDS])].sort();

const SET = new Set(ACCOUNT_DELETION_SET_FIELDS);
const KEPT = new Set(ACCOUNT_DELETION_KEPT_FIELDS);

const SYSTEM_KEYS = ["_id", "_type", "_rev", "_createdAt", "_updatedAt"];

describe("account deletion — field classification", () => {
  it("the profile schema carries memberId, photo and every member field but profilePhoto (the test's own premise)", () => {
    expect(PROFILE_SCHEMA_FIELDS).toContain("memberId");
    expect(PROFILE_SCHEMA_FIELDS).toContain("photo");
    for (const f of MEMBER_FIELDS) if (f !== "profilePhoto") expect(PROFILE_SCHEMA_FIELDS, f).toContain(f);
  });

  it("every field is in at most one of SET and KEPT", () => {
    const both = ALL_FIELDS.filter((f) => SET.has(f) && KEPT.has(f));
    expect(both).toEqual([]);
  });

  it("SET and KEPT name only real fields (a renamed or removed field cannot linger in the lists)", () => {
    for (const f of [...SET, ...KEPT]) expect(ALL_FIELDS, f).toContain(f);
  });

  it("SET is exactly what accountDeletionSet writes, and every SET key is a member field", () => {
    expect([...SET].sort()).toEqual(Object.keys(accountDeletionSet("m1", "2026-12-22T00:00:00Z")).sort());
    for (const f of SET) expect(MEMBER_FIELDS as readonly string[], f).toContain(f);
  });

  it("the personal fields are never set or kept", () => {
    for (const f of ["email", "passwordHash", "alias", "photo", "profilePhoto", "googlePhotoUrl", "unavailableDates", "unavailabilityNotes", "deviceTokens", "lastSeen"]) {
      expect(SET.has(f) || KEPT.has(f), f).toBe(false);
    }
    for (const f of ACCOUNT_DELETION_FIXED_UNSET) expect(SET.has(f) || KEPT.has(f), f).toBe(false);
  });

  it("every field in neither list is erased by the key-driven unset, an unknown key included", () => {
    const stored = [...SYSTEM_KEYS, ...ALL_FIELDS, "legacyNote", "zzSomethingNobodyDeclared"];
    const unset = new Set(accountDeletionUnset(stored));
    const expected = [...ALL_FIELDS.filter((f) => !SET.has(f) && !KEPT.has(f)), "legacyNote", "zzSomethingNobodyDeclared"];
    for (const f of expected) expect(unset.has(f), f).toBe(true);
    // And nothing SET or KEPT is unset (a set and an unset of the same key in one patch is undefined).
    for (const f of [...SET, ...KEPT]) expect(unset.has(f), f).toBe(false);
  });

  it("system `_` keys are never unset, whatever is stored", () => {
    const unset = accountDeletionUnset([...SYSTEM_KEYS, "_weird", "_key", ...ALL_FIELDS]);
    expect(unset.filter((k) => k.startsWith("_"))).toEqual([]);
  });

  it("the fixed list is unset even when the stored keys name none of it", () => {
    expect(accountDeletionUnset([])).toEqual([...ACCOUNT_DELETION_FIXED_UNSET].sort());
  });

  it("the stub's privateSince is never written: the deletion names only the profile and the photo", () => {
    expect(SET.has(STUB_FIELD)).toBe(false);
    const touched: { kind: string; id: string; set?: Record<string, unknown>; unset?: string[] }[] = [];
    const tx = {
      patch(id: string, build: (p: unknown) => unknown) {
        const rec: (typeof touched)[number] = { kind: "patch", id };
        const p = {
          ifRevisionId: () => p,
          set: (v: Record<string, unknown>) => ((rec.set = v), p),
          unset: (v: string[]) => ((rec.unset = v), p),
        };
        build(p);
        touched.push(rec);
        return tx;
      },
      delete(id: string) {
        touched.push({ kind: "delete", id });
        return tx;
      },
    };
    const loc: MemberLocation = { memberId: "m1", moved: true, docId: memberPrivateId("m1"), dataRev: "r1" };
    addAccountDeletion(tx as never, loc, "r1", "2026-12-22T00:00:00Z", [...SYSTEM_KEYS, ...ALL_FIELDS]);
    expect(touched.map((t) => [t.kind, t.id])).toEqual([
      ["patch", "memberPrivate.m1"],
      ["delete", "memberPhoto.m1"],
    ]);
    expect(touched.some((t) => t.id === "m1")).toBe(false);
    expect(Object.keys(touched[0].set ?? {})).not.toContain(STUB_FIELD);
  });
});
