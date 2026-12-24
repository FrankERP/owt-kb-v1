import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateKidsViews: vi.fn() }));

import { KIDS_ERROR } from "@/app/utils/kidsCommit";
import { kidsErrorText, kidsFailureWords, KidsRequestError, requireOk } from "../kidsWrite";
import { kidsPublishNotice, kidsSaveNotice } from "../kidsNotice";

describe("kidsFailureWords", () => {
  it.each(Object.values(KIDS_ERROR))("says «%s» in Spanish, with what to do", (error) => {
    const words = kidsFailureWords(400, { error });
    // Its own entry, not the generic fallback, and never the English code.
    expect(words).not.toBe(kidsFailureWords(400, { error: "something new" }));
    expect(words === error ? error.endsWith(".") : true).toBe(true);
    expect(words).not.toMatch(/must|Unknown|respuesta \d/);
  });

  it("falls back by status, never to a number", () => {
    expect(kidsFailureWords(401, null)).toBe("Tu sesión terminó. Vuelve a entrar.");
    expect(kidsFailureWords(403, { error: "Forbidden" })).toContain("Ya no tienes permiso");
    expect(kidsFailureWords(500, null)).toContain("Espera un momento");
    expect(kidsFailureWords(418, null)).not.toContain("418");
  });

  it("requireOk throws the words; anything else thrown reads as no connection", async () => {
    await expect(requireOk({ ok: true, status: 200 } as Response)).resolves.toBeUndefined();
    const refused = { ok: false, status: 400, json: async () => ({ error: "Pair is retired" }) } as unknown as Response;
    await expect(requireOk(refused)).rejects.toThrow("Una de las parejas está retirada.");
    expect(kidsErrorText(new KidsRequestError("Escribe el nombre."))).toBe("Escribe el nombre.");
    expect(kidsErrorText(new TypeError("Failed to fetch"))).toBe("Sin conexión. Revisa tu internet e intenta de nuevo.");
  });
});

describe("kidsNotice", () => {
  const pairs: Record<string, string[]> = { p1: ["anel", "beto"], p2: ["caro", "dani"], p3: ["anel", "eli"] };
  const membersOf = (id: string) => pairs[id] ?? [];
  const nameOf = (id: string) => id[0].toUpperCase() + id.slice(1);
  const today = "2026-12-23";

  it("counts each person of a Sunday once", () => {
    expect(kidsPublishNotice({ date: "2027-01-03", seats: { ensenanza: "p1", chiquitos: "p2", grandes: "p3" }, membersOf, today }))
      .toBe("Se les avisa a las 5 personas asignadas que les toca, a quien tenga prendidos los avisos de Kids.");
    expect(kidsPublishNotice({ date: "2026-12-20", seats: { ensenanza: "p1" }, membersOf, today })).toContain("no se avisa a nadie");
    expect(kidsPublishNotice({ date: "2027-01-03", seats: {}, membersOf, today })).toContain("no se avisa a nadie");
  });

  it("names who enters, who leaves and who changes seat; null when nobody is told", () => {
    const at = (before: object, after: object, date = "2027-01-03") => kidsSaveNotice({ date, before, after, membersOf, nameOf, today });
    expect(at({ chiquitos: "p1" }, { grandes: "p3" })).toBe("entra Eli; sale Beto; cambia de lugar Anel");
    expect(at({ chiquitos: "p1" }, { chiquitos: "p1", medianos: "p2" })).toBe("entran Caro y Dani");
    expect(at({ chiquitos: "p1" }, { chiquitos: "p1" })).toBeNull();
    expect(at({ chiquitos: "p1" }, {}, "2026-12-20")).toBeNull();
  });
});
