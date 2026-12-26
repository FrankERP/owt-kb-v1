import { describe, it, expect } from "vitest";
import { countdownLook, daysUntil, formatCountdown, serviceCountdown } from "../../utils/daysUntil";

describe("daysUntil", () => {
  // Fixed reference "now" (local time) so the test is deterministic.
  const now = new Date(2026, 6, 1, 9, 0, 0); // 2026-07-01 09:00 local

  it("returns 0 for a service on the same day (regardless of time of day)", () => {
    expect(daysUntil("2026-07-01", now)).toBe(0);
    expect(daysUntil("2026-07-01", new Date(2026, 6, 1, 23, 30))).toBe(0);
  });

  it("returns 1 for the next day", () => {
    expect(daysUntil("2026-07-02", now)).toBe(1);
  });

  it("counts multiple days ahead", () => {
    expect(daysUntil("2026-07-03", now)).toBe(2);
    expect(daysUntil("2026-07-05", now)).toBe(4);
  });

  it("is negative for past dates", () => {
    expect(daysUntil("2026-06-30", now)).toBe(-1);
  });

  it("ignores any time component in the date string", () => {
    expect(daysUntil("2026-07-02T00:00:00Z", now)).toBe(1);
  });

  it("pins 'today' to America/Mexico_City, not the runtime's local date", () => {
    // 2026-07-01T04:30:00Z is 2026-06-30 22:30 in America/Mexico_City — still
    // "today" is the 30th there, so a service on 07-01 is tomorrow, not today.
    const utcLateNight = new Date("2026-07-01T04:30:00Z");
    expect(daysUntil("2026-07-01", utcLateNight)).toBe(1);
  });
});

describe("formatCountdown", () => {
  it("names today and tomorrow rather than counting them", () => {
    expect(formatCountdown(0)).toBe("Hoy");
    expect(formatCountdown(1)).toBe("Mañana");
  });

  it("counts the days further out", () => {
    expect(formatCountdown(5)).toBe("En 5 días");
  });
});

describe("serviceCountdown", () => {
  // Sunday 2026-07-05 at the given CDMX clock (UTC−6), written as an instant so the runtime's zone is irrelevant.
  const at = (h: number, m: number) => new Date(Date.UTC(2026, 6, 5, h + 6, m, 30));
  const say = (h: number, m: number, time: string | null = "18:00") => serviceCountdown("2026-07-05", time, at(h, m));

  it("floors to whole hours from two hours up", () => {
    expect(say(8, 30)).toBe("Empieza en 9 h");
    expect(say(15, 1)).toBe("Empieza en 2 h");
    expect(say(16, 0)).toBe("Empieza en 2 h");
  });

  it("says the hour and its minutes under two hours", () => {
    expect(say(16, 1)).toBe("Empieza en 1 h 59 min");
    expect(say(17, 0)).toBe("Empieza en 1 h");
  });

  it("counts minutes in the last hour", () => {
    expect(say(17, 1)).toBe("Empieza en 59 min");
    expect(say(17, 59)).toBe("Empieza en 1 min");
  });

  it("is «En curso» from the start for two hours, then «Hoy»", () => {
    expect(say(18, 0)).toBe("En curso");
    expect(say(19, 59)).toBe("En curso");
    expect(say(20, 0)).toBe("Hoy");
    expect(say(23, 59)).toBe("Hoy");
  });

  it("speaks up under an hour to go and while it runs, and no other minute", () => {
    const look = (h: number, m: number, time: string | null = "18:00") => countdownLook("2026-07-05", time, at(h, m));
    expect([look(17, 0), look(17, 1), look(17, 59)]).toEqual([null, "soon", "soon"]);
    expect([look(18, 0), look(19, 59), look(20, 0)]).toEqual(["running", "running", null]);
    expect(look(17, 30, null)).toBeNull();
    expect(countdownLook("2026-07-06", "00:30", at(23, 50))).toBeNull();
  });

  it("stays at «Hoy» with no usable time", () => {
    expect(say(17, 30, null)).toBe("Hoy");
    expect(say(17, 30, "6pm")).toBe("Hoy");
  });

  it("keeps the day's words on every other day, whatever the clock", () => {
    expect(serviceCountdown("2026-07-06", "00:30", at(23, 50))).toBe("Mañana");
    expect(serviceCountdown("2026-07-08", "18:00", at(17, 0))).toBe("En 3 días");
  });
});
