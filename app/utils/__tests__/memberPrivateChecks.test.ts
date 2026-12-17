// The migration's proving modes (plan 2026-12-16-member-private-data §7): `selfcheck` and `writecheck`
// against the fake Content Lake, with the app's own read paths and writer helper running unmodified on
// it (the Sanity client modules are mocked with the lake; real GROQ through groq-js, real revision
// checks, real transactions). Each check's pass path, and its fail path where a reader or a write goes
// wrong; the dry run; paging; and the rule that no answer carries an id, a name or an email.
//
// Fail paths that need a broken READER are made with a fault on one query's result (`faults`), which is
// what a reader that projects the wrong field would return; fail paths about the DATA are made with the
// data itself (a stale access cache, a stub that shares the profile's revision, a damaged photo).

import { createHash, randomBytes } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: () => {} }));

const lake = vi.hoisted(() => ({
  ref: null as null | import("./__fixtures__/fakeLake").FakeLake,
  faults: [] as Array<(q: string, p: Record<string, unknown>, result: unknown) => unknown>,
  seen: [] as Array<{ q: string; p: Record<string, unknown> }>,
}));
async function faultyClient() {
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  lake.ref = lake.ref ?? createFakeLake();
  const fetch = async (q: string, p: Record<string, unknown> = {}) => {
    lake.seen.push({ q, p });
    let r = await L.fetch(q, p);
    for (const f of lake.faults) r = f(q, p, r);
    return r;
  };
  return { fetch };
}
vi.mock("@/sanity/lib/serverClient", async () => {
  const read = await faultyClient();
  return { serverClient: read, writeClient: lake.ref!.writeClient };
});
vi.mock("@/sanity/lib/operationalClient", async () => {
  const read = await faultyClient();
  return { operationalClient: read, rawIntegrityClient: read };
});

import { MEMBER_PROFILE_QUERY } from "@/app/(client)/me/queries";
import type { FakeLake } from "./__fixtures__/fakeLake";
import { WRITECHECKS, SELFCHECKS, memberChecks } from "../memberPrivateChecks";
import { __clearMemberAccessCache, getMemberAccess } from "../memberAccess";
import { runMigration, type MigrationAnswer, type MigrationBody, type MigrationDeps } from "../memberPrivateMigration";
import { memberPhotoId, memberPrivateId } from "../memberPrivateGroq";
import { commitMemberGuarded, commitMemberPhoto } from "../memberPrivateWrite";
import { SETLIST_PUSH_WORSHIP_QUERY } from "../notifyTargets";
import { SETLIST_LISTENERS_QUERY } from "../outboxSweep";
import { worshipRosterQuery } from "../serviceReadQueries";

// ── Fixtures ─────────────────────────────────────────────────────────────────

const ANEL = "3f2a9c1e-7b44-4d0e-9a51-0c6f2e8d7a11";
const BETO = "Q9xL_2mPz-7KvR4tWb8nYc";
const CARLA = "8e1d4b77-2c9a-41f0-b3e6-5a7d9c0f1b22";
const DARIO = "ad7Fq3Lp9Zx_Ms2Nv5Rt1W";
const EVA = "c4b8e2a1-9f3d-4e7a-8b6c-1d2e3f4a5b33";
const FELIX = "fx9K2mQ7wE_rT4yU8iO1pA";
const GIL = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c44";
const BOT = "member-dev-verify";
const SVC = "service-account-claude";
const ROLE = "sundayRoleFixture01";

type Fixture = Record<string, unknown> & { _id: string; member_name: string; email?: string };

const MEMBERS: Fixture[] = [
  { _id: ANEL, member_name: "Anel Fixturez", alias: "Anita", email: "anel.fixturez@example.test", ministries: ["worship"], role: "member", unavailableDates: ["2026-12-20"], unavailabilityNotes: [{ _key: "n1", date: "2026-12-20", note: "viaje" }], passwordHash: "$2a$10$fixturehashfixturehashfixtu", notifPrefs: { email: true, setlist: true }, lastSeen: "2026-12-15T10:00:00Z" },
  { _id: BETO, member_name: "Beto Kidsonly", email: "beto.kids@example.test", ministries: ["kids"], role: "member", unavailableDates: ["2027-01-03"] },
  { _id: CARLA, member_name: "Carla Disabledia", email: "carla.off@example.test", disabled: true, role: "member" },
  { _id: DARIO, member_name: "Dario Adminez", email: "dario.admin@example.test", role: "admin", ministries: ["worship"] },
  { _id: EVA, member_name: "Eva Otheruno", email: "eva.other@example.test" },
  { _id: FELIX, member_name: "Felix Otherdos", email: "felix.other@example.test", ministries: ["worship", "jovenes"] },
  { _id: GIL, member_name: "Gil Phototres", email: "gil.photo@example.test", googlePhotoUrl: "https://lh3.googleusercontent.com/gil-fixture" },
  { _id: BOT, member_name: "Verificador Botfixture", email: "verify.bot@example.test", ministries: ["worship"] },
  { _id: SVC, member_name: "Servicio Cuentafixture", email: "svc.account@example.test" },
];
/** Every id, name and email of the fixtures: no answer may contain any of them. */
const SECRETS = MEMBERS.flatMap((m) => [m._id, m.member_name, ...(m.email ? [m.email] : []), ...(typeof m.alias === "string" ? [m.alias] : [])]);

const TEST_JPEG = Buffer.from("jpeg-ish fixture bytes for a member photo");

/** A prepared photo whose stored hash matches its bytes, as `prepareMemberPhoto` makes one. */
const prepared = (bytes: Buffer = TEST_JPEG) => ({
  key: randomBytes(16).toString("base64url"),
  sha256: createHash("sha256").update(bytes).digest("hex"),
  data: bytes.toString("base64"),
  contentType: "image/jpeg" as const,
});

function seed(l: FakeLake, mode: "public" | "moved") {
  l.reset(mode);
  for (const m of MEMBERS) l.put(m);
  l.putDoc({ _id: ROLE, _type: "sunday_role", published: true, date: "2026-12-20", Lead: [{ _type: "reference", _ref: ANEL, _key: "l1" }] });
}

const ANSWERS: MigrationAnswer[] = [];
let prepareCalls = 0;

function makeDeps(l: FakeLake): MigrationDeps {
  let t = Date.parse("2026-12-17T10:00:00.000Z");
  return {
    read: l.readClient,
    raw: l.readClient,
    write: l.writeClient as unknown as MigrationDeps["write"],
    preparePhoto: async (input: Buffer) => {
      prepareCalls++;
      return prepared(input);
    },
    fetchBytes: async () => new Uint8Array(),
    fetchStatus: async () => 404,
    // The photo route reads `process.env`, so the checks sign with the same environment.
    env: process.env,
    now: () => new Date((t += 1)),
    random: Math.random,
    projectId: "proj1",
    dataset: "production",
    checks: memberChecks,
  };
}

const body = (b: Partial<MigrationBody> & { mode: MigrationBody["mode"] }): MigrationBody => ({
  limit: 10,
  offset: 0,
  apply: false,
  allowMissingPhoto: false,
  baseline: false,
  ...b,
});

async function run(b: Partial<MigrationBody> & { mode: MigrationBody["mode"] }) {
  const a = await runMigration(body(b), makeDeps(L));
  ANSWERS.push(a);
  return a;
}

type Counts = Record<string, number>;
const tally = (a: MigrationAnswer) => a.body as unknown as { ok: boolean; pass: Counts; fail: Counts; skip: Counts; failTotal: number } & Record<string, unknown>;
const failing = (a: MigrationAnswer) => Object.entries(tally(a).fail ?? {}).filter(([, n]) => n > 0).map(([k]) => k);

/** The lake the mocked client modules were built on (created when the checks module imported them). */
const L = lake.ref!;
const snapshot = () => JSON.stringify([...L.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

const savedEnv: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ["MEMBER_PHOTO_URL_SECRET", "VERCEL_ENV"]) savedEnv[k] = process.env[k];
  process.env.MEMBER_PHOTO_URL_SECRET = "p".repeat(48);
  delete process.env.VERCEL_ENV;
  seed(L, "moved");
  lake.faults.length = 0;
  lake.seen.length = 0;
  prepareCalls = 0;
  __clearMemberAccessCache();
});
afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

afterAll(() => {
  // Counts and booleans only: no answer of any test names a member.
  const all = JSON.stringify(ANSWERS);
  expect(ANSWERS.length).toBeGreaterThan(10);
  for (const s of SECRETS) expect(all.includes(s), s).toBe(false);
  expect(all).not.toMatch(/https?:\/\//);
});

// ── selfcheck ────────────────────────────────────────────────────────────────

describe("selfcheck", () => {
  it("refuses a group with a member not moved, and the bot before the move without baseline", async () => {
    seed(L, "public");
    const a = await run({ mode: "selfcheck", pick: "synthetic" });
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ ok: false, refused: "group_not_moved", notMoved: 1 });
    const e = await run({ mode: "selfcheck", pick: "everyone" });
    expect(e.status).toBe(409);
  });

  it("baseline: every read path agrees with the bot's member document before the move (§5 R1 dev check)", async () => {
    seed(L, "public");
    const before = snapshot();
    const a = await run({ mode: "selfcheck", pick: "synthetic", baseline: true });
    expect(a.status).toBe(200);
    expect(failing(a)).toEqual([]);
    expect(tally(a)).toMatchObject({ ok: true, baseline: true, notMoved: 1, pageMembers: 1, moreAfter: 0, last: true });
    expect(tally(a).pass.signIn + tally(a).pass.meProfile + tally(a).pass.access).toBe(3);
    expect(snapshot()).toBe(before);
  });

  it("every read path agrees with every moved member's profile, and writes nothing", async () => {
    await commitMemberPhoto(ANEL, prepared());
    const before = snapshot();
    const writesBefore = L.writes.length;
    const a = await run({ mode: "selfcheck", pick: "everyone", limit: 50 });
    expect(a.status).toBe(200);
    expect(failing(a)).toEqual([]);
    const t = tally(a);
    expect(t.ok).toBe(true);
    expect(t.pageMembers).toBe(MEMBERS.length);
    for (const c of SELFCHECKS) expect(t.pass[c] + t.skip[c], c).toBe(MEMBERS.length);
    // Audiences both ways: worship members present (ANEL, DARIO, FELIX, BOT), others proven absent.
    expect(t.pass.solverRoster).toBe(MEMBERS.length);
    expect(t.pass.kidsRoster).toBe(MEMBERS.length);
    // Only ANEL is seated; the listeners leave out the bot and CARLA is not worship.
    expect(t.pass.schedule).toBe(1);
    expect(t.pass.setlistListeners).toBe(MEMBERS.length);
    expect(snapshot()).toBe(before);
    expect(L.writes.length).toBe(writesBefore);
  });

  it("fails `access` when the access snapshot differs from the stored fields", async () => {
    // A cached snapshot from before a demotion: the cached read no longer matches the profile.
    await getMemberAccess(DARIO);
    await commitMemberGuarded(DARIO, L.docs.get(memberPrivateId(DARIO))!._rev, { set: { role: "member" } });
    const a = await run({ mode: "selfcheck", pick: "everyone", limit: 50 });
    expect(failing(a)).toEqual(["access"]);
    expect(tally(a).fail.access).toBe(1);
    expect(tally(a).ok).toBe(false);
  });

  it("fails an audience check when a member is missing from an audience it belongs to", async () => {
    lake.faults.push((q, _p, r) => (q === SETLIST_PUSH_WORSHIP_QUERY && Array.isArray(r) ? r.filter((x: { _id: string }) => x._id !== ANEL) : r));
    const a = await run({ mode: "selfcheck", pick: "everyone", limit: 50 });
    expect(failing(a)).toEqual(["worshipAudience"]);
    expect(tally(a).fail.worshipAudience).toBe(1);
  });

  it("fails an audience check when a member is present in an audience it must be excluded from", async () => {
    // A kids-only member in the solver's worship roster, and a disabled member among the setlist listeners.
    const roster = worshipRosterQuery().query;
    lake.faults.push((q, _p, r) => (q === roster && Array.isArray(r) ? [...r, { ...r[0], _id: BETO }] : r));
    lake.faults.push((q, _p, r) => (q === SETLIST_LISTENERS_QUERY && Array.isArray(r) ? [...r, { ...r[0], _id: CARLA }] : r));
    const a = await run({ mode: "selfcheck", pick: "everyone", limit: 50 });
    expect(failing(a).sort()).toEqual(["setlistListeners", "solverRoster"]);
    expect(tally(a).fail.solverRoster).toBe(1);
    expect(tally(a).fail.setlistListeners).toBe(1);
  });


  it("a member's data still on the public stub is caught (a reader of the wrong document)", async () => {
    // The stub keeps an old email while the profile has the new one: readers that use priv() pass;
    // a reader that reads the stub raw would fail. Here a reader is made to read the stub.
    lake.faults.push((q, p, r) => (q === MEMBER_PROFILE_QUERY && p.id === EVA && r ? { ...(r as object), email: "stale@example.invalid" } : r));
    const a = await run({ mode: "selfcheck", pick: "everyone", limit: 50 });
    expect(failing(a)).toEqual(["meProfile"]);
  });

  it("pages over every moved member exactly once, in _id order, until the last page", async () => {
    const seenIds: string[] = [];
    const pages: Array<Record<string, unknown>> = [];
    let offset = 0;
    for (let guard = 0; guard < 10; guard++) {
      lake.seen.length = 0;
      const a = await run({ mode: "selfcheck", pick: "everyone", limit: 4, offset });
      expect(a.status).toBe(200);
      const t = tally(a);
      pages.push(t);
      seenIds.push(...lake.seen.filter((s) => s.q === MEMBER_PROFILE_QUERY).map((s) => s.p.id as string));
      if (t.last) break;
      offset += 4;
    }
    expect(pages.map((p) => p.pageMembers)).toEqual([4, 4, 1]);
    expect(pages.map((p) => p.moreAfter)).toEqual([5, 1, 0]);
    expect(pages.map((p) => p.last)).toEqual([false, false, true]);
    expect(seenIds).toEqual(MEMBERS.map((m) => m._id).sort());
    expect(new Set(seenIds).size).toBe(MEMBERS.length);
  });

  it("an offset past the end answers an empty last page", async () => {
    const a = await run({ mode: "selfcheck", pick: "everyone", limit: 5, offset: 40 });
    expect(tally(a)).toMatchObject({ ok: true, pageMembers: 0, moreAfter: 0, last: true });
  });
});

// ── writecheck ───────────────────────────────────────────────────────────────

describe("writecheck", () => {
  it("pages over the group by offset, each member once, in _id order, until the last page", async () => {
    const seenIds: string[] = [];
    const pages: Array<Record<string, unknown>> = [];
    let offset = 0;
    for (let guard = 0; guard < 10; guard++) {
      lake.seen.length = 0;
      const a = await run({ mode: "writecheck", pick: "everyone", limit: 4, offset });
      expect(a.status).toBe(200);
      const t = tally(a);
      expect(failing(a)).toEqual([]);
      pages.push(t);
      seenIds.push(...new Set(lake.seen.filter((x) => typeof x.p.id === "string" && MEMBERS.some((m) => m._id === x.p.id)).map((x) => x.p.id as string)));
      if (t.last) break;
      offset = t.nextOffset as number;
    }
    expect(pages.map((p) => p.checked)).toEqual([4, 4, 1]);
    expect(pages.map((p) => p.nextOffset)).toEqual([4, 8, 9]);
    expect(pages.map((p) => p.moreAfter)).toEqual([5, 1, 0]);
    expect(pages.map((p) => p.last)).toEqual([false, false, true]);
    expect(seenIds).toEqual(MEMBERS.map((m) => m._id).sort());
  });

  it("refuses an offset at or past the end of the group, so a check that runs nobody is never green", async () => {
    const a = await run({ mode: "writecheck", pick: "synthetic", apply: true, offset: 1 });
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ ok: false, refused: "offset_past_end", groupSize: 1, offset: 1 });
    const b = await run({ mode: "writecheck", pick: "everyone", offset: MEMBERS.length });
    expect(b.status).toBe(409);
    expect(b.body).toMatchObject({ refused: "offset_past_end" });
  });

  it("a page cut short by the time budget answers nextOffset after the last member it checked", async () => {
    const ids = MEMBERS.map((m) => m._id).sort();
    // The clock jumps past the budget while the second member is checked: the third is never started.
    let late = false;
    lake.faults.push((_q, p, r) => {
      if (p.id === ids[1]) late = true;
      return r;
    });
    const deps = makeDeps(L);
    const base = Date.parse("2026-12-17T10:00:00.000Z");
    let t = base;
    deps.now = () => new Date(late ? base + 46_000 : (t += 1));
    const a = await runMigration(body({ mode: "writecheck", pick: "everyone", limit: 10 }), deps);
    ANSWERS.push(a);
    expect(tally(a)).toMatchObject({ ok: false, timeBudgetHit: true, checked: 2, nextOffset: 2, moreAfter: MEMBERS.length - 2, last: false, failTotal: 0 });
    lake.faults.length = 0;
    const rest = await run({ mode: "writecheck", pick: "everyone", limit: 10, offset: 2 });
    expect(tally(rest)).toMatchObject({ ok: true, timeBudgetHit: false, checked: MEMBERS.length - 2, nextOffset: MEMBERS.length, last: true });
  });

  it("refuses a group with a member not moved", async () => {
    seed(L, "public");
    const a = await run({ mode: "writecheck", pick: "synthetic", apply: true });
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ ok: false, refused: "group_not_moved" });
    expect(L.writes).toEqual([]);
  });

  it("a dry run reads every revision and writes nothing", async () => {
    await commitMemberPhoto(ANEL, prepared());
    const before = snapshot();
    const writes = L.writes.length;
    const a = await run({ mode: "writecheck", pick: "everyone" });
    expect(a.status).toBe(200);
    expect(failing(a)).toEqual([]);
    const t = tally(a);
    expect(t).toMatchObject({ ok: true, apply: false, writes: 0, photoSet: 0, photoRemoved: 0, checked: MEMBERS.length });
    expect(t.wouldWrite).toBeGreaterThan(0);
    for (const c of ["meAvailabilityRev", "kidsAvailabilityRev", "readinessRev", "adminEditorRev", "mcpMemberRev", "access"]) expect(t.pass[c], c).toBe(MEMBERS.length);
    expect(t.pass.photoSigned).toBe(1);
    expect(t.pass.photoTampered).toBe(1);
    expect(snapshot()).toBe(before);
    expect(L.writes.length).toBe(writes);
    expect(prepareCalls).toBe(0);
  });

  it("apply on the bot: test photo set and removed, every probe lands on the profile, the stub untouched", async () => {
    const stubBefore = L.docs.get(BOT)!;
    const profileBefore = L.docs.get(memberPrivateId(BOT))!;
    const a = await run({ mode: "writecheck", pick: "synthetic", apply: true });
    expect(a.status).toBe(200);
    expect(failing(a)).toEqual([]);
    const t = tally(a);
    expect(t).toMatchObject({ ok: true, apply: true, photoSet: 1, photoRemoved: 1, timeBudgetHit: false });
    for (const c of ["availabilityWrite", "nameWrite", "nameRoundTrip", "staleRevConflict", "staleRevRetry", "photoSigned", "photoTampered", "testPhoto"]) expect(t.pass[c], c).toBe(1);
    // The bot has no lastSeen: nothing to write back.
    expect(t.skip.lastSeenWrite).toBe(1);
    expect(prepareCalls).toBe(1);
    // The stub never moved; the profile holds the same data (and no photo) after the call.
    const stubAfter = L.docs.get(BOT)!;
    const profileAfter = L.docs.get(memberPrivateId(BOT))!;
    expect(stubAfter._rev).toBe(stubBefore._rev);
    expect(stubAfter).toEqual(stubBefore);
    const data = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith("_")));
    expect(data(profileAfter)).toEqual(data(profileBefore));
    expect(profileAfter._rev).not.toBe(profileBefore._rev);
    expect(L.docs.has(memberPhotoId(BOT))).toBe(false);
  });

  it("apply on a member with a photo keeps the photo and writes back lastSeen", async () => {
    await commitMemberPhoto(ANEL, prepared());
    const photoBefore = L.docs.get(memberPhotoId(ANEL));
    const a = await run({ mode: "writecheck", pick: "everyone", apply: true });
    expect(failing(a)).toEqual([]);
    const t = tally(a);
    expect(t.photoSet).toBe(0);
    expect(t.pass.lastSeenWrite).toBe(1);
    // The name round trip is the bot's only.
    expect(t.pass.nameRoundTrip).toBe(0);
    expect(t.skip.nameRoundTrip).toBe(MEMBERS.length);
    expect(L.docs.get(memberPhotoId(ANEL))).toEqual(photoBefore);
    for (const m of MEMBERS) expect(L.docs.get(memberPrivateId(m._id))!.member_name).toBe(m.member_name);
  });

  it("a guarded write under the stub's revision is refused, then accepted on retry with the data revision", async () => {
    const a = await run({ mode: "writecheck", pick: "synthetic", apply: true });
    expect(tally(a).pass.staleRevConflict).toBe(1);
    expect(tally(a).pass.staleRevRetry).toBe(1);
  });

  it("fails the stale-revision probe when the stub's revision is the data revision", async () => {
    // Indistinguishable revisions (the stub kept in step with the profile after every commit): the
    // stub-revision write lands, so I3 is not proven.
    const sync = () => {
      const stub = L.docs.get(BOT)!;
      L.docs.set(BOT, { ...stub, _rev: L.docs.get(memberPrivateId(BOT))!._rev });
    };
    const original = L.writeClient.transaction;
    L.writeClient.transaction = () => {
      const tx = original();
      const commit = tx.commit;
      tx.commit = async (o?: { returnDocuments?: boolean }) => {
        const r = await commit(o);
        sync();
        return r;
      };
      return tx;
    };
    try {
      sync();
      const a = await run({ mode: "writecheck", pick: "synthetic", apply: true });
      expect(failing(a)).toContain("staleRevConflict");
      expect(tally(a).ok).toBe(false);
    } finally {
      L.writeClient.transaction = original;
    }
  });


  it("fails the revision checks when a reader projects the stub's revision", async () => {
    lake.faults.push((q, p, r) => (p.id === BOT && r && typeof r === "object" && !Array.isArray(r) && "_rev" in (r as object) && q.includes("unavailabilityNotes") ? { ...(r as object), _rev: L.docs.get(BOT)!._rev } : r));
    const a = await run({ mode: "writecheck", pick: "synthetic" });
    expect(failing(a).length).toBeGreaterThan(0);
    expect(tally(a).ok).toBe(false);
  });

  it("the signed photo URL answers the stored JPEG; a tampered signature answers 404", async () => {
    await commitMemberPhoto(ANEL, prepared());
    const a = await run({ mode: "writecheck", pick: "everyone" });
    expect(tally(a).pass.photoSigned).toBe(1);
    expect(tally(a).pass.photoTampered).toBe(1);
    expect(tally(a).skip.photoSigned).toBe(MEMBERS.length - 1);
  });

  it("fails the photo check when the stored photo is damaged", async () => {
    await commitMemberPhoto(ANEL, prepared());
    const doc = L.docs.get(memberPhotoId(ANEL))!;
    L.docs.set(memberPhotoId(ANEL), { ...doc, data: Buffer.from("other bytes").toString("base64") });
    const a = await run({ mode: "writecheck", pick: "everyone" });
    expect(failing(a)).toEqual(["photoSigned"]);
  });

  it("removes the test photo even when a probe fails", async () => {
    lake.faults.push((q, p, r) => (q === MEMBER_PROFILE_QUERY || (p.id === BOT && q.includes("unavailabilityNotes") && r && !Array.isArray(r)) ? { ...(r as object), _rev: "not-the-data-rev" } : r));
    const a = await run({ mode: "writecheck", pick: "synthetic", apply: true });
    expect(tally(a).ok).toBe(false);
    expect(tally(a)).toMatchObject({ photoSet: 1, photoRemoved: 1 });
    expect(L.docs.has(memberPhotoId(BOT))).toBe(false);
    expect(L.docs.get(memberPrivateId(BOT))!.photo).toBeUndefined();
  });


  it("does not remove a photo the bot already had", async () => {
    await commitMemberPhoto(BOT, prepared());
    const photo = L.docs.get(memberPhotoId(BOT));
    const a = await run({ mode: "writecheck", pick: "synthetic", apply: true });
    expect(failing(a)).toEqual([]);
    expect(tally(a)).toMatchObject({ photoSet: 0, photoRemoved: 0 });
    expect(tally(a).skip.testPhoto).toBe(1);
    expect(L.docs.get(memberPhotoId(BOT))).toEqual(photo);
  });

  it("lists every check it reports", async () => {
    const a = await run({ mode: "writecheck", pick: "synthetic" });
    expect(Object.keys(tally(a).pass).sort()).toEqual([...WRITECHECKS].sort());
  });
});
