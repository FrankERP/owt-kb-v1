/** @vitest-environment jsdom */
// The run-sheet card (R1 Task 6, spec §12.1/§18/§19.2). What is asserted here is
// the contract Task 7 composes against: the header reads `DÍA · fecha` with no
// eyebrow, the countdown replaces the `Próximo` pill, `hero` carries the one
// Ensayar, rows show BPM, and `wide` puts the two sections side by side.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import type { SetlistSong } from "@/app/utils/interface";

installMotionTestEnv();

// A STABLE spy: the long-press cases assert that a press opens no sheet, which a
// fresh `vi.fn()` per render could never show.
const openSheet = vi.fn();
vi.mock("@/app/context/PlayerContext", () => ({ usePlayer: () => ({ openSheet }) }));
// Mutable so a test can seat a different session alias — the F1 refactor's guard
// needs one seated on an instrument, same pattern as `agendaView.test.tsx`.
let mockUser: { name?: string; alias?: string; role?: string } = { name: "Anel", alias: "Ani", role: "member" };
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: mockUser } }),
}));

import { DayCard, type DayCardProps } from "../DayCard";

const song = (id: string, extra: Partial<SetlistSong> = {}): SetlistSong =>
  ({ _id: id, title: `Canción ${id}`, author: "Oasis", slug: { current: id }, timeSig: "4/4", bpm: "", key: "G", play_key: "G", ...extra }) as SetlistSong;

function mount(props: Partial<DayCardProps> = {}) {
  return render(
    <MotionProvider>
      <ToastProvider>
        <CueDialogProvider>
          <DayCard day="Domingo" date="2026-09-13" setlist={{ week: "2026-09-13", songs: [song("s1")] }} leads={["Anel"]} {...props} />
        </CueDialogProvider>
      </ToastProvider>
    </MotionProvider>,
  );
}

afterEach(() => {
  cleanup();
  openSheet.mockClear();
  vi.useRealTimers();
  mockUser = { name: "Anel", alias: "Ani", role: "member" };
});

describe("DayCard", () => {
  it("heads the card with the day and its short date, and no `Servicio` eyebrow", () => {
    mount();
    const heading = screen.getByRole("heading", { level: 3 });
    // jsdom's ICU renders es-MX `month: short` as "13 sep"; only the day number
    // is stable across ICU builds, so the month is matched case-insensitively.
    expect(heading.textContent).toMatch(/Domingo\s*·\s*13\s*sep/i);
    expect(screen.queryByText("Servicio")).toBeNull();
    expect(screen.queryByText("Próximo")).toBeNull();
  });

  it("shows the set's time after the date, and nothing when there is none", () => {
    mount({ day: "Campamento · Alabanza", time: "18:45" });
    expect(screen.getByRole("heading", { level: 3 }).textContent).toMatch(/Campamento · Alabanza\s*·\s*13\s*sep\s*·\s*18:45/i);
    cleanup();
    mount({ day: "Campamento · Alabanza" });
    expect(screen.getByRole("heading", { level: 3 }).textContent).not.toMatch(/\d\d:\d\d/);
  });

  it("counts down to the next service instead of labelling it", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 11, 9, 0, 0)); // 2026-09-11 local
    mount({ isNext: true });
    expect(screen.getByText("En 2 días")).toBeTruthy();
  });

  it("D — the next service's pill carries the start time: a weekend at the team's standing hour", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 11, 9, 0, 0));
    const { container } = mount({ isNext: true });
    expect(container.textContent).toContain("En 2 días · 11:00");
    cleanup();
    expect(mount({ isNext: true, day: "Sábado", date: "2026-09-12" }).container.textContent).toContain("Mañana · 18:00");
  });

  it("D — a special's own time is in the heading already, so the pill does not repeat it", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 11, 9, 0, 0));
    const { container } = mount({ isNext: true, day: "Campamento", roleId: "r1", time: "18:45" });
    expect(screen.getByRole("heading", { level: 3 }).textContent).toMatch(/18:45/);
    expect(container.textContent).toContain("En 2 días");
    expect(container.textContent).not.toContain("En 2 días · 18:45");
    // An untimed special is all-day: no clock anywhere.
    cleanup();
    expect(mount({ isNext: true, day: "Campamento", roleId: "r1" }).container.textContent).not.toMatch(/\d\d:\d\d/);
  });

  it("shows no countdown on a card that is not the next service", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 11, 9, 0, 0));
    mount();
    expect(screen.queryByText("En 2 días")).toBeNull();
  });

  describe("D — «Mensaje para el equipo» folds to three lines", () => {
    const note = "Mensaje del Pastor: la plática es de la Justicia.\nSubirían cuando empiezo a narrar la escena.";
    // jsdom lays nothing out, so the clamped paragraph's overflow is staged on
    // the prototype: `scrollHeight` beyond `clientHeight` is the fourth line.
    function stageOverflow(overflowing: boolean) {
      Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 60 });
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => (overflowing ? 120 : 60) });
    }
    afterEach(() => {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
    });

    it("clamps the note and offers «Leer todo» only when a fourth line exists", () => {
      stageOverflow(true);
      mount({ setlist: { week: "2026-09-13", songs: [song("s1")], team_notes: note } });
      const text = screen.getByText(/Mensaje del Pastor/);
      expect(text.className).toContain("line-clamp-3");
      const toggle = screen.getByRole("button", { name: "Leer todo" });
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(toggle.getAttribute("aria-controls")).toBe(text.id);
      fireEvent.click(toggle);
      expect(text.className).not.toContain("line-clamp-3");
      expect(screen.getByRole("button", { name: "Leer menos" }).getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(screen.getByRole("button", { name: "Leer menos" }));
      expect(text.className).toContain("line-clamp-3");
    });

    it("arrives folded again when the same card is handed another day's note", () => {
      stageOverflow(true);
      const card = (team_notes: string) => (
        <MotionProvider>
          <ToastProvider>
            <CueDialogProvider>
              <DayCard day="Domingo" date="2026-09-13" setlist={{ week: "2026-09-13", songs: [song("s1")], team_notes }} leads={["Anel"]} />
            </CueDialogProvider>
          </ToastProvider>
        </MotionProvider>
      );
      // `CalendarView` keys its cards by index: the Saturday card's instance is
      // reused for Sunday, and Sunday's note must not inherit Saturday's «Leer todo».
      const { rerender } = render(card(note));
      fireEvent.click(screen.getByRole("button", { name: "Leer todo" }));
      expect(screen.getByText(/Mensaje del Pastor/).className).not.toContain("line-clamp-3");
      rerender(card("Otro domingo, otra nota del pastor, igual de larga."));
      expect(screen.getByText(/Otro domingo/).className).toContain("line-clamp-3");
      expect(screen.getByRole("button", { name: "Leer todo" })).toBeTruthy();
    });

    it("grows no toggle for a note that already fits", () => {
      stageOverflow(false);
      mount({ setlist: { week: "2026-09-13", songs: [song("s1")], team_notes: note } });
      expect(screen.getByText(/Mensaje del Pastor/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Leer/ })).toBeNull();
    });
  });

  it("shows the pastor's message to everyone, in its own box ABOVE the team note (ADR-0065, 2026-10-24)", () => {
    const { container } = mount({
      pastorMessage: "Efesios 2: por gracia",
      setlist: { week: "2026-09-13", songs: [song("s1")], team_notes: "Lleguen 8:30" },
    });
    const titles = Array.from(container.querySelectorAll("section > p:first-child")).map((p) => p.textContent);
    expect(titles.indexOf("Mensaje del pastor")).toBeGreaterThan(-1);
    expect(titles.indexOf("Mensaje del pastor")).toBeLessThan(titles.indexOf("Mensaje para el equipo"));
    expect(screen.getByText("Efesios 2: por gracia")).toBeTruthy();
  });

  it("draws no pastor's box when there is none", () => {
    mount({ pastorMessage: null, setlist: { week: "2026-09-13", songs: [song("s1")], team_notes: "Lleguen 8:30" } });
    expect(screen.queryByText("Mensaje del pastor")).toBeNull();
  });

  it("gives a hero card ONE Ensayar and drops the inline practice pill", () => {
    mount({ hero: true });
    expect(screen.getAllByRole("button", { name: /Ensayar/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Practicar/ })).toBeNull();
  });

  describe("ADR-0070 — the hero is a run sheet, not a card", () => {
    it("draws no day heading and no countdown pill, but one identity line — the greeting band names the member's OWN next service, not always this one", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 8, 11, 9, 0, 0));
      const { container } = mount({ hero: true, isNext: true });
      expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
      expect(container.textContent).not.toContain("En 2 días");
      // No panel, no rail: the sheet sits straight on the page.
      expect(container.querySelector(".brand-surface")).toBeNull();
      expect(container.querySelector(".w-\\[3px\\]")).toBeNull();
      // Day · date · the weekend's standing hour, in muted body type, then Ensayar.
      expect(container.querySelector("p.font-body")?.textContent).toMatch(/Domingo\s*·\s*13\s*sep\s*·\s*11:00/i);
      expect(container.querySelector("button")?.textContent).toMatch(/Ensayar/);
      cleanup();
      // A special carries its own clock; an untimed one has none.
      expect(mount({ hero: true, day: "Campamento", roleId: "r1", time: "18:45" }).container.querySelector("p.font-body")?.textContent).toMatch(/Campamento\s*·\s*13\s*sep\s*·\s*18:45/i);
      cleanup();
      expect(mount({ hero: true, day: "Campamento", roleId: "r1" }).container.querySelector("p.font-body")?.textContent).not.toMatch(/\d\d:\d\d/);
    });

    it("titles the team «Equipo» in the sheet's small caps, and labels its sections in sentence-case body type", () => {
      mount({ hero: true, instruments: [{ label: "Keys", person: "Gali" }] });
      const equipo = screen.getByRole("heading", { level: 4, name: "Equipo" });
      expect(equipo.className).toContain("uppercase");
      const banda = screen.getAllByText(/^Banda/)[0];
      expect(banda.className).toContain("text-[17px]");
      expect(banda.className).not.toContain("uppercase");
      // An ordinary card keeps the tracked small caps and no «Equipo» title.
      cleanup();
      mount({ instruments: [{ label: "Keys", person: "Gali" }] });
      expect(screen.queryByRole("heading", { level: 4, name: "Equipo" })).toBeNull();
      expect(screen.getAllByText(/^Banda/)[0].className).toContain("uppercase");
    });

    it("`sheet` without `hero` is the same rendering minus the head — no identity line, no Ensayar", () => {
      const { container } = mount({ sheet: true });
      expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
      expect(screen.queryByRole("button", { name: /Ensayar/ })).toBeNull();
      expect(container.textContent).not.toMatch(/13\s*sep/i);
      expect(container.querySelector(".brand-surface")).toBeNull();
      expect(screen.getByRole("heading", { level: 4, name: "Setlist" }).className).toContain("tracking-[0.22em]");
    });

    it("sets a sheet row as display number · 17 px title · artist on its own line · key pill", () => {
      mount({ hero: true, setlist: { week: "2026-09-13", songs: [song("s1", { author: "Oasis Worship" })] } });
      const row = screen.getByRole("button", { name: /Canción s1/ });
      expect(row.querySelector(".font-display")?.textContent).toBe("1");
      expect(screen.getByText("Canción s1").className).toContain("text-[17px]");
      const author = screen.getByText("Oasis Worship");
      expect(author.className).toContain("block");
      expect(author.className).not.toContain("hidden");
      expect(screen.getByText("G").className).toContain("rounded-full");
    });
  });

  it("keeps the inline practice pill on an ordinary card", () => {
    mount();
    expect(screen.getByRole("button", { name: /Practicar/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ensayar/ })).toBeNull();
  });

  it("carries the BPM after the key, and nothing at all when the song has none", () => {
    // Both halves in one case on purpose: a row with no BPM must not render an
    // empty column, and the assertion is only worth anything next to a row that
    // does render one.
    mount({ setlist: { week: "2026-09-13", songs: [song("s1"), song("s2", { bpm: "144" })] } });
    const [blank, withBpm] = screen.getAllByRole("listitem");
    expect(within(blank).queryByText("144")).toBeNull();
    expect(blank.textContent!.trimEnd().endsWith("G")).toBe(true);
    expect(within(withBpm).getByText("144")).toBeTruthy();
    expect(withBpm.textContent!.trimEnd().endsWith("G144")).toBe(true);
  });

  it("puts the setlist and the team in two columns only when `wide` has both a setlist and a team", () => {
    const { container, unmount } = mount({ layout: "wide" });
    expect(container.querySelector(".lg\\:grid")).not.toBeNull();
    unmount();
    expect(mount().container.querySelector(".lg\\:grid")).toBeNull();
  });

  it("keeps «Mensaje para el equipo» in the setlist's column on the run sheet, with the team as the rail", () => {
    // Frank, 2026-10-22: on a big screen the message spanned both columns and
    // pushed the whole sheet down; it belongs over the setlist, beside the team.
    const { container } = mount({ layout: "wide", setlist: { week: "2026-09-13", songs: [song("s1")], team_notes: "Hoy a las 10" } });
    const grid = container.querySelector(".lg\\:grid") as HTMLElement;
    const main = grid.querySelector("[data-run-sheet-main]") as HTMLElement;
    expect(main).toBe(grid.firstElementChild);
    expect(main.textContent).toContain("Mensaje para el equipo");
    expect(main.textContent).toContain("Setlist");
    expect(grid.lastElementChild?.textContent).toContain("Voces");
    expect(grid.lastElementChild?.contains(main)).toBe(false);
    // The rail's team is laid out open from `lg` (the CSS-switched rendering).
    expect(grid.lastElementChild?.querySelector("[data-team-open]")).not.toBeNull();
  });

  it("wraps nothing on a stacked card: the message and the setlist are the card's own children", () => {
    const { container } = mount({ setlist: { week: "2026-09-13", songs: [song("s1")], team_notes: "Hoy a las 10" } });
    expect(container.querySelector("[data-run-sheet-main]")).toBeNull();
    expect(container.querySelector("[data-team-open]")).toBeNull();
  });

  it("stacks a `wide` card with a setlist but no team, instead of reserving an empty rail", () => {
    const { container } = mount({ layout: "wide", leads: [] });
    expect(container.querySelector(".lg\\:grid")).toBeNull();
  });

  it("F3 — a long press on a setlist row opens the card's one quick-actions sheet", () => {
    // 450 ms / 8 px / scroll-cancel live in `useLongPress`; what matters here is
    // that the ROW reports the press and the CARD owns the sheet.
    vi.useFakeTimers();
    mount();
    const row = screen.getByRole("button", { name: /Canción s1/ });
    act(() => {
      fireEvent.pointerDown(row, { isPrimary: true, button: 0, clientX: 10, clientY: 10 });
      vi.advanceTimersByTime(450);
      fireEvent.pointerUp(row, { isPrimary: true });
    });
    // The press swallows the click it produced — it must not also open the song.
    act(() => {
      fireEvent.click(row);
    });
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole("button", { name: "Abrir" })).toBeTruthy();
    expect(openSheet).not.toHaveBeenCalled();
  });

  it("F3 — a plain tap still opens the song sheet and no quick-actions sheet", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Canción s1/ }));
    expect(openSheet).toHaveBeenCalledWith("s1", "G");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("F1 — marks «tú» in the positive tone for a session alias seated on an instrument", () => {
    mockUser = { alias: "Susi", role: "member" };
    mount({ leads: ["Anel"], instruments: [{ label: "Keys", person: "Susi" }] });
    // Her seat opens Banda (the section she serves in), so her face shows with
    // the seat line «Keys · tú» in the positive tone.
    const seat = screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "Keys · tú");
    expect(seat.className).toContain("text-positive-fg");
  });

  it("opens every team section for an admin, not just the one they serve in", () => {
    mockUser = { alias: "Susi", role: "admin" };
    mount({ leads: ["Anel"], instruments: [{ label: "Keys", person: "Susi" }], fohTeam: [{ label: "Audio", person: "Beto" }] });
    for (const s of [/Voces/, /Banda/, /Cabina/]) expect(screen.getByRole("button", { name: s }).getAttribute("aria-expanded")).toBe("true");
    cleanup();
    mockUser = { alias: "Susi", role: "member" };
    mount({ leads: ["Anel"], instruments: [{ label: "Keys", person: "Susi" }], fohTeam: [{ label: "Audio", person: "Beto" }] });
    expect(screen.getByRole("button", { name: /Voces/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: /Banda/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("shows who leads a song under its title, and nothing when nobody does", () => {
    mount({ setlist: { week: "2026-09-13", songs: [
      song("s1", { leads: [{ member_name: "Anel Luján", alias: "Ani" }, { member_name: "Beto" }] }),
      song("s2"),
    ] } });
    expect(screen.getByText("Dirige: Ani y Beto")).toBeTruthy();
    expect(screen.getAllByText(/^Dirige:/)).toHaveLength(1);
  });

  it("tells the member which songs they lead", () => {
    mount({ myLeadSongs: ["Canción A", "Canción B"] });
    expect(screen.getByText("Diriges: Canción A, Canción B")).toBeTruthy();
    cleanup();
    mount();
    expect(screen.queryByText(/^Diriges:/)).toBeNull();
  });
});
