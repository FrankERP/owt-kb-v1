// N-N1 «Avisos» — the one writer of `memberNotice` / `memberNoticeState` (spec
// docs/superpowers/specs/2026-12-11-member-notices-design.md, D1/D3/D4/D5/D7). The client is injected
// (an in-memory stand-in), so nothing here reaches Sanity.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: {}, serverClient: {} }));

import {
  MAX_NOTICE_RECIPIENTS,
  NOTICE_LIST_LIMIT,
  NOTICE_RETENTION_MS,
  PRUNE_BATCH,
  READ_IDS_CAP,
  isUnread,
  markNoticesRead,
  nextReadState,
  noticeStateId,
  originKey,
  parseMarkRead,
  pruneNotices,
  readNotices,
  recordNotice,
  unreadCounts,
  type NoticeClient,
  type NoticeStamp,
  type ReadState,
} from "@/app/utils/memberNoticeCommit";
import { LOCAL_ORIGIN, PREVIEW_ORIGIN, PRODUCTION_ORIGIN } from "@/app/mcp/oauth/origin";
import { DELIVERY_MODE_DISABLED, DELIVERY_MODE_ENV } from "@/app/utils/deliveryFirewall";

const NOW = new Date("2026-12-13T18:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const nid = (n: number) => `memberNotice.00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface StoredNotice {
  _id: string;
  origin: string;
  ministry: string;
  kind: string;
  title: string;
  body: string;
  path: string;
  createdAt: string;
  recipients: string[];
}

function conflictError() {
  return Object.assign(new Error("conflict"), {
    statusCode: 409,
    details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] },
  });
}

/** An in-memory stand-in for the slice of the Sanity client the module uses. */
function fakeClient(notices: StoredNotice[] = []) {
  const store = {
    notices: [...notices],
    states: new Map<string, Record<string, unknown>>(),
    revs: 0,
    conflictsLeft: 0,
  };
  const created: { doc: Record<string, unknown>; options: unknown }[] = [];
  const patches: { id: string; rev: string; set: Record<string, unknown> }[] = [];
  const deleted: string[][] = [];
  const queries: { query: string; params: Record<string, unknown> }[] = [];
  const client: NoticeClient = {
    fetch: vi.fn(async (query: string, params: Record<string, unknown>) => {
      queries.push({ query, params });
      if (query.includes("createdAt < $before")) {
        return store.notices
          .filter((n) => n.createdAt < String(params.before))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .slice(0, PRUNE_BATCH)
          .map((n) => n._id);
      }
      const state = store.states.get(String(params.stateId)) ?? null;
      return {
        state,
        notices: store.notices
          .filter(
            (n) =>
              n.origin === params.origin &&
              n.recipients.includes(String(params.member)) &&
              n.createdAt > String(params.since),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(({ recipients: _r, origin: _o, ...rest }) => rest),
      };
    }),
    create: vi.fn(async (doc: Record<string, unknown>, options?: unknown) => {
      created.push({ doc, options });
      return doc;
    }),
    createIfNotExists: vi.fn(async (doc: Record<string, unknown> & { _id: string }) => {
      if (!store.states.has(doc._id)) store.states.set(doc._id, { ...doc, _rev: `rev-${++store.revs}` });
      return doc;
    }),
    patch: vi.fn((id: string) => {
      let rev = "";
      let attrs: Record<string, unknown> = {};
      const p = {
        ifRevisionId(r: string) {
          rev = r;
          return p;
        },
        set(a: Record<string, unknown>) {
          attrs = a;
          return p;
        },
        async commit() {
          const current = store.states.get(id);
          if (store.conflictsLeft > 0) {
            store.conflictsLeft -= 1;
            // Another phone wrote meanwhile: the stored revision moves on.
            if (current) current._rev = `rev-${++store.revs}`;
            throw conflictError();
          }
          if (!current || current._rev !== rev) throw conflictError();
          patches.push({ id, rev, set: attrs });
          store.states.set(id, { ...current, ...attrs, _rev: `rev-${++store.revs}` });
          return {};
        },
      };
      return p;
    }),
    transaction: vi.fn(() => {
      const ids: string[] = [];
      const tx = {
        delete(id: string) {
          ids.push(id);
          return tx;
        },
        async commit() {
          deleted.push([...ids]);
          store.notices = store.notices.filter((n) => !ids.includes(n._id));
          return {};
        },
      };
      return tx;
    }),
  };
  return { client, store, created, patches, deleted, queries };
}

function notice(n: number, over: Partial<StoredNotice> = {}): StoredNotice {
  return {
    _id: nid(n),
    origin: PRODUCTION_ORIGIN,
    ministry: "worship",
    kind: "setlist",
    title: `Aviso ${n}`,
    body: `Cuerpo ${n}`,
    path: "/",
    createdAt: ago(n * 60 * 60 * 1000), // n hours ago
    recipients: ["m1"],
    ...over,
  };
}

const RECORD = {
  recipients: ["m1", "m2", "m1"],
  ministry: "worship" as const,
  kind: "setlist",
  title: "Setlist de la semana",
  body: "Ya están las canciones de este servicio.",
  path: "/?service=r1",
  now: NOW,
};

const savedEnv = { ...process.env };
let info: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.VERCEL_ENV = "production";
  process.env.SANITY_WRITE_TOKEN = "token";
  delete process.env.MEMBER_NOTICES_RECORD;
  delete process.env[DELIVERY_MODE_ENV];
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...savedEnv };
  vi.restoreAllMocks();
});

const lines = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((c: unknown[]) => String(c[0]));

describe("originKey (D4)", () => {
  it("maps the three canonical origins and nothing else", () => {
    expect(originKey(PRODUCTION_ORIGIN)).toBe("production");
    expect(originKey(PREVIEW_ORIGIN)).toBe("preview");
    expect(originKey(LOCAL_ORIGIN)).toBe("local");
    expect(originKey(null)).toBeNull();
    expect(originKey("https://example.com")).toBeNull();
  });

  it("the state id holds the key, never the URL", () => {
    expect(noticeStateId("production", "m1")).toBe("memberNoticeState.production.m1");
  });
});

describe("recordNotice (D1/D3)", () => {
  it("production: one private aviso for the deduplicated ids, stamped with the origin, sent async", async () => {
    const f = fakeClient();
    const out = await recordNotice(RECORD, f.client);
    expect(out.recorded).toBe(true);
    expect(f.created).toHaveLength(1);
    const { doc, options } = f.created[0];
    expect(String(doc._id)).toMatch(/^memberNotice\.[0-9a-f-]{36}$/);
    expect(doc).toEqual({
      _id: doc._id,
      _type: "memberNotice",
      origin: PRODUCTION_ORIGIN,
      ministry: "worship",
      kind: "setlist",
      title: RECORD.title,
      body: RECORD.body,
      path: RECORD.path,
      createdAt: NOW.toISOString(),
      recipients: ["m1", "m2"],
    });
    expect(options).toEqual({ visibility: "async" });
  });

  it("two identical sends are two avisos (random ids, not a content hash)", async () => {
    const f = fakeClient();
    await recordNotice(RECORD, f.client);
    await recordNotice(RECORD, f.client);
    expect(f.created[0].doc._id).not.toBe(f.created[1].doc._id);
  });

  it("preview records under its own origin (the push itself stops there)", async () => {
    process.env.VERCEL_ENV = "preview";
    const f = fakeClient();
    await recordNotice(RECORD, f.client);
    expect(f.created[0].doc.origin).toBe(PREVIEW_ORIGIN);
  });

  it("a local run records nothing unless MEMBER_NOTICES_RECORD=on", async () => {
    delete process.env.VERCEL_ENV;
    const f = fakeClient();
    expect(await recordNotice(RECORD, f.client)).toEqual({ recorded: false, reason: "local" });
    expect(f.created).toHaveLength(0);
    expect(lines(info)).toContain("[notice] record skipped reason=local");

    process.env.MEMBER_NOTICES_RECORD = "on";
    await recordNotice(RECORD, f.client);
    expect(f.created[0].doc.origin).toBe(LOCAL_ORIGIN);
  });

  it("MEMBER_NOTICES_RECORD=off stops it on a deployment", async () => {
    process.env.MEMBER_NOTICES_RECORD = "off";
    const f = fakeClient();
    expect(await recordNotice(RECORD, f.client)).toEqual({ recorded: false, reason: "off" });
    expect(f.created).toHaveLength(0);
    expect(lines(info)).toContain("[notice] record skipped reason=off");
  });

  it("an unknown VERCEL_ENV has no origin and records nothing", async () => {
    process.env.VERCEL_ENV = "staging";
    const f = fakeClient();
    expect(await recordNotice(RECORD, f.client)).toEqual({ recorded: false, reason: "no_origin" });
    expect(lines(info)).toContain("[notice] record skipped reason=no_origin");
  });

  it("the delivery firewall gates the record too, without a delivery line of its own", async () => {
    process.env[DELIVERY_MODE_ENV] = DELIVERY_MODE_DISABLED;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const f = fakeClient();
    expect(await recordNotice(RECORD, f.client)).toEqual({ recorded: false, reason: "blocked" });
    expect(f.created).toHaveLength(0);
    expect(lines(info)).toEqual(["[notice] record skipped reason=blocked"]);
    expect(log).not.toHaveBeenCalled();
  });

  it("an empty list after deduplication writes nothing and says nothing", async () => {
    const f = fakeClient();
    expect(await recordNotice({ ...RECORD, recipients: [] }, f.client)).toEqual({ recorded: false, reason: "empty" });
    expect(f.created).toHaveLength(0);
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("caps the recipients at 300 and logs the count only", async () => {
    const f = fakeClient();
    const ids = Array.from({ length: MAX_NOTICE_RECIPIENTS + 1 }, (_, i) => `member-${i}`);
    await recordNotice({ ...RECORD, recipients: ids }, f.client);
    expect(f.created[0].doc.recipients).toEqual(ids.slice(0, MAX_NOTICE_RECIPIENTS));
    expect(lines(warn)).toEqual(["[notice] recipients capped count=301"]);
  });

  it("without the write token: one failure line, no write", async () => {
    delete process.env.SANITY_WRITE_TOKEN;
    const f = fakeClient();
    expect(await recordNotice(RECORD, f.client)).toEqual({ recorded: false, reason: "failed" });
    expect(f.created).toHaveLength(0);
    expect(lines(warn)).toEqual(["[notice] record failed reason=no_token"]);
  });

  it.each([
    [{ statusCode: 429 }, "rate_limited"],
    [{ statusCode: 400 }, "rejected"],
    [{ statusCode: 503 }, "unavailable"],
    [new Error("socket hang up"), "error"],
  ])("a refused create never throws and logs one fixed word (%o → %s), never an id", async (err, word) => {
    const f = fakeClient();
    (f.client.create as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("m1 refused"), err));
    await expect(recordNotice(RECORD, f.client)).resolves.toEqual({ recorded: false, reason: "failed" });
    expect(lines(warn)).toEqual([`[notice] record failed reason=${word}`]);
  });
});

describe("readNotices (D5/D6): fail closed, origin and recipient filtered", () => {
  it("answers the caller's avisos on this origin, newest first, with no recipients and an unread mark", async () => {
    const f = fakeClient([
      notice(1),
      notice(2, { ministry: "jovenes", kind: "jovenesMeeting" }),
      notice(3, { origin: PREVIEW_ORIGIN }), // another deployment's rehearsal
      notice(4, { recipients: ["m2"] }), // someone else's
      notice(5, { createdAt: ago(61 * DAY) }), // aged out
    ]);
    const out = await readNotices("m1", { items: true, now: NOW }, f.client);
    expect(out).toEqual({
      ok: true,
      items: [
        {
          id: nid(1),
          ministry: "worship",
          kind: "setlist",
          title: "Aviso 1",
          body: "Cuerpo 1",
          path: "/",
          createdAt: ago(60 * 60 * 1000),
          unread: true,
        },
        {
          id: nid(2),
          ministry: "jovenes",
          kind: "jovenesMeeting",
          title: "Aviso 2",
          body: "Cuerpo 2",
          path: "/",
          createdAt: ago(2 * 60 * 60 * 1000),
          unread: true,
        },
      ],
      unread: { worship: 1, jovenes: 1, kids: 0 },
    });
    const { query, params } = f.queries[0];
    expect(query).toContain("origin == $origin");
    expect(query).toContain("$member in recipients");
    expect(query).not.toContain("recipients }");
    // Visibility is the recipient list alone (ADR-0093): no ministry filter, so whoever was pushed finds it.
    expect(query).not.toMatch(/ministry\s*(==|in)/);
    expect(params).toMatchObject({
      origin: PRODUCTION_ORIGIN,
      member: "m1",
      stateId: "memberNoticeState.production.m1",
      since: ago(NOTICE_RETENTION_MS),
    });
  });

  it("lists at most 50 but counts every unread aviso in the window", async () => {
    const f = fakeClient(Array.from({ length: 60 }, (_, i) => notice(i + 1)));
    const out = await readNotices("m1", { items: true, now: NOW }, f.client);
    expect(out.ok && out.items).toHaveLength(NOTICE_LIST_LIMIT);
    expect(out.ok && out.unread).toEqual({ worship: 60, jovenes: 0, kids: 0 });
  });

  it("the count projects ids and dates only", async () => {
    const f = fakeClient([notice(1)]);
    const out = await readNotices("m1", { now: NOW }, f.client);
    expect(out).toEqual({ ok: true, items: [], unread: { worship: 1, jovenes: 0, kids: 0 } });
    expect(f.queries[0].query).toContain("{ _id, ministry, createdAt }");
  });

  it("no write token: not an empty list, a failure (an untokened read of a dotted id answers nothing)", async () => {
    delete process.env.SANITY_WRITE_TOKEN;
    const f = fakeClient([notice(1)]);
    expect(await readNotices("m1", { items: true, now: NOW }, f.client)).toEqual({ ok: false });
    expect(f.client.fetch).not.toHaveBeenCalled();
  });

  it("a failed or malformed read is a failure, never an empty list", async () => {
    const f = fakeClient();
    (f.client.fetch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("down"));
    expect(await readNotices("m1", { now: NOW }, f.client)).toEqual({ ok: false });
    (f.client.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ state: null, notices: null });
    expect(await readNotices("m1", { now: NOW }, f.client)).toEqual({ ok: false });
  });

  it("an unknown origin reads nothing", async () => {
    process.env.VERCEL_ENV = "staging";
    const f = fakeClient([notice(1)]);
    expect(await readNotices("m1", { now: NOW }, f.client)).toEqual({ ok: false });
  });
});

describe("parseMarkRead (D6)", () => {
  it("accepts exactly { ids } (1–50 strings) or exactly { all: true, through }", () => {
    expect(parseMarkRead({ ids: [nid(1), nid(1), nid(2)] })).toEqual({ ids: [nid(1), nid(2)] });
    expect(parseMarkRead({ all: true, through: "2026-12-13T10:00:00Z" })).toEqual({
      all: true,
      through: "2026-12-13T10:00:00.000Z",
    });
  });

  it("normalizes `through` with toISOString", () => {
    expect(parseMarkRead({ all: true, through: "2026-12-13T10:00:00+01:00" })).toEqual({
      all: true,
      through: "2026-12-13T09:00:00.000Z",
    });
  });

  it.each([
    ["no body", null],
    ["an array", []],
    ["an empty object", {}],
    ["no ids", { ids: [] }],
    ["51 ids", { ids: Array.from({ length: 51 }, (_, i) => nid(i)) }],
    ["a non-string id", { ids: [1] }],
    ["an empty id", { ids: [""] }],
    ["both forms", { ids: [nid(1)], all: true, through: "2026-12-13T10:00:00Z" }],
    ["an extra key", { ids: [nid(1)], member: "m2" }],
    ["all false", { all: false, through: "2026-12-13T10:00:00Z" }],
    ["all without through", { all: true }],
    ["a non-ISO through", { all: true, through: "yesterday" }],
    ["a date-only through", { all: true, through: "2026-12-13" }],
    ["an impossible date", { all: true, through: "2026-13-45T10:00:00Z" }],
  ])("refuses %s", (_label, body) => {
    expect(parseMarkRead(body)).toBeNull();
  });
});

describe("markNoticesRead (D4/D6)", () => {
  it("first mark creates the state, then patches it under its revision; answers the unread", async () => {
    const f = fakeClient([notice(1), notice(2)]);
    const out = await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client);
    expect(out).toEqual({ ok: true, unread: { worship: 1, jovenes: 0, kids: 0 } });
    expect(f.client.createIfNotExists).toHaveBeenCalledWith({
      _id: "memberNoticeState.production.m1",
      _type: "memberNoticeState",
      member: "m1",
      origin: PRODUCTION_ORIGIN,
      readIds: [],
    });
    expect(f.patches).toHaveLength(1);
    expect(f.patches[0].rev).toBe("rev-1");
    expect(f.patches[0].set).toEqual({
      readIds: [{ _key: "00000000-0000-4000-8000-000000000001", id: nid(1), createdAt: ago(60 * 60 * 1000) }],
    });
  });

  it("is idempotent: a repeat writes nothing", async () => {
    const f = fakeClient([notice(1)]);
    await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client);
    await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client);
    expect(f.patches).toHaveLength(1);
  });

  it("ignores ids the caller is not a recipient of on this origin, writing nothing for them", async () => {
    const f = fakeClient([notice(1, { recipients: ["m2"] }), notice(2, { origin: PREVIEW_ORIGIN })]);
    const out = await markNoticesRead("m1", { ids: [nid(1), nid(2), "memberNotice.nope"] }, { now: NOW }, f.client);
    expect(out).toEqual({ ok: true, unread: { worship: 0, jovenes: 0, kids: 0 } });
    expect(f.client.createIfNotExists).not.toHaveBeenCalled();
    expect(f.patches).toHaveLength(0);
  });

  it("«Marcar todo» moves the cursor to `through`, so an aviso newer than it stays unread", async () => {
    const f = fakeClient([notice(1), notice(3)]);
    const through = ago(2 * 60 * 60 * 1000); // between aviso 3 (older) and aviso 1 (newer)
    const out = await markNoticesRead("m1", { all: true, through }, { now: NOW }, f.client);
    expect(out).toEqual({ ok: true, unread: { worship: 1, jovenes: 0, kids: 0 } });
    expect(f.patches[0].set).toEqual({ readBefore: through, readIds: [] });
  });

  it("the cursor is min(through, now) and never moves backwards", async () => {
    const f = fakeClient([notice(1)]);
    await markNoticesRead("m1", { all: true, through: "2030-01-01T00:00:00.000Z" }, { now: NOW }, f.client);
    expect(f.patches[0].set.readBefore).toBe(NOW.toISOString());
    await markNoticesRead("m1", { all: true, through: ago(DAY) }, { now: NOW }, f.client);
    expect(f.patches).toHaveLength(1);
  });

  it("one conflict is re-read and retried", async () => {
    const f = fakeClient([notice(1)]);
    await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client); // creates the state
    f.store.conflictsLeft = 1;
    const out = await markNoticesRead("m1", { all: true, through: NOW.toISOString() }, { now: NOW }, f.client);
    expect(out.ok).toBe(true);
    expect(f.patches).toHaveLength(2);
  });

  it("a second conflict is `conflict` (the door answers 503)", async () => {
    const f = fakeClient([notice(1), notice(2)]);
    await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client);
    f.store.conflictsLeft = 2;
    expect(await markNoticesRead("m1", { ids: [nid(2)] }, { now: NOW }, f.client)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  it("no write token is `unavailable`, with no write", async () => {
    delete process.env.SANITY_WRITE_TOKEN;
    const f = fakeClient([notice(1)]);
    expect(await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(f.client.createIfNotExists).not.toHaveBeenCalled();
  });

  it("marking on preview never touches production's state", async () => {
    process.env.VERCEL_ENV = "preview";
    const f = fakeClient([notice(1, { origin: PREVIEW_ORIGIN })]);
    await markNoticesRead("m1", { ids: [nid(1)] }, { now: NOW }, f.client);
    expect(f.patches[0].id).toBe("memberNoticeState.preview.m1");
  });
});

describe("the read-state math (D4), pure", () => {
  const stamp = (n: number, createdAt = ago(n * 60 * 60 * 1000)): NoticeStamp => ({
    _id: nid(n),
    ministry: "worship",
    createdAt,
  });

  it("unread is after the cursor and not opened one by one", () => {
    const state: ReadState = {
      readBefore: ago(10 * 60 * 60 * 1000),
      readIds: [{ _key: "k", id: nid(2), createdAt: ago(2 * 60 * 60 * 1000) }],
    };
    expect(isUnread(stamp(1), state)).toBe(true);
    expect(isUnread(stamp(2), state)).toBe(false);
    expect(isUnread(stamp(11), state)).toBe(false);
    expect(unreadCounts([stamp(1), stamp(2), stamp(11)], state)).toEqual({ worship: 1, jovenes: 0, kids: 0 });
  });

  it("drops entries older than the window or covered by the cursor", () => {
    const next = nextReadState({
      state: {
        readBefore: ago(5 * 60 * 60 * 1000),
        readIds: [
          { _key: "old", id: nid(900), createdAt: ago(61 * DAY) },
          { _key: "covered", id: nid(6), createdAt: ago(6 * 60 * 60 * 1000) },
          { _key: "kept", id: nid(2), createdAt: ago(2 * 60 * 60 * 1000) },
        ],
      },
      notices: [stamp(1), stamp(2)],
      mark: { ids: [nid(1)] },
      now: NOW,
    });
    expect(next.readIds.map((e) => e._key)).toEqual(["kept", "00000000-0000-4000-8000-000000000001"]);
  });

  it("past 500 entries it compacts into the cursor and never makes a read aviso unread", () => {
    // 501 opened avisos, newest first, plus one unread aviso older than all of them.
    const opened = Array.from({ length: READ_IDS_CAP + 1 }, (_, i) => stamp(i + 1, ago((i + 1) * 60 * 1000)));
    const unreadOld = stamp(9000, ago(20 * DAY));
    const state: ReadState = {
      readBefore: null,
      readIds: opened.slice(0, READ_IDS_CAP).map((n) => ({ _key: n._id, id: n._id, createdAt: n.createdAt })),
    };
    const notices = [...opened, unreadOld];
    const next = nextReadState({ state, notices, mark: { ids: [opened[READ_IDS_CAP]._id] }, now: NOW });
    // The cursor sits just before the oldest unread aviso: every opened one newer than it stays read.
    expect(next.readBefore).toBe(new Date(Date.parse(unreadOld.createdAt) - 1).toISOString());
    for (const n of opened) expect(isUnread(n, next), n._id).toBe(false);
    expect(isUnread(unreadOld, next)).toBe(true);
    // Nothing was dropped that would make a read aviso unread, so the list may stay past 500 here.
    expect(next.readIds.length).toBe(READ_IDS_CAP + 1);
  });

  it("past 500 with nothing unread, the cursor moves to the newest entry and the list empties", () => {
    const opened = Array.from({ length: READ_IDS_CAP + 1 }, (_, i) => stamp(i + 1, ago((i + 1) * 60 * 1000)));
    const state: ReadState = {
      readBefore: null,
      readIds: opened.slice(0, READ_IDS_CAP).map((n) => ({ _key: n._id, id: n._id, createdAt: n.createdAt })),
    };
    const next = nextReadState({ state, notices: opened, mark: { ids: [opened[READ_IDS_CAP]._id] }, now: NOW });
    expect(next.readBefore).toBe(opened[0].createdAt);
    expect(next.readIds).toEqual([]);
    for (const n of opened) expect(isUnread(n, next)).toBe(false);
  });
});

describe("pruneNotices (D7)", () => {
  it("deletes the avisos before the cutoff, every origin, in one transaction, and logs the count", async () => {
    const f = fakeClient([
      notice(1),
      notice(2, { createdAt: ago(61 * DAY) }),
      notice(3, { createdAt: ago(70 * DAY), origin: PREVIEW_ORIGIN }),
    ]);
    const out = await pruneNotices(new Date(NOW.getTime() - NOTICE_RETENTION_MS), f.client);
    expect(out).toEqual({ ok: true, deleted: 2 });
    expect(f.deleted).toEqual([[nid(3), nid(2)]]);
    expect(lines(info)).toEqual(["[notice] pruned count=2"]);
    expect(f.queries[0].params).toEqual({ type: "memberNotice", before: ago(NOTICE_RETENTION_MS) });
    expect(f.queries[0].query).toContain(`[0...${PRUNE_BATCH}]`);
  });

  it("nothing old: no transaction, no line", async () => {
    const f = fakeClient([notice(1)]);
    expect(await pruneNotices(new Date(NOW.getTime() - NOTICE_RETENTION_MS), f.client)).toEqual({ ok: true, deleted: 0 });
    expect(f.client.transaction).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("never throws: a failed read or delete logs one fixed word", async () => {
    const f = fakeClient([notice(2, { createdAt: ago(61 * DAY) })]);
    (f.client.fetch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("x"), { statusCode: 503 }));
    await expect(pruneNotices(NOW, f.client)).resolves.toEqual({ ok: false });
    expect(lines(warn)).toEqual(["[notice] prune failed reason=unavailable"]);
  });

  it("no write token: one failure line, no read", async () => {
    delete process.env.SANITY_WRITE_TOKEN;
    const f = fakeClient();
    await expect(pruneNotices(NOW, f.client)).resolves.toEqual({ ok: false });
    expect(f.client.fetch).not.toHaveBeenCalled();
    expect(lines(warn)).toEqual(["[notice] prune failed reason=no_token"]);
  });
});
