// AD1 D4: the writers that could bring a deleted account back refuse it 409 with the one sentence, and
// write nothing. Runs on the shared fake Content Lake (real GROQ, real revision checks) in both storage
// modes. The member editor and the access switch are in memberCommit.test.ts; the admin photo is in
// memberPhotoCommit.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/leakedPassword", () => ({ LEAKED_PASSWORD_ERROR: "leaked", checkLeakedPassword: vi.fn(async () => "clear") }));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateKidsViews: vi.fn(), revalidateServiceViews: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { hash: async (p: string) => `h(${p})`, compare: async () => false } }));
const lake = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake }));
vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  lake.ref = createFakeLake();
  return { serverClient: lake.ref.readClient, writeClient: lake.ref.writeClient };
});

import { ACCOUNT_DELETED_REFUSAL } from "../accountDeleted";
import { createKidsPair, patchKidsPair, setKidsAvailability } from "../kidsCommit";
import { setMemberPasswordAsAdmin } from "../memberPasswordCommit";
import { MemberDeletedError } from "../memberPrivateWrite";

const L = () => lake.ref!;
const DELETED = { error: ACCOUNT_DELETED_REFUSAL, code: "member_deleted" };

for (const mode of ["public", "moved"] as const) {
  describe(`members stored ${mode}`, () => {
    beforeEach(() => {
      L().reset(mode);
      L().put({ _id: "k-anel", member_name: "Anel", ministries: ["kids"], unavailableDates: [] });
      L().put({ _id: "k-beto", member_name: "Beto", ministries: ["kids"], unavailableDates: [] });
      // The placeholder keeps its ministries (D3), so only `accountDeletedAt` stops it.
      L().put({
        _id: "k-gone",
        member_name: "Exmiembro",
        ministries: ["kids", "worship"],
        memberType: [],
        disabled: true,
        accountDeletedAt: "2026-12-15T10:00:00Z",
      });
      L().putDoc({ _id: "kidsPair.p1", _type: "kidsPair", name: "Anel y Beto", room: "grandes", active: true, members: [] });
      L().writes.length = 0;
    });

    it("the admin password: the writer throws MemberDeletedError before its commit", async () => {
      await expect(setMemberPasswordAsAdmin("k-gone", "longenough")).rejects.toBeInstanceOf(MemberDeletedError);
      expect(L().writes).toEqual([]);
      expect(L().dataDoc("k-gone")!.passwordHash).toBeUndefined();
      // A living member still gets hers.
      expect(await setMemberPasswordAsAdmin("k-anel", "longenough")).toEqual({ ok: true });
    });

    it("Kids availability: 409 for the placeholder, before the _rev check", async () => {
      const out = await setKidsAvailability("k-gone", { _rev: "anything", unavailableDates: ["2027-01-03"] });
      expect(out).toMatchObject({ ok: false, status: 409, body: DELETED });
      expect(L().writes).toEqual([]);
    });

    it("a Kids pair that names the placeholder: 409 on create and on edit", async () => {
      const created = await createKidsPair({ name: "Anel y Ex", room: "grandes", memberIds: ["k-anel", "k-gone"] });
      expect(created).toMatchObject({ ok: false, status: 409, body: DELETED });
      const edited = await patchKidsPair("kidsPair.p1", { memberIds: ["k-gone", "k-beto"] });
      expect(edited).toMatchObject({ ok: false, status: 409, body: DELETED });
      expect(L().writes).toEqual([]);
    });

    it("a pair of two living Kids volunteers is still created", async () => {
      const out = await createKidsPair({ name: "Anel y Beto", room: "grandes", memberIds: ["k-anel", "k-beto"] });
      expect(out).toMatchObject({ ok: true, status: 201 });
    });
  });
}
