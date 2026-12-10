import { describe, expect, it } from "vitest";
import { readCalendarMonth } from "../appCalendarMonth";

const req = (q: string) => new Request(`https://x.test/api/app/v1/services${q}`);

describe("readCalendarMonth (N-C1)", () => {
  it("absent: the door answers as it always did", () => {
    expect(readCalendarMonth(req(""))).toEqual({ ok: true, month: null });
  });

  it("a month: the web's three-month window, the month's first day through the third month's last", () => {
    expect(readCalendarMonth(req("?month=2026-12"))).toEqual({ ok: true, month: "2026-12", from: "2026-12-01", to: "2027-02-28" });
    expect(readCalendarMonth(req("?month=2027-12"))).toEqual({ ok: true, month: "2027-12", from: "2027-12-01", to: "2028-02-29" });
  });

  it.each(["", "2026-13", "2026-1", "1999-12", "2101-01", "2026-12-01", "abc"])("400 for %j, before any read", async (raw) => {
    const out = readCalendarMonth(req(`?month=${raw}`));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.response.status).toBe(400);
      expect(await out.response.json()).toEqual({ error: "invalid_request", details: { issues: ["month"] } });
    }
  });
});
