import { serverClient } from "@/sanity/lib/serverClient";
import { memberFields } from "@/app/utils/memberPrivateGroq";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { appGrantLive, type AppGrant } from "@/app/appAuth/grantDocument";
import { APP_GRANT_LIFETIME_MS, readAppGrantsForPush } from "@/app/appAuth/grantStore";
import { getMessaging } from "./firebaseAdmin";
import { blockDelivery, recordDeliveryAttempt } from "./deliveryFirewall";
import { prunePushDevices, readPushDevices, type PushDevice } from "./appPushDeviceCommit";
import { recordNotice } from "./memberNoticeCommit";
import { categoryMinistry, optedIn, type NotifCategory } from "./pushPrefs";

// Push delivery (FCM), the ONE sender. N-P1 (spec 2026-12-09 D5/D6, A3/A7/A9):
//
//   1. the `fcm` firewall gate (member count), then Production only (`VERCEL_ENV`
//      set and not "production" → nothing, before any read or Firebase init);
//   2. one `teamMembers` read (through the hidden profile, `memberFields`): ACTIVE
//      members (`disabled != true`) opted in to the category;
//   3. their native devices (`appPushDevice`, private, read fail-closed) and ONE
//      read of those devices' grants: a device is sent only while its sign-in is
//      LIVE on THIS deployment and belongs to the device's member. A dead session
//      of this origin is pruned; another origin's is never touched; a failed read
//      skips every native device and prunes none;
//   4. one multicast of the native devices only, deduplicated, chunked at 500,
//      raced against 10 s (the legacy Capacitor `deviceTokens` are no longer sent);
//   5. prune (own firewall gate): a native device only on
//      `registration-token-not-registered`, pinned to its `_rev`;
//   6. ONE log line per send that reaches FCM, every failure code counted; no
//      token, member id or device id is ever logged.
//
//   7. N-N1 (spec 2026-12-11 D1): every send is also kept as an aviso — `recordNotice`, in PARALLEL
//      with steps 1–6 and under its own 1.5 s bound, for the ids the caller passed (the record does not
//      depend on preferences, devices or FCM). `{ silent: true }` records without delivering: the
//      setlist paths pass the members who turned the setlist push off (D2). The test push is never
//      recorded.
//
// Never throws.

export type { NotifCategory };
/** The one reading of the four push switches (N-N1 D9), beside the filter that uses it. */
export { resolvedPushPrefs } from "./pushPrefs";
/** `detail` is the aviso's body when the bell has more to say than a banner holds (ADR-0106); the push never carries it. */
export type PushPayload = { title: string; body: string; path: string; detail?: string };

type MemberRow = {
  _id: string;
  notifPrefs?: Record<string, unknown>;
  disabled?: boolean;
};

// A native device is pruned only on `registration-token-not-registered` (D5.6), never on
// `invalid-argument`, which can also mean a malformed *payload*: an over-prune would
// silence a phone.
const NATIVE_PRUNE_CODE = "messaging/registration-token-not-registered";

/** The Android notification channel of each ministry (the ids are the app's, `PushPlatform.kt`), so a phone can turn
 *  one down without losing its own service's. Alabanza keeps the id every installed build already has. A build that
 *  never made the other two still shows the push: FCM puts it on the manifest's default channel, `avisos`. */
export const ANDROID_CHANNELS = {
  worship: "avisos",
  kids: "avisos_kids",
  jovenes: "avisos_jovenes",
} as const satisfies Record<ReturnType<typeof categoryMinistry>, string>;

/** The FCM leg's bound (D5.4). */
export const FCM_TIMEOUT_MS = 10_000;
/** FCM's multicast limit. */
export const FCM_CHUNK = 500;
/** An absent grant prunes a device only once its last registration is older than this (D5.3). */
export const ABSENT_GRANT_GRACE_MS = 10 * 60 * 1000;

/** The aviso record's bound inside `sendPush` (N-N1 D1): the caller's push block never waits longer for it. */
export const NOTICE_RECORD_TIMEOUT_MS = 1_500;

/** A credential that at least parses (D5.7): otherwise `not configured`, never the generic failure. */
function pushConfigured(): boolean {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT ?? "";
  if (raw.trim() === "") return false;
  try {
    const svc = JSON.parse(raw) as unknown;
    return !!svc && typeof svc === "object" && !Array.isArray(svc);
  } catch {
    return false;
  }
}

/** D6: push leaves only from Production. Local runs (no `VERCEL_ENV`) behave as before. */
function nonProductionDeployment(): boolean {
  const env = process.env.VERCEL_ENV;
  return env !== undefined && env !== "" && env !== "production";
}

export type PushProblem = "blocked" | "not_production" | "not_configured" | "no_device";

export interface DeliveryResult {
  sent: number;
  failed: number;
  pruned: number;
  codes: Record<string, number>;
  timedOut: boolean;
  problem: PushProblem | null;
}

function empty(problem: PushProblem | null = null): DeliveryResult {
  return { sent: 0, failed: 0, pruned: 0, codes: {}, timedOut: false, problem };
}

type Target = { token: string; device: PushDevice };

interface DeliverInput {
  memberIds: string[];
  label: string;
  category: NotifCategory | null; // null = no preference filter (the test push)
  payload: PushPayload;
  now?: Date;
}

/** Decide which native devices are sent, which are pruned (D5.3). Pure. */
export function judgeNativeDevices(input: {
  devices: PushDevice[];
  grants: Map<string, AppGrant>;
  origin: string | null;
  now: Date;
}): { send: PushDevice[]; skip: PushDevice[]; prune: PushDevice[] } {
  const send: PushDevice[] = [];
  const skip: PushDevice[] = [];
  const prune: PushDevice[] = [];
  for (const d of input.devices) {
    if (input.origin === null) {
      skip.push(d);
      continue;
    }
    const g = input.grants.get(d.grantId);
    if (!g) {
      skip.push(d);
      const updated = Date.parse(d.updatedAt ?? "");
      if (d.origin === input.origin && Number.isFinite(updated) && input.now.getTime() - updated > ABSENT_GRANT_GRACE_MS) {
        prune.push(d);
      }
      continue;
    }
    if (g.origin !== input.origin) {
      skip.push(d); // another deployment's session: never sent, never pruned
      continue;
    }
    if (appGrantLive(g, input.origin, input.now, APP_GRANT_LIFETIME_MS) && g.sub === d.member) {
      send.push(d);
    } else {
      skip.push(d);
      prune.push(d);
    }
  }
  return { send, skip, prune };
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ok: false }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false }), ms);
  });
  // The abandoned call must never become an unhandled rejection on a shared instance.
  const guarded = work.then(
    (value) => ({ ok: true as const, value }),
    (err) => {
      console.error("[push] fcm call failed:", err instanceof Error ? err.message : "error");
      return { ok: false as const };
    },
  );
  try {
    return await Promise.race([guarded, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function logLine(label: string, r: DeliveryResult) {
  const codes = Object.entries(r.codes)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  console.info(
    `[push] ${label} sent=${r.sent} failed=${r.failed} pruned=${r.pruned} codes={${codes}}${r.timedOut ? " timedOut=true (fcm timed out; a late delivery is possible)" : ""}`,
  );
}

async function deliver(input: DeliverInput): Promise<DeliveryResult> {
  const ids = [...new Set(input.memberIds)];
  if (ids.length === 0) return empty(input.category === null ? "no_device" : null);
  // A3 §3 outbound-delivery firewall. Gated on the MEMBER count, before the
  // device read, so evidence is emitted even when the fixtures happen to carry no
  // device tokens — "no tokens in the dataset" is exactly the fixture-absence
  // non-proof the plan rejects. The count is non-PII; no id is ever emitted.
  if (blockDelivery({ channel: "fcm", recipientCount: ids.length })) return empty("blocked");
  // D6: after the firewall gate (a verification run still emits its line), before any read.
  if (nonProductionDeployment()) return empty("not_production");

  const members = await serverClient.fetch<MemberRow[]>(
    `*[_type == "teamMembers" && _id in $ids]{ _id, ${memberFields(["notifPrefs", "disabled"])} }`,
    { ids },
  );
  const audience = (members ?? []).filter(
    (m) => m.disabled !== true && (input.category === null || optedIn(m.notifPrefs, input.category)),
  );
  if (audience.length === 0) return empty(input.category === null ? "no_device" : null);
  const audienceIds = audience.map((m) => m._id);

  // Native devices (D5.1–D5.3).
  const now = input.now ?? new Date();
  let nativeSend: PushDevice[] = [];
  let livenessPrune: PushDevice[] = [];
  const devices = await readPushDevices(audienceIds);
  if (!devices.ok) {
    console.warn("[push] device read failed; native devices skipped");
  } else if (devices.devices.length > 0) {
    const origin = canonicalOrigin();
    const grants = await readAppGrantsForPush(devices.devices.map((d) => d.grantId));
    if (!grants.ok) {
      console.warn("[push] grant read failed; native devices skipped");
    } else {
      const judged = judgeNativeDevices({
        devices: devices.devices,
        grants: grants.grants,
        origin,
        now,
      });
      nativeSend = judged.send;
      livenessPrune = judged.prune;
    }
  }

  // One list, deduplicated (D5.4).
  const targets: Target[] = [];
  const seen = new Set<string>();
  for (const d of nativeSend) {
    if (seen.has(d.token)) continue;
    seen.add(d.token);
    targets.push({ token: d.token, device: d });
  }

  const result = empty();
  // The liveness prunes (A9: behind the same `prune` gate) do not depend on FCM.
  if (livenessPrune.length && !blockDelivery({ channel: "prune", recipientCount: livenessPrune.length })) {
    result.pruned += await prunePushDevices(livenessPrune);
  }
  if (targets.length === 0) {
    if (input.category === null) result.problem = "no_device";
    return result;
  }
  if (!pushConfigured()) {
    console.warn(`[push] not configured; ${targets.length} tokens not sent`);
    result.problem = "not_configured";
    return result;
  }

  recordDeliveryAttempt({ channel: "fcm", recipientCount: targets.length });
  const chunks: Target[][] = [];
  for (let i = 0; i < targets.length; i += FCM_CHUNK) chunks.push(targets.slice(i, i + FCM_CHUNK));
  const ministry = input.category === null ? "worship" : categoryMinistry(input.category);
  const outcome = await withTimeout(
    (async () => {
      const messaging = getMessaging();
      return Promise.all(
        chunks.map((chunk) =>
          messaging.sendEachForMulticast({
            tokens: chunk.map((t) => t.token),
            notification: { title: input.payload.title, body: input.payload.body },
            // `ministry` (N-N2): which ministry's screens a tap opens. A build that does not read it opens Alabanza.
            // `kind`: which part of that screen changed, so the tap lands on it. A build that does not
            // read it opens the screen at the top, as before.
            // `title`: one kind carries several parts («Mensaje del pastor», «Cambió tu servicio»), and the
            // notification block does not reach an app that was closed when it was tapped.
            data: {
              path: input.payload.path,
              ministry,
              ...(input.category !== null && { kind: input.category }),
              title: input.payload.title,
            },
            apns: { payload: { aps: { sound: "default" } } },
            // Android: high priority so a phone in Doze shows it now, on its ministry's channel
            // (`PushPlatform.kt`), which carries the sound. The iPhone ignores this block.
            android: { priority: "high", notification: { channelId: ANDROID_CHANNELS[ministry] } },
          }),
        ),
      );
    })(),
    FCM_TIMEOUT_MS,
  );
  if (!outcome.ok) {
    result.timedOut = true;
    logLine(input.label, result);
    return result;
  }

  const deadNative: PushDevice[] = [];
  outcome.value.forEach((res, c) => {
    res.responses.forEach((r, i) => {
      const t = chunks[c][i];
      if (r.success) {
        result.sent++;
        return;
      }
      result.failed++;
      const code = (r.error as { code?: string } | undefined)?.code ?? "unknown";
      result.codes[code] = (result.codes[code] ?? 0) + 1;
      if (!t) return;
      if (code === NATIVE_PRUNE_CODE) deadNative.push(t.device);
    });
  });

  // Dead-token pruning is its own gated channel (A3 §3 names it explicitly).
  // Unreachable while the firewall is closed — the `fcm` gate above already
  // returned — but gated on its own axis so a future caller that reaches the
  // prune without passing that gate still cannot write.
  if (deadNative.length && !blockDelivery({ channel: "prune", recipientCount: deadNative.length })) {
    result.pruned += await prunePushDevices(deadNative);
  }
  logLine(input.label, result);
  return result;
}

/**
 * N-N1 D1: keep the aviso, bounded. A record still running at the bound is abandoned (it may still land;
 * the phone's next read shows it) and logged once; it never rejects.
 */
async function recordWithin(memberIds: string[], category: NotifCategory, payload: PushPayload): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), NOTICE_RECORD_TIMEOUT_MS);
  });
  const work = recordNotice({
    recipients: memberIds,
    // N-N2: a Jóvenes category is kept as Jóvenes' aviso; every other is Worship's.
    ministry: categoryMinistry(category),
    kind: category,
    title: payload.title,
    body: payload.detail ?? payload.body,
    path: payload.path,
  }).then(
    () => "done" as const,
    () => "done" as const, // recordNotice never throws; belt and braces on a shared instance
  );
  try {
    if ((await Promise.race([work, timeout])) === "timeout") console.warn("[notice] record failed reason=timeout");
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function deliverSafely(memberIds: string[], category: NotifCategory, payload: PushPayload): Promise<{ sent: number; pruned: number }> {
  try {
    const r = await deliver({ memberIds, label: category, category, payload });
    return { sent: r.sent, pruned: r.pruned };
  } catch (err) {
    console.error("[push] sendPush failed:", err instanceof Error ? err.message : "error");
    return { sent: 0, pruned: 0 };
  }
}

/**
 * Send a push to the given members for a category. Filters by preference and
 * activity, sends via FCM, and self-heals; keeps the aviso in parallel (N-N1 D1).
 * `{ silent: true }` keeps the aviso and sends nothing (N-N1 D2). Never throws.
 */
export async function sendPush(
  memberIds: string[],
  category: NotifCategory,
  payload: PushPayload,
  options: { silent?: true } = {},
): Promise<{ sent: number; pruned: number }> {
  const delivery = options.silent ? Promise.resolve({ sent: 0, pruned: 0 }) : deliverSafely(memberIds, category, payload);
  const record = recordWithin(memberIds, category, payload);
  const [delivered] = await Promise.allSettled([delivery, record]);
  return delivered.status === "fulfilled" ? delivered.value : { sent: 0, pruned: 0 };
}

export type TestPushAnswer =
  | { ok: true; sent: number; failures: Record<string, number> }
  | { ok: false; problem: PushProblem };

/** The test push's words (D4/D8). */
export const TEST_PUSH: PushPayload = {
  title: "Prueba",
  body: "Así te llegarán los avisos de tus servicios.",
  path: "/me",
};

/**
 * D4/D5.7 — «Probar notificación»: the CALLER's own live native devices only, no
 * preference filter (the person asked for it). The same path as `sendPush`.
 */
export async function sendTestPush(memberId: string): Promise<TestPushAnswer> {
  try {
    const r = await deliver({ memberIds: [memberId], label: "test", category: null, payload: TEST_PUSH });
    if (r.problem) return { ok: false, problem: r.problem };
    const failures = { ...r.codes };
    if (r.timedOut) failures.timeout = (failures.timeout ?? 0) + 1;
    return { ok: true, sent: r.sent, failures };
  } catch (err) {
    console.error("[push] sendTestPush failed:", err instanceof Error ? err.message : "error");
    return { ok: true, sent: 0, failures: { error: 1 } };
  }
}
