// The member private data migration (plan 2026-12-16-member-private-data §6, §7): every mode against
// the fake Content Lake (real GROQ through groq-js, real revision checks, real transactions), every
// refusal, the dry-run rule, the §6 round trip, the id shape, the batch draw's stability, and the
// rule that no answer carries an id, a name or an email.

import { createHash, randomBytes } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// The real photo preparer (sharpcheck) imports the member writer and the revalidation helpers.
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: () => {} }));

import { createFakeLake, type FakeLake } from "./__fixtures__/fakeLake";
import {
  BATCH3_KINDS,
  LEGACY_PROPOSAL_PREFIX,
  SANITY_ID_RE,
  archivedBackupId,
  imageAssetCdnUrl,
  jpegSize,
  legacyProposalId,
  loadPickGroup,
  mintedMemberIds,
  parseMigrationBody,
  restoreStamp,
  runMigration,
  type MigrationAnswer,
  type MigrationBody,
  type MigrationDeps,
} from "../memberPrivateMigration";
import { memberPhotoId, memberPrivateBackupId, memberPrivateId } from "../memberPrivateGroq";
import { SOLVER_CONFIG_DOC_ID, SOLVER_CONFIG_RULES_ID } from "../solverConfigWriteRequest";
import { prepareMemberPhoto } from "../memberPhotoCommit";

// ── Fixtures ─────────────────────────────────────────────────────────────────

const SECRET = "s".repeat(48);
const PROJECT = "proj1";
const DATASET = "production";
const cdn = (hash: string, size: string, ext: string) => `https://cdn.sanity.io/images/${PROJECT}/${DATASET}/${hash}-${size}.${ext}`;
const assetId = (hash: string, size: string, ext: string) => `image-${hash}-${size}-${ext}`;
const photoRef = (id: string) => ({ _type: "image", asset: { _type: "reference", _ref: id } });

const ASSET_ANEL = assetId("anaPhotoHash11", "600x400", "jpg");
const ASSET_GIL = assetId("gilPhotoHash22", "800x800", "png");
const ASSET_COVER = assetId("coverHash33", "300x300", "jpg");
const ASSET_OLD = assetId("oldReplacedHash44", "640x480", "jpg");

const ANEL = "3f2a9c1e-7b44-4d0e-9a51-0c6f2e8d7a11";
const BETO = "Q9xL_2mPz-7KvR4tWb8nYc";
const CARLA = "8e1d4b77-2c9a-41f0-b3e6-5a7d9c0f1b22";
const DARIO = "ad7Fq3Lp9Zx_Ms2Nv5Rt1W";
const EVA = "c4b8e2a1-9f3d-4e7a-8b6c-1d2e3f4a5b33";
const FELIX = "fx9K2mQ7wE_rT4yU8iO1pA";
const GIL = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c44";
const HANS = "hg3N8vB5cX_zL1kJ6mH0qW";
const IRMA = "9d8c7b6a-5f4e-4d3c-2b1a-0f9e8d7c6b55";
const JUAN = "jn5T1rY9uI_oP3aS7dF2gH";
const BOT = "member-dev-verify";
const SVC = "service-account-claude";
const NEWBIE = "b7a6c5d4-e3f2-4a1b-9c8d-7e6f5a4b3c66";

interface Fixture {
  _id: string;
  member_name: string;
  email?: string;
  [k: string]: unknown;
}

const MEMBERS: Fixture[] = [
  { _id: ANEL, member_name: "Anel Fixturez", alias: "Anita", email: "anel.fixturez@example.test", ministries: ["worship"], role: "member", unavailableDates: ["2026-12-20"], unavailabilityNotes: [{ _key: "n1", date: "2026-12-20", note: "viaje" }], profilePhoto: photoRef(ASSET_ANEL), instruments: ["Guitarra"], slug: { _type: "slug", current: "anel-fixturez" }, passwordHash: "$2a$10$fixturehashfixturehashfixtu", notifPrefs: { email: true }, lastSeen: "2026-12-15T10:00:00Z" },
  { _id: BETO, member_name: "Beto Kidsonly", email: "beto.kids@example.test", ministries: ["kids"], role: "member" },
  { _id: CARLA, member_name: "Carla Disabledia", email: "carla.off@example.test", disabled: true, role: "member" },
  { _id: DARIO, member_name: "Dario Adminez", email: "dario.admin@example.test", role: "admin", ministries: ["worship"] },
  { _id: EVA, member_name: "Eva Otheruno", email: "eva.other@example.test" },
  { _id: FELIX, member_name: "Felix Otherdos", email: "felix.other@example.test", ministries: ["worship", "jovenes"] },
  { _id: GIL, member_name: "Gil Phototres", email: "gil.photo@example.test", profilePhoto: photoRef(ASSET_GIL), googlePhotoUrl: "https://lh3.googleusercontent.com/gil-fixture" },
  { _id: HANS, member_name: "Hans Othercuatro", email: "hans.other@example.test", memberType: "musico" },
  { _id: IRMA, member_name: "Irma Othercinco", email: "irma.other@example.test", singsAndPlays: true },
  { _id: JUAN, member_name: "Juan Otherseis", email: "juan.other@example.test", themePref: "dark" },
  { _id: BOT, member_name: "Verificador Botfixture", email: "verify.bot@example.test", ministries: ["worship"] },
  { _id: SVC, member_name: "Servicio Cuentafixture", email: "svc.account@example.test" },
];

const PROPOSAL_ROOT = "legacyProposalRootFixture01";
const PROPOSAL_CREATED = "2026-07-04T15:00:00Z";

function seed(lake: FakeLake, members: Fixture[] = MEMBERS) {
  lake.reset("public");
  for (const m of members) lake.put(m);
  lake.putDoc({ _id: ASSET_ANEL, _type: "sanity.imageAsset", url: cdn("anaPhotoHash11", "600x400", "jpg"), originalFilename: "anel-fixturez.jpg" });
  lake.putDoc({ _id: ASSET_GIL, _type: "sanity.imageAsset", url: cdn("gilPhotoHash22", "800x800", "png"), originalFilename: "gil.png" });
  lake.putDoc({ _id: ASSET_COVER, _type: "sanity.imageAsset", url: cdn("coverHash33", "300x300", "jpg") });
  lake.putDoc({ _id: ASSET_OLD, _type: "sanity.imageAsset", url: cdn("oldReplacedHash44", "640x480", "jpg") });
  lake.putDoc({ _id: "songFixture01", _type: "post", title: "Canción", mainImage: { asset: { _type: "reference", _ref: ASSET_COVER } } });
  lake.putDoc({ _id: SOLVER_CONFIG_DOC_ID, _type: "solverConfig", personTokens: "id", caps: [{ _key: "c1", person: ANEL, cap: 2 }] });
  lake.putDoc({ _id: PROPOSAL_ROOT, _type: "setlistProposal", _createdAt: PROPOSAL_CREATED, role: { _type: "reference", _ref: "roleFixture01" }, team_notes: "nota" });
  lake.putDoc({ _id: "setlistProposal.dottedFixture02", _type: "setlistProposal", _createdAt: "2026-11-01T00:00:00Z" });
}

/** Every answer any test got: the no-ids test searches them all. */
const ANSWERS: MigrationAnswer[] = [];
/** Every id the module created, across all tests: the id-shape test checks them all. */
const CREATED_IDS = new Set<string>();

function body(b: Partial<MigrationBody> & { mode: MigrationBody["mode"] }): MigrationBody {
  return { limit: 10, offset: 0, apply: false, allowMissingPhoto: false, baseline: false, ...b };
}

interface Knobs {
  failFetch?: Set<string>;
  cdnStatus?: (url: string) => number;
  env?: Record<string, string | undefined>;
}

function makeDeps(lake: FakeLake, knobs: Knobs = {}): MigrationDeps {
  let t = Date.parse("2026-12-17T10:00:00.000Z");
  let seedN = 7;
  const writer = {
    transaction() {
      const tx = lake.writeClient.transaction();
      const create = tx.create.bind(tx);
      tx.create = (doc: Record<string, unknown> & { _id: string }) => {
        CREATED_IDS.add(doc._id);
        return create(doc as never);
      };
      return tx;
    },
  };
  return {
    read: lake.readClient,
    raw: lake.readClient,
    write: writer as unknown as MigrationDeps["write"],
    preparePhoto: async (input: Buffer) => ({
      key: randomBytes(16).toString("base64url"),
      sha256: createHash("sha256").update(input).digest("hex"),
      data: input.toString("base64"),
      contentType: "image/jpeg" as const,
    }),
    fetchBytes: async (url: string) => {
      if (knobs.failFetch?.has(url)) throw new Error("fetch failed");
      return new TextEncoder().encode(`bytes of ${url.length}`);
    },
    fetchStatus: async (url: string) => (knobs.cdnStatus ? knobs.cdnStatus(url) : lake.docs.has(url) ? 200 : 404),
    env: knobs.env ?? { MEMBER_PHOTO_URL_SECRET: SECRET },
    now: () => new Date((t += 1)),
    random: () => {
      seedN = (seedN * 16807) % 2147483647;
      return seedN / 2147483647;
    },
    projectId: PROJECT,
    dataset: DATASET,
  };
}

async function run(lake: FakeLake, b: Partial<MigrationBody> & { mode: MigrationBody["mode"] }, knobs: Knobs = {}) {
  const answer = await runMigration(body(b), makeDeps(lake, knobs));
  ANSWERS.push(answer);
  return answer;
}

const lake = createFakeLake();
const snapshotDocs = () => JSON.stringify([...lake.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

beforeEach(() => seed(lake));

afterAll(() => {
  // Every id any test's writes created (profiles, photos, backups, archives, moved documents).
  expect(CREATED_IDS.size).toBeGreaterThan(20);
  for (const id of CREATED_IDS) expect(id, id).toMatch(SANITY_ID_RE);
});

// ── Body ─────────────────────────────────────────────────────────────────────

describe("parseMigrationBody (§7 body)", () => {
  it("accepts every mode of the enum with the options it uses, and fills the defaults", () => {
    expect(parseMigrationBody({ mode: "plan" })).toEqual({ ok: true, body: { mode: "plan", pick: undefined, limit: 10, offset: 0, apply: false, allowMissingPhoto: false, confirm: undefined, baseline: false } });
    expect(parseMigrationBody({ mode: "copy", pick: "everyone", apply: true, allowMissingPhoto: true, limit: 50 }).ok).toBe(true);
    expect(parseMigrationBody({ mode: "restore", confirm: "all", apply: true }).ok).toBe(true);
    expect(parseMigrationBody({ mode: "restore", pick: "batch3" }).ok).toBe(true);
    expect(parseMigrationBody({ mode: "selfcheck", pick: "synthetic", baseline: true }).ok).toBe(true);
    expect(parseMigrationBody({ mode: "selfcheck", pick: "everyone", offset: 20, limit: 5 }).ok).toBe(true);
    expect(parseMigrationBody({ mode: "writecheck", pick: "batch3", offset: 4, limit: 4, apply: true }).ok).toBe(true);
    expect(parseMigrationBody({ mode: "writecheck", pick: "synthetic", apply: true }).ok).toBe(true);
    for (const mode of ["plan", "sharpcheck", "purge"]) expect(parseMigrationBody({ mode }).ok, mode).toBe(true);
  });

  it.each([
    [null, "body_not_object"],
    [[], "body_not_object"],
    [{ mode: "plan", extra: 1 }, "unknown_field"],
    [{ mode: "delete" }, "bad_mode"],
    [{}, "bad_mode"],
    [{ mode: "copy", pick: "member-dev-verify" }, "bad_pick"],
    [{ mode: "copy" }, "pick_required"],
    [{ mode: "verify" }, "pick_required"],
    [{ mode: "seal" }, "pick_required"],
    [{ mode: "plan", pick: "everyone" }, "pick_not_used"],
    [{ mode: "purge", pick: "everyone" }, "pick_not_used"],
    [{ mode: "copy", pick: "everyone", limit: 0 }, "bad_limit"],
    [{ mode: "copy", pick: "everyone", limit: 51 }, "bad_limit"],
    [{ mode: "copy", pick: "everyone", limit: 2.5 }, "bad_limit"],
    [{ mode: "copy", pick: "everyone", apply: "true" }, "bad_apply"],
    [{ mode: "restore" }, "pick_or_confirm_required"],
    [{ mode: "restore", confirm: "yes" }, "bad_confirm"],
    [{ mode: "restore", pick: "everyone", confirm: "all" }, "pick_and_confirm"],
    [{ mode: "copy", pick: "everyone", confirm: "all" }, "confirm_not_used"],
    [{ mode: "plan", apply: true }, "apply_not_used"],
    [{ mode: "verify", pick: "everyone", apply: true }, "apply_not_used"],
    [{ mode: "seal", pick: "everyone", allowMissingPhoto: true }, "allow_missing_photo_not_used"],
    [{ mode: "copy", pick: "everyone", offset: 3 }, "offset_not_used"],
    [{ mode: "selfcheck", pick: "everyone", baseline: true }, "baseline_not_used"],
    [{ mode: "verify", pick: "synthetic", baseline: true }, "baseline_not_used"],
  ])("refuses %j with %s", (raw, error) => {
    expect(parseMigrationBody(raw)).toEqual({ ok: false, error });
  });
});

// ── Ids ──────────────────────────────────────────────────────────────────────

describe("every minted id is a valid Sanity id (§6)", () => {
  it("the member ids, the archive, the legacy proposals and the rules id match the id rule", () => {
    const at = new Date("2026-12-17T10:11:12.345Z");
    const ids = [
      ...MEMBERS.flatMap((m) => mintedMemberIds(m._id, at)),
      legacyProposalId(PROPOSAL_ROOT),
      legacyProposalId("0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e"),
      SOLVER_CONFIG_RULES_ID,
    ];
    for (const id of ids) expect(id, id).toMatch(SANITY_ID_RE);
    expect(restoreStamp(at)).toBe("20261217101112345");
    expect(archivedBackupId(ANEL, at)).toBe(`${memberPrivateBackupId(ANEL)}.restored.20261217101112345`);
    expect(legacyProposalId(PROPOSAL_ROOT).startsWith(LEGACY_PROPOSAL_PREFIX)).toBe(true);
  });

  it("refuses to mint an id the Content Lake would reject", () => {
    expect(() => mintedMemberIds("has space", new Date())).toThrow();
    expect(() => legacyProposalId("x".repeat(120))).toThrow();
  });

});

// ── sharpcheck ───────────────────────────────────────────────────────────────

describe("sharpcheck", () => {
  it("resizes the bundled image through the photo writer's own sharp call", async () => {
    const answer = await runMigration(body({ mode: "sharpcheck" }), { ...makeDeps(lake), preparePhoto: prepareMemberPhoto });
    ANSWERS.push(answer);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ ok: true, jpeg: true, width: 512, height: 8 });
    expect(answer.body.bytes).toBeGreaterThan(0);
  });

  it("answers 500 when sharp fails to load or run", async () => {
    const answer = await runMigration(body({ mode: "sharpcheck" }), { ...makeDeps(lake), preparePhoto: async () => { throw new Error("no sharp"); } });
    expect(answer.status).toBe(500);
    expect(answer.body.ok).toBe(false);
  });

  it("reads a JPEG frame size", () => {
    expect(jpegSize(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});

// ── plan ─────────────────────────────────────────────────────────────────────

describe("plan", () => {
  it("counts the dataset before anything moves", async () => {
    const a = await run(lake, { mode: "plan" });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({
      ok: true,
      membersTotal: MEMBERS.length,
      moved: 0,
      notMoved: MEMBERS.length,
      createdPrivate: 0,
      memberPrivateDocs: 0,
      memberDrafts: 0,
      leftovers: 0,
      orphanProfiles: 0,
      deviceTokens: 0,
      photoMoved: 0,
      photoNotMoved: 2,
      unreferencedImageAssets: 1, // the old replaced photo; the members and the song reference the others
      unreferencedSnapshotNamed: 0,
      solverConfigRootExists: true,
      solverConfigRulesExists: false,
      rootProposals: 1,
      legacyProposals: 0,
    });
  });

  it("counts drafts, orphans, device tokens and members created private", async () => {
    lake.putDoc({ _id: `drafts.${EVA}`, _type: "teamMembers", member_name: "x" });
    lake.putDoc({ _id: memberPrivateId("goneMemberFixture"), _type: "memberPrivate", memberId: "goneMemberFixture" });
    lake.putDoc({ _id: NEWBIE, _type: "teamMembers", privateSince: "2026-12-16T00:00:00Z" });
    lake.putDoc({ _id: memberPrivateId(NEWBIE), _type: "memberPrivate", memberId: NEWBIE, member_name: "Nuevo Privadoz" });
    lake.docs.get(HANS)!.deviceTokens = ["tok"];
    const a = await run(lake, { mode: "plan" });
    expect(a.body).toMatchObject({ memberDrafts: 1, orphanProfiles: 1, createdPrivate: 1, moved: 1, deviceTokens: 1, memberPrivateDocs: 2 });
  });
});

// ── copy ─────────────────────────────────────────────────────────────────────

describe("copy", () => {
  it("a dry run reads, prepares and counts, and writes nothing", async () => {
    const before = snapshotDocs();
    const a = await run(lake, { mode: "copy", pick: "everyone", limit: 50 });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ apply: false, moved: 0, wouldMove: MEMBERS.length, notMovedAfter: MEMBERS.length, photosCreated: 2, solverConfigMoved: 1, legacyProposalsMoved: 1, problemsTotal: 0 });
    expect(lake.writes).toEqual([]);
    expect(snapshotDocs()).toBe(before);
  });

  it("apply writes exactly the plan: profile, photo, backup and the stub stamp, in one transaction per member", async () => {
    const original = structuredClone(lake.docs.get(ANEL)!);
    const a = await run(lake, { mode: "copy", pick: "synthetic", apply: true });
    expect(a.body).toMatchObject({ moved: 1, notMovedAfter: 0, photosCreated: 0 });
    // The profile and the stub (the fake lake counts a profile write as its member's) and the backup.
    expect(lake.writes.sort()).toEqual([BOT, BOT, memberPrivateBackupId(BOT)].sort());

    const b = await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    expect(b.body).toMatchObject({ moved: MEMBERS.length - 1, notMovedBefore: MEMBERS.length - 1, notMovedAfter: 0, photosCreated: 2, solverConfigMoved: 1, legacyProposalsMoved: 1 });

    const profile = lake.docs.get(memberPrivateId(ANEL))!;
    const { _id, _rev, _type, profilePhoto, ...data } = original;
    void _id; void _rev; void _type; void profilePhoto;
    for (const [k, v] of Object.entries(data)) expect(profile[k], k).toEqual(v);
    expect(profile.memberId).toBe(ANEL);
    expect(profile.profilePhoto).toBeUndefined();
    const photo = lake.docs.get(memberPhotoId(ANEL))!;
    expect(profile.photo).toEqual({ key: photo.key, sha256: photo.sha256, updatedAt: photo.updatedAt });
    expect(photo).toMatchObject({ _type: "memberPhoto", memberId: ANEL, contentType: "image/jpeg" });
    expect(String(photo.key)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const backup = lake.docs.get(memberPrivateBackupId(ANEL))!;
    expect(JSON.parse(String(backup.snapshot))).toEqual(original);
    expect(backup.sourceRev).toBe(original._rev);
    const stub = lake.docs.get(ANEL)!;
    expect(stub.privateSince).toBe(backup.takenAt);
    expect(stub.member_name).toBe(original.member_name); // leftovers stay until the seal

    // A member with no photo gets no photo document; a rerun moves nothing (the workflow's stop).
    expect(lake.docs.has(memberPhotoId(EVA))).toBe(false);
    const again = await run(lake, { mode: "copy", pick: "everyone", apply: true });
    expect(again.body).toMatchObject({ moved: 0, attempted: 0, solverConfigMoved: 0, legacyProposalsMoved: 0 });

    // The two root documents moved under their revisions, the proposal with its creation time.
    expect(lake.docs.has(SOLVER_CONFIG_DOC_ID)).toBe(false);
    expect(lake.docs.get(SOLVER_CONFIG_RULES_ID)).toMatchObject({ _type: "solverConfig", personTokens: "id" });
    expect(lake.docs.has(PROPOSAL_ROOT)).toBe(false);
    expect(lake.docs.get(legacyProposalId(PROPOSAL_ROOT))).toMatchObject({ _createdAt: PROPOSAL_CREATED, legacyCreatedAt: PROPOSAL_CREATED, team_notes: "nota" });
    expect(lake.docs.has("setlistProposal.dottedFixture02")).toBe(true);
  });

  it("takes the first `limit` not-moved members in _id order, and moves no root document without `everyone`", async () => {
    const byId = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
    const movedNow = () => MEMBERS.map((m) => m._id).filter((id) => lake.docs.has(memberPrivateId(id))).sort(byId);
    const batch = await loadPickGroup("batch3", makeDeps(lake));
    if (!batch.ok) throw new Error("no batch");

    const a = await run(lake, { mode: "copy", pick: "batch3", apply: true, limit: 3 });
    expect(a.body).toMatchObject({ moved: 3, solverConfigMoved: 0, legacyProposalsMoved: 0 });
    expect(movedNow()).toEqual([...batch.ids].sort(byId).slice(0, 3));
    expect(lake.docs.has(SOLVER_CONFIG_DOC_ID)).toBe(true);

    const notMoved = MEMBERS.map((m) => m._id).filter((id) => !lake.docs.has(memberPrivateId(id))).sort(byId);
    const b = await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 2 });
    expect(b.body).toMatchObject({ moved: 2, attempted: 2, notMovedAfter: MEMBERS.length - 5 });
    expect(movedNow()).toEqual([...[...batch.ids].sort(byId).slice(0, 3), ...notMoved.slice(0, 2)].sort(byId));
    expect(lake.docs.has(SOLVER_CONFIG_RULES_ID)).toBe(true);
  });

  it("leaves a member whose photo cannot be fetched, then copies it without the photo on allowMissingPhoto", async () => {
    const failFetch = new Set([cdn("anaPhotoHash11", "600x400", "jpg")]);
    const a = await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 }, { failFetch });
    expect(a.body).toMatchObject({ moved: MEMBERS.length - 1, notMovedAfter: 1, problems: { photoNotFetchable: 1 } });
    expect(lake.docs.has(memberPrivateId(ANEL))).toBe(false);
    expect(lake.docs.get(ANEL)!.privateSince).toBeUndefined(); // nothing partial

    const dry = await run(lake, { mode: "copy", pick: "everyone", allowMissingPhoto: true }, { failFetch });
    expect(dry.body).toMatchObject({ wouldMove: 1, copiedWithoutPhoto: 1 });
    const b = await run(lake, { mode: "copy", pick: "everyone", apply: true, allowMissingPhoto: true }, { failFetch });
    expect(b.body).toMatchObject({ moved: 1, copiedWithoutPhoto: 1, notMovedAfter: 0, problemsTotal: 0 });
    expect(lake.docs.get(memberPrivateId(ANEL))!.photo).toBeUndefined();
    expect(lake.docs.has(memberPhotoId(ANEL))).toBe(false);
    // The snapshot keeps the asset reference, so restore can still return it.
    expect(JSON.parse(String(lake.docs.get(memberPrivateBackupId(ANEL))!.snapshot)).profilePhoto).toEqual(photoRef(ASSET_ANEL));
  });

  it("aborts a member with deviceTokens and one whose backup already exists", async () => {
    lake.docs.get(HANS)!.deviceTokens = ["tok"];
    lake.putDoc({ _id: memberPrivateBackupId(IRMA), _type: "memberPrivateBackup", memberId: IRMA, snapshot: "{}" });
    const a = await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    expect(a.body).toMatchObject({ moved: MEMBERS.length - 2, problems: { deviceTokens: 1, backupExists: 1 } });
    expect(lake.docs.has(memberPrivateId(HANS))).toBe(false);
    expect(lake.docs.has(memberPrivateId(IRMA))).toBe(false);
  });

  it("counts a conflict and writes nothing partial when the member changed after the read", async () => {
    lake.hooks.beforeCommit = () => {
      lake.docs.get(BOT)!._rev = "rev-changed-by-a-writer";
    };
    const a = await run(lake, { mode: "copy", pick: "synthetic", apply: true });
    expect(a.body).toMatchObject({ moved: 0, notMovedAfter: 1, problems: { conflict: 1 } });
    expect(lake.docs.has(memberPrivateId(BOT))).toBe(false);
    expect(lake.docs.has(memberPrivateBackupId(BOT))).toBe(false);
  });

  it("replaces a restored member's photo document under its revision, or keeps it when the member has no asset", async () => {
    lake.putDoc({ _id: memberPhotoId(ANEL), _type: "memberPhoto", memberId: ANEL, key: "oldKeyoldKeyoldKeyoldK", sha256: "a".repeat(64), data: "AAAA", updatedAt: "2026-12-01T00:00:00Z" });
    lake.putDoc({ _id: memberPhotoId(EVA), _type: "memberPhoto", memberId: EVA, key: "evaKeyevaKeyevaKeyevaK", sha256: "b".repeat(64), data: "BBBB", updatedAt: "2026-12-02T00:00:00Z" });
    const a = await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    expect(a.body).toMatchObject({ photosReplaced: 1, photosKept: 1, photosCreated: 1, problemsTotal: 0 });
    const anel = lake.docs.get(memberPhotoId(ANEL))!;
    expect(anel.key).not.toBe("oldKeyoldKeyoldKeyoldK");
    expect(lake.docs.get(memberPrivateId(ANEL))!.photo).toMatchObject({ key: anel.key, sha256: anel.sha256 });
    expect(lake.docs.get(memberPrivateId(EVA))!.photo).toEqual({ key: "evaKeyevaKeyevaKeyevaK", sha256: "b".repeat(64), updatedAt: "2026-12-02T00:00:00Z" });
  });

  it("refuses a group it cannot resolve", async () => {
    lake.docs.delete(BOT);
    expect((await run(lake, { mode: "copy", pick: "synthetic" })).body).toMatchObject({ ok: false, refused: "group_empty" });
    expect((await run(lake, { mode: "copy", pick: "batch3" }, { env: {} })).body).toMatchObject({ ok: false, refused: "draw_key_missing" });
    expect((await run(lake, { mode: "copy", pick: "batch3" }, { env: { MEMBER_PHOTO_URL_SECRET: "short" } })).status).toBe(409);
  });

  it("refuses to move solverConfig when both ids exist, and counts it", async () => {
    lake.putDoc({ _id: SOLVER_CONFIG_RULES_ID, _type: "solverConfig" });
    const a = await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    expect(a.body).toMatchObject({ solverConfigMoved: 0, problems: { solverConfigBothIds: 1 } });
    expect(lake.docs.has(SOLVER_CONFIG_DOC_ID)).toBe(true);
  });
});

// ── verify ───────────────────────────────────────────────────────────────────

describe("verify", () => {
  it("refuses while a member of the group is not moved", async () => {
    const a = await run(lake, { mode: "verify", pick: "everyone" });
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ refused: "group_not_moved", notMoved: MEMBERS.length });
  });

  it("finds every field equal right after the copy, and each kind of difference after it", async () => {
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    const clean = await run(lake, { mode: "verify", pick: "everyone" });
    expect(clean.body).toMatchObject({ ok: true, checked: MEMBERS.length, equal: MEMBERS.length, profileDiffers: 0, leftoverDiffers: 0, photoDiffers: 0, leftoverMembers: MEMBERS.length, legacyCreatedAtDiffers: 0, solverConfigRootExists: false, rootProposals: 0 });

    lake.docs.get(memberPrivateId(EVA))!.alias = "Evita"; // an edit since the copy: expected
    lake.docs.get(FELIX)!.email = "felix.new@example.test"; // a write on the public doc: an I3 violation
    lake.docs.get(memberPhotoId(GIL))!.sha256 = "c".repeat(64);
    const dirty = await run(lake, { mode: "verify", pick: "everyone" });
    expect(dirty.body).toMatchObject({ ok: false, profileDiffers: 1, leftoverDiffers: 1, photoDiffers: 1, equal: MEMBERS.length - 2 });
  });

  it("counts members created private apart, and a Content Lake that dropped the given _createdAt", async () => {
    lake.putDoc({ _id: NEWBIE, _type: "teamMembers", privateSince: "2026-12-16T00:00:00Z" });
    lake.putDoc({ _id: memberPrivateId(NEWBIE), _type: "memberPrivate", memberId: NEWBIE, member_name: "Nuevo Privadoz" });
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    lake.docs.get(legacyProposalId(PROPOSAL_ROOT))!._createdAt = "2026-12-17T10:00:00Z";
    const a = await run(lake, { mode: "verify", pick: "everyone" });
    expect(a.body).toMatchObject({ createdPrivate: 1, checked: MEMBERS.length, legacyCreatedAtDiffers: 1 });
  });
});

// ── seal ─────────────────────────────────────────────────────────────────────

describe("seal", () => {
  it("refuses while a member draft exists, and while the group is not moved", async () => {
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    lake.putDoc({ _id: `drafts.${EVA}`, _type: "teamMembers", member_name: "x" });
    expect((await run(lake, { mode: "seal", pick: "everyone", apply: true })).body).toMatchObject({ refused: "member_drafts", memberDrafts: 1 });
    lake.docs.delete(`drafts.${EVA}`);
    seed(lake);
    expect((await run(lake, { mode: "seal", pick: "synthetic", apply: true })).body).toMatchObject({ refused: "group_not_moved" });
  });

  it("a dry run counts and writes nothing; apply leaves only privateSince; a leftover that differs is skipped", async () => {
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    lake.docs.get(FELIX)!.email = "felix.new@example.test";
    lake.docs.get(JUAN)!.deviceTokens = ["tok"];
    const before = snapshotDocs();
    lake.writes.length = 0;
    const dry = await run(lake, { mode: "seal", pick: "everyone" });
    expect(dry.body).toMatchObject({ wouldSeal: MEMBERS.length - 2, sealed: 0, problems: { leftoverDiffers: 1, deviceTokens: 1 } });
    expect(lake.writes).toEqual([]);
    expect(snapshotDocs()).toBe(before);

    const a = await run(lake, { mode: "seal", pick: "everyone", apply: true });
    expect(a.body).toMatchObject({ sealed: MEMBERS.length - 2, problems: { leftoverDiffers: 1, deviceTokens: 1 } });
    const stub = lake.docs.get(ANEL)!;
    expect(Object.keys(stub).sort()).toEqual(["_id", "_rev", "_type", "privateSince"]);
    expect(lake.docs.get(FELIX)!.member_name).toBe("Felix Otherdos");
    const again = await run(lake, { mode: "seal", pick: "everyone", apply: true });
    expect(again.body).toMatchObject({ sealed: 0, alreadySealed: MEMBERS.length - 2 });
  });

  it("counts a conflict when the stub changed between the read and the unset", async () => {
    await run(lake, { mode: "copy", pick: "synthetic", apply: true });
    lake.hooks.beforeCommit = () => {
      lake.docs.get(BOT)!._rev = "rev-moved";
    };
    const a = await run(lake, { mode: "seal", pick: "synthetic", apply: true });
    expect(a.body).toMatchObject({ sealed: 0, problems: { conflict: 1 } });
    expect(lake.docs.get(BOT)!.member_name).toBe("Verificador Botfixture");
  });
});

// ── restore ──────────────────────────────────────────────────────────────────

describe("restore (§6)", () => {
  it("puts the profile's values back, archives the backup, keeps the photo document, and a dry run writes nothing", async () => {
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    await run(lake, { mode: "seal", pick: "everyone", apply: true });
    const profile = lake.docs.get(memberPrivateId(ANEL))!;
    profile.alias = "Anita Editada"; // an edit after the copy comes back
    delete profile.unavailabilityNotes; // a value cleared after the copy does not

    const before = snapshotDocs();
    lake.writes.length = 0;
    const dry = await run(lake, { mode: "restore", pick: "everyone" });
    expect(dry.body).toMatchObject({ wouldRestore: 10, restored: 0, stillMoved: MEMBERS.length });
    expect(lake.writes).toEqual([]);
    expect(snapshotDocs()).toBe(before);

    const a = await run(lake, { mode: "restore", pick: "everyone", apply: true });
    expect(a.body).toMatchObject({ restored: 10, stillMoved: MEMBERS.length - 10, all: false, solverConfigMoved: 0 });
    const b = await run(lake, { mode: "restore", pick: "everyone", apply: true });
    expect(b.body).toMatchObject({ restored: 2, stillMoved: 0, photoReturned: expect.any(Number) });

    const anel = lake.docs.get(ANEL)!;
    expect(anel).toMatchObject({ alias: "Anita Editada", member_name: "Anel Fixturez", profilePhoto: photoRef(ASSET_ANEL), passwordHash: "$2a$10$fixturehashfixturehashfixtu" });
    expect(anel.unavailabilityNotes).toBeUndefined();
    expect(anel.privateSince).toBeUndefined();
    expect(lake.docs.has(memberPrivateId(ANEL))).toBe(false);
    expect(lake.docs.has(memberPrivateBackupId(ANEL))).toBe(false);
    expect(lake.docs.has(memberPhotoId(ANEL))).toBe(true);
    const archived = [...lake.docs.keys()].filter((id) => id.startsWith(`${memberPrivateBackupId(ANEL)}.restored.`));
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatch(/\.restored\.\d{17}$/);
    expect(lake.docs.get(archived[0])).toMatchObject({ _type: "memberPrivateBackup", memberId: ANEL, restoredAt: expect.any(String) });
    // Not `all`: the rules and the proposal stay at their new ids.
    expect(lake.docs.has(SOLVER_CONFIG_RULES_ID)).toBe(true);
  });

  it("with confirm all, moves solverConfig and the legacy proposals back and counts dotted Kids pairs", async () => {
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    lake.putDoc({ _id: "kidsPair.f00dfeed-0000-4000-8000-000000000001", _type: "kidsPair" });
    const a = await run(lake, { mode: "restore", confirm: "all", apply: true, limit: 50 });
    expect(a.body).toMatchObject({ all: true, restored: MEMBERS.length, stillMoved: 0, solverConfigMoved: 1, legacyProposalsMoved: 1, kidsPairsDotted: 1, problemsTotal: 0 });
    expect(lake.docs.get(SOLVER_CONFIG_DOC_ID)).toMatchObject({ personTokens: "id" });
    expect(lake.docs.has(SOLVER_CONFIG_RULES_ID)).toBe(false);
    const back = lake.docs.get(PROPOSAL_ROOT)!;
    expect(back._createdAt).toBe(PROPOSAL_CREATED);
    expect(back.legacyCreatedAt).toBeUndefined();
    expect(lake.docs.has(legacyProposalId(PROPOSAL_ROOT))).toBe(false);
  });

  it("restores a member created private with nothing to archive", async () => {
    lake.putDoc({ _id: NEWBIE, _type: "teamMembers", privateSince: "2026-12-16T00:00:00Z" });
    lake.putDoc({ _id: memberPrivateId(NEWBIE), _type: "memberPrivate", memberId: NEWBIE, member_name: "Nuevo Privadoz" });
    const a = await run(lake, { mode: "restore", pick: "everyone", apply: true });
    expect(a.body).toMatchObject({ restored: 1, createdPrivateRestored: 1, backupsArchived: 0, stillMoved: 0 });
    expect(lake.docs.get(NEWBIE)).toMatchObject({ member_name: "Nuevo Privadoz" });
    expect(lake.docs.get(NEWBIE)!.privateSince).toBeUndefined();
  });

  it("counts a conflict when the profile changed between the read and the commit", async () => {
    await run(lake, { mode: "copy", pick: "synthetic", apply: true });
    lake.hooks.beforeCommit = () => {
      lake.docs.get(memberPrivateId(BOT))!._rev = "rev-edit";
    };
    const a = await run(lake, { mode: "restore", pick: "synthetic", apply: true });
    expect(a.body).toMatchObject({ restored: 0, stillMoved: 1, problems: { conflict: 1 } });
    expect(lake.docs.has(memberPrivateId(BOT))).toBe(true);
  });
});

// ── purge ────────────────────────────────────────────────────────────────────

describe("purge", () => {
  it("refuses until every member is moved and sealed", async () => {
    expect((await run(lake, { mode: "purge" })).body).toMatchObject({ refused: "not_sealed", notMoved: MEMBERS.length });
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    expect((await run(lake, { mode: "purge", apply: true })).body).toMatchObject({ refused: "not_sealed", notMoved: 0, leftovers: MEMBERS.length });
  });

  it("deletes only unreferenced snapshot-named photos of members with a memberPhoto, then checks the CDN", async () => {
    const failFetch = new Set([cdn("gilPhotoHash22", "800x800", "png")]);
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50, allowMissingPhoto: true }, { failFetch });
    await run(lake, { mode: "seal", pick: "everyone", apply: true });

    const before = snapshotDocs();
    const dry = await run(lake, { mode: "purge" });
    expect(dry.body).toMatchObject({ wouldDelete: 1, deleted: 0, keptNoMemberPhoto: 1, unreferencedNotNamed: 1, unreferencedImageAssets: 3, cdnChecked: 0 });
    expect(snapshotDocs()).toBe(before);

    // The CDN still serves the deleted file once (cached), then answers 404.
    let served = 1;
    const cdnStatus = () => (served-- > 0 ? 200 : 404);
    const a = await run(lake, { mode: "purge", apply: true }, { cdnStatus });
    expect(a.body).toMatchObject({ deleted: 1, keptNoMemberPhoto: 1, unreferencedNotNamed: 1, cdnChecked: 1, cdnOther: 1, cdn404: 0 });
    expect(lake.docs.has(ASSET_ANEL)).toBe(false);
    expect(lake.docs.has(ASSET_GIL)).toBe(true); // Gil's only photo
    expect(lake.docs.has(ASSET_OLD)).toBe(true); // named by no snapshot: Frank decides
    expect(lake.docs.has(ASSET_COVER)).toBe(true); // a song cover, referenced

    const rerun = await run(lake, { mode: "purge" }, { cdnStatus });
    expect(rerun.body).toMatchObject({ wouldDelete: 0, cdnChecked: 1, cdn404: 1, cdnOther: 0 });
  });

  it("builds a CDN URL only from a well-formed image asset id", () => {
    expect(imageAssetCdnUrl(ASSET_ANEL, PROJECT, DATASET)).toBe(cdn("anaPhotoHash11", "600x400", "jpg"));
    expect(imageAssetCdnUrl("file-abc-pdf", PROJECT, DATASET)).toBeNull();
    expect(imageAssetCdnUrl(ASSET_ANEL, "../x", DATASET)).toBeNull();
  });
});

// ── writecheck, selfcheck ────────────────────────────────────────────────────

// The checks themselves are in `memberPrivateChecks.ts` (tests: `memberPrivateChecks.test.ts`); the
// library only dispatches to them, and refuses when the caller wired none.
describe("the checks' dispatch", () => {
  it.each(["writecheck", "selfcheck"] as const)("%s answers 501 checks_not_wired without checks, touching nothing", async (mode) => {
    const before = snapshotDocs();
    const a = await run(lake, { mode, pick: "synthetic", apply: mode === "writecheck" });
    expect(a).toEqual({ status: 501, body: { ok: false, mode, error: "checks_not_wired" } });
    expect(snapshotDocs()).toBe(before);
  });
});

// ── The §6 round trip ────────────────────────────────────────────────────────

describe("the §6 round trip: copy, seal, restore, copy, verify, seal", () => {
  const PHOTO_MEMBER: Fixture = MEMBERS.find((m) => m._id === ANEL)!;
  const PLAIN_MEMBER: Fixture = MEMBERS.find((m) => m._id === EVA)!;

  for (const purge of [false, true]) {
    it(`a member with a photo and one without, ${purge ? "after" : "before"} a simulated purge`, async () => {
      seed(lake, [PHOTO_MEMBER, PLAIN_MEMBER]);
      const every = { pick: "everyone" as const, apply: true, limit: 50 };
      expect((await run(lake, { mode: "copy", ...every })).body).toMatchObject({ moved: 2, photosCreated: 1 });
      expect((await run(lake, { mode: "seal", ...every })).body).toMatchObject({ sealed: 2 });
      if (purge) {
        expect((await run(lake, { mode: "purge", apply: true })).body).toMatchObject({ deleted: 1 });
        expect(lake.docs.has(ASSET_ANEL)).toBe(false);
      }
      const restored = await run(lake, { mode: "restore", confirm: "all", apply: true, limit: 50 });
      expect(restored.body).toMatchObject({ restored: 2, stillMoved: 0, photoReturned: purge ? 0 : 1, photoAssetGone: purge ? 1 : 0, photoDocKept: 1 });
      expect(lake.docs.get(ANEL)!.profilePhoto).toEqual(purge ? undefined : photoRef(ASSET_ANEL));

      const copied = await run(lake, { mode: "copy", ...every });
      expect(copied.body).toMatchObject(purge ? { moved: 2, photosKept: 1, photosReplaced: 0 } : { moved: 2, photosReplaced: 1, photosKept: 0 });
      const verified = await run(lake, { mode: "verify", pick: "everyone" });
      expect(verified.body).toMatchObject({ ok: true, equal: 2, profileDiffers: 0, photoDiffers: 0, leftoverDiffers: 0 });
      expect((await run(lake, { mode: "seal", ...every })).body).toMatchObject({ sealed: 2 });

      const plan = await run(lake, { mode: "plan" });
      expect(plan.body).toMatchObject({ notMoved: 0, leftovers: 0, orphanProfiles: 0, photoMoved: 1, archivedBackups: 2, solverConfigRootExists: false, rootProposals: 0 });
      const after = await run(lake, { mode: "verify", pick: "everyone" });
      expect(after.body).toMatchObject({ leftoverDiffers: 0, equal: 2 });
      // The photo member still has a servable photo: memberPhoto matches the profile.
      const photo = lake.docs.get(memberPhotoId(ANEL))!;
      expect(lake.docs.get(memberPrivateId(ANEL))!.photo).toMatchObject({ key: photo.key, sha256: photo.sha256 });
    });
  }
});

// ── batch3 ───────────────────────────────────────────────────────────────────

describe("batch3 draw (§7 step 3)", () => {
  const ids = async () => {
    const g = await loadPickGroup("batch3", makeDeps(lake));
    if (!g.ok) throw new Error("no group");
    return g.ids;
  };

  it("holds one member of each kind plus four others, never the bot, the service account or a member created private", async () => {
    lake.putDoc({ _id: NEWBIE, _type: "teamMembers", privateSince: "2026-12-16T00:00:00Z" });
    lake.putDoc({ _id: memberPrivateId(NEWBIE), _type: "memberPrivate", memberId: NEWBIE, member_name: "Nuevo Privadoz", role: "admin", disabled: true });
    const batch = await ids();
    expect(batch).toHaveLength(BATCH3_KINDS.length + 4);
    expect(new Set(batch).size).toBe(batch.length);
    for (const excluded of [BOT, SVC, NEWBIE]) expect(batch).not.toContain(excluded);
    // The only member of three of the kinds is drawn; the worship-with-photo kind has one candidate too.
    for (const only of [ANEL, BETO, CARLA, DARIO]) expect(batch).toContain(only);
  });

  it("names the same members on every call, whatever their moved state", async () => {
    const first = await ids();
    expect(await ids()).toEqual(first);
    await run(lake, { mode: "copy", pick: "batch3", apply: true });
    expect(await ids()).toEqual(first);
    await run(lake, { mode: "seal", pick: "batch3", apply: true });
    // An edit after the copy cannot change the draw: kinds come from the snapshot.
    lake.docs.get(memberPrivateId(CARLA))!.disabled = false;
    expect(await ids()).toEqual(first);
    await run(lake, { mode: "copy", pick: "everyone", apply: true, limit: 50 });
    expect(await ids()).toEqual(first);
    // A restore writes the profile's values back, so undo the edit first: the draw follows the data, not the shape.
    lake.docs.get(memberPrivateId(CARLA))!.disabled = true;
    await run(lake, { mode: "restore", pick: "batch3", apply: true });
    expect(await ids()).toEqual(first);
  });

  it("depends on the secret: another key draws another order", async () => {
    const a = await loadPickGroup("batch3", makeDeps(lake));
    const orders = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const g = await loadPickGroup("batch3", { ...makeDeps(lake), env: { MEMBER_PHOTO_URL_SECRET: `${"k".repeat(40)}${i}` } });
      if (g.ok) orders.add(g.ids.join(","));
    }
    expect(a.ok).toBe(true);
    expect(orders.size).toBeGreaterThan(1);
  });

  it("copies the batch with one privateSince stamp", async () => {
    await run(lake, { mode: "copy", pick: "batch3", apply: true });
    const stamps = new Set((await ids()).map((id) => lake.docs.get(id)!.privateSince));
    expect(stamps.size).toBe(1);
  });
});

// ── No answer carries an id, a name or an email ──────────────────────────────

describe("every answer holds counts and booleans only (§7)", () => {
  afterAll(() => {
    // Runs after every other describe in this file has pushed its answers.
    const needles = [
      ...MEMBERS.flatMap((m) => [m._id, m.member_name, m.email ?? "", String(m.alias ?? "")]),
      NEWBIE, "Nuevo Privadoz", ASSET_ANEL, ASSET_GIL, ASSET_OLD, ASSET_COVER, "cdn.sanity.io", PROPOSAL_ROOT, "dottedFixture02",
      memberPrivateId(""), memberPhotoId(""), "@example.test", "fixturehash",
    ].filter((n) => n.length >= 6);
    expect(ANSWERS.length).toBeGreaterThan(40);
    for (const a of ANSWERS) {
      const text = JSON.stringify(a);
      for (const n of needles) expect(text.includes(n), `${n} in ${text.slice(0, 200)}`).toBe(false);
      for (const v of Object.values(a.body)) {
        const ok = typeof v === "number" || typeof v === "boolean" || typeof v === "string" || (typeof v === "object" && Object.values(v).every((x) => typeof x === "number"));
        expect(ok).toBe(true);
      }
    }
  });

  it("collects the answers of every test above", () => {
    expect(ANSWERS.length).toBeGreaterThan(0);
  });
});
