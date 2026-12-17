// Ministry membership/management on the two super-admin member routes.
//
// The property under test is NOT "the field round-trips". It is that a PATCH
// which never mentions a ministry field leaves the stored value alone, and that
// no writer can store an explicitly empty `ministries`.
//
// Both failures are silent privilege changes rather than errors:
//   - a clobbering PATCH (an admin fixing a typo in an alias) would set
//     `ministries: []`, which `normalizeMinistries` reads back as `["worship"]`
//     — a kids-only volunteer handed the entire worship catalog, and a Kids
//     leader's `managesMinistries` wiped, with nothing in any log to show it;
//   - `[].every(isMinistryId)` is vacuously true, so a naive validator accepts
//     the empty array the "remove them from Kids" gesture produces.
//
// ADR-0095: the routes write through memberPrivateWrite. They run against the shared fake Content Lake
// (real GROQ, real revision checks), once per storage shape, and the assertions read the STORED person
// (the hidden profile once moved). The write client is wrapped only to record what each member patch
// sent (its revision pin and its unset paths), which the stored state alone cannot show.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import type { FakeLake } from "@/app/utils/__tests__/__fixtures__/fakeLake";

/** One recorded patch: the document, the revisions it was pinned to, its sets and unsets. */
interface RecordedPatch { id: string; revisions: string[]; sets: Record<string, unknown>[]; unsets: string[][] }

const h = vi.hoisted(() => ({
  lake: null as null | FakeLake,
  requireActiveManager: vi.fn(),
  patches: [] as RecordedPatch[],
  // Every read query, in order.
  reads: [] as string[],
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
  const lake = createFakeLake();
  h.lake = lake;
  type Builder = Record<string, (...a: unknown[]) => unknown>;
  /** The lake's patch builder, recording each call. */
  const recording = (id: string, inner: Builder): Builder => {
    const rec: RecordedPatch = { id, revisions: [], sets: [], unsets: [] };
    h.patches.push(rec);
    const outer: Builder = {
      ifRevisionId: (r) => { rec.revisions.push(r as string); inner.ifRevisionId(r); return outer; },
      set: (v) => { rec.sets.push(v as Record<string, unknown>); inner.set(v); return outer; },
      setIfMissing: (v) => { inner.setIfMissing(v); return outer; },
      unset: (v) => { rec.unsets.push(v as string[]); inner.unset(v); return outer; },
    };
    return outer;
  };
  const writeClient = {
    ...lake.writeClient,
    transaction() {
      const inner = lake.writeClient.transaction();
      const tx = {
        patch(id: string, fn: (p: Builder) => unknown) {
          inner.patch(id, (p) => { fn(recording(id, p as unknown as Builder)); return p; });
          return tx;
        },
        create(doc: Parameters<typeof inner.create>[0]) { inner.create(doc); return tx; },
        createIfNotExists(doc: Parameters<typeof inner.createIfNotExists>[0]) { inner.createIfNotExists(doc); return tx; },
        delete(id: string) { inner.delete(id); return tx; },
        commit: (o?: { returnDocuments?: boolean }) => inner.commit(o),
      };
      return tx;
    },
  };
  return {
    serverClient: { fetch: (q: string, p?: Record<string, unknown>) => { h.reads.push(q); return lake.fetch(q, p); } },
    writeClient,
  };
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
import { LAKE_MODES } from "@/app/utils/__tests__/__fixtures__/fakeLake";

const lake = () => h.lake as FakeLake;

function req(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

/** The person as stored (the hidden profile once moved). */
const storedPerson = () => lake().dataDoc("member-1") as Record<string, unknown>;

/** The patches on the person's data document, whichever document that is. */
const memberPatches = () => h.patches.filter((p) => p.id === "member-1" || p.id === "memberPrivate.member-1");
/** Every revision a person patch was pinned to, in order. */
const revisions = () => memberPatches().flatMap((p) => p.revisions);
/** Every unset path list a person patch sent, in order. */
const unsets = () => memberPatches().flatMap((p) => p.unsets);
/** The person reads (the judged read), as opposed to the writer's location read or the roster. */
const personReads = () => h.reads.filter((q) => q.startsWith('*[_type == "teamMembers" && _id == $id][0]'));

/** Nothing reached the lake. */
const nothingWritten = () => expect(lake().writes).toEqual([]);

/** Every hidden profile a create wrote, in order (a create always writes the moved shape). */
const createdProfiles = () =>
  [...lake().docs.values()].filter((d) => d._type === "memberPrivate" && d.memberId !== "member-1") as Record<string, unknown>[];

/** A concurrent edit of the person, as the next commit starts: its data revision moves. */
function concurrentEdit() {
  lake().hooks.beforeCommit = () => {
    const id = lake().docs.has("memberPrivate.member-1") ? "memberPrivate.member-1" : "member-1";
    lake().docs.set(id, { ...lake().docs.get(id)!, _rev: "someone-else" });
  };
}

const params = Promise.resolve({ id: "member-1" });

/** Seed the person (a legacy worship member unless overridden), pinned to the data revision `judged-1`. */
function seed(p: Record<string, unknown> = {}) {
  lake().put({ _id: "member-1", _rev: "judged-1", member_name: "Miembro Uno", role: "member", ...p });
}

for (const mode of LAKE_MODES) {
describe(`members stored ${mode}`, () => {
beforeEach(() => {
  vi.clearAllMocks();
  lake().reset(mode);
  h.patches.length = 0;
  h.reads.length = 0;
  seed();
  h.requireActiveManager.mockResolvedValue({ user: { sanityId: "boss", role: "super-admin" } });
  h.operationalFetch.mockResolvedValue([]);
});

describe("PATCH /api/admin/members/[id] — ministries", () => {
  it("rejects an unknown ministry id", async () => {
    const res = await PATCH(req({ ministries: ["kids", "youth"] }), { params });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid ministry" });
    nothingWritten();
  });

  // ADR-0075: jovenes became writable only after the release that READS it was in
  // production (code older than that reads a stored ["jovenes"] as worship).
  for (const ministries of [["jovenes"], ["worship", "jovenes"]]) {
    it(`stores ${JSON.stringify(ministries)} now that jovenes is assignable`, async () => {
      const res = await PATCH(req({ ministries }), { params });
      expect(res.status).toBe(200);
      expect(storedPerson().ministries).toEqual(ministries);
    });
  }

  it("rejects `worship` in managesMinistries — no guard reads it, so storing it would be a lie", async () => {
    const res = await PATCH(req({ managesMinistries: ["worship"] }), { params });
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it("rejects an explicitly EMPTY ministries array", async () => {
    // Unticking every box is the natural "take them out of Kids" gesture; stored,
    // it reads back as ["worship"] and grants the whole worship catalog.
    const res = await PATCH(req({ ministries: [] }), { params });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Elige al menos un ministerio." });
    nothingWritten();
  });

  it("accepts an EMPTY managesMinistries — the only way to revoke management", async () => {
    seed({ managesMinistries: ["kids"] });
    const res = await PATCH(req({ managesMinistries: [] }), { params });
    expect(res.status).toBe(200);
    expect(storedPerson().managesMinistries).toEqual([]);
  });

  it("stores both arrays verbatim for a super-admin", async () => {
    // Dropping jovenes unsets its level (`ministryRoles[_key=="jovenes"]`); the fake lake needs the array to
    // exist for a keyed unset, so the person is stored with an empty one.
    seed({ ministryRoles: [] });
    const res = await PATCH(req({ ministries: ["kids"], managesMinistries: ["kids"] }), { params });
    expect(res.status).toBe(200);
    expect(storedPerson()).toMatchObject({ ministries: ["kids"], managesMinistries: ["kids"] });
  });

  it("REGRESSION: a PATCH with no ministry keys touches NEITHER stored array", async () => {
    seed({ ministries: ["kids"], managesMinistries: ["kids"] });
    const res = await PATCH(req({ member_name: "Nuevo nombre" }), { params });
    expect(res.status).toBe(200);
    const sent = Object.assign({}, ...memberPatches().flatMap((p) => p.sets));
    expect(sent).toMatchObject({ member_name: "Nuevo nombre" });
    expect(sent).not.toHaveProperty("ministries");
    expect(sent).not.toHaveProperty("managesMinistries");
    expect(storedPerson()).toMatchObject({ member_name: "Nuevo nombre", ministries: ["kids"], managesMinistries: ["kids"] });
  });

  it("treats a ministries-only body as a real update, not `Nothing to update`", async () => {
    seed({ ministryRoles: [] }); // a keyed unset needs the array in the fake lake (see above)
    const res = await PATCH(req({ ministries: ["worship", "kids"] }), { params });
    expect(res.status).toBe(200);
    expect(storedPerson().ministries).toEqual(["worship", "kids"]);
  });

  it("stays super-admin only", async () => {
    h.requireActiveManager.mockResolvedValue({ user: { sanityId: "a", role: "admin" } });
    const res = await PATCH(req({ ministries: ["kids"] }), { params });
    expect(res.status).toBe(403);
    nothingWritten();
  });
});

describe("GET /api/admin/members — ministries", () => {
  it("projects both ministry fields, and keeps the existing projection intact", async () => {
    await GET();
    const query = h.operationalFetch.mock.calls[0][0] as string;
    expect(query).toContain("ministries");
    expect(query).toContain("managesMinistries");
    // The admin form seeds its checkboxes from this response; dropping any of
    // these breaks the Disponibilidad or Miembros panels.
    for (const field of ["unavailableDates", "unavailabilityNotes", "hasPassword", "photoUrl", "notifPrefs"]) {
      expect(query).toContain(field);
    }
  });
});

describe("adminMembersQuery — ministryRoles rides the super-admin arm only", () => {
  it("a worship admin's list never carries another ministry's levels", async () => {
    const { adminMembersQuery } = await import("@/app/utils/serviceReadQueries");
    const { evaluate, parse } = await import("groq-js");
    const dataset = [{
      _id: "m1", _type: "teamMembers", member_name: "Nidia", ministries: ["worship", "jovenes"],
      ministryRoles: [{ _key: "jovenes", ministry: "jovenes", level: "admin", groups: [] }],
    }];
    const run = async (all: boolean) => {
      const q = adminMembersQuery(all);
      return (await (await evaluate(parse(q.query), { dataset, params: q.params })).get()) as Record<string, unknown>[];
    };
    expect((await run(true))[0].ministryRoles).toEqual(dataset[0].ministryRoles);
    const worshipAdmin = await run(false);
    expect(worshipAdmin).toHaveLength(1);
    expect(worshipAdmin[0]).not.toHaveProperty("ministryRoles");
  });
});

describe("POST /api/admin/members — ministries", () => {
  const base = { member_name: "Nuevo", email: "n@example.com" };

  it("creates a kids-only volunteer as kids-only, not worship-then-fix", async () => {
    const res = await POST(req({ ...base, ministries: ["kids"], managesMinistries: ["kids"] }));
    expect(res.status).toBe(201);
    expect(createdProfiles()).toHaveLength(1);
    expect(createdProfiles()[0]).toMatchObject({
      ministries: ["kids"],
      managesMinistries: ["kids"],
    });
  });

  it("rejects an empty ministries array with the same validator PATCH uses", async () => {
    const res = await POST(req({ ...base, ministries: [] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Elige al menos un ministerio." });
    nothingWritten();
  });

  it("rejects an unknown ministry id", async () => {
    const res = await POST(req({ ...base, ministries: ["youth"] }));
    expect(res.status).toBe(400);
    nothingWritten();
  });

  for (const ministries of [["jovenes"], ["worship", "jovenes"]]) {
    it(`creates ${JSON.stringify(ministries)} now that jovenes is assignable (ADR-0075)`, async () => {
      const res = await POST(req({ ...base, ministries }));
      expect(res.status).toBe(201);
      expect(createdProfiles()[0]).toMatchObject({ ministries });
    });
  }

  it("omits the fields entirely when the body does not carry them", async () => {
    // Absent ⇒ worship by the storage contract; writing `[]` here would be a lie.
    const res = await POST(req(base));
    expect(res.status).toBe(201);
    const [doc] = createdProfiles();
    expect(doc.member_name).toBe("Nuevo");
    expect(doc).not.toHaveProperty("ministries");
    expect(doc).not.toHaveProperty("managesMinistries");
  });

  it("stays super-admin only", async () => {
    h.requireActiveManager.mockResolvedValue({ user: { sanityId: "a", role: "admin" } });
    const res = await POST(req({ ...base, ministries: ["kids"] }));
    expect(res.status).toBe(403);
    nothingWritten();
  });
});

// ADR-0075, access plan §3.4 and §5: the write side of a LEVELED ministry
// (Jóvenes) and the rule that keeps a Jóvenes admin from becoming a worship admin.
describe("members routes — ministryRoles (Jóvenes level and groups)", () => {
  // Every request item carries `leaderOf` (ADR-0085): `[]` unless a leader.
  const admin = { ministry: "jovenes", level: "admin", groups: [], leaderOf: [] };
  const leader = { ministry: "jovenes", level: "leader", groups: ["otro-nivel", "invencibles"], leaderOf: ["otro-nivel"] };
  // Re-seeds the person as stored (a fresh lake), pinned to `judged-1` unless `_rev` says otherwise.
  const stored = (p: Record<string, unknown>) => { lake().reset(mode); seed(p); };

  it("PATCH stores the items keyed by ministry, with the Studio's _type", async () => {
    const res = await PATCH(req({ ministries: ["worship", "jovenes"], ministryRoles: [leader] }), { params });
    expect(res.status).toBe(200);
    // What is sent is what is stored: the leader leads the groups the request names in leaderOf.
    expect(storedPerson().ministryRoles).toEqual([{ _key: "jovenes", _type: "ministryRole", ...leader }]);
    expect(unsets()).toEqual([]); // set and unset never touch one path in one patch
  });

  it("PATCH with ministryRoles always reads the person and pins the write to that read", async () => {
    stored({ _rev: "judged-9", ministries: ["jovenes"], ministryRoles: [{ _key: "jovenes", ministry: "jovenes", level: "leader", groups: ["otro-nivel", "invencibles"], leaderOf: ["invencibles"] }] });
    const res = await PATCH(req({ ministries: ["jovenes"], ministryRoles: [leader] }), { params });
    expect(res.status).toBe(200);
    expect(personReads()).toHaveLength(1);
    expect(revisions()).toEqual(["judged-9"]);
    expect(storedPerson().ministryRoles).toEqual([{ _key: "jovenes", _type: "ministryRole", ...leader }]);
  });

  it("PATCH refuses a request item without leaderOf — an older form's body is refused, never reinterpreted", async () => {
    const { leaderOf: _omitted, ...legacy } = leader;
    void _omitted;
    const res = await PATCH(req({ ministries: ["jovenes"], ministryRoles: [legacy] }), { params });
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it("PATCH refuses ministryRoles without ministries in the SAME request (the absent = worship trap)", async () => {
    const res = await PATCH(req({ ministryRoles: [admin] }), { params });
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it("PATCH refuses a level in a ministry the request does not name", async () => {
    const res = await PATCH(req({ ministries: ["worship"], ministryRoles: [admin] }), { params });
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it("PATCH that drops jovenes without ministryRoles unsets its stale level", async () => {
    const stale = { _key: "jovenes", _type: "ministryRole", ministry: "jovenes", level: "admin", groups: [], leaderOf: [] };
    const other = { _key: "kids", _type: "ministryRole", ministry: "kids", level: "admin", groups: [], leaderOf: [] };
    stored({ role: "member", ministries: ["worship", "jovenes"], ministryRoles: [stale, other] });
    const res = await PATCH(req({ ministries: ["worship"] }), { params });
    expect(res.status).toBe(200);
    expect(unsets()).toEqual([['ministryRoles[_key=="jovenes"]']]);
    expect(memberPatches().flatMap((p) => p.sets).some((s) => "ministryRoles" in s)).toBe(false);
    // Only the dropped ministry's level goes; anything else in the array stays as stored.
    expect(storedPerson()).toMatchObject({ ministries: ["worship"], ministryRoles: [other] });
  });

  it("PATCH that keeps jovenes without ministryRoles unsets nothing", async () => {
    const level = { _key: "jovenes", _type: "ministryRole", ministry: "jovenes", level: "admin", groups: [], leaderOf: [] };
    stored({ role: "member", ministries: ["worship", "jovenes"], ministryRoles: [level] });
    const res = await PATCH(req({ ministries: ["worship", "jovenes"] }), { params });
    expect(res.status).toBe(200);
    expect(unsets()).toEqual([]);
    expect(storedPerson().ministryRoles).toEqual([level]);
  });

  describe("a worship role needs worship, judged on the resulting state", () => {
    it("role-only PATCH: admin on a stored Jóvenes-only person → 400", async () => {
      stored({ role: "member", ministries: ["jovenes"] });
      const res = await PATCH(req({ role: "admin" }), { params });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Un rol de Alabanza (admin o editor) requiere ser de Alabanza." });
      nothingWritten();
    });

    it("ministries-only PATCH: Jóvenes-only on a stored content-editor → 400", async () => {
      stored({ role: "content-editor" });
      const res = await PATCH(req({ ministries: ["jovenes"], ministryRoles: [admin] }), { params });
      expect(res.status).toBe(400);
      nothingWritten();
    });

    it("re-sending an UNCHANGED role and ministries on an already-inconsistent person still saves", async () => {
      // The form always sends `role`; refusing here would lock them out of every edit.
      stored({ role: "admin", ministries: ["jovenes"] });
      const res = await PATCH(req({ role: "admin", alias: "Gera" }), { params });
      expect(res.status).toBe(200);
      const again = await PATCH(req({ role: "admin", ministries: ["jovenes"] }), { params });
      expect(again.status).toBe(200);
      expect(storedPerson()).toMatchObject({ role: "admin", alias: "Gera", ministries: ["jovenes"] });
    });

    it("a super-admin may be Jóvenes-only; a member always may", async () => {
      stored({ role: "member" });
      expect((await PATCH(req({ role: "super-admin", ministries: ["jovenes"] }), { params })).status).toBe(200);
      expect(storedPerson()).toMatchObject({ role: "super-admin", ministries: ["jovenes"] });
      expect((await PATCH(req({ role: "member", ministries: ["jovenes"] }), { params })).status).toBe(200);
      expect(storedPerson()).toMatchObject({ role: "member", ministries: ["jovenes"] });
    });

    it("promoting a legacy member (absent ministries = worship) to admin is fine", async () => {
      stored({ role: "member" });
      expect((await PATCH(req({ role: "admin" }), { params })).status).toBe(200);
      expect(storedPerson().role).toBe("admin");
    });

    it("pins the write to the revision it judged; a concurrent change answers 409", async () => {
      stored({ _rev: "judged-7", role: "member" });
      concurrentEdit();
      const res = await PATCH(req({ role: "admin" }), { params });
      expect(revisions()).toEqual(["judged-7"]);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "Alguien más cambió a esta persona; recarga." });
      nothingWritten();
      expect(storedPerson().role).toBe("member");
    });

    // Slice M (D5, D6, D12): a name, alias or email is judged against the stored person, so a PATCH
    // that carries one reads the person and pins the write to that read. Before slice M this test
    // said «reads nothing and pins nothing»; a PATCH of none of those reads only to pin the type (W9).
    it("a PATCH with an alias reads the person and pins the write to that read", async () => {
      const res = await PATCH(req({ alias: "Ani" }), { params });
      expect(res.status).toBe(200);
      expect(personReads()).toHaveLength(1);
      expect(revisions()).toEqual(["judged-1"]);
      expect(storedPerson().alias).toBe("Ani");
      // …so a concurrent change between that read and the write answers 409 and writes nothing.
      stored({ role: "member" });
      concurrentEdit();
      expect((await PATCH(req({ alias: "Anel" }), { params })).status).toBe(409);
      nothingWritten();
    });

    it("a PATCH of none of role, ministries, name, alias or email reads the type but pins no revision", async () => {
      // Since ADR-0095 the writer pins every patch to the revision of its OWN location read and re-decides on
      // a conflict («pins no revision» of the judged read): a concurrent change does not refuse this edit.
      concurrentEdit();
      const res = await PATCH(req({ memberType: ["voz"], emailSetlist: false }), { params });
      expect(res.status).toBe(200);
      expect(personReads()).toHaveLength(1);
      expect(personReads()[0]).toContain('_type == "teamMembers"');
      // The first try pins its location read (here the same revision), the retry the fresh one.
      expect(revisions()).toEqual(["judged-1", "someone-else"]);
      expect(storedPerson()).toMatchObject({ memberType: ["voz"], notifPrefs: { emailSetlist: false } });
    });

    // W9 (ADR-0081): before the pin, a PATCH with neither role nor ministries patched ANY id —
    // a Jóvenes event included — outside its commit module.
    it("an id that is not a member answers 404 even without role or ministries (W9)", async () => {
      lake().reset(mode);
      lake().putDoc({ _id: "member-1", _type: "ministryEvent", title: "Retiro" });
      const res = await PATCH(req({ memberType: ["voz"] }), { params });
      expect(res.status).toBe(404);
      nothingWritten();
      expect(lake().docs.get("member-1")).not.toHaveProperty("memberType");
    });

    it("a repeated ministry cannot make a change look like none (review finding)", async () => {
      // Stored worship admin; ["kids","kids"] has the stored list's LENGTH but no worship.
      stored({ role: "admin", ministries: ["worship", "kids"] });
      const res = await PATCH(req({ role: "admin", ministries: ["kids", "kids"] }), { params });
      expect(res.status).toBe(400);
      nothingWritten();
    });

    it("a member that does not exist answers 404, not a write", async () => {
      lake().reset(mode);
      const res = await PATCH(req({ role: "admin" }), { params });
      expect(res.status).toBe(404);
      nothingWritten();
    });
  });

  describe("POST", () => {
    const base = { member_name: "Nidia", email: "nidia@example.com" };

    it("creates a Jóvenes admin with the level keyed by ministry", async () => {
      const res = await POST(req({ ...base, ministries: ["jovenes"], ministryRoles: [admin] }));
      expect(res.status).toBe(201);
      expect(createdProfiles()[0]).toMatchObject({
        role: "member",
        ministries: ["jovenes"],
        ministryRoles: [{ _key: "jovenes", _type: "ministryRole", ministry: "jovenes", level: "admin", groups: [] }],
      });
    });

    it("creates a leader leading the groups the request names in leaderOf", async () => {
      const res = await POST(req({ ...base, ministries: ["jovenes"], ministryRoles: [leader] }));
      expect(res.status).toBe(201);
      expect(createdProfiles()[0].ministryRoles).toEqual([{ _key: "jovenes", _type: "ministryRole", ...leader }]);
    });

    it("refuses ministryRoles without ministries", async () => {
      const res = await POST(req({ ...base, ministryRoles: [admin] }));
      expect(res.status).toBe(400);
      nothingWritten();
    });

    it("refuses a role the app does not know, as PATCH does", async () => {
      const res = await POST(req({ ...base, role: "owner" }));
      expect(res.status).toBe(400);
      nothingWritten();
    });

    it("refuses a worship admin outside worship", async () => {
      const res = await POST(req({ ...base, role: "admin", ministries: ["jovenes"] }));
      expect(res.status).toBe(400);
      nothingWritten();
    });

    it("an admin created without ministries is a worship admin, as today", async () => {
      const res = await POST(req({ ...base, role: "admin" }));
      expect(res.status).toBe(201);
      const [doc] = createdProfiles();
      expect(doc.role).toBe("admin");
      expect(doc).not.toHaveProperty("ministries");
    });
  });
});
});
}
