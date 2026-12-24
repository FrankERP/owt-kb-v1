// DELETE /api/admin/members/[id] against the shared fake Content Lake (real GROQ, real revision checks,
// atomic transactions). Since ADR-0095 the delete removes the stub AND every document that holds the
// person's data (profile, photo, backup, archived backups) in one transaction, so every case runs once
// per storage shape: before the copy (all on the member document) and after it (stub + hidden profile).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import type { FakeLake } from "@/app/utils/__tests__/__fixtures__/fakeLake";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  lake: null as null | FakeLake,
  requireActiveManager: vi.fn(),
  // Runs right after the pools read: a concurrent rules edit between the read and the cleanup.
  afterPoolsRead: null as null | (() => void),
  deleteMemberActivity: vi.fn(),
  revalidateServiceViews: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/app/utils/authGuards", () => ({
  requireActiveManager: () => h.requireActiveManager(),
}));

vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
  h.lake = createFakeLake();
  return { serverClient: h.lake.readClient, writeClient: h.lake.writeClient };
});

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: {
    // What the fairness count checks before it reads (an untokened read would answer 0).
    config: () => ({ token: "t", perspective: "published", useCdn: false }),
    fetch: async (q: string, p?: Record<string, unknown>) => {
      const out = await (h.lake as FakeLake).fetch(q, p);
      if (!q.includes("sundayLeads")) return out;
      h.afterPoolsRead?.();
      h.afterPoolsRead = null;
      return out;
    },
  },
}));

vi.mock("@/app/utils/memberActivityCommit", () => ({
  deleteMemberActivity: (...a: unknown[]) => h.deleteMemberActivity(...a),
}));

vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: (...a: unknown[]) => h.revalidateServiceViews(...a),
}));
vi.mock("next/cache", () => ({
  revalidatePath: (...a: unknown[]) => h.revalidatePath(...a),
}));

import { DELETE } from "@/app/api/admin/members/[id]/route";
import {
  MEMBER_DELETE_ERROR,
  MEMBER_HAS_REFERENCES_MESSAGE,
  MEMBER_IN_OPEN_FAIRNESS_MONTH_MESSAGE,
  MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
} from "@/app/utils/memberDelete";
import { SOLVER_CONFIG_DOC_ID, SOLVER_CONFIG_RULES_ID } from "@/app/utils/solverConfigWriteRequest";
import { LAKE_MODES } from "@/app/utils/__tests__/__fixtures__/fakeLake";

const lake = () => h.lake as FakeLake;

function req(): NextRequest {
  return {} as NextRequest;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Every document of person m1: the member (or stub) and, once moved, the data documents. */
const DATA_IDS = ["memberPrivate.m1", "memberPhoto.m1", "memberPrivateBackup.m1", "memberPrivateBackup.m1.restored.2026-12-01"];
const m1Docs = () => [...lake().docs.keys()].filter((id) => id === "m1" || DATA_IDS.includes(id)).sort();

function seedPools(rev: string, sundayLeads: string[]) {
  lake().putDoc({ _id: SOLVER_CONFIG_DOC_ID, _type: "solverConfig", _rev: rev, sundayLeads, saturdayLeads: [], support: [] });
}
const pools = () => lake().docs.get(SOLVER_CONFIG_DOC_ID) as Record<string, unknown> | undefined;
const deleted = () => lake().writes.filter((w) => w.startsWith("delete:")).map((w) => w.slice("delete:".length));

for (const mode of LAKE_MODES) {
describe(`DELETE /api/admin/members/[id] (P2) — members stored ${mode}`, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lake().reset(mode);
    vi.stubEnv("SANITY_WRITE_TOKEN", "t");
    h.afterPoolsRead = null;
    h.requireActiveManager.mockResolvedValue({ user: { role: "super-admin" } });
    h.deleteMemberActivity.mockResolvedValue(true);
    lake().put({ _id: "m1", member_name: "Miembro Uno", email: "m1@example.com", role: "member" });
    if (mode === "moved") {
      lake().putDoc({ _id: "memberPhoto.m1", _type: "memberPhoto", memberId: "m1", key: "k" });
      lake().putDoc({ _id: "memberPrivateBackup.m1", _type: "memberPrivateBackup", memberId: "m1" });
      lake().putDoc({ _id: "memberPrivateBackup.m1.restored.2026-12-01", _type: "memberPrivateBackup", memberId: "m1" });
    }
  });

  // W9 (ADR-0081): the delete took ANY id; it now deletes members only.
  it("answers 404 and deletes nothing for an id held by another type (W9)", async () => {
    const EVENT = "ministryEvent.0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e11";
    lake().putDoc({ _id: EVENT, _type: "ministryEvent", title: "Retiro" });
    seedPools("cfg-1", [EVENT]);
    const res = await DELETE(req(), ctx(EVENT));
    expect(res.status).toBe(404);
    expect(lake().docs.has(EVENT)).toBe(true);
    expect(lake().writes).toEqual([]);
    expect(pools()?.sundayLeads).toEqual([EVENT]);
  });

  // Review finding (PR C): after «Reintenta la eliminación» the member is already gone; refusing
  // a missing id would leave its id in the solver pools forever.
  it("a retry for a member already deleted skips the delete and still runs the pool cleanup", async () => {
    lake().docs.delete("m1");
    seedPools("cfg-1", ["m1"]);
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(deleted()).not.toContain("m1");
    expect(pools()?.sundayLeads).toEqual([]);
    // A retry still removes data documents a first attempt left behind (ADR-0095 I6).
    expect(m1Docs()).toEqual([]);
  });

  it("rejects non-super-admin (R13)", async () => {
    h.requireActiveManager.mockResolvedValue({ user: { role: "admin" } });
    const before = m1Docs();
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(403);
    expect(lake().writes).toEqual([]);
    expect(m1Docs()).toEqual(before);
  });

  it("refuses the caller's own id with nothing written (the last super-admin always stays)", async () => {
    h.requireActiveManager.mockResolvedValue({ user: { role: "super-admin", sanityId: "m1" } });
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: MEMBER_DELETE_ERROR.IS_SELF, message: "No puedes eliminarte a ti mismo." });
    expect(lake().writes).toEqual([]);
  });

  it("returns member_has_references on referential integrity error (R8)", async () => {
    const before = m1Docs();
    lake().hooks.failCommit = Object.assign(
      new Error('Document "m1" cannot be deleted as there are references to it from "role-1"'),
      { statusCode: 409 },
    );
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({
      error: MEMBER_DELETE_ERROR.HAS_REFERENCES,
      message: MEMBER_HAS_REFERENCES_MESSAGE,
      offerRetire: true,
    });
    // One transaction: a refused delete leaves the person's data where it was.
    expect(m1Docs()).toEqual(before);
    expect(lake().dataDoc("m1")).toMatchObject({ email: "m1@example.com" });
    expect(h.revalidateServiceViews).not.toHaveBeenCalled();
    expect(h.revalidatePath).not.toHaveBeenCalled();
  });

  // ── The person's sign-ins (Dec 2026: Jorge had never served and could not be deleted) ────────────
  const signIn = (n: string, member = "m1") => ({
    _id: `loginEvent.${n}`, _type: "loginEvent", member: { _type: "reference", _ref: member }, email: `${member}@example.com`,
  });
  const service = { _id: "role-1", _type: "sunday_role", BGVs: [{ _type: "reference", _ref: "m1", _key: "a" }] };

  it("a person who only signed in is deleted, sign-ins included, and nobody else's go", async () => {
    lake().state.enforceReferences = true;
    for (const d of [signIn("a"), signIn("b"), { ...signIn("c"), _id: "legacy-public-id" }, signIn("z", "m2")]) lake().putDoc(d);
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(m1Docs()).toEqual([]);
    expect([...lake().docs.keys()].filter((id) => lake().docs.get(id)?._type === "loginEvent")).toEqual(["loginEvent.z"]);
    // The referring documents go before the person in the transaction.
    expect(deleted().indexOf("loginEvent.a")).toBeLessThan(deleted().indexOf("m1"));
  });

  it("real history refuses the delete, says which, and keeps EVERYTHING (the sign-ins too)", async () => {
    lake().state.enforceReferences = true;
    for (const d of [signIn("a"), service, { ...service, _id: "drafts.role-1" }, { ...service, _id: "role-2", _type: "special_role" },
      { _id: "setlistProposal.x", _type: "setlistProposal", lead: { _type: "reference", _ref: "m1" } }]) lake().putDoc(d);
    const before = [...lake().docs.keys()].sort();
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: MEMBER_DELETE_ERROR.HAS_REFERENCES,
      message: "No se puede eliminar porque tiene historial en el sistema: 2 servicios y 1 propuesta de setlist. Puedes quitarle el «Tipo» para que deje de ser asignable.",
      offerRetire: true,
    });
    expect([...lake().docs.keys()].sort()).toEqual(before);
    expect(lake().writes).toEqual([]);
    expect(h.deleteMemberActivity).not.toHaveBeenCalled();
  });

  it("a sign-in that lands between the read and the commit is retried once", async () => {
    lake().state.enforceReferences = true;
    lake().putDoc(signIn("a"));
    lake().hooks.beforeCommit = () => lake().putDoc(signIn("late"));
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(m1Docs()).toEqual([]);
    expect(lake().docs.has("loginEvent.late")).toBe(false);
  });

  it("a service that lands between the read and the commit refuses, with nothing deleted", async () => {
    lake().state.enforceReferences = true;
    lake().putDoc(signIn("a"));
    lake().hooks.beforeCommit = () => lake().putDoc(service);
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain("1 servicio.");
    expect(lake().docs.has("loginEvent.a")).toBe(true);
    expect(lake().docs.has("m1")).toBe(true);
  });

  it("without the write token nothing is read as «no sign-ins» and nothing is deleted", async () => {
    vi.stubEnv("SANITY_WRITE_TOKEN", "");
    await expect(DELETE(req(), ctx("m1"))).rejects.toThrow(/SANITY_WRITE_TOKEN/);
    expect(lake().writes).toEqual([]);
  });

  // The fairness record holds a WEAK reference: Sanity would delete under it and Auto would seat a missing id.
  it("refuses a person on the fairness record of this month on; a past record does not stop it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T03:00:00Z") }); // still 2026-12-31 in CDMX
    try {
      const record = (month: string) => ({
        _id: `fairnessMonth.${month}`, _type: "fairnessMonth", month, people: [{ _key: "k", member: { _type: "reference", _ref: "m1", _weak: true } }],
      });
      lake().putDoc(record("2026-12"));
      const refused = await DELETE(req(), ctx("m1"));
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: MEMBER_DELETE_ERROR.HAS_REFERENCES, message: MEMBER_IN_OPEN_FAIRNESS_MONTH_MESSAGE });
      expect(lake().writes).toEqual([]);

      lake().docs.delete("fairnessMonth.2026-12");
      lake().putDoc(record("2026-11"));
      expect((await DELETE(req(), ctx("m1"))).status).toBe(200);
      expect(lake().docs.has("fairnessMonth.2026-11")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes and skips pool cleanup when solverConfig absent", async () => {
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(deleted()).toContain("m1");
    expect(m1Docs()).toEqual([]);
    expect(lake().writes.every((w) => w.startsWith("delete:"))).toBe(true);
    expect(h.deleteMemberActivity).toHaveBeenCalledWith("m1");
    expect(h.revalidateServiceViews).toHaveBeenCalled();
    expect(h.revalidatePath).toHaveBeenCalledWith("/me");
  });

  it("deletes and revision-guards pool cleanup (R9)", async () => {
    seedPools("cfg-1", ["m1", "other"]);
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(m1Docs()).toEqual([]);
    expect(pools()?.sundayLeads).toEqual(["other"]);
    expect(pools()?._rev).not.toBe("cfg-1");
    expect(h.revalidateServiceViews).toHaveBeenCalled();
  });

  // ADR-0095 (plan step 7): the rules may live under `solverConfig.rules`; the cleanup patches the id it read.
  it("cleans the pools of `solverConfig.rules` when it is the only rules document", async () => {
    lake().putDoc({ _id: SOLVER_CONFIG_RULES_ID, _type: "solverConfig", _rev: "cfg-d1", sundayLeads: ["m1", "other"], saturdayLeads: [], support: [] });
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(lake().docs.get(SOLVER_CONFIG_RULES_ID)?.sundayLeads).toEqual(["other"]);
    expect(pools()).toBeUndefined();
  });

  it("with both rules documents, cleans the dotted one and leaves the legacy copy", async () => {
    seedPools("cfg-1", ["m1"]);
    lake().putDoc({ _id: SOLVER_CONFIG_RULES_ID, _type: "solverConfig", _rev: "cfg-d1", sundayLeads: ["m1", "other"], saturdayLeads: [], support: [] });
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(200);
    expect(lake().docs.get(SOLVER_CONFIG_RULES_ID)?.sundayLeads).toEqual(["other"]);
    expect(pools()).toMatchObject({ _rev: "cfg-1", sundayLeads: ["m1"] });
  });

  it("returns member_deleted_pool_cleanup_failed without revalidate when cleanup fails (R9b)", async () => {
    seedPools("cfg-1", ["m1"]);
    // The rules move between the pools read and the cleanup: the cleanup's revision guard refuses it.
    h.afterPoolsRead = () => seedPools("cfg-2", ["m1"]);
    const res = await DELETE(req(), ctx("m1"));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({
      error: MEMBER_DELETE_ERROR.POOL_CLEANUP_FAILED,
      message: MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
      deleted: true,
      kind: "stale_revision",
    });
    expect(deleted()).toContain("m1");
    expect(m1Docs()).toEqual([]);
    expect(pools()).toMatchObject({ _rev: "cfg-2", sundayLeads: ["m1"] });
    expect(h.revalidateServiceViews).not.toHaveBeenCalled();
    expect(h.revalidatePath).not.toHaveBeenCalled();
  });

  it("does not revert delete on stale_revision during cleanup (R9/R12)", async () => {
    seedPools("cfg-1", ["m1"]);
    h.afterPoolsRead = () => seedPools("cfg-stale", ["m1"]);
    await DELETE(req(), ctx("m1"));
    expect(deleted().filter((id) => id === "m1")).toHaveLength(1);
    expect(lake().docs.has("m1")).toBe(false);
    expect(lake().dataDoc("m1")).toBeUndefined();
  });
});
}
