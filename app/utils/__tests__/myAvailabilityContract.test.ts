// M-D1 (spec 2026-12-08-native-my-availability-design.md D9): the contract fixture
// `native/contract/my-availability-bodies.json` the XCTests decode.
//
// `readAnswer` is a real GET answer over the fictitious world (`__fixtures__/myAvailabilityWorld.ts`);
// `bodies.changes` is what the phone must send for a FIXED edit list over that read (the XCTest builds the
// same body from its store and compares): a mark with no reason touched (`note` absent), a mark with a
// reason, a cleared reason (`note: ""`) and a removal. `answers` are the door's own answers, and `guard` the
// guard's known refusals (A2).
//
// Regenerate after a deliberate change with
// `UPDATE_MY_AVAILABILITY_CONTRACT=1 npx vitest run app/utils/__tests__/myAvailabilityContract.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/app/utils/memberAccess", () => ({ fetchMemberAccessFresh: vi.fn() }));

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, appPreflightResponse, appUnauthorizedResponse } from "@/app/appAuth/responses";
import { SAVE_BODY, getMyAvailability, saveMyAvailability } from "../myAvailabilityDoor";
import { WORSHIP, otherWriter, world } from "./__fixtures__/myAvailabilityWorld";

const SESSION = { sanityId: "m1", access: WORSHIP } as unknown as AppSession;
const STORED = {
  dates: ["2026-12-13", "2026-12-20", "2026-12-27"],
  notes: [
    { date: "2026-12-13", note: "Viaje" },
    { date: "2026-12-20", note: "Cita" },
  ],
};
/** The fixed edit list: 10 marked (reason untouched), 20's reason cleared, 24 marked «Boda», 27 removed. */
const CHANGES = [
  { date: "2026-12-10", marked: true },
  { date: "2026-12-20", marked: true, note: "" },
  { date: "2026-12-24", marked: true, note: "Boda" },
  { date: "2026-12-27", marked: false },
];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const post = (b: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const answer = async (res: Response) => ({ status: res.status, body: await res.json() });
const save = async (w: ReturnType<typeof world>, body: unknown) => answer((await saveMyAvailability(SESSION, post(body), w.deps)).response);

async function buildContract() {
  const readAnswer = await (await getMyAvailability(SESSION, world(STORED).deps)).json();
  const body = { changes: CHANGES };

  const merged = world({ dates: [...STORED.dates, "2026-12-31"], notes: STORED.notes });
  const repeat = world(STORED);
  await save(repeat, body);
  const busy = world(STORED);
  busy.beforeCommit.push(otherWriter(busy, ["2026-12-14"]), otherWriter(busy, ["2026-12-15"]));
  const gone = world(STORED);
  gone.doc = null;

  return {
    _comment:
      "M-D1 spec D3, D4, D9. The «Mi disponibilidad» doors under /api/app/v1/me/availability. `readAnswer` is a real GET body over app/utils/__tests__/__fixtures__/myAvailabilityWorld.ts (today 2026-12-08); `bodies.changes` is what the phone sends for the fixed edit list (10 marked with its reason untouched → note absent; 20's reason cleared → note \"\"; 24 marked «Boda»; 27 removed); `answers` are the door's answers (status + JSON); `guard` the guard's known refusals. Regenerate with UPDATE_MY_AVAILABILITY_CONTRACT=1.",
    readAnswer,
    bodies: { changes: body },
    answers: {
      saved: await save(world(STORED), body),
      savedMerged: await save(merged, body),
      nothingToDo: await save(repeat, body),
      droppedPast: await save(world(STORED), { changes: [{ date: "2026-12-01", marked: false }, ...CHANGES] }),
      droppedOutside: await save(world(STORED), { changes: [...CHANGES, { date: "2028-01-15", marked: true }] }),
      busy: await save(busy, body),
      invalid: await save(world(STORED), { changes: [] }),
      unavailable: await save(gone, body),
      unknown: await save(world(STORED, { commit: vi.fn(async () => { throw new Error("socket"); }) }), body),
    },
    guard: {
      accountDisabled: await answer(appUnauthorizedResponse("account_disabled")),
      invalidToken: await answer(appUnauthorizedResponse("invalid_token")),
      forbidden: await answer(appForbiddenResponse()),
      notFound: await answer(appPreflightResponse(404)),
    },
  };
}

describe("the contract fixture native/contract/my-availability-bodies.json", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/my-availability-bodies.json");

  it("equals the real outputs (regenerate with UPDATE_MY_AVAILABILITY_CONTRACT=1)", async () => {
    const built = await buildContract();
    if (process.env.UPDATE_MY_AVAILABILITY_CONTRACT === "1") writeFileSync(file, `${JSON.stringify(built, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(built);
  });

  it("the body is one the door takes, and each answer is the kind it names", async () => {
    const built = await buildContract();
    expect(SAVE_BODY.safeParse(built.bodies.changes).success).toBe(true);
    const a = built.answers;
    expect([a.saved.status, a.savedMerged.status, a.nothingToDo.status, a.busy.status, a.invalid.status, a.unavailable.status, a.unknown.status]).toEqual([
      200, 200, 200, 409, 400, 503, 500,
    ]);
    expect(a.savedMerged.body.days.some((d: { date: string }) => d.date === "2026-12-31")).toBe(true);
    expect(a.droppedPast.body.droppedPast).toEqual(["2026-12-01"]);
    expect(a.droppedOutside.body.droppedOutside).toEqual(["2028-01-15"]);
  });
});
