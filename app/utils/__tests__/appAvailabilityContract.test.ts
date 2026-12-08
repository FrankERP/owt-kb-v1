// A-M5 (spec 2026-12-08-native-availability-design.md, Tests): the contract fixture
// `native/contract/availability-bodies.json` the XCTest decodes.
//
// Every answer here is a real door answer over the fictitious world (`__fixtures__/availabilityWorld.ts`),
// and every body is what the phone must send: the read's option, echoed (the XCTest builds the same bodies
// from `readAnswer` and compares). The sealed waivers carry a fresh nonce on every read, so the fixture
// writes them as «<sealed>» — opaque to the phone either way.
//
// Regenerate after a deliberate change with
// `UPDATE_AVAILABILITY_CONTRACT=1 npx vitest run app/utils/__tests__/appAvailabilityContract.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({ fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a) }));

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { APPLY_BODY, KEEP_BODY, applyAvailability, getAvailability, keepAvailability, sweepAvailability } from "../appAvailabilityDoor";
import { BLOCKED_PANEL, PANEL, worldDeps } from "./__fixtures__/availabilityWorld";

const SESSION = { sanityId: "m-admin", access: { role: "admin" } } as unknown as AppSession;
const SEALED = "<sealed>";

beforeEach(() => {
  fetchMemberAccessFresh.mockReset().mockResolvedValue({ active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const post = (b: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const answer = async (res: Promise<Response>) => {
  const r = await res;
  return { status: r.status, body: await r.json() };
};
/** The waivers' nonce changes on every read: the fixture names them, the phone treats them as opaque. */
const unseal = <T,>(v: T): T => JSON.parse(JSON.stringify(v), (k, x) => (k === "waive" && typeof x === "string" ? SEALED : x));

async function buildContract() {
  const read = await (await getAvailability(SESSION, worldDeps())).json();
  const [anel, leo] = read.open;
  const kept = read.kept[0];
  const applyBody = { key: anel.key, rev: anel.roleRev, replacements: anel.options[0].replacements };
  const applyFallbackBody = { key: leo.key, rev: leo.roleRev, replacements: leo.fallbacks[0].replacements, waive: leo.fallbacks[0].waive };
  const keepBody = { key: anel.key, serviceKind: anel.serviceKind, published: anel.published, kept: true, rev: anel.recordRev };
  const keepNoRecordBody = { key: leo.key, serviceKind: leo.serviceKind, published: leo.published, kept: true };
  const undoBody = { key: kept.key, serviceKind: kept.serviceKind, published: kept.published, kept: false, rev: kept.recordRev };

  const applyWith = (outcome: unknown) => answer(applyAvailability(SESSION, post(applyBody), worldDeps({ apply: vi.fn(async () => outcome) as never })));
  const keepWith = (outcome: unknown) => answer(keepAvailability(SESSION, post(keepBody), worldDeps({ keep: vi.fn(async () => outcome) as never })));
  const sweepWith = (over: Parameters<typeof worldDeps>[0]) => answer(sweepAvailability(SESSION, Date.now(), worldDeps(over)));

  return unseal({
    _comment:
      "A-M5 spec D3–D8. The «Disponibilidad» doors under /api/app/v1/admin/availability. `readAnswer` is a real GET body over app/utils/__tests__/__fixtures__/availabilityWorld.ts (worship admin); the bodies are what the phone sends, echoed from it; `answers` are the doors' own answers (status + JSON). Sealed waivers are written «<sealed>». Regenerate with UPDATE_AVAILABILITY_CONTRACT=1.",
    readAnswer: read,
    blockedAnswer: await (await getAvailability(SESSION, worldDeps({ panel: vi.fn(async () => BLOCKED_PANEL) }))).json(),
    bodies: { apply: applyBody, applyFallback: applyFallbackBody, keep: keepBody, keepNoRecord: keepNoRecordBody, undo: undoBody },
    answers: {
      unavailable: await answer(getAvailability(SESSION, worldDeps({ panel: vi.fn(async () => ({ ok: false as const, reason: "sources" as const })) }))),
      applied: await applyWith({ ok: true, status: 200, body: { ok: true, recorded: true } }),
      changed: await applyWith({ ok: false, status: 409, body: { error: "stale_revision" } }),
      unjudgeable: await applyWith({ ok: false, status: 409, body: { error: "unjudgeable", reason: "engine" } }),
      clash: await applyWith({ ok: false, status: 422, body: { error: "seat_clash", details: { seatClashes: [{ sentence: "Caro ya está en Bass ese día." }] } } }),
      refused: await applyWith({ ok: false, status: 400, body: { error: "invalid_request" } }),
      unknown: await applyWith({ ok: false, status: 500, body: { error: "server" } }),
      kept: await keepWith({ ok: true, status: 200, body: { ok: true } }),
      sweepDry: await sweepWith({}),
      sweepDone: await sweepWith({ acts: vi.fn(() => true) }),
      sweepBlocked: await sweepWith({
        sweep: vi.fn(async () => ({ ok: false, mode: "act" as const, reason: "incoherent" as const, proposed: [], none: [], kept: [], gone: [], skipped: [], emailed: 0 })),
      }),
    },
  });
}

describe("the contract fixture native/contract/availability-bodies.json", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/availability-bodies.json");

  it("equals the real outputs (regenerate with UPDATE_AVAILABILITY_CONTRACT=1)", async () => {
    const built = await buildContract();
    if (process.env.UPDATE_AVAILABILITY_CONTRACT === "1") writeFileSync(file, `${JSON.stringify(built, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(built);
  });

  it("every body is one the doors take, and the world covers each card kind", async () => {
    const built = await buildContract();
    for (const b of [built.bodies.apply, built.bodies.applyFallback]) expect(APPLY_BODY.safeParse(b).success).toBe(true);
    for (const b of [built.bodies.keep, built.bodies.keepNoRecord, built.bodies.undo]) expect(KEEP_BODY.safeParse(b).success).toBe(true);
    const open = built.readAnswer.open;
    expect(open.some((c: { options: unknown[] }) => c.options.length > 1)).toBe(true);
    expect(open.some((c: { options: Array<{ seats: Array<{ movedFrom?: string }> }> }) => c.options.some((o) => o.seats.some((s) => s.movedFrom)))).toBe(true);
    expect(open.some((c: { fallbacks?: unknown[]; none?: unknown }) => c.fallbacks && c.none)).toBe(true);
    expect(built.readAnswer.kept).toHaveLength(1);
    expect(built.readAnswer.applied[0].seats.some((s: { toName: string | null }) => s.toName === null)).toBe(true);
    expect(PANEL.open.length).toBe(open.length);
  });
});
