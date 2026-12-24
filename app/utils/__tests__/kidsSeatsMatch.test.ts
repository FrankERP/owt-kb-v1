import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import { kidsSeatsMatch } from "../kidsCommit";

describe("kidsSeatsMatch (the web planner's `seen`, Fable review 2026-12-23)", () => {
  it("matches the same seats, with an empty seat equal to an absent one", () => {
    expect(kidsSeatsMatch({ chiquitos: "p1" }, { chiquitos: "p1", grandes: null })).toBe(true);
    expect(kidsSeatsMatch({}, {})).toBe(true);
  });
  it("refuses when someone changed or filled a seat", () => {
    expect(kidsSeatsMatch({ chiquitos: "p2" }, { chiquitos: "p1" })).toBe(false);
    expect(kidsSeatsMatch({ chiquitos: "p1", grandes: "p3" }, { chiquitos: "p1" })).toBe(false);
  });
});
