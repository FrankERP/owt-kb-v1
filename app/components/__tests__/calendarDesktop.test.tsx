/** @vitest-environment jsdom */
// The Calendario from `lg`: the list and the service side by side, no dialog over the list; the keyboard;
// and one month with the services written in it. The phone's path is `agendaView.test.tsx`'s.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";

installMotionTestEnv();
vi.mock("@/app/context/PlayerContext", () => ({ usePlayer: () => ({ openSheet: vi.fn() }) }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { name: "Anel", alias: "Ani", role: "member" } } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
const seen = vi.hoisted(() => vi.fn());
vi.mock("../recordServiceView", () => ({ recordServiceView: seen }));

import CalendarView, { type ActiveDay } from "../CalendarView";
import { rowAfter } from "../../utils/agenda";

const narrow = window.matchMedia;
beforeAll(async () => { await import("@/app/components/ui/motionFeatures"); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 8, 16, 9, 0, 0));
  seen.mockReset();
  window.matchMedia = ((q: string) => ({ ...narrow(q), matches: q === "(min-width: 1024px)" })) as typeof window.matchMedia;
});
afterEach(() => { cleanup(); vi.useRealTimers(); window.matchMedia = narrow; window.history.replaceState(null, "", "/"); });

const ACTIVE: Record<string, ActiveDay[]> = {
  "2026-09-20": [
    { day: "Domingo", date: "2026-09-20", serviceId: "sun-20", leads: ["Beto"] },
    { day: "Noche de alabanza", date: "2026-09-20", serviceId: "sp-20", roleId: "sp-20", time: "19:00", leads: ["Ani"] },
  ],
  "2026-09-27": [{ day: "Domingo", date: "2026-09-27", serviceId: "sun-27", leads: ["Suri"] }],
};
const EARLIER: Record<string, ActiveDay[]> = { "2026-09-06": [{ day: "Domingo", date: "2026-09-06", serviceId: "sun-06", leads: ["Ani"] }] };

type Props = Partial<Parameters<typeof CalendarView>[0]>;
const page = (props: Props = {}) => (
  <MotionProvider><CueDialogProvider><ToastProvider>
    <CalendarView activeDays={ACTIVE} earlierDays={EARLIER} todayStr="2026-09-16" {...props} />
  </ToastProvider></CueDialogProvider></MotionProvider>
);
const mount = (props: Props = {}) => {
  if (props.openDay) window.history.replaceState(null, "", `/schedule?d=${props.openDay}`);
  return render(page(props));
};
/** A window whose width can change while the page is open. */
function resizable() {
  let wide = true;
  const listeners = new Set<() => void>();
  window.matchMedia = ((q: string) => ({
    ...narrow(q),
    get matches() { return wide && q === "(min-width: 1024px)"; },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  })) as unknown as typeof window.matchMedia;
  return () => act(() => { wide = false; listeners.forEach((fn) => fn()); });
}
const rows = () => screen.getAllByRole("link").filter((a) => a.hasAttribute("data-row"));
const pane = () => screen.getByRole("region", { name: /de septiembre$/ });

describe("the list and the service", () => {
  it("draws the next service beside the list, and marks its row", () => {
    mount();
    expect(pane().getAttribute("aria-label")).toBe("Domingo, Domingo 20 de septiembre");
    expect(rows().map((r) => r.getAttribute("aria-current"))).toEqual(["true", null, null]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a press shows that ONE service, not its whole day, and covers nothing", () => {
    mount();
    fireEvent.click(rows()[1], { detail: 1 });
    expect(pane().getAttribute("aria-label")).toContain("Noche de alabanza");
    expect(within(pane()).queryByText("Beto")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    // A pointer leaves the focus where it was; only Enter moves it.
    expect(document.activeElement).not.toBe(pane());
  });

  it("↓ and ↑ walk the rows without opening, Enter opens and goes in, Esc comes back to the row", () => {
    mount();
    rows()[0].focus();
    fireEvent.keyDown(rows()[0], { key: "ArrowDown" });
    fireEvent.keyDown(rows()[1], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[2]);
    expect(pane().getAttribute("aria-label")).toContain("20 de septiembre");
    fireEvent.click(rows()[2], { detail: 0 }); // what a browser sends for Enter on a link
    expect(document.activeElement).toBe(pane());
    expect(pane().getAttribute("aria-label")).toContain("27 de septiembre");
    fireEvent.keyDown(pane(), { key: "Escape" });
    expect(document.activeElement).toBe(rows()[2]);
  });

  it("a link to one service of a day opens that one", () => {
    mount({ openDay: "2026-09-20", openService: "sp-20" });
    expect(pane().getAttribute("aria-label")).toContain("Noche de alabanza");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("coming back to a page Next kept does not open again the day whose link was let go", () => {
    window.history.replaceState(null, "", "/schedule");
    render(page({ openDay: "2026-09-27" }));
    expect(pane().getAttribute("aria-label")).toContain("20 de septiembre");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports only what it draws as seen", () => {
    mount();
    expect(seen.mock.calls).toEqual([["sun-20"]]);
  });

  it("a browsed month reports nothing until a row is chosen, the one already drawn included", () => {
    mount({ viewMonth: "2026-09" });
    expect(pane().getAttribute("aria-label")).toContain("20 de septiembre");
    expect(seen.mock.calls.flat().filter(Boolean)).toEqual([]);
    fireEvent.click(rows()[0], { detail: 1 });
    expect(seen.mock.calls.flat().filter(Boolean)).toEqual(["sun-20"]);
  });

  it("another service starts at its top", () => {
    mount();
    pane().scrollTop = 300;
    fireEvent.click(rows()[2], { detail: 1 });
    expect(pane().scrollTop).toBe(0);
  });

  it("a press puts the focus on its row, for the arrows, as Safari does not", () => {
    mount();
    fireEvent.click(rows()[1], { detail: 1 });
    expect(document.activeElement).toBe(rows()[1]);
  });

  it("a window made narrow shows the service chosen last, not the one the page arrived on", () => {
    const shrink = resizable();
    mount({ openDay: "2026-09-20", openService: "sp-20" });
    fireEvent.click(rows()[2], { detail: 1 });
    shrink();
    expect(screen.getAllByRole("dialog")).toEqual([screen.getByRole("dialog", { name: "Domingo 27 de septiembre" })]);
  });

  it("a link pressed with the calendar already open goes to its day, and again after another was chosen", () => {
    const { rerender } = mount();
    const follow = () => {
      window.history.replaceState(null, "", "/schedule?d=2026-09-27");
      rerender(page({ openDay: "2026-09-27" }));
    };
    follow();
    expect(pane().getAttribute("aria-label")).toContain("27 de septiembre");
    fireEvent.click(rows()[0], { detail: 1 });
    expect(window.location.search).toBe("");
    expect(pane().getAttribute("aria-label")).toContain("20 de septiembre");
    follow();
    expect(pane().getAttribute("aria-label")).toContain("27 de septiembre");
  });

  it("on a phone nothing is drawn beside the list, nor reported as seen", () => {
    window.matchMedia = narrow;
    mount();
    expect(seen).not.toHaveBeenCalled();
    fireEvent.click(rows()[0], { detail: 0 });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("one big month", () => {
  const month = async () => {
    mount();
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Mes" })); });
    return screen.getByRole("region", { name: "Septiembre 2026" });
  };

  it("writes each service in its day, its hour and the reader's seat, days already gone included", async () => {
    const board = await month();
    const links = within(board).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/?service=sun-06", "/?service=sun-20", "/?service=sp-20", "/?service=sun-27"]);
    expect(links[0].getAttribute("aria-label")).toBe("Domingo, domingo, 6 de septiembre, 11:00, te tocó: Lead");
    expect(links[2].textContent).toBe("Noche de alabanza19:00Tú · Lead");
    expect(links[1].textContent).not.toContain("Tú");
    expect(screen.queryByRole("region", { name: "Octubre 2026" })).toBeNull();
  });

  it("a weekend service reads «Alabanza» to someone in more than one ministry; a special keeps its name", async () => {
    mount({ ministryView: "all" });
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Mes" })); });
    const links = within(screen.getByRole("region", { name: "Septiembre 2026" })).getAllByRole("link");
    expect(links.map((a) => a.textContent!.split(/\d/)[0])).toEqual(["Alabanza", "Alabanza", "Noche de alabanza", "Alabanza"]);
    expect(links[1].getAttribute("aria-label")).toBe("Alabanza, domingo, 20 de septiembre, 11:00");
  });

  it("offers no link to a Kids Sunday that has gone by, whose page lists only the ones to come", async () => {
    const kids = { seats: [] };
    mount({
      activeDays: { "2026-09-27": [{ day: "Oasis Kids", date: "2026-09-27", kids }] },
      earlierDays: { "2026-09-06": [{ day: "Oasis Kids", date: "2026-09-06", kids }] },
    });
    expect(within(pane()).getByRole("button", { name: "Copiar enlace" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Mes" })); });
    fireEvent.click(screen.getByRole("link", { name: /6 de septiembre/ }));
    const dialog = screen.getByRole("dialog", { name: "Domingo 6 de septiembre" });
    expect(within(dialog).queryByRole("button", { name: "Copiar enlace" })).toBeNull();
    expect(within(dialog).getByRole("link", { name: "Ver Oasis Kids" }).getAttribute("href")).toBe("/kids");
  });

  it("the agenda does not list the days already gone", () => {
    mount();
    expect(rows().map((r) => r.dataset.date)).toEqual(["2026-09-20", "2026-09-20", "2026-09-27"]);
  });

  it("opens the service pressed, alone, in the dialog", async () => {
    const board = await month();
    fireEvent.click(within(board).getAllByRole("link")[0]);
    const dialog = screen.getByRole("dialog", { name: "Domingo 6 de septiembre" });
    expect(within(dialog).getByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  });
});

describe("rowAfter", () => {
  it("stops at both ends and ignores every other key", () => {
    expect([rowAfter("ArrowDown", 2, 3), rowAfter("ArrowUp", 0, 3), rowAfter("Home", 2, 3), rowAfter("End", 0, 3)]).toEqual([2, 0, 0, 2]);
    expect([rowAfter("ArrowDown", -1, 3), rowAfter("a", 1, 3)]).toEqual([null, null]);
  });
});
