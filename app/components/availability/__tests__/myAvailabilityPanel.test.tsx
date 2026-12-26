/** @vitest-environment jsdom */
//
// The availability host's own shape (R3 F3): the calendar IS the page now
// (`/me/disponibilidad`), so the grid is no longer behind a «Ver calendario»
// disclosure and there is no second surface — the weekend pills and the
// Desde/Hasta fields retired with F3, leaving one way to mark a date.
//
// What is pinned here is exactly that: the grid is mounted on first render, the
// retired affordances are gone, and «Repetir…» — the host's one remaining
// disclosure — still toggles. Since design pass C (2026-10-22) the host also
// owns the mode («Marcar días» ⇄ «Listo», `MarkDaysButton`) and «Guardar» is a
// sticky bar that exists only while something is dirty. The edits themselves go through the single
// `useAvailability` the host owns, which is why this renders the host rather
// than the grid (`availabilityCalendarConflict.test.tsx` pins the save).

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import MyAvailabilityPanel from "../MyAvailabilityPanel";

const toastMock = vi.fn();
vi.mock("@/app/components/ui/Toast", () => ({
  useToast: () => ({ toast: toastMock, dismiss: vi.fn() }),
}));

installMotionTestEnv();
beforeAll(async () => { await import("@/app/components/ui/motionFeatures"); });

beforeEach(() => {
  // Wednesday 9 September 2026 — the first visible page is Septiembre–Noviembre.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-09T12:00:00-06:00"));
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function renderPanel() {
  return render(
    <MotionProvider>
      <MyAvailabilityPanel initialRev="rev-1" initialDates={[]} initialNotes={[]} />
    </MotionProvider>,
  );
}

describe("MyAvailabilityPanel — one surface (R3 F3)", () => {
  it("renders the grid open, with no «Ver calendario» disclosure to find first", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: "Ver calendario" })).toBeNull();
    expect(screen.getByRole("button", { name: "Marcar días" })).toBeTruthy();
    expect(screen.getByText("Septiembre 2026")).toBeTruthy();
  });

  it("offers none of the retired range surfaces", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: "Rango…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rango por fechas" })).toBeNull();
    expect(screen.queryByLabelText("Desde")).toBeNull();
    expect(screen.queryByLabelText("Hasta")).toBeNull();
    // The weekend pills went with them: no VIE/SÁB/DOM toggles anywhere.
    expect(screen.queryByRole("button", { name: /^VIE$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^SÁB$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^DOM$/ })).toBeNull();
  });

  it("«Repetir…» is the host's one disclosure, and it still toggles", () => {
    renderPanel();
    const recur = screen.getByRole("button", { name: "Repetir…" });
    expect(recur.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(recur);
    expect(recur.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(recur);
    expect(recur.getAttribute("aria-expanded")).toBe("false");
  });

  it("counts the dates it was rendered with, and shows no save bar until an edit", () => {
    render(
      <MotionProvider>
        <MyAvailabilityPanel initialRev="rev-1" initialDates={["2026-09-20", "2026-10-04"]} initialNotes={[]} />
      </MotionProvider>,
    );
    // The lede's live count (the «millones» pass): «2 días marcados · el viernes es ensayo».
    expect(screen.getByText(/2 días marcados/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
    expect(document.querySelector("[data-availability-save-bar]")).toBeNull();
  });

  it("a Jóvenes pastor's calendar: no rehearsal line, the meeting's dot in the legend and in the day's label", () => {
    const { rerender } = render(
      <MotionProvider>
        <MyAvailabilityPanel initialRev="rev-1" initialDates={[]} services={{ "2026-09-19": ["sat"] }} />
      </MotionProvider>,
    );
    // Alabanza's calendar, as it was: the rehearsal line, three dots in the legend.
    expect(screen.getByText(/el viernes es ensayo/)).toBeTruthy();
    expect(screen.queryByText("Jóvenes")).toBeNull();
    expect(screen.getByRole("button", { name: /19 de septiembre.*, hay servicio$/ })).toBeTruthy();

    rerender(
      <MotionProvider>
        <MyAvailabilityPanel
          initialRev="rev-1"
          initialDates={[]}
          rehearsal={false}
          services={{ "2026-09-19": ["sat", "jovenes"], "2026-09-20": ["jovenes"] }}
        />
      </MotionProvider>,
    );
    expect(screen.queryByText(/el viernes es ensayo/)).toBeNull();
    expect(screen.getByText("Jóvenes")).toBeTruthy();
    expect(screen.getByRole("button", { name: /19 de septiembre.*, hay servicio, hay reunión de Jóvenes$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /20 de septiembre[^,]*, hay reunión de Jóvenes$/ })).toBeTruthy();
  });

  it("tells a Jóvenes pastor that whoever plans there sees these days, and nobody else (ADR-0090)", () => {
    const { rerender } = renderPanel();
    expect(screen.queryByText(/Quien planea en Jóvenes/)).toBeNull();
    rerender(
      <MotionProvider>
        <MyAvailabilityPanel initialRev="rev-1" initialDates={[]} initialNotes={[]} seenByJovenesPlanners />
      </MotionProvider>,
    );
    expect(screen.getByText("Quien planea en Jóvenes ve estos días, sin tu nota.")).toBeTruthy();
  });

  it("«Marcar días» becomes «Listo» and arms the grid; the mode is the host's", () => {
    renderPanel();
    const mark = screen.getByRole("button", { name: "Marcar días" });
    expect(mark.getAttribute("aria-pressed")).toBe("false");
    const months = document.getElementById("availability-months")!;
    expect(months.style.touchAction).toBe("");
    fireEvent.click(mark);
    const done = screen.getByRole("button", { name: "Listo" });
    expect(done.getAttribute("aria-pressed")).toBe("true");
    expect(months.style.touchAction).toBe("pan-y");
    expect(screen.getByText(/Mantén presionado y arrastra/)).toBeTruthy();
    fireEvent.click(done);
    expect(screen.getByRole("button", { name: "Marcar días" })).toBeTruthy();
    // One hint line in both states, so the flip never shifts the months.
    expect(screen.queryByText(/Mantén presionado y arrastra/)).toBeNull();
    expect(screen.getByText(/Toca «Marcar días»/)).toBeTruthy();
  });

  it("«Listo» closes an open note in the same update it leaves the mode", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Marcar días" }));
    const months = document.getElementById("availability-months")!;
    const card = screen.getByText("Octubre 2026").closest("div")!;
    const cell = Array.from(card.querySelectorAll("button")).find((b) => b.textContent?.trim() === "4")!;
    document.elementFromPoint = () => cell;
    fireEvent.pointerDown(months, { pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(months, { pointerId: 1, clientX: 10, clientY: 10 });
    expect(screen.queryByPlaceholderText(/razón/i)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Listo" }));
    expect(screen.queryByPlaceholderText(/razón/i)).toBeNull();
  });

  it("an edit raises the save bar with its count, and «Guardar» sits in it", () => {
    render(
      <MotionProvider>
        <MyAvailabilityPanel initialRev="rev-1" initialDates={["2026-09-20"]} initialNotes={[]} />
      </MotionProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Marcar días" }));
    const months = document.getElementById("availability-months")!;
    const card = screen.getByText("Octubre 2026").closest("div")!;
    const cell = Array.from(card.querySelectorAll("button")).find((b) => b.textContent?.trim() === "4")!;
    document.elementFromPoint = () => cell;
    fireEvent.pointerDown(months, { pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(months, { pointerId: 1, clientX: 10, clientY: 10 });

    const bar = document.querySelector("[data-availability-save-bar]")!;
    expect(bar).not.toBeNull();
    // Sticky above the phone tab bar, like every other fixed-bottom surface.
    expect(bar.className).toContain("bottom-[var(--bottom-nav-h,0px)]");
    expect(bar.textContent).toContain("1 cambio sin guardar");
    expect(bar.querySelector("button")?.textContent).toBe("Guardar");
    // The amber eyebrow it replaced is gone.
    expect(screen.queryByText("Cambios sin guardar")).toBeNull();
  });

  it("the pressed button carries the save: progress, «Guardado» once the server answers, then the bar goes", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Repetir…" }));
    fireEvent.click(screen.getByRole("button", { name: "Marcar" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(screen.getByRole("button", { name: "Guardando…" })).toBeTruthy();
    expect(screen.queryByText("Guardado")).toBeNull();

    await act(async () => {
      answer(new Response(JSON.stringify({ _rev: "rev-2", unavailableDates: [], unavailabilityNotes: [] }), { status: 200 }));
    });
    expect(screen.getByRole("button", { name: "Guardado" })).toBeTruthy();
    expect(document.querySelector("[data-availability-save-bar] [role=status]")!.textContent).toBe("Guardado");
    expect(toastMock).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1600); });
    expect(document.querySelector("[data-availability-save-bar]")).toBeNull();
  });
});
