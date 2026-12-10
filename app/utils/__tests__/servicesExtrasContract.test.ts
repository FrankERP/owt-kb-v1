// N-SV1 (spec 2026-12-10-native-services-extras-design.md): the contract fixtures the XCTests decode,
// built from the doors' own pure builders — `native/contract/band-copy-bodies.json` (D2, D3, D4) and
// `native/contract/service-integrity-bodies.json` (D9). Regenerate after a deliberate change with
// `UPDATE_SERVICES_EXTRAS_CONTRACT=1 npx vitest run app/utils/__tests__/servicesExtrasContract.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() }, rawIntegrityClient: { fetch: vi.fn() } }));
vi.mock("@/app/utils/copyInstrumentsCommit", () => ({ copyInstruments: vi.fn() }));

import { buildBandCopyListing, translateBandCopyOutcome } from "../appBandCopyDoor";
import { presentAppIntegrity } from "../appServiceIntegrityDoor";
import type { IntegrityQueue } from "@/app/components/admin/serviceIntegrityQueue";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BAND_FIXTURE = path.join(ROOT, "native/contract/band-copy-bodies.json");
const INTEGRITY_FIXTURE = path.join(ROOT, "native/contract/service-integrity-bodies.json");

const TODAY = "2026-12-13";
const ROWS = [
  { _id: "sun-1213", _rev: "r1", _type: "sunday_role", day: "2026-12-13", published: true, instruments: [
    { instrument: "Bajo", ref: "m-luis" }, { instrument: "Batería", ref: null }, { instrument: "Guitarra", ref: "m-gone" } ] },
  { _id: "sun-1206", _rev: "r2", _type: "sunday_role", day: "2026-12-06", published: true, instruments: [
    { instrument: "Bajo", ref: "m-anel" } ] },
  { _id: "sat-1219", _rev: "r3", _type: "saturday_role", day: "2026-12-19", published: false, instruments: [] },
  { _id: "special-1224", _rev: "r4", _type: "special_role", day: "2026-12-24", time: "19:00", service_name: "Nochebuena", published: true, instruments: [
    { instrument: "Bajo", ref: "m-luis" }, { instrument: "Batería", ref: null }, { instrument: "Guitarra", ref: "m-gone" } ] },
];
const MEMBERS = new Map([["m-luis", "Luis"], ["m-anel", "Anel"]]);

function bandContract() {
  const listing = buildBandCopyListing("sun-1213", ROWS, MEMBERS, TODAY);
  if (!listing.ok) throw new Error("fixture");
  const refusal = (error: string, status: number, details?: Record<string, unknown>) =>
    translateBandCopyOutcome({ ok: false, status, body: { error, message: "", conflict: status === 409, details } }).body;
  return {
    _comment:
      "N-SV1 spec D2–D4. GET /api/app/v1/admin/band-copy/[roleId] and POST /api/app/v1/admin/band-copy. Built by app/utils/__tests__/servicesExtrasContract.test.ts from the door's own builders. Regenerate with UPDATE_SERVICES_EXTRAS_CONTRACT=1.",
    listAnswer: { here: listing.here, others: listing.others },
    copyBody: { source: { id: "sun-1206", rev: "r2" }, target: { id: "sun-1213", rev: "r1" } },
    answers: {
      copied: translateBandCopyOutcome({ ok: true, status: 200, body: { ok: true, copied: 3 } }).body,
      changed: refusal("stale_revision", 409),
      stuck: refusal("bootstrap_outcome_unknown", 409),
      clash: refusal("invalid_request", 400, { issues: ["seat_clash"], seatClashes: [{ memberId: "m-anel", name: "Anel", seats: ["Bajo", "BGV"], sentence: "Anel quedaría en Bajo y en BGV." }] }),
      dangling: refusal("integrity_conflict", 409, { danglingRefs: ["m-gone"] }),
      blocked: refusal("ambiguous_target", 409),
      invalid: refusal("invalid_request", 400, { issues: ["_type"] }),
      notFound: refusal("not_found", 404),
      failed: { error: "failed" },
      ambiguous: { error: "ambiguous" },
    },
  };
}

const QUEUE: IntegrityQueue = {
  entries: [
    {
      key: "roles|role_target_duplicate|sun-a,sun-b",
      domain: "roles",
      kind: "role_target_duplicate",
      ids: ["sun-a", "sun-b"],
      reasons: ["duplicate"],
      relatedIds: [],
      targetKey: "sunday_role:2026-12-20",
      blocking: true,
      action: "select_canonical_via_operator",
      cardId: null,
    },
  ],
  byCard: {
    "sun-1213": [
      {
        key: "roles|dangling_assignment|m-gone",
        domain: "roles",
        kind: "dangling_assignment",
        ids: ["m-gone"],
        reasons: ["dangling_assignment"],
        relatedIds: ["sun-1213"],
        targetKey: "sunday_role:2026-12-13",
        blocking: true,
        action: "repair_record_via_operator",
        cardId: "sun-1213",
      },
    ],
  },
  cardIssues: {},
  incomplete: false,
  unproven: [],
  count: 1,
  associatedCount: 1,
};
const ROLES = [{ _id: "sun-1213", _rev: "r1", _type: "sunday_role", date: "2026-12-13" }] as never[];

function integrityContract() {
  return {
    _comment:
      "N-SV1 spec D9–D11. GET /api/app/v1/admin/service-integrity. Built by app/utils/__tests__/servicesExtrasContract.test.ts from presentAppIntegrity. Regenerate with UPDATE_SERVICES_EXTRAS_CONTRACT=1.",
    issues: presentAppIntegrity(QUEUE, ROLES),
    clean: presentAppIntegrity({ ...QUEUE, entries: [], byCard: {}, count: 0, associatedCount: 0 }, ROLES),
    incomplete: presentAppIntegrity({ ...QUEUE, byCard: {}, associatedCount: 0, incomplete: true }, ROLES),
  };
}

describe("contract fixtures", () => {
  it("carry no member id", () => {
    const text = JSON.stringify([bandContract(), integrityContract()]);
    for (const id of ["m-luis", "m-anel", "m-gone"]) expect(text).not.toContain(id);
  });

  it("match the committed goldens", () => {
    const band = JSON.stringify(bandContract(), null, 2) + "\n";
    const integrity = JSON.stringify(integrityContract(), null, 2) + "\n";
    if (process.env.UPDATE_SERVICES_EXTRAS_CONTRACT === "1") {
      writeFileSync(BAND_FIXTURE, band);
      writeFileSync(INTEGRITY_FIXTURE, integrity);
    }
    expect(readFileSync(BAND_FIXTURE, "utf8")).toBe(band);
    expect(readFileSync(INTEGRITY_FIXTURE, "utf8")).toBe(integrity);
  });
});
