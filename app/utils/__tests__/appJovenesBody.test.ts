// The native app's «Jóvenes» body (ADR-0091 J1, spec D2/D10): built with the web's own functions, and nothing
// that is not the web card's crosses — no dotted id, no member id, no creator, no lesson.
import { describe, expect, it } from "vitest";

import { buildJovenesBody } from "@/app/utils/appJovenesBody";
import { homeSections } from "@/app/utils/jovenesHomeModel";
import { CLASS_UUID, EVENTS, JOINT_UUID, PAST_UUID, SAT_UUID, SETS, TODAY } from "./jovenesAppFixture";

const build = (isManager = false) => buildJovenesBody(EVENTS, SETS, { today: TODAY, isManager, plans: isManager });
const byToken = (body: ReturnType<typeof build>, token: string) => body.meetings.find((m) => m.token === token)!;

/** Every string and every key anywhere in a JSON value. */
function strings(x: unknown, out: string[] = []): string[] {
  if (typeof x === "string") out.push(x);
  else if (Array.isArray(x)) x.forEach((v) => strings(v, out));
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { out.push(k); strings(v, out); }
  return out;
}

describe("what never crosses (D2)", () => {
  for (const manager of [false, true]) {
    it(`no dotted id, member id, creator or lesson (manager: ${manager})`, () => {
      const all = strings(JSON.parse(JSON.stringify(build(manager))));
      for (const s of all) {
        expect(s).not.toMatch(/ministryEvent/);
        expect(s).not.toMatch(/^m-/);
        expect(s).not.toMatch(/createdBy|memberId|member2Id|lesson|SerieOculta|Creator/);
      }
    });
  }

  it("a meeting is its UUID token", () => {
    expect(build().meetings.map((m) => m.token)).toEqual([PAST_UUID, SAT_UUID, CLASS_UUID, JOINT_UUID]);
  });
});

describe("the forms and the program link (D2)", () => {
  it("the encargado of a whole-ministry meeting fills every part; a reader only their own elsewhere", () => {
    const body = build();
    const sat = byToken(body, SAT_UUID);
    expect(sat.forms.map((f) => [f.part, f.mine, f.who, f.owes])).toEqual([
      ["oracion", true, "Frank", true],
      ["dinamica1", false, "Lu y Mkz", false],
      ["dinamica2", false, null, true],
      ["platica", false, "Pau", true],
    ]);
    expect(sat.rev).toBe("rev-sat");
    expect(sat.editsProgram).toBe(true);
    const joint = byToken(body, JOINT_UUID);
    expect(joint.forms.map((f) => [f.part, f.mine])).toEqual([["platica", true]]);
    expect(joint.editsProgram).toBe(false);
    // No form: no revision crosses (A4).
    expect(byToken(body, CLASS_UUID).rev).toBeNull();
    expect(byToken(body, CLASS_UUID).forms).toEqual([]);
  });

  it("a manager's editor link is only on meetings still to come; the page's forms have no date check", () => {
    const past = byToken(build(true), PAST_UUID);
    expect(past.editsProgram).toBe(false);
    expect(past.forms.length).toBe(4);
    expect(past.rev).toBe("rev-past");
  });

  it("the Saturday's program: Alabanza with its songs, the parts, then the free line", () => {
    const sat = byToken(build(), SAT_UUID);
    expect(sat.program.map((s) => s.label)).toEqual(["Alabanza", "Oración", "Dinámica 1", "Dinámica 2", "Plática", "Anuncios"]);
    expect(sat.program[0].songs).toEqual([{ title: "Way Maker", key: "E" }, { title: "Rey de reyes", key: null }]);
    expect(sat.program[1]).toMatchObject({ part: "oracion", pending: true, people: [{ name: "Frank", mine: true }] });
    expect(sat.program[4]).toMatchObject({ part: "platica", mine: false, people: [{ name: "Pau", mine: false }] });
    expect(sat.program[5]).toMatchObject({ part: null, name: null, songs: null });
    expect(sat.mine).toEqual(["Encargado", "Oración"]);
    const past = byToken(build(), PAST_UUID);
    // A Saturday with no published setlist reads «por definir»: the step's songs are null, never absent.
    expect(past.program[0]).toMatchObject({ part: "alabanza", songs: null });
  });
});

describe("Inicio and the Calendario (D2)", () => {
  it("home is the web's homeSections over the same meetings", () => {
    const body = build();
    const s = homeSections(body.meetings, TODAY, (m) => ({ date: m.date, mine: m.mine.length > 0 }));
    expect(body.home).toEqual({
      next: s.next?.token ?? null,
      upcoming: s.upcoming.map((m) => m.token),
      later: s.later,
      turns: s.turns.map((m) => m.token),
      turnsTotal: s.turnsTotal,
      previous: s.previous?.token ?? null,
    });
    expect(body.home.next).toBe(SAT_UUID);
    expect(body.home.previous).toBe(PAST_UUID);
  });

  it("the lede counts only meetings to come", () => {
    expect(build().lede.count).toBe("3 reuniones por venir");
    expect(build().lede.mine).toBe("te toca el sábado 12 de diciembre");
  });

  it("the form's words come from the one table (D6)", () => {
    const parts = build().parts;
    expect(parts.map((p) => p.id)).toEqual(["oracion", "dinamica1", "dinamica2", "platica"]);
    expect(parts[0]).toMatchObject({ noteLabel: "Nota (opcional)", helpers: false, music: [{ value: "track", short: "Track", option: "Con track" }, { value: "alabanza", short: "Alguien de alabanza", option: "Que toque alguien de alabanza" }] });
    expect(parts[1]).toMatchObject({ helpers: true, music: null, helpersLimit: 120, noteLimit: 300 });
  });
});
