// The Kids planner's view the native app computes ON THE PHONE (K spec D6, D7, A8): the web's own `buildPlannerView`
// (`kidsPlannerView.ts`) and its labels (`kidsPlannerLabels.ts`), run over fixed cases into
// `native/contract/kids-planner-cases.json`, which the Swift twin asserts (`KidsTests.swift`). Every seat pick on the
// phone re-derives this view offline, as the web's `useMemo` does; the server never trusts it (`saveKidsSunday`
// re-checks every rule that matters), so a twin that drifts shows a wrong label, never a bad write.
//
// Members are TOKENS here, as on the wire. Each pair carries `order`, its rank in `localeCompare` order of ids — what
// the planner read sends (D2) — so the twin breaks ties by `order` and never re-implements ICU collation; the ids
// below mix case and digits on purpose.
// Regenerate after a deliberate change with `UPDATE_KIDS_CONTRACT=1 npx vitest run <this file>`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildPlannerView, type PlannerViewInput } from "../kidsPlannerView";
import {
  absenceLabel,
  blockLabel,
  canPlace,
  loadLabel,
  monthSeatsLabel,
  overlapLabel,
} from "@/app/components/kids/kidsPlannerLabels";
import type { KidsSeat } from "../kidsTypes";

const FIXTURE = path.resolve(__dirname, "../../../native/contract/kids-planner-cases.json");

type CasePair = PlannerViewInput["pairs"][number];
const pair = (id: string, name: string, room: CasePair["room"], a: string, b: string, active = true): CasePair => ({
  id,
  name,
  room,
  memberIds: [a, b],
  active,
});
const withOrder = (pairs: CasePair[]) => {
  const ranked = pairs.map((p) => p.id).sort((x, y) => x.localeCompare(y));
  return pairs.map((p) => ({ ...p, order: ranked.indexOf(p.id) }));
};

const DEC = ["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"];
const NAMES: Record<string, string> = {
  "t-anel": "Anel", "t-luis": "Luis", "t-vane": "Vane", "t-lin": "Leonela", "t-pau": "Pau", "t-max": "Max",
  "t-sol": "Sol", "t-teo": "Teo", "t-ivy": "Ivy", "t-gus": "Gus", "t-ema": "Ema", "t-rob": "Rob",
  // A8: a member who left Kids crosses as a `null` slot; the phone keys it `null:<pairId>` and names it «—».
  "null:zz9": "—",
};

const PAIRS_A = [
  pair("Ab1", "Anel y Luis", "chiquitos", "t-anel", "t-luis"),
  pair("aB2", "Vane y Leonela", "chiquitos", "t-vane", "t-lin"),
  pair("b3", "Pau y Max", "medianos", "t-pau", "t-max"),
  pair("B4", "Sol y Teo", "medianos", "t-sol", "t-teo"),
  pair("c5", "Ivy y Gus", "grandes", "t-ivy", "t-gus"),
  pair("C6", "Ema y Rob", "grandes", "t-ema", "t-rob", false),
  pair("zz9", "Otra pareja", "grandes", "t-ema", "null:zz9"),
];

type OrderedInput = Omit<PlannerViewInput, "pairs"> & { pairs: (CasePair & { order: number })[] };
const CASES: { name: string; input: OrderedInput }[] = [
  {
    name: "a full month: history, an away member, an away-all-month pair, a seated pair, worship overlap, a retired stored pair",
    input: {
      sundays: DEC,
      pairs: withOrder(PAIRS_A),
      assignments: [
        { date: "2026-12-06", seats: { ensenanza: "b3", chiquitos: "Ab1", medianos: "b3", grandes: "C6" } },
        { date: "2026-12-13", seats: { chiquitos: "aB2" } },
        { date: "2026-12-20", seats: {} },
        { date: "2026-12-27", seats: { grandes: "zz9" } },
      ],
      unavailable: {
        "t-luis": ["2026-12-13"],
        "t-sol": DEC,
        "t-ivy": ["2026-12-20", "2026-12-27"],
      },
      memberNames: NAMES,
      history: [
        { date: "2026-10-04", seats: { chiquitos: "aB2", medianos: "B4" } },
        { date: "2026-11-01", seats: { ensenanza: "c5", chiquitos: "Ab1" } },
        { date: "2026-11-22", seats: { medianos: "b3", grandes: "c5" } },
      ],
      worshipAssignments: { "2026-12-20": ["t-pau", "null:zz9"], "2026-12-06": ["t-anel"] },
    },
  },
  {
    name: "no history: every wait is «nunca», ties broken by id order (mixed case)",
    input: {
      sundays: ["2027-01-03", "2027-01-10"],
      pairs: withOrder([
        pair("b2", "B dos", "chiquitos", "t-anel", "t-luis"),
        pair("B1", "B uno", "chiquitos", "t-vane", "t-lin"),
        pair("a3", "A tres", "chiquitos", "t-pau", "t-max"),
        pair("A0", "A cero", "medianos", "t-sol", "t-teo"),
      ]),
      assignments: [{ date: "2027-01-03", seats: {} }, { date: "2027-01-10", seats: {} }],
      unavailable: {},
      memberNames: NAMES,
      history: [],
    },
  },
  {
    name: "a room with no free pair: unfillable",
    input: {
      sundays: ["2027-02-07"],
      pairs: withOrder([
        pair("g1", "Solo grandes", "grandes", "t-ivy", "t-gus"),
        pair("m1", "Medianos", "medianos", "t-pau", "t-max"),
      ]),
      assignments: [{ date: "2027-02-07", seats: { ensenanza: "g1" } }],
      unavailable: { "t-pau": ["2027-02-07"] },
      memberNames: NAMES,
      history: [{ date: "2027-01-31", seats: { grandes: "g1" } }],
    },
  },
  {
    name: "no Sundays: an empty bench",
    input: { sundays: [], pairs: withOrder(PAIRS_A.slice(0, 2)), assignments: [], unavailable: {}, memberNames: NAMES, history: [] },
  },
];

const SEATS: KidsSeat[] = ["ensenanza", "chiquitos", "medianos", "grandes"];

describe("the Kids planner view on the phone (native/contract/kids-planner-cases.json)", () => {
  it("matches the committed cases", () => {
    const views = CASES.map(({ name, input }) => {
      const view = buildPlannerView(input);
      // canPlace for every pair into every seat of the first Sunday, plus the move-within-a-Sunday exception.
      const first = input.sundays[0];
      const placements = first
        ? SEATS.flatMap((seat) => {
            const seatView = view.seats.find((s) => s.date === first && s.seat === seat)!;
            return input.pairs.map((p) => {
              const held = SEATS.find((other) => input.assignments.find((a) => a.date === first)?.seats[other] === p.id);
              const from = held ? { date: first, seat: held } : null;
              return { seat, pairId: p.id, from, verdict: canPlace(seatView, p.id, from) };
            });
          })
        : [];
      return { name, input, view, placements };
    });

    const labels = {
      blocks: [
        { block: { kind: "unavailable", memberNames: [] }, label: "" },
        { block: { kind: "unavailable", memberNames: ["Anel"] }, label: "" },
        { block: { kind: "unavailable", memberNames: ["Anel", "Luis"] }, label: "" },
        { block: { kind: "seated", seat: "grandes" }, label: "" },
        { block: { kind: "wrong-room", room: "medianos" }, label: "" },
        { block: { kind: "retired" }, label: "" },
        { block: { kind: "away-all-month" }, label: "" },
      ].map((c) => ({ ...c, label: blockLabel(c.block as Parameters<typeof blockLabel>[0]) })),
      overlap: [[], ["Anel"], ["Anel", "Luis"]].map((names) => ({ names, label: overlapLabel(names) })),
      load: [0, 1, 2, 5].map((count) => ({ count, label: loadLabel(count) })),
      absence: [0, 1, 3].map((count) => ({ count, label: absenceLabel(count) })),
      monthSeats: [
        [],
        [{ date: "2026-12-06", seat: "ensenanza" as KidsSeat }],
        [{ date: "2026-12-06", seat: "chiquitos" as KidsSeat }, { date: "2026-12-20", seat: "ensenanza" as KidsSeat }],
      ].map((seats) => ({ seats, label: monthSeatsLabel(seats) })),
    };

    const built = `${JSON.stringify(
      {
        _about:
          "K spec D6/D7/A8. The web's buildPlannerView + kidsPlannerLabels over fixed cases; members are tokens and pairs carry `order` (their localeCompare rank). The Swift twin in API/Kids.swift asserts every case. Built by app/utils/__tests__/kidsPlannerCases.test.ts; regenerate with UPDATE_KIDS_CONTRACT=1.",
        cases: views,
        labels,
      },
      null,
      2,
    )}\n`;
    if (process.env.UPDATE_KIDS_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });

  it("orders ties by id the way the server's `order` says", () => {
    const view = buildPlannerView(CASES[1].input);
    const chiquitos = view.seats.find((s) => s.date === "2027-01-03" && s.seat === "chiquitos")!;
    const byOrder = CASES[1].input.pairs.filter((p) => p.room === "chiquitos").sort((a, b) => a.order - b.order).map((p) => p.id);
    expect(chiquitos.options.map((o) => o.pairId)).toEqual(byOrder);
  });
});
