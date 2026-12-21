// AD1 D4's follow-up: the Kids month plan no longer seats a pair whose member deleted their account.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import { schedulablePairs } from "../kidsMonthPlan";

const pair = (id: string, memberIds: string[]) => ({ id, name: id, room: "chiquitos" as const, memberIds });

describe("schedulablePairs", () => {
  it("drops a pair with a deleted account; a disabled member keeps theirs (disabled is access, not schedulability)", () => {
    const out = schedulablePairs(
      [pair("a", ["m1", "m2"]), pair("b", ["m3", "m4"]), pair("c", ["m5", "m6"]), pair("d", ["m1"])],
      [
        { _id: "m1" },
        { _id: "m2", disabled: false },
        { _id: "m3", disabled: true },
        { _id: "m4" },
        { _id: "m5" },
        { _id: "m6", accountDeletedAt: "2026-12-17T10:00:00Z" },
      ],
    );
    expect(out.map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("someone the read did not return is not taken as gone", () => {
    expect(schedulablePairs([pair("a", ["m1", "m2"])], []).map((p) => p.id)).toEqual(["a"]);
  });
});
