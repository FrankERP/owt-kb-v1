import { NextResponse } from "next/server";

import { operationalClient } from "@/sanity/lib/operationalClient";

// «Is the app up, database included?» for an outside monitor (ADR-0100, docs/MONITORING.md).
//
// Public on purpose (excluded in proxy.ts): a monitor has no session. It says yes or no and nothing
// else. The read uses the app's own guarded client, so a missing token or a Sanity outage is a 503
// here exactly when it is a broken page for the team. One answer serves every caller for
// `REUSE_MS` per instance, so hammering this URL cannot spend Sanity's monthly request quota.
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const REUSE_MS = 20_000;
const TIMEOUT_MS = 8_000;

type Probe = () => Promise<unknown>;
// A hidden document type: only a working token counts any, so this proves the token too.
const probeSanity: Probe = () =>
  operationalClient.fetch<number>(`count(*[_type == "memberPrivate"][0...1])`, {}, { signal: AbortSignal.timeout(TIMEOUT_MS) });

export function createHealth(probe: Probe = probeSanity, now: () => number = Date.now) {
  let last: { at: number; answer: Promise<boolean> } | null = null;
  return async function health(): Promise<NextResponse> {
    if (!last || now() - last.at >= REUSE_MS) {
      last = { at: now(), answer: Promise.resolve().then(probe).then((n) => n === 1, () => false) };
    }
    const ok = await last.answer;
    return NextResponse.json(ok ? { ok: true } : { ok: false, failed: "database" }, {
      status: ok ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    });
  };
}

export const GET = createHealth();
