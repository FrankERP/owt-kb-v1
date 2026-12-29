import { describe, expect, it } from "vitest";
import { headAfter, headHolds, headSeenAfter, headShown, headSpoken, headTabLabel, homeHead, HOME_HEAD_STAY, type HeadKind, type HeadService } from "../homeHead";

// Inicio's big card on a weekend with two services (Frank, 2026-12-29). The same cases as the
// iPhone app's `HomeHeadTests.swift`.

const service = (id: string, kind: HeadKind, date: string, time: string | null = "11:00", mine = false): HeadService => ({ id, kind, date, time, mine });
const today = "2026-12-29";
const weekend = (saturdayMine = false, sundayMine = false): HeadService[] => [
  service("sat", "saturday", "2027-01-02", "18:00", saturdayMine),
  service("sun", "sunday", "2027-01-03", "11:00", sundayMine),
  service("sat-9", "saturday", "2027-01-09", "18:00"),
  service("sun-10", "sunday", "2027-01-10", "11:00", true),
];
const ids = (list: HeadService[]) => list.map((s) => s.id);

describe("homeHead", () => {
  it("a Saturday and its Sunday take turns", () => {
    const list = weekend();
    const head = homeHead(list);
    expect(ids(head.days)).toEqual(["sat", "sun"]);
    expect(ids(headAfter(head, list))).toEqual(["sat-9", "sun-10"]);
  });

  it("opens on the person's day, and on the nearest when both or neither", () => {
    expect(homeHead(weekend(false, true)).opens?.id).toBe("sun");
    expect(homeHead(weekend(true, false)).opens?.id).toBe("sat");
    expect(homeHead(weekend(true, true)).opens?.id).toBe("sat");
    expect(homeHead(weekend()).opens?.id).toBe("sat");
  });

  it("one service leaves Inicio as it was", () => {
    const list = [service("sun", "sunday", "2027-01-03"), ...weekend().slice(2)];
    const head = homeHead(list);
    expect(head.days).toEqual([]);
    expect(head.opens?.id).toBe("sun");
    expect(ids(headAfter(head, list))).toEqual(["sat-9", "sun-10"]);
    expect(headHolds(head, "sun")).toBe(true);
    expect(headHolds(head, "sat-9")).toBe(false);
    // A Saturday whose Sunday is not the day after.
    expect(homeHead([service("sat", "saturday", "2027-01-02"), service("sun-10", "sunday", "2027-01-10")]).days).toEqual([]);
    // Sunday is today and Saturday is gone from the list.
    expect(homeHead(weekend().slice(1)).days).toEqual([]);
  });

  it("nothing published", () => {
    const head = homeHead<HeadService>([]);
    expect(head.opens).toBeNull();
    expect(headShown(head, null, today)).toBeNull();
    expect(headAfter(head, [])).toEqual([]);
    expect(headHolds(head, null)).toBe(false);
  });

  it("a special before the weekend is the next one, alone", () => {
    const list = [service("thu", "special", "2026-12-31", "20:00"), ...weekend(false, true)];
    const head = homeHead(list);
    expect(head.days).toEqual([]);
    expect(head.opens?.id).toBe("thu");
    expect(ids(headAfter(head, list))).toEqual(["sat", "sun", "sat-9", "sun-10"]);
  });

  it("the card never holds more than two", () => {
    const list = weekend();
    list.splice(1, 0, service("night", "special", "2027-01-02", "21:00"));
    list.splice(3, 0, service("sun-b", "sunday", "2027-01-03", "13:00"));
    const head = homeHead(list);
    expect(ids(head.days)).toEqual(["sat", "sun"]);
    expect(ids(headAfter(head, list))).toEqual(["night", "sun-b", "sat-9", "sun-10"]);
    // The special comes first on the Saturday: it is the next one, alone.
    expect(homeHead([service("morning", "special", "2027-01-02", "09:00"), ...weekend()]).days).toEqual([]);
  });

  it("the choice stays for the day and only among the two", () => {
    const head = homeHead(weekend(false, true));
    expect(headShown(head, null, today)?.id).toBe("sun");
    expect(headShown(head, { today, id: "sat" }, today)?.id).toBe("sat");
    expect(headShown(head, { today, id: "sat" }, "2026-12-30")?.id).toBe("sun");
    expect(headShown(head, { today, id: "sat-9" }, today)?.id).toBe("sun");
    // The weekend passed: the old choice says nothing of the next one (which opens on the person's Sunday).
    expect(headShown(homeHead(weekend().slice(2)), { today, id: "sat" }, today)?.id).toBe("sun-10");
  });

  it("only the day it opens on is seen at once", () => {
    const head = homeHead(weekend(false, true));
    expect(headSeenAfter(head, "sun")).toBe(0);
    expect(headSeenAfter(head, "sat")).toBe(HOME_HEAD_STAY);
    expect(HOME_HEAD_STAY).toBe(4);
    expect(headSeenAfter(homeHead([service("sun", "sunday", "2027-01-03")]), "sun")).toBe(0);
  });

  it("the tab says the short day, the screen reader the whole day and whether it is yours", () => {
    const list = weekend(false, true);
    expect(headTabLabel(list[0])).toBe("SÁB 2");
    expect(headTabLabel(list[1])).toBe("DOM 3");
    expect(headSpoken(list[0])).toBe("Sábado 2 de enero, 18:00");
    expect(headSpoken(list[1])).toBe("Domingo 3 de enero, 11:00, te toca");
    expect(headSpoken(service("x", "sunday", "2027-01-03", null))).toBe("Domingo 3 de enero");
  });
});
