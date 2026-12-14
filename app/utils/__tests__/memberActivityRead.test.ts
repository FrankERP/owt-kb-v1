// N-A1 (spec 2026-12-10-native-activity-design.md D2, D3, A1–A3): the ONE «Actividad» read, shared by the web
// tab and the iPhone door, and the grant store's reader behind «último uso de la app». Also writes the
// contract fixture the XCTests decode, `native/contract/activity-bodies.json` (regenerate after a
// deliberate change with `UPDATE_ACTIVITY_CONTRACT=1 npx vitest run app/utils/__tests__/memberActivityRead.test.ts`).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
const writeFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: { fetch: (...a: unknown[]) => writeFetch(...a) },
}));

import { readAppGrantsForActivity } from "@/app/appAuth/grantStore";
import {
  ACTIVITY_EVENTS_CAP,
  ActivityUnavailable,
  activityExtrasFor,
  buildActivityRows,
  collectActivityExtras,
  newest,
  roleLabels,
  readMemberActivity,
  type MemberActivityDeps,
  type RowNoticeInput,
} from "../memberActivityRead";
import type { NoticeDigestItem } from "../memberNoticeCommit";
import { presentAppActivity } from "../appActivityDoor";

const ORIGIN = "https://owt-backstage.vercel.app";

function deps(over: Partial<MemberActivityDeps> = {}): MemberActivityDeps {
  return {
    readToken: () => "read-token",
    origin: () => ORIGIN,
    members: async () => [],
    events: async () => [],
    grants: async () => ({ ok: true, grants: [] }),
    records: async () => [],
    threads: async () => [],
    proposals: async () => [],
    roles: async () => [],
    noticeDigests: async () => ({ ok: true, originKey: "production", byMember: new Map() }),
    now: () => new Date("2026-12-13T18:00:00.000Z"),
    ...over,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  writeFetch.mockReset();
});

describe("readMemberActivity — fail closed (D2, A3)", () => {
  it("throws without the read token, before ANY read", async () => {
    const members = vi.fn(async () => []);
    const grants = vi.fn(async () => ({ ok: true as const, grants: [] }));
    await expect(readMemberActivity({ all: false }, deps({ readToken: () => "", members, grants }))).rejects.toBeInstanceOf(ActivityUnavailable);
    expect(members).not.toHaveBeenCalled();
    expect(grants).not.toHaveBeenCalled();
  });

  it("throws on a null canonical origin", async () => {
    await expect(readMemberActivity({ all: false }, deps({ origin: () => null }))).rejects.toBeInstanceOf(ActivityUnavailable);
  });

  it("throws when the grant read answers { ok: false }", async () => {
    await expect(readMemberActivity({ all: false }, deps({ grants: async () => ({ ok: false }) }))).rejects.toBeInstanceOf(ActivityUnavailable);
  });

  it("throws on a throwing read and on a non-array answer", async () => {
    await expect(readMemberActivity({ all: false }, deps({ events: async () => { throw new Error("down"); } }))).rejects.toBeInstanceOf(ActivityUnavailable);
    await expect(readMemberActivity({ all: false }, deps({ members: async () => ({}) }))).rejects.toBeInstanceOf(ActivityUnavailable);
    await expect(readMemberActivity({ all: false }, deps({ events: async () => null }))).rejects.toBeInstanceOf(ActivityUnavailable);
  });

  it("passes `all` and the origin through", async () => {
    const members = vi.fn(async () => []);
    const grants = vi.fn(async () => ({ ok: true as const, grants: [] }));
    await readMemberActivity({ all: true }, deps({ members, grants }));
    expect(members).toHaveBeenCalledWith(true);
    expect(grants).toHaveBeenCalledWith(ORIGIN);
  });
});

describe("app use (D3, A1, A2)", () => {
  const member = { _id: "m1", member_name: "Anel" };

  it("uses lastRefreshAt, else createdAt, across grants (revoked included); ignores unparseable and empty", async () => {
    const rows = await readMemberActivity({ all: false }, deps({
      members: async () => [member],
      grants: async () => ({ ok: true, grants: [
        { sub: "m1", createdAt: "2026-12-01T10:00:00Z", lastRefreshAt: null },
        { sub: "m1", createdAt: "2026-11-01T10:00:00Z", lastRefreshAt: "2026-12-05T08:00:00.123Z" },
        { sub: "m1", createdAt: "garbage", lastRefreshAt: "also garbage" },
        { sub: "m1", createdAt: null, lastRefreshAt: null },
        { sub: "someone-else", createdAt: "2026-12-09T10:00:00Z", lastRefreshAt: null },
      ] }),
    }));
    expect(rows[0]).toMatchObject({ lastAppUse: "2026-12-05T08:00:00.123Z", lastActive: "2026-12-05T08:00:00.123Z", loginCount: 0, events: [] });
  });

  it("compares as instants, not strings (an offset that sorts wrong as text)", () => {
    // "2026-12-05T10:00:00+05:00" is 05:00Z; "2026-12-05T06:00:00Z" is later though it sorts lower as text.
    expect(newest("2026-12-05T10:00:00+05:00", "2026-12-05T06:00:00Z")).toBe("2026-12-05T06:00:00Z");
    expect(newest(null, undefined, "nope")).toBeNull();
  });

  it("a grant adds nothing to the history or the count", () => {
    const rows = buildActivityRows(
      [member],
      [{ _id: "e1", memberId: "m1", provider: "google", timestamp: "2026-12-01T10:00:00Z" }],
      [{ sub: "m1", at: "2026-12-01T10:00:08Z" }],
    );
    expect(rows[0]).toMatchObject({ loginCount: 1, lastLogin: "2026-12-01T10:00:00Z", lastAppUse: "2026-12-01T10:00:08Z" });
    expect(rows[0]!.events).toEqual([{ _id: "e1", timestamp: "2026-12-01T10:00:00Z", provider: "google" }]);
  });
});

describe("rows (E1 kept, D4)", () => {
  it("newest activity first, never-active last in name order, history capped and newest first", () => {
    const events = Array.from({ length: 25 }, (_, i) => ({
      _id: `e${i}`, memberId: "b", provider: "credentials", timestamp: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    }));
    const rows = buildActivityRows(
      [
        { _id: "a", member_name: "Anel" },
        { _id: "b", member_name: "Beto", alias: "B", lastSeen: "2026-10-01T00:00:00Z" },
        { _id: "c", member_name: "Carla", lastSeen: "2026-12-09T00:00:00Z" },
        { _id: "d", member_name: "Dani" },
      ],
      events,
      [],
    );
    expect(rows.map((r) => r._id)).toEqual(["c", "b", "a", "d"]);
    const beto = rows[1]!;
    expect(beto.loginCount).toBe(25);
    expect(beto.events).toHaveLength(ACTIVITY_EVENTS_CAP);
    expect(beto.events[0]!._id).toBe("e24");
    expect(beto.alias).toBe("B");
    expect(rows[0]).not.toHaveProperty("alias");
  });
});

describe("readAppGrantsForActivity (grantStore, D2)", () => {
  const grant = (id: string, over: Record<string, unknown> = {}) => ({
    _id: `appAuthGrant.${id}`, _rev: "r", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN,
    createdAt: "2026-12-01T10:00:00Z", lastRefreshAt: null, currentRefreshJti: "j", revoked: false, ...over,
  });

  it("refuses without the write token and reads nothing", async () => {
    vi.stubEnv("SANITY_WRITE_TOKEN", "");
    expect(await readAppGrantsForActivity(ORIGIN)).toEqual({ ok: false });
    expect(writeFetch).not.toHaveBeenCalled();
  });

  it("filters by origin in the query, keeps revoked, leaves out a refused row", async () => {
    vi.stubEnv("SANITY_WRITE_TOKEN", "w");
    writeFetch.mockResolvedValue([
      grant("3b241101-e2bb-4255-8caf-4136c566a962", { revoked: true }),
      grant("not-a-uuid"),
    ]);
    const answer = await readAppGrantsForActivity(ORIGIN);
    expect(writeFetch.mock.calls[0]![1]).toMatchObject({ origin: ORIGIN });
    expect(String(writeFetch.mock.calls[0]![0])).toContain("origin == $origin");
    expect(answer.ok).toBe(true);
    if (answer.ok) {
      expect(answer.grants).toHaveLength(1);
      expect(answer.grants[0]!.revoked).toBe(true);
    }
  });

  it("{ ok: false } on a throw or a non-array answer", async () => {
    vi.stubEnv("SANITY_WRITE_TOKEN", "w");
    writeFetch.mockRejectedValueOnce(new Error("down"));
    expect(await readAppGrantsForActivity(ORIGIN)).toEqual({ ok: false });
    writeFetch.mockResolvedValueOnce({ nope: true });
    expect(await readAppGrantsForActivity(ORIGIN)).toEqual({ ok: false });
  });
});

// ── The contract fixture the XCTests decode ─────────────────────────────────────────────────────────────
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURE = path.join(ROOT, "native/contract/activity-bodies.json");
const CONTRACT_NOTICE = (n: number) => `memberNotice.00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function contract() {
  const rows = buildActivityRows(
    [
      { _id: "m-anel", member_name: "Anel Ruiz", alias: "Anita", lastSeen: "2026-12-09T15:20:00.000Z", photoUrl: "https://cdn.sanity.io/images/p/d/anel.jpg" },
      { _id: "m-beto", member_name: "Beto Soto", lastSeen: null, photoUrl: null },
      { _id: "m-carla", member_name: "Carla", lastSeen: "2026-10-01T12:00:00.000Z", photoUrl: null },
      { _id: "m-dani", member_name: "Dani", photoUrl: null },
    ],
    [
      { _id: "loginEvent.11111111-1111-4111-8111-111111111111", memberId: "m-anel", provider: "google", timestamp: "2026-12-08T09:14:00.000Z" },
      { _id: "loginEvent.22222222-2222-4222-8222-222222222222", memberId: "m-anel", provider: "credentials", timestamp: "2026-11-30T18:00:00.000Z" },
      { _id: "ev-old", memberId: "m-carla", provider: "google-native", timestamp: "2026-09-15T12:00:00.000Z" },
    ],
    [{ sub: "m-beto", at: "2026-12-10T06:26:49.659Z" }],
  );
  const now = "2026-12-13T18:00:00.000Z";
  const since = "2026-09-14T18:00:00.000Z";
  const extras = collectActivityExtras(
    [
      {
        member: "m-anel",
        createdAt: "2026-12-13T08:00:00.000Z",
        webDays: ["2026-12-13", "2026-12-12"],
        appDays: ["2026-12-13"],
        views: [{ role: "role-sun-20", firstAt: "2026-12-13T08:05:00.000Z", lastAt: "2026-12-13T09:00:00.000Z", web: true, app: true }],
        availabilityChanges: ["2026-12-13T08:30:00.000Z"],
        noticeTrackingSince: [{ _key: "production", origin: "production", at: "2026-12-01T00:00:00.000Z" }],
        noticeReads: [{ _key: "r1", notice: CONTRACT_NOTICE(1), at: "2026-12-13T07:10:00.000Z" }],
        noticeMarks: [{ _key: "m1", origin: "production", through: "2026-12-11T12:00:00.000Z", at: "2026-12-11T12:00:00.000Z" }],
      },
    ],
    [{ _id: "serviceThread.role-sat-19", role_id: "role-sat-19", messages: [{ _key: "k1", author: "m-anel", at: "2026-12-12T20:00:00.000Z" }], pastor: null }],
    [{ _id: "prop-1", role: "role-sun-22", messages: [], editor: "m-anel", editedAt: "2026-12-11T17:00:00.000Z" }],
    since,
  );
  const labels = roleLabels([
    { _id: "role-sun-20", _type: "sunday_role", date: "2026-12-20" },
    { _id: "role-sat-19", _type: "saturday_role", date: "2026-12-19" },
  ]);
  // MA2 D3: Anel has the app (one aviso tapped, one covered by «Marcar todo», one unread), Beto has no app on this
  // origin, Carla's avisos could not be read, Dani is not in Alabanza (no notices at all).
  const anelItems: NoticeDigestItem[] = [
    { id: CONTRACT_NOTICE(1), kind: "setlist", title: "Nuevo setlist del domingo", body: "Ya está el setlist del 20.", createdAt: "2026-12-13T07:00:00.000Z", unread: false },
    { id: CONTRACT_NOTICE(2), kind: "reminders", title: "Ensayo el sábado", body: "Ensayo a las 5.", createdAt: "2026-12-12T10:00:00.000Z", unread: true },
    { id: CONTRACT_NOTICE(3), kind: "assignments", title: "Te asignaron", body: "Domingo 20, voz.", createdAt: "2026-12-10T10:00:00.000Z", unread: false },
  ];
  const notice: Record<string, RowNoticeInput | undefined> = {
    "m-anel": { items: anelItems, app: true, originKey: "production" },
    "m-beto": { items: [], app: false, originKey: "production" },
    "m-carla": { items: null, app: true, originKey: "production" },
  };
  const full = rows.map((row) => ({ ...row, ...activityExtrasFor(row, extras, labels, now, notice[row._id]) }));
  return {
    _comment:
      "N-A1 spec D4 + MA1 D5 + MA2 D3. GET /api/app/v1/admin/activity. Built by app/utils/__tests__/memberActivityRead.test.ts from presentAppActivity. Regenerate with UPDATE_ACTIVITY_CONTRACT=1.",
    answer: presentAppActivity(full),
    errors: { forbidden: { error: "forbidden" }, unavailable: { error: "temporarily_unavailable" } },
  };
}

describe("contract fixture", () => {
  it("matches native/contract/activity-bodies.json", () => {
    const built = `${JSON.stringify(contract(), null, 2)}\n`;
    if (process.env.UPDATE_ACTIVITY_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
    // D4: no member id, event id or email anywhere.
    for (const secret of ["m-anel", "m-beto", "loginEvent.", "ev-old", "@", "role-", "prop-1", "serviceThread.", "memberNotice."]) expect(built.split('"_comment"')[1]).not.toContain(secret);
  });
});

// ── MA1 D5: the extra reads ─────────────────────────────────────────────────────────────────────────────
describe("MA1 extras", () => {
  const member = { _id: "m1", member_name: "Uno", lastSeen: null, photoUrl: null };

  it("fails closed when any new read fails or answers a non-array", async () => {
    for (const over of [
      { records: async () => null },
      { threads: async () => ({}) },
      { proposals: async () => { throw new Error("down"); } },
    ] as Partial<MemberActivityDeps>[]) {
      await expect(readMemberActivity({ all: false }, deps({ members: async () => [member], ...over }))).rejects.toBeInstanceOf(ActivityUnavailable);
    }
  });

  it("fails closed when the role label read fails, never labelling everything deleted", async () => {
    const d = deps({
      members: async () => [member],
      records: async () => [{ member: "m1", views: [{ role: "r1", firstAt: "2026-12-13T10:00:00.000Z", lastAt: "2026-12-13T10:00:00.000Z" }] }],
      roles: async () => null,
    });
    await expect(readMemberActivity({ all: false }, d)).rejects.toBeInstanceOf(ActivityUnavailable);
  });

  it("skips the role read when nothing names a role", async () => {
    const roles = vi.fn(async () => []);
    const [row] = await readMemberActivity({ all: false }, deps({ members: async () => [member], roles }));
    expect(roles).not.toHaveBeenCalled();
    expect(row).toMatchObject({ webDays30: 0, appDays30: 0, activeDays30: 0, countingSince: null, availabilityChangedAt: null, history: [] });
  });

  it("merges views, availability, messages, the pastor message and the last edit, newest first, within 90 days", async () => {
    const [row] = await readMemberActivity(
      { all: false },
      deps({
        members: async () => [member],
        records: async () => [
          {
            member: "m1",
            createdAt: "2026-12-01T00:00:00.000Z",
            webDays: ["2026-12-13", "2026-12-01", "2026-10-01"],
            appDays: ["2026-12-13", "2026-12-02"],
            views: [
              { role: "r1", firstAt: "2026-12-13T10:00:00.000Z", lastAt: "2026-12-13T11:00:00.000Z", web: true },
              { role: "rOld", firstAt: "2026-08-01T10:00:00.000Z", lastAt: "2026-08-01T10:00:00.000Z", web: true },
            ],
            availabilityChanges: ["2026-12-12T10:00:00.000Z"],
          },
        ],
        threads: async () => [
          { _id: "serviceThread.r1", role_id: "r1", messages: [{ _key: "a", author: "m1", at: "2026-12-11T10:00:00.000Z" }], pastor: { author: "m1", at: "2026-12-10T10:00:00.000Z" } },
        ],
        proposals: async () => [{ _id: "p1", role: "r1", messages: [{ _key: "b", author: "someone-else", at: "2026-12-09T10:00:00.000Z" }], editor: "m1", editedAt: "2026-12-08T10:00:00.000Z" }],
        roles: async () => [{ _id: "r1", _type: "sunday_role", date: "2026-12-20" }],
      }),
    );
    expect(row.webDays30).toBe(2);
    expect(row.appDays30).toBe(2);
    expect(row.activeDays30).toBe(3);
    expect(row.countingSince).toBe("2026-12-01T00:00:00.000Z");
    expect(row.availabilityChangedAt).toBe("2026-12-12T10:00:00.000Z");
    expect(row.history.map((h) => h.text)).toEqual([
      "Abrió el servicio: Domingo 20 dic",
      "Cambió su disponibilidad",
      "Escribió en el servicio: Domingo 20 dic",
      "Puso el mensaje del pastor: Domingo 20 dic",
      "Editó la propuesta de setlist: Domingo 20 dic",
    ]);
    expect(new Set(row.history.map((h) => h.id)).size).toBe(row.history.length);
    for (const h of row.history) expect(h.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("asks only for the Leads' non-system proposal messages", async () => {
    const { MEMBER_ACTIVITY_PROPOSALS_QUERY } = await import("../memberActivityRead");
    expect(MEMBER_ACTIVITY_PROPOSALS_QUERY).toContain('kind != "system"');
  });
});
