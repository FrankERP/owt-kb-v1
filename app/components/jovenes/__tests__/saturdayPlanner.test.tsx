/** @vitest-environment jsdom */
// Planear Jóvenes' client half: what each button SENDS (the route, the method, the body the
// commit module expects), and that a failure keeps the editor open with the server's words —
// never closes as success (CLAUDE.md: client mutation handlers). The server decides every write;
// these rows pin only that the client asks for the right one.

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import type { ReactNode } from "react";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import type { MinistryEventView } from "@/app/utils/ministryEventReads";
import { saturdayRows } from "@/app/utils/jovenesPlannerModel";
import SaturdayPlanner from "../SaturdayPlanner";
import ProgramEditor from "../ProgramEditor";
import { writeMessage } from "../eventWrite";

// No MotionProvider: a dialog then unmounts the moment it closes (no exit animation to wait out
// in jsdom), so «closed» is observable — the membersPanelMenu tests do the same.
function AdminProviders({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <CueDialogProvider>{children}</CueDialogProvider>
    </ToastProvider>
  );
}

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

installMotionTestEnv();

const TOKEN = "0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e11";
const people = [
  { id: "m1", name: "Anel", groups: [] },
  { id: "m2", name: "Beto", groups: [] },
];

function ev(over: Partial<MinistryEventView> = {}): MinistryEventView {
  return {
    _id: `ministryEvent.${TOKEN}`,
    rev: "rev-1",
    ministry: "jovenes",
    audience: { kind: "ministry" },
    kind: "saturday",
    date: "2026-11-07",
    time: "18:10",
    arrival: "17:30",
    title: null,
    notes: null,
    place: null,
    lesson: null,
    published: false,
    seats: [{ _key: "k1", role: "encargado", memberId: "m1", name: "Anel", photo: null, mine: false }],
    program: [],
    createdById: null,
    createdByName: null,
    ...over,
  };
}

type Call = { url: string; method: string; body: Record<string, unknown> };
let calls: Call[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: { ok: true, id: "x", rev: "rev-2" } };

beforeEach(() => {
  calls = [];
  answer = { status: 200, body: { ok: true, id: "x", rev: "rev-2" } };
  refresh.mockReset();
  push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), body: JSON.parse(String(init.body)) });
    return { ok: answer.status < 300, status: answer.status, json: async () => answer.body } as Response;
  }));
  vi.stubGlobal("crypto", { ...globalThis.crypto, randomUUID: () => TOKEN });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPlanner = (events: MinistryEventView[], canEdit = true) =>
  render(
    <AdminProviders>
      <SaturdayPlanner month="2026-11" rows={saturdayRows("2026-11", events)} people={people} canEdit={canEdit} defaultDate="2026-11-10" />
    </AdminProviders>,
  );

describe("SaturdayPlanner and a marked day (ADR-0090)", () => {
  const marked = [{ id: "m1", name: "Anel", groups: [], away: ["2026-11-07"] }, people[1]];
  const line = { _key: "l1", label: "Oración", note: null, part: null, music: null, helpers: null, memberId: "m2", name: "Beto", photo: null, mine: false, second: null };
  const show = (canEdit: boolean, roster = marked) =>
    render(
      <AdminProviders>
        <SaturdayPlanner month="2026-11" rows={saturdayRows("2026-11", [ev({ program: [line] })])} people={roster} canEdit={canEdit} defaultDate="2026-11-10" />
      </AdminProviders>,
    );

  it("an admin's card names who marked the meeting's day; the editor's picker says it too", () => {
    show(true);
    expect(screen.getByText("Anel: no disponible ese día")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    expect(within(screen.getByLabelText("Encargado")).getByRole("option", { name: "Anel · no disponible" })).toBeTruthy();
    expect(screen.getByText("No disponible ese día.")).toBeTruthy();
    // The mark follows the day in the form, not the day the card had.
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "2026-11-14" } });
    expect(screen.queryByText("No disponible ese día.")).toBeNull();
  });

  it("counts the people of the program too, each once", () => {
    show(true, [marked[0], { id: "m2", name: "Beto", groups: [], away: ["2026-11-07"] }]);
    expect(screen.getByText("Anel y Beto: no disponibles ese día")).toBeTruthy();
  });

  it("a read-only card says nothing about anybody's days", () => {
    show(false);
    expect(screen.queryByText(/no disponible/)).toBeNull();
  });

  it("the WhatsApp roster never carries a mark", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...globalThis.navigator, clipboard: { writeText } });
    show(true);
    fireEvent.click(screen.getByRole("button", { name: "Copiar para WhatsApp" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).not.toMatch(/disponible/i);
  });
});

describe("SaturdayPlanner", () => {
  it("creates a Saturday through POST with a create token, the usual times and the ministry audience", async () => {
    renderPlanner([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Crear" })[0]);
    fireEvent.change(screen.getByLabelText("Apoyo"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls).toEqual([
      {
        url: "/api/ministries/jovenes/events",
        method: "POST",
        body: {
          token: TOKEN,
          audience: { kind: "ministry" },
          kind: "saturday",
          date: "2026-11-07",
          time: "18:10",
          arrival: "17:30",
          title: null,
          place: null,
          notes: null,
          published: false,
          seats: [{ role: "apoyo", member: "m2" }],
        },
      },
    ]);
  });

  // Plan 2026-11-10 (Frank: «Que se puedan crear en cualquier fecha», «Anel comparte», «Lugar»).
  it("«Nueva reunión» creates a Friday meeting with its title, place and typed names", async () => {
    renderPlanner([]);
    fireEvent.click(screen.getByRole("button", { name: "Nueva reunión" }));
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "2026-11-20" } });
    fireEvent.change(screen.getByLabelText("Hora"), { target: { value: "20:00" } });
    fireEvent.change(screen.getByLabelText("Llegada"), { target: { value: "" } });
    fireEvent.change(screen.getByPlaceholderText(/Estudio/), { target: { value: "Estudio «Daniel»" } });
    fireEvent.change(screen.getByPlaceholderText(/Oasis Tlalpan/), { target: { value: "Oasis Tlalpan" } });
    fireEvent.change(screen.getByLabelText("Encargado"), { target: { value: "__typed__" } });
    fireEvent.change(screen.getByLabelText("Encargado: nombre"), { target: { value: "Emprendedores" } });
    fireEvent.change(screen.getByLabelText("Quién comparte"), { target: { value: "__typed__" } });
    fireEvent.change(screen.getByLabelText("Quién comparte: nombre"), { target: { value: "Anel" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({
      method: "POST",
      body: {
        kind: "ministry",
        date: "2026-11-20",
        time: "20:00",
        arrival: null,
        title: "Estudio «Daniel»",
        place: "Oasis Tlalpan",
        seats: [{ role: "encargado", name: "Emprendedores" }, { role: "comparte", name: "Anel" }],
      },
    });
  });

  it("warns, without refusing, when the new meeting's date already has one", () => {
    renderPlanner([ev({ date: "2026-11-14" })]);
    fireEvent.click(screen.getByRole("button", { name: "Nueva reunión" }));
    expect(screen.queryByText(/Ya hay una reunión ese día/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "2026-11-14" } });
    expect(screen.getByText(/Ya hay una reunión ese día/)).toBeTruthy();
  });

  it("a role's face is the first seat WITH a name, and the photo is that same person's", () => {
    const { container } = renderPlanner([
      ev({
        seats: [
          // A seat whose member is gone: no name. Its stray photo must never be drawn for Beto.
          { _key: "k0", role: "encargado", memberId: "gone", name: null, photo: "https://lh3.googleusercontent.com/a/stray", mine: false },
          { _key: "k1", role: "encargado", memberId: "m2", name: "Beto", photo: "https://lh3.googleusercontent.com/a/beto", mine: false },
        ],
      }),
    ]);
    const photos = [...container.querySelectorAll<HTMLElement>("[data-photo]")].map((el) => el.style.backgroundImage);
    expect(photos).toEqual(['url("https://lh3.googleusercontent.com/a/beto")']);
    expect(container.querySelector("[data-photo]")!.parentElement!.textContent).toBe("BE");
  });

  it("a typed seat opens as text and keeps its key; picking a pastor sends the member instead", async () => {
    renderPlanner([ev({ seats: [{ _key: "k1", role: "comparte", memberId: null, name: "Anel", photo: null, mine: false }], place: "Casa Fam Varela" })]);
    expect(screen.getByText("Casa Fam Varela")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    expect((screen.getByLabelText("Quién comparte: nombre") as HTMLInputElement).value).toBe("Anel");
    fireEvent.change(screen.getByLabelText("Quién comparte"), { target: { value: "m2" } });
    expect(screen.queryByLabelText("Quién comparte: nombre")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0].body.seats).toEqual([{ _key: "k1", role: "comparte", member: "m2" }]);
  });

  it("refuses a missing date before sending, and a save into another month goes to that month", async () => {
    renderPlanner([]);
    fireEvent.click(screen.getByRole("button", { name: "Nueva reunión" }));
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Elige la fecha.")).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "2026-12-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/jovenes/admin?mes=2026-12"));
    expect(refresh).not.toHaveBeenCalled();
    expect(calls[0].body.date).toBe("2026-12-05");
  });

  // Frank, 2026-12-10: the Christmas party falls on a Saturday and has its own program.
  it("a Saturday can be marked special: it is sent as a `ministry` meeting, and unmarked again", async () => {
    renderPlanner([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Crear" })[0]);
    const special = screen.getByRole("switch", { name: /Reunión especial/ });
    expect(special.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(special);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ method: "POST", body: { kind: "ministry", date: "2026-11-07" } });
  });

  it("a special Saturday opens marked, and unmarking it sends it back to `saturday`", async () => {
    renderPlanner([ev({ kind: "ministry", title: "Festejo" })]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    const special = screen.getByRole("switch", { name: /Reunión especial/ });
    expect(special.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(special);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { _rev: "rev-1", kind: "saturday" } });
  });

  it("offers no special switch on a day that is not a Saturday (it is always its own program there)", () => {
    renderPlanner([]);
    fireEvent.click(screen.getByRole("button", { name: /Nueva reunión/ }));
    expect(screen.queryByRole("switch", { name: /Reunión especial/ })).toBeNull();
  });

  it("edits through PATCH under the revision it read, keeping the seat's key", async () => {
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("switch", { name: /Publicada/ }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({
      url: `/api/ministries/jovenes/events/${TOKEN}`,
      method: "PATCH",
      body: { _rev: "rev-1", published: true, seats: [{ _key: "k1", role: "encargado", member: "m1" }] },
    });
  });

  // The clocks are the house time field (`DateField kind="time"`), not free text: a phone's
  // digits-only keyboard has no «:», and the native control cannot hold a malformed value at all.
  // What a malformed one would be told is pinned on the model (`saturdayProblem`).
  it("the clocks are the house time field, and a changed one is what gets sent", async () => {
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    const hora = screen.getByLabelText("Hora") as HTMLInputElement;
    const llegada = screen.getByLabelText("Llegada") as HTMLInputElement;
    expect([hora.type, hora.value, llegada.type, llegada.value]).toEqual(["time", "18:10", "time", "17:30"]);
    fireEvent.change(hora, { target: { value: "19:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0].body).toMatchObject({ time: "19:00", arrival: "17:30" });
  });

  it("refuses a clock that is not HH:mm, or one left half typed, before sending anything", async () => {
    // A value the native field cannot hold (it reached the form another way): the model's check.
    renderPlanner([ev({ time: "6pm" })]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("La hora debe ser HH:mm (por ejemplo 18:10).")).toBeTruthy();
    expect(calls).toEqual([]);
    cleanup();
    // «18:--»: the field reports "" and only the browser knows it is not empty (`badInput`).
    // Saving it as «no time» would silently drop the clock.
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    Object.defineProperty(screen.getByLabelText("Llegada"), "validity", { value: { badInput: true } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Completa la hora o bórrala.")).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("says the state of every row, published or not, and a failure in the dialog's own status", async () => {
    answer = { status: 403, body: { error: "No puedes editar este evento." } };
    renderPlanner([ev(), ev({ _id: "ministryEvent.b", date: "2026-11-14", published: true })]);
    expect(screen.getByText("Borrador")).toBeTruthy();
    expect(screen.getByText("Publicada")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]);
    // The sheet's title is the house one (an `h2`), with the date in words under it.
    expect(screen.getByRole("heading", { name: "Editar reunión" })).toBeTruthy();
    // The sheet says its date under the title (the card's own leaf reads it too, to a screen reader).
    expect(within(screen.getByRole("dialog")).getByText(/Sábado 7 de noviembre/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    // `CueDialogStatus` announces it: the refusal sits in an alert, not in a loose red line.
    expect((await screen.findByText("No puedes editar este evento.")).closest('[role="alert"]')).toBeTruthy();
  });

  it("a refusal keeps the editor open with the server's words, and refreshes nothing", async () => {
    answer = { status: 403, body: { error: "No puedes editar este evento." } };
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("No puedes editar este evento.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Guardar" })).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  // Review finding (PR C): a stale editor that stayed open saved over the newer meeting on the
  // second «Guardar». A 409 now closes it, says why, and refreshes.
  it("a stale save closes the editor with the reason and refreshes — no second save from the snapshot", async () => {
    answer = { status: 409, body: { error: "Alguien más cambió este evento; recarga." } };
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect((await screen.findAllByText(/Alguien más cambió este evento; recarga\. Ábrela de nuevo/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toHaveLength(1);
  });

  it("deletes only after the second tap, under the revision it read", async () => {
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Borrar reunión" }));
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Sí, borrar" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls).toEqual([{ url: `/api/ministries/jovenes/events/${TOKEN}`, method: "DELETE", body: { _rev: "rev-1" } }]);
  });

  it("a leader sees the table and can copy it, but gets no edit buttons", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderPlanner([ev()], false);
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Crear" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copiar para WhatsApp" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toContain("Encargado: Anel");
  });
});

describe("SaturdayPlanner: unsaved work and drafts (Fable review 2026-12-23)", () => {
  it("asks before losing a changed form, by «Cancelar» or Escape, and never over an untouched one", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPlanner([ev()]);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    const notes = screen.getByLabelText("Notas") as HTMLTextAreaElement;
    notes.focus();
    fireEvent.change(notes, { target: { value: "Traer sillas" } });
    fireEvent.keyDown(notes, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect((screen.getByLabelText("Notas") as HTMLTextAreaElement).value).toBe("Traer sillas");
    // Refusing to leave never moves the caret (ADR-0034).
    expect(document.activeElement).toBe(notes);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    confirm.mockRestore();
  });

  it("says a new meeting stayed a draft, and one saved published went out", async () => {
    renderPlanner([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Crear" })[0]);
    expect(screen.getByText("Borrador: todavía no la ve nadie")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Guardada como borrador: todavía no la ve nadie")).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "Crear" }))[0]);
    fireEvent.click(screen.getByRole("switch", { name: /Publicada/ }));
    expect(screen.getByText("La ven todos los pastores y se le avisa a quien tenga algo asignado")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Reunión creada y publicada")).toBeTruthy();
  });

  it("publishes a draft from its card, saying who is told first, under the revision the card shows", async () => {
    const far = "2999-11-02";
    render(
      <AdminProviders>
        <SaturdayPlanner month="2999-11" rows={saturdayRows("2999-11", [ev({ date: far, title: "Posada" })])} people={people} canEdit defaultDate={far} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Publicar Posada/ }));
    expect(calls).toEqual([]);
    expect(screen.getByText("La van a ver todos los pastores de Jóvenes, y se le avisa a cada quien que tenga algo asignado.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText("Reunión publicada")).toBeTruthy();
    expect(calls).toEqual([{ url: `/api/ministries/jovenes/events/${TOKEN}`, method: "PATCH", body: { _rev: "rev-1", published: true } }]);
    expect(screen.getByRole("button", { name: "Listo" }).getAttribute("aria-describedby")).toBeTruthy();
  });

  it("offers «Publicar» only on a draft, and never to someone who cannot edit", () => {
    renderPlanner([ev({ published: true })]);
    expect(screen.queryByRole("button", { name: /^Publicar/ })).toBeNull();
    cleanup();
    renderPlanner([ev()], false);
    expect(screen.queryByRole("button", { name: /^Publicar/ })).toBeNull();
  });
});

/** What a Saturday with one free line sends when nobody moved anything: the line, last. */
const LAST = ["part-alabanza", "part-oracion", "part-dinamica1", "part-dinamica2", "part-platica", "line-0"];

describe("ProgramEditor", () => {
  it("asks before losing a changed program, and an unchanged one just closes", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <AdminProviders>
        <ProgramEditor event={ev()} people={people} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Quién — línea 6")).toBeTruthy();
    confirm.mockRestore();
  });

  it("sends ONLY the program, under the revision it read, to the program route", async () => {
    render(
      <AdminProviders>
        <ProgramEditor event={ev()} people={people} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea" }));
    fireEvent.change(screen.getByPlaceholderText("Bienvenida, anuncios…"), { target: { value: "Oración" } });
    fireEvent.change(screen.getByLabelText("Quién — línea 6"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar programa" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls).toEqual([
      {
        url: `/api/ministries/jovenes/events/${TOKEN}/program`,
        method: "PATCH",
        body: { _rev: "rev-1", program: [{ label: "Oración", member: "m2" }], order: LAST },
      },
    ]);
  });

  // 2026-12-10: one moment of the program can have several people («Juego navideño», three).
  it("adds and removes more people on a free line, and refuses the same person twice", async () => {
    render(
      <AdminProviders>
        <ProgramEditor event={ev()} people={people} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea" }));
    fireEvent.change(screen.getByPlaceholderText("Bienvenida, anuncios…"), { target: { value: "Juego" } });
    // Nobody yet: there is no one to add beside.
    expect(screen.queryByRole("button", { name: "Agregar persona" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Quién — línea 6"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar persona" }));
    fireEvent.change(screen.getByLabelText("Persona 2 — línea 6"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar programa" }));
    expect(await screen.findByText("Juego: cada persona va una sola vez.")).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.change(screen.getByLabelText("Persona 2 — línea 6"), { target: { value: "m1" } });
    // A slot added and left empty is taken away before saving.
    fireEvent.click(screen.getByRole("button", { name: "Agregar persona" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar persona 3 de la línea 6" }));
    expect(screen.queryByLabelText("Persona 3 — línea 6")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Guardar programa" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ _rev: "rev-1", program: [{ label: "Juego", member: "m2", others: ["m1"] }], order: LAST });
  });

  // ADR-0090: the program's pickers carry the MEETING's day (nobody picks a date in this form).
  it("marks who is out on the meeting's day in a program line's picker", () => {
    render(
      <AdminProviders>
        <ProgramEditor event={ev()} people={[{ ...people[0], away: ["2026-11-07"] }, { ...people[1], away: ["2026-11-14"] }]} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea" }));
    const names = [...(screen.getByLabelText("Quién — línea 6") as HTMLSelectElement).options].map((o) => o.textContent);
    expect(names).toContain("Anel · no disponible");
    expect(names).toContain("Beto");
  });

  // Plan 2026-11-10 P7: program lines keep members only — a typed name there would be dropped.
  it("offers no typed name on a program line", () => {
    render(
      <AdminProviders>
        <ProgramEditor event={ev()} people={people} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea" }));
    expect(screen.queryByRole("option", { name: "Escribir un nombre…" })).toBeNull();
  });
});

describe("ProgramEditor: the order of the program (ADR-0104)", () => {
  const free = (_key: string, label: string) => ({ _key, label, memberId: null, name: null, photo: null, mine: false, note: null, part: null, music: null, helpers: null, second: null });
  const meeting = () => ev({ program: [free("f1", "Bienvenida"), free("f2", "Anuncios")] });
  const open = (e = meeting()) => {
    render(
      <AdminProviders>
        <ProgramEditor event={e} people={people} />
      </AdminProviders>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
  };
  const listed = () => within(screen.getByRole("region", { name: "Orden del programa" })).getAllByRole("listitem").map((r) => r.textContent!.replace(/^\d+/, ""));
  const press = (name: string, times: number) => {
    for (let i = 0; i < times; i++) fireEvent.click(screen.getByRole("button", { name }));
  };

  it("Frank's case, with the arrows: the welcome first, the announcements after the prayer", async () => {
    open();
    expect(listed()).toEqual(["Alabanza", "Oración", "Dinámica 1", "Dinámica 2", "Plática", "Bienvenida", "Anuncios"]);
    press("Subir Bienvenida", 5);
    press("Subir Anuncios", 3);
    expect(listed()).toEqual(["Bienvenida", "Alabanza", "Oración", "Anuncios", "Dinámica 1", "Dinámica 2", "Plática"]);
    expect(screen.getByText("Anuncios: lugar 4 de 7").getAttribute("role")).toBe("status");
    // The forms below say the same place.
    expect(screen.getByLabelText("Quién — línea 1")).toBeTruthy();
    expect(screen.getByLabelText("Quién — línea 4")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Guardar programa" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({
      _rev: "rev-1",
      program: [{ _key: "f1", label: "Bienvenida", others: [] }, { _key: "f2", label: "Anuncios", others: [] }],
      order: ["line-0", "part-alabanza", "part-oracion", "line-1", "part-dinamica1", "part-dinamica2", "part-platica"],
    });
  });

  it("the ends go no further, and keep the focus they had", () => {
    open();
    const up = screen.getByRole("button", { name: "Subir Oración" });
    up.focus();
    fireEvent.click(up);
    expect(listed()[0]).toBe("Oración");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Subir Oración" }));
    press("Subir Oración", 1);
    expect(listed()[0]).toBe("Oración");
  });

  it("opens in the meeting's own order; only moving a step already asks before closing", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    open(ev({ program: [free("f1", "Bienvenida")], programOrder: ["f1", "part-alabanza"] }));
    expect(listed()).toEqual(["Bienvenida", "Alabanza", "Oración", "Dinámica 1", "Dinámica 2", "Plática"]);
    press("Bajar Bienvenida", 1);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  it("a line removed leaves the list, and the one after it keeps its own form", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Quitar línea 6" }));
    expect(listed()).toEqual(["Alabanza", "Oración", "Dinámica 1", "Dinámica 2", "Plática", "Anuncios"]);
    press("Subir Anuncios", 5);
    fireEvent.click(screen.getByRole("button", { name: "Guardar programa" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toMatchObject({ program: [{ _key: "f2", label: "Anuncios" }], order: ["line-0", "part-alabanza", "part-oracion", "part-dinamica1", "part-dinamica2", "part-platica"] });
  });
});

describe("ProgramEditor after a stale save", () => {
  it("closes, and the next open sends the NEW revision with the refreshed lines", async () => {
    answer = { status: 409, body: { error: "Alguien más cambió este evento; recarga." } };
    const view = (e: MinistryEventView) => (
      <AdminProviders>
        <ProgramEditor event={e} people={people} />
      </AdminProviders>
    );
    const { rerender } = render(view(ev()));
    fireEvent.click(screen.getByRole("button", { name: "Editar programa" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar programa" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // Closed for real: the dialog's body is gone, not just its button busy.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // The refresh brings the other person's line under a new revision.
    answer = { status: 200, body: { ok: true, id: "x", rev: "rev-3" } };
    rerender(view(ev({ rev: "rev-2", program: [{ _key: "l9", label: "Dinámica", memberId: null, name: null, photo: null, mine: false, note: null, part: null, music: null, helpers: null, second: null }] })));
    fireEvent.click(await screen.findByRole("button", { name: "Editar programa" }));
    fireEvent.click(await screen.findByRole("button", { name: "Guardar programa" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body).toEqual({ _rev: "rev-2", program: [{ _key: "l9", label: "Dinámica", others: [] }], order: LAST });
  });
});

describe("writeMessage", () => {
  it("shows the server's Spanish refusal, maps a code, and never shows a raw code", () => {
    expect(writeMessage(403, { error: "No puedes editar este evento." })).toBe("No puedes editar este evento.");
    expect(writeMessage(400, { error: "invalid_member" })).toContain("ya no está en Jóvenes");
    expect(writeMessage(400, { error: "invalid_kind" })).toBe("No se pudo guardar. Intenta de nuevo.");
    expect(writeMessage(400, { error: "toString" })).toBe("No se pudo guardar. Intenta de nuevo.");
    expect(writeMessage(401, null)).toBe("Tu sesión terminó; vuelve a entrar.");
    expect(writeMessage(400, { error: "invalid_place" })).toContain("lugar");
    expect(writeMessage(400, { error: "invalid_seats" })).toContain("personas");
    expect(writeMessage(400, { error: "invalid_date" })).toBe("Elige la fecha.");
    // The writer's 1–3 bound on a groups audience, in the form's own words (T5a).
    expect(writeMessage(400, { error: "invalid_audience" })).toBe("Elige hasta tres grupos; para todos, usa una reunión de todo Jóvenes.");
  });
});
