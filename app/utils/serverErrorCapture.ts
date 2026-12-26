// Records production errors from inside a running server (ADR-0099). Loaded once by `instrumentation.ts`.
//
// Three rules keep it from making things worse:
//   · it never throws and never logs with `console.error` (it would hear itself);
//   · one instance writes one error at most once a minute, and at most `MAX_WRITES_PER_MINUTE` in all,
//     so an outage costs a handful of writes, not one per request;
//   · its writes run OUTSIDE the request's async context (`detached`). Next watches `fetch` inside a
//     render, and an uncached POST there would turn a cached page dynamic: the alarm would break the page.
import "server-only";

import { AsyncResource } from "node:async_hooks";

import { writeClient } from "@/sanity/lib/serverClient";

import { errorCaptureMuted } from "./serverErrorMute";
import { fromConsole, fromRequestError, type ServerErrorRecord } from "./serverErrors";
import { SERVER_ERROR_TYPE } from "./serverErrorType";

const WINDOW_MS = 60_000;
const WRITE_TIMEOUT_MS = 5_000;
export const MAX_WRITES_PER_MINUTE = 10;

export type ErrorWriter = (r: ServerErrorRecord, count: number, at: string) => Promise<unknown>;

const writeRecord: ErrorWriter = (r, count, at) =>
  writeClient
    .withConfig({ timeout: WRITE_TIMEOUT_MS })
    .transaction()
    .createIfNotExists({ _id: r.id, _type: SERVER_ERROR_TYPE, message: r.message, route: r.route, firstAt: at, count: 0 })
    .patch(r.id, (p) => p.set({ lastAt: at }).inc({ count }))
    .commit({ visibility: "async" });

/** Next's documented hook for «keep the function alive until this is done»; absent off Vercel. */
function keepAlive(work: Promise<unknown>): void {
  const holder = (globalThis as Record<symbol, unknown>)[Symbol.for("@next/request-context")] as
    | { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined }
    | undefined;
  holder?.get?.()?.waitUntil?.(work);
}

export function createRecorder(write: ErrorWriter = writeRecord, now: () => number = Date.now) {
  const seen = new Map<string, { windowEnds: number; unsaved: number }>();
  let writes = { windowEnds: 0, n: 0 };
  return async function record(r: ServerErrorRecord): Promise<void> {
    try {
      const t = now();
      const entry = seen.get(r.id) ?? { windowEnds: 0, unsaved: 0 };
      entry.unsaved++;
      if (seen.size >= 200 && !seen.has(r.id)) seen.clear();
      seen.set(r.id, entry);
      if (t < entry.windowEnds) return;
      if (t >= writes.windowEnds) writes = { windowEnds: t + WINDOW_MS, n: 0 };
      if (writes.n >= MAX_WRITES_PER_MINUTE) return;
      writes.n++;
      entry.windowEnds = t + WINDOW_MS;
      const count = entry.unsaved;
      entry.unsaved = 0;
      await write(r, count, new Date(t).toISOString());
    } catch (err) {
      // Usually Sanity itself is down, which `/api/health` and its uptime check report.
      console.warn("[server-errors] not recorded:", err instanceof Error ? err.name : "error");
    }
  };
}

export function installErrorCapture(record: (r: ServerErrorRecord) => Promise<void> = createRecorder()): {
  onRequestError: (err: unknown, routePath: string) => void;
  uninstall: () => void;
} {
  const outside = new AsyncResource("server-error-capture");
  const detached = (r: ServerErrorRecord): Promise<void> => {
    const work = outside.runInAsyncScope(record, null, r);
    keepAlive(work);
    return work;
  };
  const original = console.error;
  const tapped = (...args: unknown[]): void => {
    original.apply(console, args);
    try {
      if (errorCaptureMuted()) return;
      const r = fromConsole(args);
      if (r) void detached(r);
    } catch {
      // A log line must never fail the code that wrote it.
    }
  };
  console.error = tapped;
  return {
    // Not waited for: Next holds the failed answer until this returns, and Sanity may be what is failing.
    onRequestError: (err, routePath) => {
      const r = fromRequestError(err, routePath);
      if (r) void detached(r);
    },
    uninstall: () => {
      if (console.error === tapped) console.error = original;
    },
  };
}
