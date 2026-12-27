// Mails the new production errors, grouped (ADR-0099). Rides the five-minute flush cron, after its answer.
import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { writeClient } from "@/sanity/lib/serverClient";

import { alertSuperAdmins, type OpsAlert } from "./opsAlert";
import { isQuiet } from "./serverErrors";
import { SERVER_ERROR_ID_PREFIX, SERVER_ERROR_TYPE } from "./serverErrorType";

/** An error that keeps happening is mailed again after a day, not every five minutes. */
export const REPEAT_HOURS = 24;
/** When no mailbox took the mail, or the function died sending it, it is due again after an hour. */
const RETRY_HOURS = 1;
export const KEEP_DAYS = 60;
/** Errors described in one mail; the rest are counted. */
export const MAX_DESCRIBED = 8;
const MAX_CLAIMED = 50;
/** Do not start when the flush already used this much of its 60 s: a send may take 20 s, the push 8. */
export const LATEST_START_MS = 15_000;

export interface StoredServerError {
  _id: string;
  _rev: string;
  message?: string;
  route?: string;
  count?: number;
  countAtNotice?: number;
  /** Tries to mail it since the last one that worked. */
  attempts?: number;
}

export const DUE_ERRORS_QUERY = `*[_type == "${SERVER_ERROR_TYPE}" && defined(lastAt) && (!defined(notifiedAt) || (notifiedAt < $repeatBefore && (lastAt > notifiedAt || attempts > 0)))] | order(lastAt desc)[0...${MAX_CLAIMED}]{ _id, _rev, message, route, count, countAtNotice, attempts }`;
export const OLD_ERRORS_QUERY = `*[_type == "${SERVER_ERROR_TYPE}" && lastAt < $before][0...50]._id`;

interface Patch {
  ifRevisionId(rev: string): Patch;
  set(fields: Record<string, unknown>): Patch;
}
interface Tx {
  patch(id: string, build: (p: Patch) => Patch): Tx;
  delete(id: string): Tx;
  commit(): Promise<unknown>;
}
export interface ErrorSweepDeps {
  read: { fetch(query: string, params: Record<string, unknown>): Promise<unknown> };
  write: { transaction(): Tx };
  alert: (a: OpsAlert) => Promise<boolean>;
}

const realDeps: ErrorSweepDeps = {
  read: operationalClient as unknown as ErrorSweepDeps["read"],
  write: writeClient as unknown as ErrorSweepDeps["write"],
  alert: alertSuperAdmins,
};

const times = (n: number): string => (n === 1 ? "1 vez" : `${n} veces`);

export function errorAlert(errors: readonly StoredServerError[]): OpsAlert {
  const n = errors.length;
  const lines = errors.slice(0, MAX_DESCRIBED).map((e) => {
    const fresh = Math.max(1, (e.count ?? 1) - (e.countAtNotice ?? 0));
    return `${e.route ? `${e.route} · ` : ""}${e.message ?? "(sin mensaje)"} (${times(fresh)})`;
  });
  if (n > MAX_DESCRIBED) lines.push(`Y ${n - MAX_DESCRIBED} más.`);
  const title = n === 1 ? "Backstage tuvo un error" : `Backstage tuvo ${n} errores distintos`;
  return {
    event: "server_errors_alert",
    subject: `Alerta: ${title}`,
    title,
    paragraphs: [
      ...lines,
      `El detalle está en los logs de Vercel, que solo duran como una hora. Si un error se repite, te vuelve a llegar hasta dentro de ${REPEAT_HOURS} horas.`,
    ],
    // A retry does not buzz: the phone must not ring every hour of a mail outage.
    push: errors.every((e) => (e.attempts ?? 0) > 0) ? null : n === 1 ? "Algo falló en la app. El detalle va en el correo." : `Fallaron ${n} cosas en la app. El detalle va en el correo.`,
  };
}

const hoursBefore = (now: number, h: number): string => new Date(now - h * 3_600_000).toISOString();

/**
 * Claim what is due, mail it, and only then mark it as mailed. The claim (under the revision read) stops the
 * cron's two callers from mailing twice; it only lasts `RETRY_HOURS`, so a function killed half way, or a
 * mailbox that refused, delays the mail instead of losing it.
 */
export async function sweepServerErrors(now: number = Date.now(), deps: ErrorSweepDeps = realDeps): Promise<{ mailed: number; pruned: number }> {
  const due = ((await deps.read.fetch(DUE_ERRORS_QUERY, { repeatBefore: hoursBefore(now, REPEAT_HOURS) })) ?? []) as StoredServerError[];
  let mailed = 0;
  if (due.length) {
    const claimedAs = hoursBefore(now, REPEAT_HOURS - RETRY_HOURS);
    let claim = deps.write.transaction();
    for (const e of due) claim = claim.patch(e._id, (p) => p.ifRevisionId(e._rev).set({ notifiedAt: claimedAs, attempts: (e.attempts ?? 0) + 1 }));
    try {
      await claim.commit();
    } catch {
      // The other caller took them, or one happened again this second. The next tick decides.
      return { mailed: 0, pruned: 0 };
    }
    // A route's error is never quiet: the names are for logged lines.
    const loud = due.filter((e) => e.route || !isQuiet(e.message ?? ""));
    if (!loud.length || (await deps.alert(errorAlert(loud)))) {
      let done = deps.write.transaction();
      for (const e of due) done = done.patch(e._id, (p) => p.set({ notifiedAt: new Date(now).toISOString(), countAtNotice: e.count ?? 0, attempts: 0 }));
      await done.commit();
      mailed = loud.length;
    }
  }
  const old = (await deps.read.fetch(OLD_ERRORS_QUERY, { before: hoursBefore(now, KEEP_DAYS * 24) })) as unknown;
  const ids = Array.isArray(old) ? old.filter((id): id is string => typeof id === "string" && id.startsWith(SERVER_ERROR_ID_PREFIX)) : [];
  if (ids.length) {
    let tx = deps.write.transaction();
    for (const id of ids) tx = tx.delete(id);
    await tx.commit();
  }
  return { mailed, pruned: ids.length };
}

/** The flush cron's call: never throws, and yields to a slow drain. */
export async function serverErrorTick(o: { startedAt: number; sweep?: typeof sweepServerErrors; now?: () => number }): Promise<void> {
  const now = o.now ?? Date.now;
  if (now() - o.startedAt > LATEST_START_MS) return;
  try {
    await (o.sweep ?? sweepServerErrors)(now());
  } catch (err) {
    console.warn("[server-errors] sweep failed:", err instanceof Error ? err.name : "error");
  }
}
