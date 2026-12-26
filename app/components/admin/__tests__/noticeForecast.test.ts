import { describe, expect, it } from "vitest";
import {
  createPublishNoticeLine,
  deleteNoticeLine,
  publishNoticeLine,
  publishTold,
  saveNoticeLine,
  seatsOfRole,
  serviceMoved,
  type ForecastSeats,
} from "../noticeForecast";

const TODAY = "2026-12-23";
const seats = (over: Partial<ForecastSeats> = {}): ForecastSeats => ({
  leads: [], bgvs: [], chorus: [], instruments: [], foh: [], ...over,
});
/** All five seat paths, with Anel both singing and at the console. */
const FULL = seats({
  leads: ["anel"], bgvs: ["beto"], chorus: ["caro"],
  instruments: [{ label: "Piano", memberId: "dani" }],
  foh: [{ label: "Consola", memberId: "anel" }],
});

describe("publishNoticeLine", () => {
  it("counts each person once across the five seats and across services", () => {
    expect(publishNoticeLine([{ seats: FULL, date: "2026-12-27", hasSongs: false }, { seats: seats({ leads: ["anel"] }), date: "2027-01-03", hasSongs: false }], TODAY))
      .toBe("Avisa a las 4 personas asignadas, según los avisos que tenga prendidos cada quien.");
    expect(publishNoticeLine([{ seats: seats({ leads: ["anel"] }), date: "2026-12-27", hasSongs: false }], TODAY)).toContain("Avisa a la persona asignada,");
  });

  it("says a setlist reaches all of Alabanza, only as sure as the screen is", () => {
    const one = (hasSongs: boolean | null) => publishNoticeLine([{ seats: FULL, date: "2026-12-27", hasSongs }], TODAY);
    expect(one(true)).toContain("Ya tiene setlist: eso también se avisa a todo Alabanza.");
    expect(one(null)).toContain("Si ya hay setlist, también se avisa a todo Alabanza.");
    expect(one(false)).not.toContain("Alabanza");
    expect(publishNoticeLine([{ seats: FULL, date: "2026-12-27", hasSongs: true }, { seats: FULL, date: "2027-01-03", hasSongs: false }], TODAY)).toContain("Uno ya tiene setlist");
  });

  it("a past day never announces its setlist, and an empty team tells nobody", () => {
    expect(publishNoticeLine([{ seats: FULL, date: "2026-12-20", hasSongs: true }], TODAY)).not.toContain("Alabanza");
    expect(publishNoticeLine([{ seats: seats(), date: "2026-12-27", hasSongs: false }], TODAY)).toBe("No hay nadie asignado ni setlist: no se avisa a nadie.");
    expect(publishNoticeLine([{ seats: seats(), date: "2026-12-27", hasSongs: true }], TODAY)).toBe("No hay nadie asignado. Ya tiene setlist: eso también se avisa a todo Alabanza.");
  });
});

describe("publishTold", () => {
  const told = (hasSongs: boolean | null, date = "2026-12-27", s = FULL) => publishTold([{ seats: s, date, hasSongs }], TODAY);
  it("counts the people seated when they are the only ones told", () => {
    expect(told(false)).toBe(4);
    expect(told(false, "2026-12-27", seats())).toBe(0);
  });
  it("gives no number when a setlist also tells all of Alabanza, or may", () => {
    expect(told(true)).toBeNull();
    expect(told(null)).toBeNull();
    expect(told(true, "2026-12-20")).toBe(4); // a past day never announces its setlist
  });
});

describe("createPublishNoticeLine", () => {
  it("counts upcoming services only and never mentions a setlist", () => {
    expect(createPublishNoticeLine([{ seats: FULL, date: "2026-12-27" }, { seats: seats({ leads: ["eli"] }), date: "2026-12-06" }], TODAY))
      .toBe("Avisa a las 4 personas asignadas, según los avisos que tenga prendidos cada quien.");
    expect(createPublishNoticeLine([{ seats: seats(), date: "2026-12-27" }], TODAY)).toBe("No se avisa a nadie.");
  });
});

describe("deleteNoticeLine", () => {
  it("is silent for a draft, a past day and an empty team", () => {
    const at = (date: string, published: boolean, s = FULL) => deleteNoticeLine({ seats: s, date, published }, TODAY);
    expect(at("2026-12-27", true)).toBe("Las 4 personas asignadas recibirán aviso de que ya no participan.");
    expect(at("2026-12-23", true, seats({ foh: [{ label: "Luces", memberId: "anel" }] }))).toBe("La persona asignada recibirá aviso de que ya no participa.");
    expect(at("2026-12-27", false)).toBe("Es un borrador: no se avisa a nadie.");
    expect(at("2026-12-20", true)).toBe("Ya pasó: no se avisa a nadie.");
    expect(at("2026-12-27", true, seats())).toBe("No hay nadie asignado: no se avisa a nadie.");
  });
});

describe("saveNoticeLine", () => {
  const name = (id: string) => id[0].toUpperCase() + id.slice(1);
  const change = (after: ForecastSeats, over = {}) => ({ published: true, date: "2026-12-27", before: FULL, after, ...over });

  it("names who enters, who leaves and who changes seat", () => {
    const after = seats({ leads: ["anel", "eli"], bgvs: ["caro"], instruments: [{ label: "Piano", memberId: "dani" }], foh: [{ label: "Consola", memberId: "anel" }] });
    expect(saveNoticeLine([change(after)], name, TODAY)).toBe("Avisa a quien entra (Eli), a quien sale (Beto) y a quien cambia de lugar (Caro).");
  });

  it("caps a long list of names", () => {
    const after = { ...FULL, chorus: ["caro", "p1", "p2", "p3", "p4", "p5", "p6"] };
    expect(saveNoticeLine([change(after)], name, TODAY)).toBe("Avisa a quien entra (P1, P2, P3, P4 y 2 más).");
  });

  it("a moved service tells whoever stays; a change nobody hears says so", () => {
    expect(saveNoticeLine([change(FULL, { moved: true })], name, TODAY)).toBe("Avisa del cambio de fecha, hora o nombre a quien sigue en el equipo.");
    expect(saveNoticeLine([change(FULL)], name, TODAY)).toBe("Este cambio no avisa a nadie.");
  });

  it("says nothing for a draft or a past day", () => {
    expect(saveNoticeLine([change(seats(), { published: false }), change(seats(), { date: "2026-12-20" })], name, TODAY)).toBeNull();
  });
});

describe("seatsOfRole / serviceMoved", () => {
  it("drops an empty slot and compares a special's name and time", () => {
    expect(seatsOfRole({ leads: [{ _id: "anel" }], bgvs: [], chorus: [], instruments: [{ instrument: "Piano", person: null }], foh: [] }))
      .toEqual(seats({ leads: ["anel"] }));
    const special = { _type: "special_role", date: "2026-12-24", service_name: "Navidad", time: "19:00" };
    expect(serviceMoved(special, { date: "2026-12-24", serviceName: "Navidad", time: "19:00" })).toBe(false);
    expect(serviceMoved(special, { date: "2026-12-24", serviceName: "Navidad", time: "20:00" })).toBe(true);
    expect(serviceMoved({ _type: "sunday_role", date: "2026-12-27" }, { date: "2027-01-03", serviceName: null, time: null })).toBe(true);
  });
});
