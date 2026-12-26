import { describe, expect, it } from "vitest";
import { adminNextStep } from "../adminNextStep";

const at = (today: string, services: Array<[string, boolean?]> | null, pendingProposals: number | null = 0) =>
  adminNextStep({ today, services: services && services.map(([date, published]) => ({ date, published })), pendingProposals });

describe("adminNextStep", () => {
  it("drafts of the next 14 days come first, whatever else waits", () => {
    expect(at("2027-01-02", [["2027-01-03", false], ["2027-01-09", false], ["2027-01-16", false], ["2027-01-10", true]], 2)).toEqual({
      kind: "publish", text: "Faltan por publicar 3 servicios de enero", action: "Ver enero", month: "2027-01",
    });
    expect(at("2027-01-02", [["2027-01-03", false]])).toMatchObject({ text: "Falta por publicar 1 servicio de enero" });
  });
  it("a draft past the 14 days, or already gone, is not one; one with no `published` is published", () => {
    expect(at("2027-01-02", [["2027-01-17", false], ["2027-01-01", false], ["2027-01-03"]])).toEqual({ kind: "done", text: "Todo al día" });
  });
  it("across two months it names neither, and opens the first", () => {
    expect(at("2026-12-26", [["2026-12-27", false], ["2027-01-03", false]])).toMatchObject({ text: "Faltan por publicar 2 servicios", action: "Ver diciembre", month: "2026-12" });
  });
  it("then the proposals", () => {
    expect(at("2026-12-26", [], 2)).toMatchObject({ kind: "proposals", text: "2 propuestas esperan tu revisión" });
    expect(at("2026-12-26", [], 1)).toMatchObject({ text: "1 propuesta espera tu revisión" });
  });
  it("then an empty next month, only from the 15th, and a draft in it counts as started", () => {
    expect(at("2026-12-15", [["2026-12-20"]])).toEqual({ kind: "plan", text: "Enero todavía no tiene servicios", action: "Planear enero", month: "2027-01" });
    expect(at("2026-12-14", [["2026-12-20"]])).toMatchObject({ kind: "done" });
    expect(at("2026-12-15", [["2027-01-31", false]])).toMatchObject({ kind: "done" });
  });
  it("never says «Todo al día» about what it could not read", () => {
    expect(at("2026-12-26", null)).toBeNull();
    expect(at("2026-12-26", [["2027-01-03"]], null)).toBeNull();
    expect(at("2026-12-26", [["2026-12-27", false]], null)).toMatchObject({ kind: "publish" });
  });
});
