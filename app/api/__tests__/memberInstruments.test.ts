// Declared-instruments acceptance/validation/projection on the two
// super-admin member routes.
//
// The property under test is the same shape as `membersMinistries.test.ts`:
// absent ⇒ untouched, `[]` ⇒ stored, unknown ⇒ 400 naming the offender.
//
// The routes write through memberPrivateWrite (ADR-0095), against the shared fake Content Lake (real
// GROQ, real revision checks), so every PATCH case runs once per storage shape and asserts the STORED
// value on whichever document holds the person's data.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import type { FakeLake } from "@/app/utils/__tests__/__fixtures__/fakeLake";

const h = vi.hoisted(() => ({
  lake: null as null | FakeLake,
  requireActiveManager: vi.fn(),
  operationalFetch: vi.fn(),
  revalidateServiceViews: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/authGuards", () => ({
  requireActiveManager: () => h.requireActiveManager(),
}));

vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
  h.lake = createFakeLake();
  return { serverClient: h.lake.readClient, writeClient: h.lake.writeClient };
});

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (q: string) => h.operationalFetch(q) },
}));

vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: (...a: unknown[]) => h.revalidateServiceViews(...a),
}));
vi.mock("next/cache", () => ({
  revalidatePath: (...a: unknown[]) => h.revalidatePath(...a),
}));

import { GET, POST } from "@/app/api/admin/members/route";
import { PATCH } from "@/app/api/admin/members/[id]/route";
import { memberFields } from "@/app/utils/memberPrivateGroq";
import { LAKE_MODES } from "@/app/utils/__tests__/__fixtures__/fakeLake";

const lake = () => h.lake as FakeLake;

function req(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

/** The person's stored data (the hidden profile once moved). */
const stored = () => lake().dataDoc("member-1") as Record<string, unknown>;

/** Every hidden profile a create wrote, in order (a create always writes the moved shape). */
const createdProfiles = () =>
  [...lake().docs.values()].filter((d) => d._type === "memberPrivate" && d.memberId !== "member-1") as Record<string, unknown>[];

const params = Promise.resolve({ id: "member-1" });

for (const mode of LAKE_MODES) {
describe(`members stored ${mode}`, () => {
beforeEach(() => {
  vi.clearAllMocks();
  lake().reset(mode);
  lake().put({ _id: "member-1", role: "member", member_name: "M", instruments: ["Bass"], singsAndPlays: true });
  h.requireActiveManager.mockResolvedValue({ user: { sanityId: "boss", role: "super-admin" } });
  h.operationalFetch.mockResolvedValue([]);
});

describe("PATCH /api/admin/members/[id] — instruments", () => {
  it("leaves the stored value alone when the body never mentions the field", async () => {
    const res = await PATCH(req({ alias: "A" }), { params });
    expect(res.status).toBe(200);
    expect(stored().alias).toBe("A");
    expect(stored().instruments).toEqual(["Bass"]);
  });

  it("normalizes spelling and drops duplicates", async () => {
    const res = await PATCH(req({ instruments: [" keys", "Keys", "DRUMS"] }), { params });
    expect(res.status).toBe(200);
    expect(stored().instruments).toEqual(["Keys", "Drums"]);
  });

  it("stores an explicit empty array — 'declares nothing' is a legitimate value (D6)", async () => {
    const res = await PATCH(req({ instruments: [] }), { params });
    expect(res.status).toBe(200);
    expect(stored().instruments).toEqual([]);
  });

  it("rejects a name outside the seat vocabulary, naming it", async () => {
    const res = await PATCH(req({ instruments: ["Keys", "Piano"] }), { params });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Instrumento no reconocido: Piano" });
    expect(lake().writes).toHaveLength(0);
  });

  it("rejects a FOH seat even though normalizeSeatName knows it", async () => {
    const res = await PATCH(req({ instruments: ["console"] }), { params });
    expect(res.status).toBe(400);
    expect(lake().writes).toHaveLength(0);
  });

  it("rejects a non-array", async () => {
    const res = await PATCH(req({ instruments: "Keys" }), { params });
    expect(res.status).toBe(400);
    expect(lake().writes).toHaveLength(0);
  });
});

describe("POST /api/admin/members — instruments", () => {
  const base = { member_name: "Nuevo Músico", email: "n@example.com" };

  it("creates without the field when the body omits it", async () => {
    expect((await POST(req(base))).status).toBe(201);
    const [doc] = createdProfiles();
    expect(doc.member_name).toBe("Nuevo Músico");
    expect("instruments" in doc).toBe(false);
  });

  it("creates with the normalized list when sent", async () => {
    expect((await POST(req({ ...base, instruments: ["drums"] }))).status).toBe(201);
    const [doc] = createdProfiles();
    expect(doc.instruments).toEqual(["Drums"]);
  });

  it("rejects an unknown name", async () => {
    const res = await POST(req({ ...base, instruments: ["Guitarra"] }));
    expect(res.status).toBe(400);
    expect(lake().writes).toHaveLength(0);
  });
});

describe("GET /api/admin/members — projection", () => {
  it("selects instruments alongside memberType", async () => {
    await GET();
    const query = h.operationalFetch.mock.calls[0][0] as string;
    expect(query).toMatch(/memberType,[\s\S]*instruments/);
  });
});

// «Canta y toca a la vez» (ADR-0078): absent ⇒ untouched, only a boolean is stored.
describe("singsAndPlays on the member routes", () => {
  it("PATCH leaves it alone when the body never mentions it", async () => {
    expect((await PATCH(req({ alias: "A" }), { params })).status).toBe(200);
    expect(stored().alias).toBe("A");
    expect(stored().singsAndPlays).toBe(true);
  });

  it("PATCH stores true and false", async () => {
    expect((await PATCH(req({ singsAndPlays: false }), { params })).status).toBe(200);
    expect(stored().singsAndPlays).toBe(false);
    expect((await PATCH(req({ singsAndPlays: true }), { params })).status).toBe(200);
    expect(stored().singsAndPlays).toBe(true);
  });

  it("PATCH rejects a non-boolean without writing", async () => {
    const res = await PATCH(req({ singsAndPlays: "sí" }), { params });
    expect(res.status).toBe(400);
    expect(lake().writes).toHaveLength(0);
  });

  it("POST stores it only when true", async () => {
    const base = { member_name: "Nuevo Músico", email: "n@example.com" };
    expect((await POST(req({ ...base, singsAndPlays: true }))).status).toBe(201);
    expect(createdProfiles()[0].singsAndPlays).toBe(true);
    expect((await POST(req({ ...base, member_name: "Otra Música", email: "o@example.com", singsAndPlays: false }))).status).toBe(201);
    expect(createdProfiles()).toHaveLength(2);
    expect("singsAndPlays" in createdProfiles()[1]).toBe(false);
    expect((await POST(req({ ...base, member_name: "Tercera", email: "t@example.com", singsAndPlays: 1 }))).status).toBe(400);
    expect(createdProfiles()).toHaveLength(2);
  });

  it("GET projects it, so the planner and the chat judge with it", async () => {
    await GET();
    const query = h.operationalFetch.mock.calls[0][0] as string;
    expect(query).toContain(`${memberFields(["instruments", "singsAndPlays"])}`); // through priv()
  });
});
});
}
