// The checks the native planner runs BEFORE it sends (J2a spec D4, D9): the web's own `saturdayProblem`,
// `groupEventProblem`, `editLosesAccess` and `isSaturday`, run over fixed cases into
// `native/contract/jovenes-planner-cases.json`, which the Swift twins assert (`JovenesPlannerTests.swift`). The door
// runs the same functions again on the server, so a twin that drifts only costs a round trip, never a bad write.
// Regenerate after a deliberate change with `UPDATE_JOVENES_PLANNER_CONTRACT=1 npx vitest run <this file>`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { editLosesAccess, groupEventProblem, isSaturday, saturdayProblem, type GroupEventForm, type PlannerViewer } from "../jovenesPlannerModel";

const FIXTURE = path.resolve(__dirname, "../../../native/contract/jovenes-planner-cases.json");

const SATURDAY = [
  { date: "2026-12-19", time: "18:10", arrival: "17:30" },
  { date: "", time: "18:10", arrival: "17:30" },
  { date: "2026-02-30", time: "", arrival: "" },
  { date: "2026-12-19", time: "7pm", arrival: "" },
  { date: "2026-12-19", time: " 18:10 ", arrival: "25:00" },
  { date: "2026-12-19", time: "", arrival: "5:30" },
];

const ADMIN: PlannerViewer = { me: "me", isManager: true, led: [] };
const LEADER: PlannerViewer = { me: "me", isManager: false, led: ["otro-nivel"] };
const form = (groups: string[], time = ""): GroupEventForm => ({ date: "2026-12-17", time, title: "", place: "", notes: "", groups, published: false });
const GROUP: Array<{ viewer: "admin" | "leader"; form: GroupEventForm }> = [
  { viewer: "leader", form: form(["otro-nivel"]) },
  { viewer: "leader", form: form([]) },
  { viewer: "leader", form: form(["invencibles"]) },
  { viewer: "admin", form: form(["invencibles"]) },
  { viewer: "admin", form: form(["otro-nivel", "invencibles", "emprendedores", "adrenalin"]) },
  { viewer: "leader", form: form(["otro-nivel"], "19.30") },
  { viewer: "leader", form: { ...form(["otro-nivel"]), date: "" } },
];

const LOSES: Array<{ viewer: "admin" | "leader"; stored: string[]; createdByMe: boolean; groups: string[] }> = [
  { viewer: "leader", stored: ["otro-nivel"], createdByMe: false, groups: ["otro-nivel", "invencibles"] },
  { viewer: "leader", stored: ["otro-nivel"], createdByMe: true, groups: ["otro-nivel", "invencibles"] },
  { viewer: "leader", stored: ["otro-nivel"], createdByMe: false, groups: ["otro-nivel"] },
  { viewer: "admin", stored: ["otro-nivel"], createdByMe: false, groups: ["otro-nivel", "invencibles"] },
  { viewer: "leader", stored: ["otro-nivel", "invencibles"], createdByMe: true, groups: ["invencibles"] },
];

const DATES = ["2026-12-19", "2026-12-20", "2026-11-07", "2027-01-01", "2028-02-26"];

describe("planner checks the phone repeats (D9)", () => {
  it("matches native/contract/jovenes-planner-cases.json", () => {
    const viewerOf = (v: "admin" | "leader") => (v === "admin" ? ADMIN : LEADER);
    const cases = {
      _comment: "J2a spec D9: the web's own checks over fixed cases; the Swift twins must answer the same. Built by app/utils/__tests__/jovenesPlannerCases.test.ts.",
      saturdayProblem: SATURDAY.map((f) => ({ ...f, problem: saturdayProblem(f) })),
      groupEventProblem: GROUP.map((c) => ({ ...c, problem: groupEventProblem(c.form, viewerOf(c.viewer)) })),
      editLosesAccess: LOSES.map((c) => ({
        ...c,
        loses: editLosesAccess(
          { audience: { kind: "groups", groups: c.stored }, createdById: c.createdByMe ? "me" : "other" },
          form(c.groups),
          viewerOf(c.viewer),
        ),
      })),
      isSaturday: DATES.map((date) => ({ date, saturday: isSaturday(date) })),
    };
    const built = `${JSON.stringify(cases, null, 2)}\n`;
    if (process.env.UPDATE_JOVENES_PLANNER_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });
});
