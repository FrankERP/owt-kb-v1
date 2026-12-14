// MA2 (spec docs/superpowers/specs/2026-12-13-member-activity-avisos-design.md): a year of activity, the avisos
// read times in the activity record, the notice's second version, and the avisos in «Actividad».
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import {
  ACTIVITY_NOTICE_VERSION,
  NOTICE_MARKS_PER_ORIGIN_CAP,
  NOTICE_READS_CAP,
  nextMemberActivity,
  noticeMarkKey,
  noticeShownFor,
  readActivityFields,
  storedNoticeVersion,
} from "../memberActivityModel";
import { readActivityNoticeShown, recordMemberActivity, type ActivityStore } from "../memberActivityCommit";
import {
  activityNoticeAnswer,
  dismissActivityNotice,
  parseNoticeDismissBody,
  parseNoticeVersionQuery,
} from "../memberActivityDoor";
import {
  NOTICE_DIGEST_CAP,
  NOTICE_KEEP_DAYS,
  noticeStateId,
  readNoticeDigests,
  type NoticeClient,
  type NoticeDigestItem,
} from "../memberNoticeCommit";
import {
  ACTIVITY_NOTICE_LINES_CAP,
  activityExtrasFor,
  collectActivityExtras,
  noticeFactsFor,
  noticeItemId,
  readMemberActivity,
  resolveNoticeReads,
  type MemberActivityDeps,
} from "../memberActivityRead";
import { presentAppActivity } from "../appActivityDoor";
import { PREVIEW_ORIGIN, PRODUCTION_ORIGIN } from "@/app/mcp/oauth/origin";

const M = "member-1";
const NOW = "2026-12-13T18:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW_MS - ms).toISOString();
const nid = (n: number) => `memberNotice.00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// ── the model (D1, D2, D4) ──────────────────────────────────────────────────────────────────────────────

describe("MA2 model: notice fields", () => {
  it("sets noticeTrackingSince once per origin, on any event, and never moves it", () => {
    const first = nextMemberActivity(M, { webDays: ["2026-12-13"] }, { surface: "web", origin: "production" }, NOW)!;
    expect(first.noticeTrackingSince).toEqual([{ _key: "production", origin: "production", at: NOW }]);
    expect(nextMemberActivity(M, first, { surface: "web", origin: "production" }, ago(-DAY / 24))).toBeNull();
    const both = nextMemberActivity(M, first, { surface: "web", origin: "preview" }, ago(-DAY / 24))!;
    expect(both.noticeTrackingSince.map((t) => t.origin)).toEqual(["production", "preview"]);
    expect(both.noticeTrackingSince[0]!.at).toBe(NOW);
    // No key: no entry, and nothing to write.
    expect(nextMemberActivity(M, { webDays: ["2026-12-13"] }, { surface: "web", origin: null }, NOW)).toBeNull();
  });

  it("records a tapped aviso once, with the event's instant, ignoring ids that are not avisos", () => {
    const at = new Date(NOW_MS - 5000);
    const next = nextMemberActivity(
      M,
      { appDays: ["2026-12-13"] },
      { surface: "app", origin: "production", noticeRead: { ids: [nid(1), "memberNotice.x", "role-1", nid(1)] }, at },
      NOW,
    )!;
    expect(next.noticeReads).toEqual([{ _key: expect.stringMatching(/^[0-9a-f]{12}$/), notice: nid(1), at: at.toISOString() }]);
    const again = nextMemberActivity(M, next, { surface: "app", origin: "production", noticeRead: { ids: [nid(1)] } }, ago(-60_000));
    expect(again).toBeNull();
  });

  it("keeps at most 1000 taps and nothing older than 400 days", () => {
    const old = Array.from({ length: NOTICE_READS_CAP }, (_, i) => ({ notice: nid(i + 10), at: ago((i + 1) * 60_000) }));
    const stale = { notice: nid(5), at: ago(401 * DAY) };
    const next = nextMemberActivity(M, { appDays: ["2026-12-13"], noticeReads: [...old, stale] }, { surface: "app", origin: "production", noticeRead: { ids: [nid(2)] } }, NOW)!;
    expect(next.noticeReads).toHaveLength(NOTICE_READS_CAP);
    expect(next.noticeReads[0]!.notice).toBe(nid(2));
    expect(next.noticeReads.some((r) => r.notice === nid(5))).toBe(false);
  });

  it("records a «Marcar todo» with its origin, clamping the cursor to the instant", () => {
    const at = new Date(NOW_MS);
    const next = nextMemberActivity(M, { appDays: ["2026-12-13"] }, { surface: "app", origin: "preview", noticeRead: { through: ago(-DAY) }, at }, NOW)!;
    expect(next.noticeMarks).toEqual([{ _key: noticeMarkKey("preview", NOW, NOW), origin: "preview", through: NOW, at: NOW }]);
    // No origin key: no mark.
    const none = nextMemberActivity(M, { appDays: ["2026-12-13"] }, { surface: "app", origin: null, noticeRead: { through: NOW }, at }, NOW);
    expect(none).toBeNull();
  });

  it("drops a repeat mark within a minute that adds nothing, keeps a later one", () => {
    const first = nextMemberActivity(M, { appDays: ["2026-12-13"] }, { surface: "app", origin: "production", noticeRead: { through: ago(DAY) }, at: new Date(NOW_MS) }, NOW)!;
    const t2 = new Date(NOW_MS + 20_000);
    expect(nextMemberActivity(M, first, { surface: "app", origin: "production", noticeRead: { through: ago(DAY) }, at: t2 }, t2.toISOString())).toBeNull();
    const later = nextMemberActivity(M, first, { surface: "app", origin: "production", noticeRead: { through: ago(DAY - 1000) }, at: t2 }, t2.toISOString())!;
    expect(later.noticeMarks).toHaveLength(2);
  });

  it("keeps at most 400 marks per origin", () => {
    const marks = Array.from({ length: NOTICE_MARKS_PER_ORIGIN_CAP }, (_, i) => ({ origin: "production", through: ago((i + 2) * 3_600_000), at: ago((i + 2) * 3_600_000) }));
    const other = { origin: "preview", through: ago(DAY * 300), at: ago(DAY * 300) };
    const next = nextMemberActivity(M, { appDays: ["2026-12-13"], noticeMarks: [...marks, other] }, { surface: "app", origin: "production", noticeRead: { through: NOW }, at: new Date(NOW_MS) }, NOW)!;
    expect(next.noticeMarks.filter((m) => m.origin === "production")).toHaveLength(NOTICE_MARKS_PER_ORIGIN_CAP);
    expect(next.noticeMarks.filter((m) => m.origin === "preview")).toHaveLength(1);
    expect(next.noticeMarks[0]!.at).toBe(NOW);
  });

  it("notice versions: true sets only noticeSeenAt; 2 sets both and keeps the first noticeSeenAt", () => {
    const v1 = nextMemberActivity(M, { webDays: ["2026-12-13"] }, { surface: "web", noticeSeen: true }, NOW)!;
    expect(v1.noticeSeenAt).toBe(NOW);
    expect(v1.noticeSeenVersion).toBeNull();
    expect(storedNoticeVersion(v1)).toBe(1);
    const later = ago(-DAY);
    const v2 = nextMemberActivity(M, v1, { surface: "web", noticeSeen: 2 }, later)!;
    expect(v2.noticeSeenVersion).toBe(ACTIVITY_NOTICE_VERSION);
    expect(v2.noticeSeenAt).toBe(NOW);
    expect(nextMemberActivity(M, v2, { surface: "web", noticeSeen: 2 }, later)).toBeNull();
    expect(nextMemberActivity(M, v2, { surface: "web", noticeSeen: true }, later)).toBeNull();
    expect(storedNoticeVersion(readActivityFields(M, {}))).toBe(0);
  });

  it("who sees which notice", () => {
    expect(noticeShownFor(0, 1)).toBe(true);
    expect(noticeShownFor(1, 1)).toBe(false);
    expect(noticeShownFor(1, 2)).toBe(true);
    expect(noticeShownFor(2, 2)).toBe(false);
    expect(noticeShownFor(2, 1)).toBe(false);
  });
});

describe("MA2 writer", () => {
  function store(doc: Record<string, unknown> | null) {
    const sets: Record<string, unknown>[] = [];
    const s: ActivityStore = {
      fetch: vi.fn(async () => doc),
      create: vi.fn(async (d) => {
        sets.push(d);
        return d;
      }),
      patch: vi.fn(() => ({ ifRevisionId: () => ({ set: (a: Record<string, unknown>) => ({ commit: async () => void sets.push(a) }) }) })),
      delete: vi.fn(),
    };
    return { s, sets };
  }

  it("stores the route's instant, not its own clock, and its origin key", async () => {
    const { s, sets } = store({ _rev: "r1", appDays: ["2026-12-13"] });
    const at = new Date(NOW_MS - 30_000);
    await recordMemberActivity(
      M,
      { surface: "app", noticeRead: { through: ago(DAY) }, at },
      { store: s, hasWriteToken: () => true, now: () => new Date(NOW_MS), origin: () => "production" },
    );
    expect(sets[0]!.noticeMarks).toEqual([expect.objectContaining({ at: at.toISOString(), origin: "production" })]);
    expect(sets[0]!.noticeTrackingSince).toEqual([{ _key: "production", origin: "production", at: at.toISOString() }]);
  });

  it("reads the notice for a version, false on any failure", async () => {
    const v1 = { noticeSeenAt: NOW, noticeSeenVersion: null };
    const deps = (doc: unknown) => ({ store: { ...store(null).s, fetch: vi.fn(async () => doc) }, hasWriteToken: () => true });
    expect(await readActivityNoticeShown(M, 1, deps(v1))).toBe(false);
    expect(await readActivityNoticeShown(M, 2, deps(v1))).toBe(true);
    expect(await readActivityNoticeShown(M, 2, deps({ noticeSeenAt: NOW, noticeSeenVersion: 2 }))).toBe(false);
    expect(await readActivityNoticeShown(M, 1, deps(null))).toBe(true);
    expect(await readActivityNoticeShown(M, 2, { ...deps(null), hasWriteToken: () => false })).toBe(false);
  });
});

// ── the notice doors (D4) ───────────────────────────────────────────────────────────────────────────────

describe("MA2 notice doors: versions", () => {
  const get = (q = "") => new Request(`http://x/api/app/v1/me/activity-notice${q}`);
  const post = (body?: string) => new Request("http://x/api/app/v1/me/activity-notice", { method: "POST", ...(body === undefined ? {} : { body }) });

  it("parses the GET's version", () => {
    expect(parseNoticeVersionQuery(get())).toBe(1);
    expect(parseNoticeVersionQuery(get("?version=2"))).toBe(2);
    expect(parseNoticeVersionQuery(get("?version=1"))).toBeNull();
    expect(parseNoticeVersionQuery(get("?version=3"))).toBeNull();
    expect(parseNoticeVersionQuery(get("?version=2&version=2"))).toBeNull();
  });

  it("parses the dismissal: none and {} are the shipped clients (1), { version: 2 } is 2, anything else null", async () => {
    expect(await parseNoticeDismissBody(post())).toBe(1);
    expect(await parseNoticeDismissBody(post("{}"))).toBe(1);
    expect(await parseNoticeDismissBody(post('{"version":2}'))).toBe(2);
    expect(await parseNoticeDismissBody(post('{"version":1}'))).toBeNull();
    expect(await parseNoticeDismissBody(post('{"version":2,"x":1}'))).toBeNull();
    expect(await parseNoticeDismissBody(post("[]"))).toBeNull();
    expect(await parseNoticeDismissBody(post("{"))).toBeNull();
  });

  it("an old dismissal never sets version 2; a v2 one does", async () => {
    const record = vi.fn(async () => "written" as const);
    const noticeShown = vi.fn(async () => true);
    expect((await dismissActivityNotice(M, "app", 1, { record, noticeShown })).status).toBe(200);
    expect(record).toHaveBeenLastCalledWith(M, { noticeSeen: true, surface: "app" });
    await dismissActivityNotice(M, "app", 2, { record, noticeShown });
    expect(record).toHaveBeenLastCalledWith(M, { noticeSeen: 2, surface: "app" });
    await activityNoticeAnswer(M, 2, { record, noticeShown });
    expect(noticeShown).toHaveBeenLastCalledWith(M, 2);
  });
});

// ── the digest (D3) ─────────────────────────────────────────────────────────────────────────────────────

interface StoredNotice {
  _id: string;
  origin: string;
  ministry: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  recipients: string[];
}

function notice(n: number, createdAt: string, over: Partial<StoredNotice> = {}): StoredNotice {
  return { _id: nid(n), origin: PRODUCTION_ORIGIN, ministry: "worship", kind: "setlist", title: `Aviso ${n}`, body: `Cuerpo ${n}`, createdAt, recipients: [M], ...over };
}

function digestClient(notices: StoredNotice[], states: Record<string, unknown>[] = []) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    fetch: vi.fn(async (query: string, params: Record<string, unknown>) => {
      calls.push(params);
      expect(query).toContain('ministry == "worship"');
      const members = params.members as string[];
      return {
        notices: notices
          .filter((n) => n.origin === params.origin && n.ministry === "worship" && n.createdAt > String(params.since) && n.recipients.some((r) => members.includes(r)))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((n) => ({ _id: n._id, kind: n.kind, title: n.title, body: n.body, createdAt: n.createdAt, recipients: n.recipients.filter((r) => members.includes(r)) })),
        states: states.filter((s) => (params.stateIds as string[]).includes(String(s._id))),
      };
    }),
  } as unknown as NoticeClient;
  return { client, calls };
}

describe("readNoticeDigests (D3)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.SANITY_WRITE_TOKEN = "w";
    process.env.VERCEL_ENV = "production";
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("keeps avisos 400 days (the prune's age) and reads 150 of them", () => {
    expect(NOTICE_KEEP_DAYS).toBe(400);
  });

  it("matches recipients per member, never another member's aviso, never a Jóvenes or other-origin one", async () => {
    const { client, calls } = digestClient([
      notice(1, ago(DAY)),
      notice(2, ago(DAY), { recipients: ["m2"] }),
      notice(3, ago(DAY), { ministry: "jovenes" }),
      notice(4, ago(DAY), { origin: PREVIEW_ORIGIN }),
      notice(5, ago(2 * DAY), { recipients: [M, "m2"] }),
    ]);
    const out = await readNoticeDigests([M, "m2"], new Date(NOW_MS), client);
    if (!out.ok) throw new Error("expected ok");
    expect(out.byMember.get(M)!.map((n) => n.id)).toEqual([nid(1), nid(5)]);
    expect(out.byMember.get("m2")!.map((n) => n.id)).toEqual([nid(2), nid(5)]);
    expect(calls[0]!.stateIds).toEqual([noticeStateId("production", M), noticeStateId("production", "m2")]);
    expect(JSON.stringify(out.byMember.get(M))).not.toContain("recipients");
  });

  it("fills unread from the read state only for the last 60 days", async () => {
    const state = { _id: noticeStateId("production", M), readBefore: ago(10 * DAY), readIds: [{ _key: "k", id: nid(1), createdAt: ago(DAY) }] };
    const { client } = digestClient([notice(1, ago(DAY)), notice(2, ago(2 * DAY)), notice(3, ago(20 * DAY)), notice(4, ago(61 * DAY))], [state]);
    const out = await readNoticeDigests([M], new Date(NOW_MS), client);
    if (!out.ok) throw new Error("expected ok");
    const byId = new Map(out.byMember.get(M)!.map((n) => [n.id, n]));
    expect(byId.get(nid(1))!.unread).toBe(false);
    expect(byId.get(nid(2))!.unread).toBe(true);
    expect(byId.get(nid(3))!.unread).toBe(false);
    expect(byId.get(nid(4))!.unread).toBeUndefined();
  });

  it("fails closed: no token, no origin key, a throw, a malformed answer, the cap reached", async () => {
    const ok = digestClient([notice(1, ago(DAY))]).client;
    delete process.env.SANITY_WRITE_TOKEN;
    expect(await readNoticeDigests([M], new Date(NOW_MS), ok)).toEqual({ ok: false });
    process.env.SANITY_WRITE_TOKEN = "w";
    process.env.VERCEL_ENV = "staging";
    expect(await readNoticeDigests([M], new Date(NOW_MS), ok)).toEqual({ ok: false });
    process.env.VERCEL_ENV = "production";
    const throwing = { fetch: vi.fn(async () => { throw new Error("x"); }) } as unknown as NoticeClient;
    expect(await readNoticeDigests([M], new Date(NOW_MS), throwing)).toEqual({ ok: false });
    const malformed = { fetch: vi.fn(async () => ({ notices: [] })) } as unknown as NoticeClient;
    expect(await readNoticeDigests([M], new Date(NOW_MS), malformed)).toEqual({ ok: false });
    const many = Array.from({ length: NOTICE_DIGEST_CAP + 1 }, (_, i) => notice(i + 1, ago(DAY + i * 1000)));
    expect(await readNoticeDigests([M], new Date(NOW_MS), digestClient(many).client)).toEqual({ ok: false });
  });
});

// ── «Actividad»: readAt, items, history (D3) ────────────────────────────────────────────────────────────

const item = (n: number, createdAt: string, unread?: boolean, over: Partial<NoticeDigestItem> = {}): NoticeDigestItem => ({
  id: nid(n),
  kind: "setlist",
  title: `Aviso ${n}`,
  body: `Cuerpo ${n}`,
  createdAt,
  ...(unread === undefined ? {} : { unread }),
  ...over,
});

function rec(fields: Record<string, unknown>, extra: { markCount?: number; oldestMarkAt?: string } = {}) {
  const ex = collectActivityExtras([{ member: M, createdAt: ago(300 * DAY), ...fields, ...extra }], [], [], ago(90 * DAY));
  return ex.records.get(M)!;
}
const tracking = (at: string, origin = "production") => ({ noticeTrackingSince: [{ _key: origin, origin, at }] });
const mark = (through: string, at: string, origin = "production") => ({ _key: noticeMarkKey(origin as "production", through, at), origin, through, at });
const tap = (n: number, at: string) => ({ _key: "k" + n, notice: nid(n), at });

describe("resolveNoticeReads (D3)", () => {
  const SINCE = ago(200 * DAY);

  it("a tap wins when earlier; a covering mark wins when earlier; a mark before the aviso is ignored", () => {
    const items = [item(1, ago(10 * DAY), false), item(2, ago(9 * DAY), false), item(3, ago(DAY), true)];
    const r = rec({ ...tracking(SINCE), noticeReads: [tap(1, ago(9.5 * DAY)), tap(2, ago(2 * DAY))], noticeMarks: [mark(ago(5 * DAY), ago(5 * DAY)), mark(ago(20 * DAY), ago(20 * DAY))] });
    const out = resolveNoticeReads(items, r, "production");
    expect(out.get(nid(1))).toEqual({ readAt: ago(9.5 * DAY), readBy: "tap", markKey: null });
    expect(out.get(nid(2))).toMatchObject({ readAt: ago(5 * DAY), readBy: "mark" });
    expect(out.has(nid(3))).toBe(false);
  });

  it("a mark from the other origin is ignored; an aviso before noticeTrackingSince (or with none) gets no mark time", () => {
    const items = [item(1, ago(10 * DAY), false), item(2, ago(30 * DAY), false)];
    const other = rec({ ...tracking(SINCE, "preview"), noticeMarks: [mark(ago(DAY), ago(DAY), "preview")] });
    expect(resolveNoticeReads(items, other, "production").size).toBe(0);
    const late = rec({ ...tracking(ago(20 * DAY)), noticeMarks: [mark(ago(DAY), ago(DAY))] });
    const out = resolveNoticeReads(items, late, "production");
    expect(out.has(nid(1))).toBe(true);
    expect(out.has(nid(2))).toBe(false);
    expect(resolveNoticeReads(items, rec({ noticeMarks: [mark(ago(DAY), ago(DAY))] }), "production").size).toBe(0);
    // A tap always counts, whatever its aviso's date.
    expect(resolveNoticeReads(items, rec({ noticeReads: [tap(2, ago(DAY))] }), "production").get(nid(2))?.readBy).toBe("tap");
  });

  it("a mark never credits an aviso already 60 days old at the mark", () => {
    const items = [item(1, ago(100 * DAY))];
    const r = rec({ ...tracking(SINCE), noticeMarks: [mark(ago(39 * DAY), ago(39 * DAY))] });
    expect(resolveNoticeReads(items, r, "production").size).toBe(0);
  });

  it("with the marks at their cap, an aviso older than the oldest stored mark gets no mark time", () => {
    const items = [item(1, ago(30 * DAY)), item(2, ago(5 * DAY))];
    const r = rec({ ...tracking(SINCE), noticeMarks: [mark(ago(DAY), ago(DAY))] }, { markCount: NOTICE_MARKS_PER_ORIGIN_CAP, oldestMarkAt: ago(20 * DAY) });
    const out = resolveNoticeReads(items, r, "production");
    expect(out.has(nid(1))).toBe(false);
    expect(out.has(nid(2))).toBe(true);
  });
});

describe("noticeFactsFor (D3)", () => {
  const SINCE90 = NOW_MS - 90 * DAY;

  it("counts, kinds and items over the last 60 days; tap and mark labelled apart; read without entry → null", () => {
    const items = [
      item(1, ago(DAY), false),
      item(2, ago(2 * DAY), false, { kind: "reminders" }),
      item(3, ago(3 * DAY), false),
      item(4, ago(4 * DAY), true),
      item(5, ago(70 * DAY)),
    ];
    const r = rec({ ...tracking(ago(2.5 * DAY)), noticeReads: [tap(1, ago(DAY / 2))], noticeMarks: [mark(ago(1.5 * DAY), ago(1.5 * DAY))] });
    const { notices, lines } = noticeFactsFor(M, { items, app: true, originKey: "production" }, r, NOW, SINCE90);
    if (!notices || !notices.app) throw new Error("expected notices");
    expect(notices.total).toBe(4);
    expect(notices.read).toBe(3);
    expect(notices.byKind).toEqual([
      { kind: "setlist", total: 3, read: 2 },
      { kind: "reminders", total: 1, read: 1 },
    ]);
    const byId = new Map(notices.items.map((n) => [n.id, n]));
    expect(byId.get(noticeItemId(nid(1)))).toMatchObject({ read: true, readBy: "tap", readAt: ago(DAY / 2) });
    expect(byId.get(noticeItemId(nid(2)))).toMatchObject({ read: true, readBy: "mark", readAt: ago(1.5 * DAY) });
    expect(byId.get(noticeItemId(nid(3)))).toMatchObject({ read: true, readBy: null, readAt: null }); // before tracking
    expect(byId.get(noticeItemId(nid(4)))).toMatchObject({ read: false, readAt: null });
    expect(notices.items).toHaveLength(4);
    expect(JSON.stringify(notices)).not.toContain("memberNotice.");
    expect(lines.map((l) => l.text)).toEqual(["Leyó el aviso: Aviso 1", "Marcó 1 aviso como leído"]);
  });

  it("no app on this origin: { app: false } only, but the record's lines still show", () => {
    const items = [item(1, ago(DAY), false)];
    const r = rec({ noticeReads: [tap(1, ago(DAY / 2))] });
    const { notices, lines } = noticeFactsFor(M, { items, app: false, originKey: "production" }, r, NOW, SINCE90);
    expect(notices).toEqual({ app: false });
    expect(lines).toHaveLength(1);
  });

  it("a tap after a covering mark shows no tap line; a mark with N = 0 is not shown", () => {
    const items = [item(1, ago(10 * DAY), false)];
    const r = rec({
      ...tracking(ago(200 * DAY)),
      noticeReads: [tap(1, ago(DAY))],
      noticeMarks: [mark(ago(5 * DAY), ago(5 * DAY)), mark(ago(3 * DAY), ago(3 * DAY))],
    });
    const { lines } = noticeFactsFor(M, { items, app: true, originKey: "production" }, r, NOW, SINCE90);
    expect(lines.map((l) => l.text)).toEqual(["Marcó 1 aviso como leído"]);
    expect(lines[0]!.at).toBe(ago(5 * DAY));
  });

  it("a mark 70 days old covering avisos 100 days old keeps its N (the avisos are still returned)", () => {
    const items = [item(1, ago(100 * DAY)), item(2, ago(99 * DAY))];
    const r = rec({ ...tracking(ago(200 * DAY)), noticeMarks: [mark(ago(70 * DAY), ago(70 * DAY))] });
    const { lines } = noticeFactsFor(M, { items, app: true, originKey: "production" }, r, NOW, SINCE90);
    expect(lines.map((l) => l.text)).toEqual(["Marcó 2 avisos como leídos"]);
  });

  it("85- and 95-day marks over a 100-day aviso: the earlier mark gets it, outside the history", () => {
    const items = [item(1, ago(100 * DAY))];
    const r = rec({ ...tracking(ago(200 * DAY)), noticeMarks: [mark(ago(85 * DAY), ago(85 * DAY)), mark(ago(95 * DAY), ago(95 * DAY))] });
    const { lines } = noticeFactsFor(M, { items, app: true, originKey: "production" }, r, NOW, SINCE90);
    expect(lines).toEqual([]);
  });

  it("at most 10 notice lines, the newest", () => {
    const items = Array.from({ length: 15 }, (_, i) => item(i + 1, ago((i + 2) * DAY), false));
    const r = rec({ noticeReads: items.map((n, i) => ({ _key: `k${i}`, notice: n.id, at: ago((i + 1) * DAY) })) });
    const { lines } = noticeFactsFor(M, { items, app: true, originKey: "production" }, r, NOW, SINCE90);
    expect(lines).toHaveLength(ACTIVITY_NOTICE_LINES_CAP);
    expect(lines[0]!.at).toBe(ago(DAY));
  });

  it("a failed digests read: notices null and the history misses the avisos", () => {
    const ex = collectActivityExtras([], [], [], ago(90 * DAY));
    const out = activityExtrasFor({ _id: M, events: [] }, ex, new Map(), NOW, { items: null, app: true, originKey: "production" });
    expect(out.notices).toBeNull();
    expect(out.historyMissesNotices).toBe(true);
    const nonWorship = activityExtrasFor({ _id: M, events: [] }, ex, new Map(), NOW);
    expect("notices" in nonWorship).toBe(false);
  });
});

describe("readMemberActivity with avisos (D1, D3)", () => {
  function deps(over: Partial<MemberActivityDeps> = {}): MemberActivityDeps {
    return {
      readToken: () => "t",
      origin: () => PRODUCTION_ORIGIN,
      members: async () => [
        { _id: M, member_name: "Anel", ministries: ["worship"], role: "member" },
        { _id: "k1", member_name: "Kiko", ministries: ["kids"], role: "member" },
        { _id: "sa", member_name: "Sara", ministries: ["kids"], role: "super-admin" },
      ],
      events: async () => [],
      grants: async () => ({ ok: true, grants: [{ sub: M, lastRefreshAt: NOW, createdAt: NOW }] }),
      records: async () => [{ member: M, availabilityChanges: [ago(200 * DAY)], createdAt: ago(300 * DAY) }],
      threads: async () => [],
      proposals: async () => [],
      roles: async () => [],
      noticeDigests: async (ids) => ({ ok: true, originKey: "production", byMember: new Map(ids.map((id) => [id, [item(1, ago(DAY), true)]])) }),
      now: () => new Date(NOW_MS),
      ...over,
    };
  }

  it("asks for worship rows only; a Kids-only row gets no notices; a worship row without the app gets { app: false }", async () => {
    const noticeDigests = vi.fn(deps().noticeDigests);
    const rows = await readMemberActivity({ all: true }, deps({ noticeDigests }));
    expect(noticeDigests.mock.calls[0]![0].sort()).toEqual([M, "sa"]);
    const byId = new Map(rows.map((r) => [r._id, r]));
    expect(byId.get(M)!.notices).toMatchObject({ app: true, total: 1, read: 0 });
    expect("notices" in byId.get("k1")!).toBe(false);
    expect(byId.get("sa")!.notices).toEqual({ app: false });
  });

  it("an availability change older than 90 days still sets availabilityChangedAt", async () => {
    const rows = await readMemberActivity({ all: false }, deps());
    expect(rows.find((r) => r._id === M)!.availabilityChangedAt).toBe(ago(200 * DAY));
  });

  it("passes the windows to the records read", async () => {
    const records = vi.fn(async () => []);
    await readMemberActivity({ all: false }, deps({ records }));
    expect(records).toHaveBeenCalledWith({ daysSince: "2026-11-12", since: ago(90 * DAY), avisoSince: ago(150 * DAY), originKey: "production" });
  });

  it("a failed digests read keeps the tab, with notices null; the iPhone body carries no Sanity aviso id", async () => {
    const rows = await readMemberActivity({ all: false }, deps({ noticeDigests: async () => ({ ok: false }) }));
    const anel = rows.find((r) => r._id === M)!;
    expect(anel.notices).toBeNull();
    expect(anel.historyMissesNotices).toBe(true);
    const okRows = await readMemberActivity({ all: false }, deps());
    expect(JSON.stringify(presentAppActivity(okRows))).not.toContain("memberNotice.");
  });
});
