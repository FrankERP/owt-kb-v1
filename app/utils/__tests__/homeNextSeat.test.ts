// «Tu próxima fecha» on Inicio («Los momentos» B).
import { describe, expect, it } from "vitest";
import { HOME_NEXT_SEATS_GROQ, homeNextSeat, homeNextSeatWords } from "../homeNextSeat";

describe("homeNextSeat", () => {
  it("takes the earliest date, with the seat and the feed's clock", () => {
    const next = homeNextSeat([
      { _type: "sunday_role", date: "2027-01-17", isLead: true },
      { _type: "saturday_role", date: "2027-01-09", myInstrument: "Bajo", isBGV: true },
      { _type: "special_role", date: "2027-01-20", time: "19:00", service_name: "Vigilia", isChorus: true },
    ]);
    expect(next).toEqual({ dateKey: "2027-01-09", day: "Sábado", seat: "Bajo · BGV", time: "18:00" });
  });

  it("settles one day by the clock, a special with no time last", () => {
    const sunday = { _type: "sunday_role", date: "2027-01-10", isLead: true };
    const special = { _type: "special_role", date: "2027-01-10", service_name: "Bautizos", isLead: true };
    expect(homeNextSeat([sunday, { ...special, time: "09:00" }])?.day).toBe("Bautizos");
    expect(homeNextSeat([special, sunday])?.day).toBe("Domingo");
  });

  it("is null with nothing ahead, and drops a row with no usable date", () => {
    expect(homeNextSeat([])).toBeNull();
    expect(homeNextSeat(null)).toBeNull();
    expect(homeNextSeat([{ _type: "sunday_role", date: "pronto", isLead: true }])).toBeNull();
  });

  it("says it in one line, naming a special", () => {
    expect(homeNextSeatWords({ dateKey: "2027-01-10", day: "Domingo", seat: "Bajo", time: "11:00" })).toBe("Tu próxima fecha: domingo 10 de enero · Bajo · 11:00");
    expect(homeNextSeatWords({ dateKey: "2027-01-20", day: "Vigilia", seat: "Coro" })).toBe("Tu próxima fecha: miércoles 20 de enero · Vigilia · Coro");
  });

  it("never reads a draft, and looks at the five seats", () => {
    const filter = HOME_NEXT_SEATS_GROQ.split("| order(")[0];
    for (const part of ["published != false", ...["Lead[]._ref", "BGVs[]._ref", "Chorus[]._ref", "instruments[].person._ref", "foh_team[].person._ref"].map((s) => `$me in ${s}`)]) {
      expect(filter).toContain(part);
    }
  });
});
