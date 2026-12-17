// app/utils/__tests__/publishReadyMemberMoved.test.ts — a publish asserts every assigned member's
// availability by writing the observed `unavailableDates` back under the revision its read saw
// (publishReadyTransaction.ts). ADR-0095 moved that data to `memberPrivate.<id>`, so the op must patch
// the profile under the profile's revision. Patching the stub would always conflict (its revision is
// never the profile's), and patching it at all would put the dates back in public.
//
// Runs the real read (`canonicalMembersByIdsQuery`, real GROQ through groq-js), the real op builder and
// the real commit against the shared fake Content Lake, once per storage shape.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeLake } from "@/app/utils/__tests__/__fixtures__/fakeLake";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ lake: null as null | FakeLake }));

vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
  h.lake = createFakeLake();
  return { serverClient: h.lake.readClient, writeClient: h.lake.writeClient };
});
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: h.lake!.readClient, rawIntegrityClient: h.lake!.readClient }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { LAKE_MODES } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
const { canonicalMembersByIdsQuery } = await import("@/app/utils/serviceReadQueries");
const { memberAssertionOp } = await import("@/app/utils/publishReadyTransaction");
const { commitPublishReadyOps } = await import("@/app/utils/publishReadyCommit");
import type { CanonicalMember } from "@/app/utils/serviceReadModel";

const lake = () => h.lake as FakeLake;

async function observe(id: string) {
  const q = canonicalMembersByIdsQuery([id]);
  const [row] = (await lake().fetch(q.query, q.params)) as CanonicalMember[];
  return memberAssertionOp({ id: row._id, docId: row._dataId, rev: row._rev, unavailableDates: row.unavailableDates ?? null });
}

describe.each(LAKE_MODES)("publish readiness member op (%s)", (mode) => {
  beforeEach(() => {
    lake().reset(mode);
    lake().put({ _id: "m-anel", member_name: "Anel", unavailableDates: ["2026-12-20"] });
    lake().put({ _id: "m-beto", member_name: "Beto" });
  });

  it("targets the document that holds the data, under that document's revision", async () => {
    const op = await observe("m-anel");
    const holder = lake().dataDoc("m-anel")!;
    expect(op.id).toBe(mode === "moved" ? "memberPrivate.m-anel" : "m-anel");
    expect(op.rev).toBe(holder._rev);
  });

  it("commits without changing the dates and never writes them on the stub", async () => {
    const stubBefore = structuredClone(lake().docs.get("m-anel"));
    await commitPublishReadyOps([await observe("m-anel"), await observe("m-beto")]);
    expect(lake().dataDoc("m-anel")!.unavailableDates).toEqual(["2026-12-20"]);
    expect(lake().dataDoc("m-beto")!.unavailableDates).toBeUndefined();
    if (mode === "moved") {
      expect(lake().docs.get("m-anel")).toEqual(stubBefore);
      expect(lake().docs.get("m-beto")).not.toHaveProperty("unavailableDates");
    }
  });

  it("rolls back when the member's data changed after the read", async () => {
    const op = await observe("m-anel");
    await commitPublishReadyOps([await observe("m-anel")]);
    await expect(commitPublishReadyOps([op])).rejects.toMatchObject({ statusCode: 409 });
  });
});
