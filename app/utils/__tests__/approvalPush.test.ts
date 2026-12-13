// N-P1 D9 + D11.2 + A12: the approval's folded pushes, and the team-message
// helpers they share with the pastor-message and team-note writers.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const sendPushMock = vi.fn();
vi.mock("@/app/utils/push", () => ({ sendPush: (...a: unknown[]) => sendPushMock(...a) }));

const operationalFetch = vi.fn();
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: { fetch: vi.fn(), transaction: vi.fn() },
}));

const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});
async function flushAfter(): Promise<void> {
  for (const cb of afterCallbacks.splice(0)) await cb();
}

import { approvalPushGroups, registerApprovalPushes } from "@/app/utils/approvalPush";
import { changedPushDue, setlistPushPayload } from "@/app/utils/serviceMutationSideEffects";
import {
  notifyServiceTeamMessage,
  teamMessagePayload,
  teamMessagePushAllowed,
  teamMessageRecipients,
} from "@/app/utils/serviceThreadNotify";

const ref = (key: string, id: string) => ({ _key: key, _type: "reference", _ref: id });
const ROLE = {
  _id: "role-1",
  Lead: [ref("l1", "m-lead")],
  BGVs: [ref("b1", "m-bgv")],
  Chorus: [],
  instruments: [{ _key: "i1", instrument: "Bajo", person: ref("p1", "m-bass") }],
  foh_team: [{ _key: "f1", role: "Sonido", person: ref("p2", "m-foh") }],
};
const FUTURE = "2099-03-08";
const song = (id: string) => ({ _key: id, song: { _ref: id }, play_key: "C" });

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  sendPushMock.mockResolvedValue(undefined);
});

describe("team-message helpers (D11.2)", () => {
  it("the team is the five seats minus the author; the pastor kind also leaves the leads out", () => {
    expect(teamMessageRecipients(ROLE, "team", ["m-bgv"]).sort()).toEqual(["m-bass", "m-foh", "m-lead"]);
    expect(teamMessageRecipients(ROLE, "pastor", [null]).sort()).toEqual(["m-bass", "m-bgv", "m-foh"]);
  });

  it("names the service's day and taps into it; both kinds at once read as one sentence", () => {
    const pastor = teamMessagePayload(["pastor"], "role-1", FUTURE);
    expect(pastor.title).toBe("Mensaje del pastor");
    expect(pastor.path).toBe("/?service=role-1");
    expect(pastor.body).toMatch(/^Hay un mensaje del pastor para el servicio del .+\.$/);
    expect(teamMessagePayload(["team"], "role-1", FUTURE).title).toBe("Mensaje para el equipo");
    expect(teamMessagePayload(["pastor", "team"], "role-1", FUTURE).body).toContain("y otro para el equipo");
  });

  it("only a published (or legacy) service that has not passed", () => {
    expect(teamMessagePushAllowed(true, "2026-12-09", "2026-12-09")).toBe(true);
    expect(teamMessagePushAllowed(undefined, "2026-12-10", "2026-12-09")).toBe(true);
    expect(teamMessagePushAllowed(false, "2026-12-10", "2026-12-09")).toBe(false);
    expect(teamMessagePushAllowed(true, "2026-12-08", "2026-12-09")).toBe(false);
    expect(teamMessagePushAllowed(true, "", "2026-12-09")).toBe(false);
  });

  it("notifyServiceTeamMessage registers one awaited block and returns who it is for", async () => {
    const to = notifyServiceTeamMessage({
      role: ROLE,
      roleId: "role-1",
      serviceDate: FUTURE,
      published: true,
      kind: "team",
      authorId: "m-lead",
      committedAt: Date.now(),
    });
    expect(to.sort()).toEqual(["m-bass", "m-bgv", "m-foh"]);
    expect(sendPushMock).not.toHaveBeenCalled();
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledWith(expect.arrayContaining(["m-bass", "m-bgv", "m-foh"]), "assignments", {
      title: "Mensaje para el equipo",
      body: expect.stringContaining("Hay un mensaje para el equipo"),
      path: "/?service=role-1",
    });
  });

  it("a draft or past service registers nothing", () => {
    const base = { role: ROLE, roleId: "role-1", kind: "team" as const, authorId: null, committedAt: Date.now() };
    expect(notifyServiceTeamMessage({ ...base, serviceDate: FUTURE, published: false })).toEqual([]);
    expect(notifyServiceTeamMessage({ ...base, serviceDate: "2020-01-05", published: true })).toEqual([]);
    expect(afterCallbacks).toHaveLength(0);
  });
});

describe("approvalPushGroups (A12): one push per person", () => {
  it("folds the messages into the setlist push for whoever gets it; the rest get the message alone", () => {
    const groups = approvalPushGroups({
      roleId: "role-1",
      serviceDate: FUTURE,
      setlist: { kind: "ready", recipients: ["m-all", "m-bgv"] },
      pastorRecipients: ["m-bgv", "m-bass"],
      teamRecipients: ["m-bgv", "m-bass", "m-foh"],
    });
    const byMember = new Map<string, { category: string; body: string }>();
    for (const g of groups) for (const id of g.recipients) {
      expect(byMember.has(id), `${id} got two pushes`).toBe(false);
      byMember.set(id, { category: g.category, body: g.payload.body });
    }
    const ready = setlistPushPayload("ready", "role-1", FUTURE).body;
    expect(byMember.get("m-all")).toEqual({ category: "setlist", body: ready });
    expect(byMember.get("m-bgv")).toEqual({
      category: "setlist",
      body: `${ready} Hay un mensaje del pastor. Hay un mensaje para el equipo.`,
    });
    expect(byMember.get("m-bass")?.category).toBe("assignments");
    expect(byMember.get("m-bass")?.body).toContain("y otro para el equipo");
    expect(byMember.get("m-foh")?.body).toMatch(/^Hay un mensaje para el equipo/);
  });

  it("without a setlist push the message pushes go standalone", () => {
    const groups = approvalPushGroups({
      roleId: "role-1",
      serviceDate: FUTURE,
      setlist: null,
      pastorRecipients: ["m-bgv"],
      teamRecipients: [],
    });
    expect(groups).toEqual([
      { recipients: ["m-bgv"], category: "assignments", payload: teamMessagePayload(["pastor"], "role-1", FUTURE) },
    ]);
  });

  it("N-N1 D2: a muted member gets ONE silent setlist group with the base payload; their message push is unchanged", () => {
    const groups = approvalPushGroups({
      roleId: "role-1",
      serviceDate: FUTURE,
      setlist: { kind: "ready", recipients: ["m-all"], muted: ["m-off"] },
      pastorRecipients: ["m-off"],
      teamRecipients: [],
      mutedSetlist: ["m-off"],
    });
    expect(groups).toEqual([
      { recipients: ["m-all"], category: "setlist", payload: setlistPushPayload("ready", "role-1", FUTURE) },
      { recipients: ["m-off"], category: "assignments", payload: teamMessagePayload(["pastor"], "role-1", FUTURE) },
      { recipients: ["m-off"], category: "setlist", payload: setlistPushPayload("ready", "role-1", FUTURE), silent: true },
    ]);
  });

  it("N-N1 D2: no setlist due, no silent group", () => {
    const groups = approvalPushGroups({
      roleId: "role-1",
      serviceDate: FUTURE,
      setlist: null,
      pastorRecipients: [],
      teamRecipients: [],
      mutedSetlist: ["m-off"],
    });
    expect(groups).toEqual([]);
  });
});

describe("registerApprovalPushes", () => {
  const input = (over: Partial<Parameters<typeof registerApprovalPushes>[0]> = {}) => ({
    roleId: "role-1",
    serviceDate: FUTURE,
    published: true,
    role: ROLE,
    setlistPush: { kind: "changed" as const, recipients: ["m-all"] },
    beforeSongs: [song("a")],
    pastorAppeared: true,
    teamNoteAppeared: false,
    authorIds: ["m-lead", "m-admin"],
    committedAt: Date.now(),
    ...over,
  });

  it("a CHANGED push still due folds the pastor message in, in ONE after() block", async () => {
    operationalFetch.mockResolvedValueOnce(null); // no pending notice: due
    const out = registerApprovalPushes(input({ setlistPush: { kind: "changed", recipients: ["m-bgv"] } }));
    expect(out.pastorRecipients.sort()).toEqual(["m-bass", "m-bgv", "m-foh"]);
    expect(afterCallbacks).toHaveLength(1);
    await flushAfter();
    const calls = sendPushMock.mock.calls.map((c) => [c[0], c[1], (c[2] as { title: string }).title]);
    expect(calls).toContainEqual([["m-bgv"], "setlist", "El setlist cambió"]);
    expect(calls).toContainEqual([expect.arrayContaining(["m-bass", "m-foh"]), "assignments", "Mensaje del pastor"]);
    expect(sendPushMock).toHaveBeenCalledTimes(2);
  });

  it("a CHANGED push debounced away leaves the message push standalone (for the setlist audience too)", async () => {
    // A pending notice whose «before» is NOT this write's: a change was already announced.
    operationalFetch.mockResolvedValueOnce({ before: { beforeSongs: [{ ref: "z" }] } });
    registerApprovalPushes(input({ setlistPush: { kind: "changed", recipients: ["m-bgv"] } }));
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock.mock.calls[0][1]).toBe("assignments");
    expect(sendPushMock.mock.calls[0][0]).toEqual(expect.arrayContaining(["m-bgv", "m-bass", "m-foh"]));
  });

  it("N-N1 D2: the whole setlist audience muted (and no message) still registers ONE block and records the aviso silently", async () => {
    const out = registerApprovalPushes(
      input({ setlistPush: { kind: "ready", recipients: [], muted: ["m-off"] }, pastorAppeared: false }),
    );
    expect(out).toEqual({ pastorRecipients: [], teamRecipients: [] });
    expect(afterCallbacks).toHaveLength(1);
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock).toHaveBeenCalledWith(["m-off"], "setlist", setlistPushPayload("ready", "role-1", FUTURE), {
      silent: true,
    });
  });

  it("N-N1 D2: a CHANGED setlist debounced away drops the silent aviso with the push", async () => {
    operationalFetch.mockResolvedValueOnce({ before: { beforeSongs: [{ ref: "z" }] } });
    registerApprovalPushes(
      input({ setlistPush: { kind: "changed", recipients: [], muted: ["m-off"] }, pastorAppeared: false }),
    );
    expect(afterCallbacks).toHaveLength(1);
    await flushAfter();
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("N-N1 D2: a non-silent approval push keeps exactly three arguments", async () => {
    operationalFetch.mockResolvedValueOnce(null);
    registerApprovalPushes(input({ setlistPush: { kind: "changed", recipients: ["m-all"], muted: ["m-off"] }, pastorAppeared: false }));
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    const loud = sendPushMock.mock.calls.find((c) => c.length === 3);
    expect(loud?.[0]).toEqual(["m-all"]);
    const quiet = sendPushMock.mock.calls.find((c) => c.length === 4);
    expect(quiet?.[0]).toEqual(["m-off"]);
    expect(quiet?.[3]).toEqual({ silent: true });
  });

  it("nothing due registers nothing", () => {
    expect(registerApprovalPushes(input({ setlistPush: null, pastorAppeared: false }))).toEqual({
      pastorRecipients: [],
      teamRecipients: [],
    });
    expect(afterCallbacks).toHaveLength(0);
  });
});

describe("changedPushDue (D9.1 leading-edge debounce, A7)", () => {
  it("due with no pending notice, or when the pending notice's «before» equals this write's", async () => {
    operationalFetch.mockResolvedValueOnce(null);
    await expect(changedPushDue("role-1", [song("a")])).resolves.toBe(true);
    operationalFetch.mockResolvedValueOnce({ before: { beforeSongs: [{ ref: "a" }] } });
    await expect(changedPushDue("role-1", [song("a")])).resolves.toBe(true);
  });

  it("not due when a song change is already pending in the window", async () => {
    operationalFetch.mockResolvedValueOnce({ before: { beforeSongs: [{ ref: "a" }, { ref: "b" }] } });
    await expect(changedPushDue("role-1", [song("a")])).resolves.toBe(false);
  });

  it("a failed read answers due (a duplicate buzz beats a silent song change)", async () => {
    operationalFetch.mockRejectedValueOnce(new Error("network"));
    await expect(changedPushDue("role-1", [song("a")])).resolves.toBe(true);
  });
});
