import { evaluate, parse } from "groq-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: {}, serverClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: {}, rawIntegrityClient: {} }));
vi.mock("@/app/utils/opsAlert", () => ({ alertSuperAdmins: vi.fn() }));

import { createRecorder, installErrorCapture, MAX_WRITES_PER_MINUTE } from "../serverErrorCapture";
import { fromConsole, fromRequestError, redact, type ServerErrorRecord } from "../serverErrors";
import { withoutErrorCapture } from "../serverErrorMute";
import { DUE_ERRORS_QUERY, errorAlert, LATEST_START_MS, serverErrorTick, sweepServerErrors, type ErrorSweepDeps } from "../serverErrorSweep";

describe("fromConsole", () => {
  it("reads the app's three ways of logging a failure", () => {
    expect(fromConsole(["[app-people] roster read failed"])?.message).toBe("[app-people] roster read failed");
    expect(fromConsole(["[admin/setlists] canonical read failed:", new TypeError("x is undefined")])?.message).toBe("[admin/setlists] canonical read failed: TypeError: x is undefined");
    expect(fromConsole([JSON.stringify({ event: "service_eve_send_failed", member: "dfAa0b1Cd2Ef3Gh4Ij5Kl6", reason: "timeout" })])?.message).toBe("service_eve_send_failed timeout");
  });
  it("keeps people and secrets out", () => {
    const r = fromConsole(["[assignmentEmail] send failed for dfAa0b1Cd2Ef3Gh4Ij5Kl6:", "550 anel.p@example.com unknown", { to: "otra@example.com" }])!;
    expect(r.message).toBe("[assignmentEmail] send failed for «id»: 550 «correo» unknown");
    expect(redact("GET https://x.mx/a?token=abc failed, see www.evil.mx/now")).toBe("GET «enlace» failed, see «enlace»");
  });
  it("never lets a visitor write the mail through next-auth's address", () => {
    const text = "Tu cuenta vence, entra a https://evil.mx";
    expect(fromConsole(["[next-auth][error][OAUTH_CALLBACK_HANDLER_ERROR]", "\nhttps://next-auth.js.org/x", text, { error: { message: text }, providerId: "google" }])).toBeNull();
    expect(fromConsole(["[next-auth][error][SIGNIN_OAUTH_ERROR]", text])?.message).toBe("[next-auth] SIGNIN_OAUTH_ERROR");
  });
  it("hears our own sign-in code break, under the same codes a visitor can cause", () => {
    const line = (code: string, name: string, message: string) => fromConsole([`[next-auth][error][${code}]`, "\nurl", message, { name, message, stack: "" }]);
    expect(line("OAUTH_CALLBACK_HANDLER_ERROR", "TypeError", "x is undefined")?.message).toBe("[next-auth] OAUTH_CALLBACK_HANDLER_ERROR");
    expect(line("JWT_SESSION_ERROR", "TypeError", "x is undefined")?.message).toBe("[next-auth] JWT_SESSION_ERROR");
    for (const [name, message] of [["JWEInvalid", "Invalid Compact JWE"], ["a", "decryption operation failed"], ["b", '"exp" claim timestamp check failed']]) {
      expect(line("JWT_SESSION_ERROR", name, message)).toBeNull();
    }
  });
  it("reads a huge text in no time", () => {
    const started = performance.now();
    fromConsole(["[x] " + "a".repeat(2_000_000)]);
    fromConsole(["[x] " + "a-1".repeat(500_000)]);
    fromConsole(["[x] " + "@".repeat(2_000_000)]);
    expect(performance.now() - started).toBeLessThan(250);
  });
  it("gives one id to the same failure with other numbers", () => {
    expect(fromConsole(["[email] timed out after 20000ms"])!.id).toBe(fromConsole(["[email] timed out after 15000ms"])!.id);
    expect(fromConsole(["[email] timed out"])!.id).not.toBe(fromConsole(["[push] timed out"])!.id);
  });
  it.each([
    [["[next-auth][error][OAUTH_CALLBACK_ERROR]", "State cookie was missing."]],
    [[JSON.stringify({ event: "notify_sweep_claim_lost" }), ""]],
    [["[next-auth][error][INVALID_CALLBACK_URL_ERROR]", "x"]],
    [[new Error("a lone error, which onRequestError reports")]],
    [[" ⨯", new Error("already reported")]],
    [[{ only: "an object" }]],
  ])("stays quiet for %j", (args) => expect(fromConsole(args)).toBeNull());
  // Printed by Node itself; `process.emitWarning` ends in one `console.error` with one text.
  const HINT = "\n(Use `node --trace-warnings ...` to show where the warning was created)";
  it.each([
    [`(node:8) ExperimentalWarning: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature and might change at any time${HINT}`],
    ["(node:8) DeprecationWarning: x is deprecated"],
    [`(node:1234) [DEP0169] DeprecationWarning: \`url.parse()\` behavior is not standardized${HINT}`],
  ])("stays quiet for Node's own notice %j", (line) => expect(fromConsole([line])).toBeNull());
  it.each([
    ["(node:8) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 listeners added"],
    ["(node:8) UnhandledPromiseRejectionWarning: TypeError: x is undefined"],
    ["(node:8) [DEP0018] UnhandledPromiseRejectionWarning: DeprecationWarning: x"],
    ["(node:8) Warning: ExperimentalWarning: x"],
    ["[solver] failed after (node:8) ExperimentalWarning: x"],
    ["ExperimentalWarning: thrown by the app"],
    ["[songs] save failed: DeprecationWarning: x"],
  ])("still hears %j", (line) => expect(fromConsole([line])).not.toBeNull());
  it("still hears an error of the app that only names one", () => {
    const err = Object.assign(new Error("x"), { name: "ExperimentalWarning" });
    expect(fromConsole(["[songs] save failed:", err])?.message).toBe("[songs] save failed: ExperimentalWarning: x");
  });
  it("a quiet name does not silence a longer one", () => {
    expect(fromConsole([JSON.stringify({ event: "notify_sweep_destroyed_failed" })])).not.toBeNull();
  });
});

describe("fromRequestError", () => {
  it("carries the route, and ignores a visitor who left", () => {
    expect(fromRequestError(new Error("boom"), "/api/x/[id]")).toMatchObject({ route: "/api/x/[id]", message: "Error: boom" });
    expect(fromRequestError(Object.assign(new Error("x"), { name: "ResponseAborted" }), "/")).toBeNull();
  });
});

describe("createRecorder", () => {
  const rec = (id: string): ServerErrorRecord => ({ id, message: id, route: "" });
  it("writes a repeated error once a minute, with the repeats counted", async () => {
    let t = 0;
    const write = vi.fn(async () => {});
    const record = createRecorder(write, () => t);
    for (let i = 0; i < 5; i++) await record(rec("a"));
    expect(write).toHaveBeenCalledTimes(1);
    t = 60_000;
    await record(rec("a"));
    expect(write).toHaveBeenLastCalledWith(rec("a"), 5, expect.any(String));
  });
  it("caps the writes of an outage, and never throws or logs an error itself", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const write = vi.fn(async () => { throw new Error("sanity down"); });
    const record = createRecorder(write, () => 0);
    for (let i = 0; i < 50; i++) await record(rec(`e${i}`));
    expect(write).toHaveBeenCalledTimes(MAX_WRITES_PER_MINUTE);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    warn.mockRestore();
  });
});

describe("installErrorCapture", () => {
  const ctx = Symbol.for("@next/request-context");
  afterEach(() => { delete (globalThis as Record<symbol, unknown>)[ctx]; });
  it("still prints, records, and keeps the function alive until the write ends", async () => {
    const printed = vi.spyOn(console, "error").mockImplementation(() => {});
    const waitUntil = vi.fn();
    (globalThis as Record<symbol, unknown>)[ctx] = { get: () => ({ waitUntil }) };
    const record = vi.fn(async () => {});
    const capture = installErrorCapture(record);
    try {
      console.error("[x] failed:", new Error("y"));
      expect(printed).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ message: "[x] failed: Error: y" }));
      expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
      await withoutErrorCapture(async () => {
        await Promise.resolve();
        console.error("[email] SMTP send failed:", new Error("the alert itself"));
      });
      expect(record).toHaveBeenCalledTimes(1);
      capture.onRequestError(new Error("z"), "/api/z");
      expect(record).toHaveBeenLastCalledWith(expect.objectContaining({ route: "/api/z" }));
    } finally {
      capture.uninstall();
      printed.mockRestore();
    }
  });
  it("a failure while reading the line never reaches the caller", () => {
    const printed = vi.spyOn(console, "error").mockImplementation(() => {});
    const capture = installErrorCapture(() => { throw new Error("broken recorder"); });
    expect(() => console.error("[x] failed")).not.toThrow();
    capture.uninstall();
    printed.mockRestore();
  });
});

describe("sweepServerErrors", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  function world(due: unknown[], o: { mailed?: boolean; conflict?: boolean; old?: string[] } = {}) {
    const ops: Array<Record<string, unknown>> = [];
    let commits = 0;
    const tx = () => {
      const t = {
        patch(id: string, build: (p: never) => unknown) {
          const op: Record<string, unknown> = { id };
          const p = { ifRevisionId(rev: string) { op.rev = rev; return p; }, set(f: object) { Object.assign(op, f); return p; } };
          build(p as never);
          ops.push(op);
          return t;
        },
        delete(id: string) { ops.push({ deleted: id }); return t; },
        async commit() { commits++; if (o.conflict && commits === 1) throw new Error("409"); },
      };
      return t;
    };
    const alert = vi.fn(async (_a: Parameters<ErrorSweepDeps["alert"]>[0]) => o.mailed ?? true);
    const fetch = vi.fn(async (q: string) => (q.includes("notifiedAt") ? due : (o.old ?? [])));
    return { ops, alert, deps: { read: { fetch }, write: { transaction: tx }, alert } as unknown as ErrorSweepDeps };
  }
  const e = { _id: "serverError.a", _rev: "r1", message: "boom", route: "/api/x", count: 7, countAtNotice: 4 };

  it("claims for an hour under the revision it read, mails once, and only then marks it mailed", async () => {
    const w = world([e]);
    expect(await sweepServerErrors(now, w.deps)).toEqual({ mailed: 1, pruned: 0 });
    expect(w.ops).toEqual([
      { id: "serverError.a", rev: "r1", notifiedAt: "2026-12-25T13:00:00.000Z", attempts: 1 },
      { id: "serverError.a", notifiedAt: "2026-12-26T12:00:00.000Z", countAtNotice: 7, attempts: 0 },
    ]);
    expect(w.alert.mock.calls[0][0].paragraphs[0]).toBe("/api/x · boom (3 veces)");
  });
  it("mails nothing when the other caller claimed first, and nothing when nothing is due", async () => {
    const lost = world([e], { conflict: true });
    await sweepServerErrors(now, lost.deps);
    expect(lost.alert).not.toHaveBeenCalled();
    const idle = world([]);
    await sweepServerErrors(now, idle.deps);
    expect(idle.alert).not.toHaveBeenCalled();
    expect(idle.ops).toEqual([]);
  });
  it("comes back in an hour when no mailbox took it", async () => {
    const w = world([e], { mailed: false });
    expect((await sweepServerErrors(now, w.deps)).mailed).toBe(0);
    expect(w.ops).toEqual([{ id: "serverError.a", rev: "r1", notifiedAt: "2026-12-25T13:00:00.000Z", attempts: 1 }]);
  });
  const nodeNotice = { _id: "serverError.n", _rev: "r2", message: "(node:8) ExperimentalWarning: vm.X is an experimental feature", route: "", count: 130, countAtNotice: 126 };
  it("settles without a mail what was stored before it was made quiet", async () => {
    const w = world([nodeNotice]);
    expect(await sweepServerErrors(now, w.deps)).toEqual({ mailed: 0, pruned: 0 });
    expect(w.alert).not.toHaveBeenCalled();
    expect(w.ops.at(-1)).toEqual({ id: "serverError.n", notifiedAt: "2026-12-26T12:00:00.000Z", countAtNotice: 130, attempts: 0 });
  });
  it("mails only the real error when a quiet one is due beside it", async () => {
    const w = world([nodeNotice, e]);
    expect((await sweepServerErrors(now, w.deps)).mailed).toBe(1);
    const mail = w.alert.mock.calls[0][0];
    expect(mail.title).toBe("Backstage tuvo un error");
    expect(mail.paragraphs.join(" ")).not.toContain("node:8");
  });
  it("settles neither while the real one is still owed a mail, and never quiets a route's own error", async () => {
    const owed = world([nodeNotice, e], { mailed: false });
    expect((await sweepServerErrors(now, owed.deps)).mailed).toBe(0);
    expect(owed.ops.map((o) => o.attempts)).toEqual([1, 1]);
    const routed = world([{ ...nodeNotice, route: "/api/x" }]);
    expect((await sweepServerErrors(now, routed.deps)).mailed).toBe(1);
  });
  it("the real query: due when new, due again while a mail is owed, quiet for a day once mailed", async () => {
    const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const dataset = [
      { _id: "new", lastAt: at(0.1) },
      { _id: "owed", lastAt: at(40), notifiedAt: at(24.5), attempts: 3 },
      { _id: "claimed", lastAt: at(1), notifiedAt: at(23), attempts: 1 },
      { _id: "told", lastAt: at(1), notifiedAt: at(5), attempts: 0 },
      { _id: "again", lastAt: at(1), notifiedAt: at(30), attempts: 0 },
      { _id: "over", lastAt: at(50), notifiedAt: at(49), attempts: 0 },
    ].map((d) => ({ ...d, _type: "serverError", _rev: "r" }));
    const got = await (await evaluate(parse(DUE_ERRORS_QUERY), { dataset, params: { repeatBefore: at(24) } })).get();
    expect((got as { _id: string }[]).map((d) => d._id).sort()).toEqual(["again", "new", "owed"]);
  });
  it("a retry mails without buzzing the phone again", () => {
    expect(errorAlert([{ ...e, attempts: 1 }]).push).toBeNull();
    expect(errorAlert([{ ...e, attempts: 1 }, { ...e, _id: "serverError.b" }]).push).not.toBeNull();
  });
  it("deletes old errors, and only errors", async () => {
    const w = world([], { old: ["serverError.old", "teamMember1"] });
    expect((await sweepServerErrors(now, w.deps)).pruned).toBe(1);
    expect(w.ops).toEqual([{ deleted: "serverError.old" }]);
  });
  it("describes a few and counts the rest", () => {
    const a = errorAlert(Array.from({ length: 11 }, (_, i) => ({ _id: `serverError.${i}`, _rev: "r", message: `m${i}`, count: 1 })));
    expect(a.title).toBe("Backstage tuvo 11 errores distintos");
    expect(a.paragraphs).toContain("Y 3 más.");
  });
  it("yields to a slow flush, and never throws into it", async () => {
    const sweep = vi.fn(async () => { throw new Error("x"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await serverErrorTick({ startedAt: 0, now: () => LATEST_START_MS + 1, sweep });
    expect(sweep).not.toHaveBeenCalled();
    await expect(serverErrorTick({ startedAt: 0, now: () => 5, sweep })).resolves.toBeUndefined();
    warn.mockRestore();
  });
});
