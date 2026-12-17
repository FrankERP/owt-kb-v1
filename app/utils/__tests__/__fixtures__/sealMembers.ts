// Test-only: turns a hand-built dataset into its "after the seal" twin (ADR-0095, plan
// 2026-12-16-member-private-data §5 step 12). NOT a test file.
//
// WHY: route suites build their own Sanity documents and evaluate the app's GROQ with groq-js.
// After the seal every member is a bare `teamMembers` stub plus a hidden `memberPrivate.<id>`
// profile, and readers must answer exactly as before. Running a suite once on its fixture and
// once on `sealMembers(fixture)` proves that with the suite's own expectations, without each
// suite hand-writing a second, moved copy of its members.
//
// Shape (the same one fakeLake.ts seeds in "moved" mode):
//   stub    { _id, _type: "teamMembers", _rev, privateSince }
//   profile { _id: "memberPrivate.<id>", _type: "memberPrivate", _rev: "p-<rev or id>", memberId, ...every other field }
// The profile gets its OWN revision on purpose, so a suite that reads `priv("_rev")` proves it
// gets the data revision (the profile's), never the stub's.
//
// Drafts (`drafts.*`) stay as they are: the seal moves published members only. A member's
// `profilePhoto` moves with the rest, but a moved member's photo is `profile.photo`, so a sealed
// run cannot show a Sanity asset URL for it; suites keep such photo assertions public-only.

import { STUB_FIELD, memberPrivateId } from "@/app/utils/memberPrivateGroq";

/** When the fixture stubs were sealed: fixed, so sealed datasets are deterministic. */
export const SEALED_AT = "2026-12-16T00:00:00Z";

/** The two storage shapes a suite runs in. */
export const SEAL_MODES = ["public", "sealed"] as const;
export type SealMode = (typeof SEAL_MODES)[number];

type AnyDoc = { _id: string; _type?: string; _rev?: string } & Record<string, unknown>;

/** The profile revision `sealMembers` gives a member, for a sealed run's `_rev` expectations. */
export function sealedRev(doc: { _id: string; _rev?: string }): string {
  return `p-${doc._rev ?? doc._id}`;
}

/**
 * Every published member as a stub plus its profile; every other document unchanged. Typed loosely
 * (any array) because suites build their datasets as unions of literal shapes.
 */
export function sealMembers<T>(docs: readonly T[]): T[] {
  const out: T[] = [];
  for (const doc of docs) {
    const d = doc as AnyDoc;
    if (d?._type !== "teamMembers" || typeof d._id !== "string" || d._id.startsWith("drafts.")) {
      out.push(doc);
      continue;
    }
    const { _id, _type, _rev, ...data } = structuredClone(d);
    const stub: AnyDoc = { _id, _type, [STUB_FIELD]: SEALED_AT };
    if (_rev !== undefined) stub._rev = _rev;
    out.push(stub as T);
    out.push({
      _id: memberPrivateId(_id),
      _type: "memberPrivate",
      _rev: sealedRev({ _id, _rev }),
      memberId: _id,
      ...data,
    } as T);
  }
  return out;
}

/** The dataset a sealed or public run evaluates. */
export function inMode<T>(mode: SealMode, docs: readonly T[]): T[] {
  return mode === "sealed" ? sealMembers(docs) : [...docs];
}
