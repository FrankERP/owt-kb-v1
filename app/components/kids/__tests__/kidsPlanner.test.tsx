/** @vitest-environment jsdom */
// The planner's failure modes worth guarding, after the board rebuild:
//
//   1. A BLOCKED PAIR THAT VANISHES. The whole point of the redesign is that
//      "Carlos y Paola — Luis no disponible" is on screen. A future "tidy the list"
//      change would silently restore the dropdown's information content, and
//      nothing else in the suite would notice.
//   2. A seat nobody can fill that renders as a blank slot.
//   3. A touch target below the ADR-0012 floor, on the layout Naye actually uses.
//   4. A save that fails and looks like it worked. The repo's client-handler
//      invariant exists because of exactly that, so the failing PUT is asserted
//      end to end: error surfaced, loading flag reset, nothing marked clean.
//
// Both layouts render at once (one is CSS-hidden), so every query here is
// deliberately scoped by the accessible name each layout gives its controls.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import KidsPlanner, {
  formatSunday,
  historyMonthsFor,
  shiftMonth,
  sundaysOfMonth,
  type PlannerPair,
} from "../KidsPlanner";
import {
  absenceLabel,
  blockLabel,
  canPlace,
  loadLabel,
  monthSeatsLabel,
  overlapLabel,
} from "../kidsPlannerLabels";
import { buildPlannerView } from "@/app/utils/kidsPlannerView";
import { MUTATION_TIMEOUT_MS } from "@/app/components/admin/serviceMutationErrors";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";

/**
 * Every render goes through both providers. `CueDialogProvider` owns the portal
 * the seat picker draws into — and since R6 Task 1 the picker is MOUNTED ALWAYS
 * (controlled `open`), so it is needed even by a test that never opens one.
 * `ToastProvider` owns the one toast stack the planner now reports through.
 */
/**
 * jsdom has no `AnimationEvent` global, so React's own feature detection
 * (`"AnimationEvent" in window`) falls back to listening for the
 * WEBKIT-PREFIXED native event name (`webkitAnimationEnd`) instead of the
 * standard `animationend` — confirmed against `react-dom-client.development.js`'s
 * `getVendorPrefixedEventName`. `fireEvent.animationEnd` also can't carry
 * `animationName` here (jsdom's plain `Event` fallback has no such
 * property), so both are built and dispatched by hand.
 */
const animationEnd = (el: Element, animationName: string) => {
  const event = new Event("webkitAnimationEnd", { bubbles: true, cancelable: false });
  Object.defineProperty(event, "animationName", { value: animationName });
  // `fireEvent`, not a bare `dispatchEvent` — it wraps the dispatch in `act()`
  // so the resulting state update flushes before the next assertion runs.
  fireEvent(el, event);
};

const withProviders = (ui: React.ReactNode) =>
  render(
    <ToastProvider>
      <CueDialogProvider>{ui}</CueDialogProvider>
    </ToastProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pair = (id: string, room: PlannerPair["room"], a: string, b: string): PlannerPair => ({
  id,
  name: id.toUpperCase(),
  room,
  active: true,
  memberIds: [a, b],
});

const PAIRS: PlannerPair[] = [
  pair("c1", "chiquitos", "m1", "m2"),
  pair("c2", "chiquitos", "m3", "m4"),
  pair("d1", "medianos", "m5", "m6"),
  pair("g1", "grandes", "m7", "m8"),
];

const MEMBERS = [
  { _id: "m1", member_name: "Anel", unavailableDates: [] as string[] },
  { _id: "m2", member_name: "Luis", unavailableDates: ["2026-09-06"] },
  { _id: "m3", member_name: "Susana", unavailableDates: [] as string[] },
  { _id: "m4", member_name: "Jona", unavailableDates: [] as string[] },
  // Both halves of the only medianos pair are out on the 6th, so that seat is
  // genuinely unfillable — the state that used to render as an empty select.
  { _id: "m5", member_name: "Elvira", unavailableDates: ["2026-09-06"] },
  { _id: "m6", member_name: "Berni", unavailableDates: ["2026-09-06"] },
];

describe("month + date helpers", () => {
  it("lists the Sundays of a month and nothing from its neighbours", () => {
    expect(sundaysOfMonth("2026-09")).toEqual([
      "2026-09-06",
      "2026-09-13",
      "2026-09-20",
      "2026-09-27",
    ]);
    // February 2026 has 28 days and starts on a Sunday — the loop must stop at
    // the month boundary rather than roll into March.
    expect(sundaysOfMonth("2026-02")).toEqual([
      "2026-02-01",
      "2026-02-08",
      "2026-02-15",
      "2026-02-22",
    ]);
  });

  it("crosses the year in both directions", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-09", 0)).toBe("2026-09");
  });

  it("renders a date at LOCAL NOON — never a UTC day-flip", () => {
    // The suite pins TZ to America/Mexico_City (UTC−6), where a bare
    // `new Date("2026-09-06")` renders as September 5.
    expect(formatSunday("2026-09-06")).toContain("6 de septiembre");
    expect(formatSunday("2026-09-06").startsWith("Domingo")).toBe(true);
  });

  it("asks for the months BEFORE the one on screen, and crosses the year", () => {
    expect(historyMonthsFor("2026-09")).toEqual(["2026-08", "2026-07", "2026-06"]);
    expect(historyMonthsFor("2026-01")).toEqual(["2025-12", "2025-11", "2025-10"]);
  });
});

describe("the words a blocked row carries", () => {
  it("names WHO is away — one name, or both", () => {
    expect(blockLabel({ kind: "unavailable", memberNames: ["Vero"] })).toBe("Vero no disponible");
    expect(blockLabel({ kind: "unavailable", memberNames: ["Vero", "Luis"] })).toBe(
      "Vero y Luis no disponibles",
    );
  });

  it("says what the pair is already doing, or where it belongs", () => {
    expect(blockLabel({ kind: "seated", seat: "grandes" })).toBe("Ya tiene RG Grandes");
    expect(blockLabel({ kind: "wrong-room", room: "chiquitos" })).toBe("Es de RG Chiquitos");
    expect(blockLabel({ kind: "retired" })).toBe("Pareja retirada");
  });

  it("says nothing when there is nothing to say", () => {
    expect(overlapLabel([])).toBeNull();
    expect(overlapLabel(["Vero"])).toBe("También en alabanza: Vero");
    expect(loadLabel(0)).toBeNull();
    expect(loadLabel(1)).toBe("1 domingo este mes");
    expect(loadLabel(2)).toBe("2 domingos este mes");
    expect(monthSeatsLabel([])).toBeNull();
    expect(absenceLabel(0)).toBeNull();
  });

  it("names the Sundays a pair already holds, and the seat on each", () => {
    expect(monthSeatsLabel([{ date: "2026-09-06", seat: "ensenanza" }])).toBe(
      "Dom 6 (Enseñanza)",
    );
    expect(
      monthSeatsLabel([
        { date: "2026-09-06", seat: "ensenanza" },
        { date: "2026-09-20", seat: "chiquitos" },
      ]),
    ).toBe("Dom 6 (Enseñanza) · Dom 20 (RG Chiquitos)");
  });

  it("counts a partial absence on the bench — a full one is a block, not a count", () => {
    expect(absenceLabel(1)).toBe("No disponible 1 domingo");
    expect(absenceLabel(2)).toBe("No disponible 2 domingos");
    expect(blockLabel({ kind: "away-all-month" })).toBe("No disponible este mes");
  });
});

describe("canPlace — the one drag the view's own verdict would refuse", () => {
  const viewPairs = PAIRS.map((p) => ({
    id: p.id,
    name: p.name,
    room: p.room,
    memberIds: [p.memberIds[0], p.memberIds[1]] as [string, string],
    active: p.active,
  }));

  const build = (seats: Record<string, string>) =>
    buildPlannerView({
      sundays: ["2026-09-06"],
      pairs: viewPairs,
      assignments: [{ date: "2026-09-06", seats }],
      unavailable: { m2: ["2026-09-06"] },
      memberNames: { m1: "Anel", m2: "Luis" },
      history: [],
    });

  const seat = (view: ReturnType<typeof build>, name: string) =>
    view.seats.find((s) => s.seat === name)!;

  it("refuses an unavailable pair, and says who is away", () => {
    const view = build({});
    expect(canPlace(seat(view, "chiquitos"), "c1", null)).toEqual({
      ok: false,
      reason: "Luis no disponible",
    });
  });

  it("refuses a pair that belongs to another room", () => {
    const view = build({});
    expect(canPlace(seat(view, "chiquitos"), "g1", null)).toMatchObject({ ok: false });
  });

  it("ALLOWS a move out of another seat on the SAME Sunday — the ordinary correction", () => {
    // c2 sits in enseñanza; dragging it to its own room reads as "already seated"
    // because the view is built from the state before the move. Refusing that would
    // make the most common fix impossible by drag while the picker allowed it.
    const view = build({ ensenanza: "c2" });
    expect(canPlace(seat(view, "chiquitos"), "c2", { date: "2026-09-06", seat: "ensenanza" })).toEqual(
      { ok: true },
    );
    // From the BENCH, with nothing being vacated, it stays refused.
    expect(canPlace(seat(view, "chiquitos"), "c2", null)).toMatchObject({ ok: false });
  });
});

describe("KidsPlanner — the board shows what a dropdown hid", () => {
  // The seat picker is a `CueDialog` now, which portals into the node
  // `CueDialogProvider` creates — mounted app-wide in production
  // (`app/utils/Provider.tsx`) but not here, so tests that open it need it too.
  const renderPlanner = (over: Partial<Parameters<typeof KidsPlanner>[0]> = {}) =>
    withProviders(
      <KidsPlanner
        initialMonth="2026-09"
        initialPairs={PAIRS}
        initialMembers={MEMBERS}
        initialSchedules={[]}
        initialHistory={[]}
        {...over}
      />,
    );

  /** The phone layout's seat row — the primary target, opened by tap. */
  const seatRow = (seatLabel: string, sundayLabel: string) =>
    within(screen.getByLabelText(sundayLabel)).getByRole("button", {
      name: new RegExp(`^${seatLabel}:`),
    });

  it("LISTS the unavailable pair in the picker, disabled, with the reason", () => {
    renderPlanner();
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));

    const dialog = screen.getByRole("dialog", { name: /RG Chiquitos/ });
    // Not filtered out — that is the entire redesign.
    const blocked = within(dialog).getByRole("button", { name: /C1/ });
    expect((blocked as HTMLButtonElement).disabled).toBe(true);
    expect(blocked.textContent).toContain("Luis no disponible");
    // …and the pair that CAN serve is enabled, above it.
    const free = within(dialog).getByRole("button", { name: /C2/ });
    expect((free as HTMLButtonElement).disabled).toBe(false);
    expect(dialog.textContent!.indexOf("C2")).toBeLessThan(dialog.textContent!.indexOf("C1"));
  });

  it("marks the longest-waiting selectable pair «le toca» and dates the others", () => {
    renderPlanner({
      // c2 served chiquitos two Sundays before the 6th; c1 never has.
      initialHistory: [{ date: "2026-08-23", seats: { chiquitos: "c2" }, published: true }],
    });
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));

    const dialog = screen.getByRole("dialog", { name: /RG Chiquitos/ });
    expect(within(dialog).getByRole("button", { name: /C2/ }).textContent).toContain(
      "hace 2 semanas",
    );
    expect(within(dialog).getByText("le toca")).toBeTruthy();
  });

  it("does NOT count an unpublished Sunday as served — the board's clock matches the generator's", () => {
    // ADR-0022. The server's `history` projection is gated, but this state is
    // refilled by `loadMonth` from the EDITOR's endpoint, which returns drafts on
    // purpose — so the gate has to exist here too or it lasts exactly until the
    // first month navigation.
    renderPlanner({
      initialHistory: [{ date: "2026-08-23", seats: { chiquitos: "c2" }, published: false }],
    });
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));

    const dialog = screen.getByRole("dialog", { name: /RG Chiquitos/ });
    // A draft nobody published is not a turn anybody served: c2 reads «nunca»,
    // exactly as `/api/kids/generate` will score it.
    expect(within(dialog).getByRole("button", { name: /C2/ }).textContent).toContain("nunca");
    expect(within(dialog).getByRole("button", { name: /C2/ }).textContent).not.toContain(
      "hace 2 semanas",
    );
  });

  it("keeps counting it once it IS published — the filter is on the flag, not the date", () => {
    // The negative control for the test above. Without it, deleting the whole
    // history filter would still pass it.
    renderPlanner({
      initialHistory: [{ date: "2026-08-23", seats: { chiquitos: "c2" }, published: true }],
    });
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));
    expect(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C2/,
      }).textContent,
    ).toContain("hace 2 semanas");
  });

  // The two tests above hand `initialHistory` straight to the component, which is
  // the SERVER-RENDERED path — the one that was already gated when `e636db69` was
  // written. The path that actually reintroduced the bug is this one: `loadMonth`
  // refills `history` from `GET /api/kids/schedules`, the EDITOR's endpoint, which
  // returns drafts on purpose (ADR-0022). It is also the dominant path, because
  // navigating to an upcoming month is the first thing an admin does.
  //
  // Without a test here, a change that drops `published` on the way into
  // `setHistory` — mapping the rows through a helper that keeps only
  // `{date, seats}`, say — leaves both tests above green while the board silently
  // reads «nunca» for every pair.
  const navigateToSeptember = async (august: unknown[]) => {
    const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body });
    const fetchMock = vi.fn((url: string) => {
      if (url.startsWith("/api/kids/pairs")) return json(PAIRS);
      if (url.startsWith("/api/kids/members")) return json(MEMBERS);
      if (url === "/api/kids/schedules?month=2026-08") return json(august);
      if (url.startsWith("/api/kids/schedules?month=")) return json([]);
      throw new Error(`unstubbed fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    withProviders(
      <KidsPlanner
        initialMonth="2026-08"
        initialPairs={PAIRS}
        initialMembers={MEMBERS}
        initialSchedules={[]}
        initialHistory={[]}
      />,
    );
    fireEvent.click(screen.getByLabelText("Mes siguiente"));
    await waitFor(() => expect(screen.getByLabelText("Domingo, 6 de septiembre")).toBeTruthy());
  };

  it("does NOT count a draft that arrived via month navigation — the gate survives loadMonth", async () => {
    // The editor's endpoint serves this draft on purpose; the clock must still
    // refuse it, exactly as `/api/kids/generate` will.
    await navigateToSeptember([{ date: "2026-08-23", seats: { chiquitos: "c2" }, published: false }]);
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));

    const dialog = screen.getByRole("dialog", { name: /RG Chiquitos/ });
    expect(within(dialog).getByRole("button", { name: /C2/ }).textContent).toContain("nunca");
  });

  it("still counts a PUBLISHED Sunday that arrived via month navigation", async () => {
    // The negative control: proves the assertion above is about the flag, and not
    // about `loadMonth` having quietly delivered nothing at all.
    await navigateToSeptember([{ date: "2026-08-23", seats: { chiquitos: "c2" }, published: true }]);
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));

    const dialog = screen.getByRole("dialog", { name: /RG Chiquitos/ });
    expect(within(dialog).getByRole("button", { name: /C2/ }).textContent).toContain(
      "hace 2 semanas",
    );
  });

  it("says a seat is unfillable instead of rendering a blank slot", () => {
    renderPlanner();
    // Both halves of the only medianos pair are out on the 6th.
    expect(
      within(screen.getByLabelText("Domingo, 6 de septiembre")).getByText(
        "Sin parejas disponibles para RG Medianos",
      ),
    ).toBeTruthy();
  });

  it("keeps every seat row at or above the ADR-0012 touch floor", () => {
    renderPlanner();
    const card = screen.getByLabelText("Domingo, 6 de septiembre");
    const rows = within(card).getAllByRole("button", { name: /Cambiar$/ });
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row.className).toMatch(/min-h-\[(4[4-9]|[5-9]\d|\d{3,})px\]/);
  });

  it("assigns from the picker and marks the month dirty", () => {
    renderPlanner();
    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 6 de septiembre"));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C2/,
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(seatRow("RG Chiquitos", "Domingo, 6 de septiembre").textContent).toContain("C2");
    expect(screen.getByText("Cambios sin guardar")).toBeTruthy();
  });

  /**
   * The bench used to be measured at the FIRST Sunday, so a pair placed on any
   * other one still read as free — with 12 pairs and 16 seats, the list Naye
   * scans for "who is left" was wrong for most of the month.
   */
  it("moves a placed pair out of «Disponibles» whichever Sunday it lands on", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
    });
    const room = within(screen.getByRole("region", { name: "Banca" })).getByRole("group", {
      name: "RG Chiquitos",
    });
    const text = room.textContent!;
    expect(text.indexOf("Falta colocar")).toBeLessThan(text.indexOf("C2"));
    expect(text.indexOf("Ya en el mes")).toBeLessThan(text.indexOf("C1"));
    expect(text.indexOf("C2")).toBeLessThan(text.indexOf("Ya en el mes"));
    // …and it says WHICH Sunday, so the correction is obvious without hunting.
    expect(text).toContain("Dom 13 (RG Chiquitos)");
  });

  /**
   * The same anchor froze a pair for the whole month over one Sunday's absence.
   * Luis is out on the 6th only; c1 must still be draggable onto the 13th, and
   * the drop is what checks the day.
   */
  it("keeps a pair away on one Sunday draggable, and says how many", () => {
    renderPlanner();
    const room = within(screen.getByRole("region", { name: "Banca" })).getByRole("group", {
      name: "RG Chiquitos",
    });
    expect(room.textContent).toContain("No disponible 1 domingo");

    // The attribute, not just the handler: `draggable` is what the browser reads,
    // and it is exactly what the first-Sunday block used to switch off.
    const chip = within(room).getByText("C1").closest("[draggable]");
    expect(chip).not.toBeNull();
    const cell = screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/);
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chip!, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    expect(
      screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/).textContent,
    ).toContain("C1");
  });

  /** Helper: the desktop bench card for one room. */
  const benchRoom = (label: string) =>
    within(screen.getByRole("region", { name: "Banca" })).getByRole("group", { name: label });

  /**
   * The correction the "Ya en el mes" group exists for: the chip carries the seat
   * the pair already holds, so dragging it MOVES that turn instead of adding a
   * second one. Without `from`, `movePair` never vacates the source.
   */
  it("moves — not duplicates — when a placed pair is dragged off the bench", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
    });
    const chip = within(benchRoom("RG Chiquitos")).getByText("C1").closest("[draggable]");
    expect(chip).not.toBeNull();

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const target = screen.getByLabelText(/^RG Chiquitos, Domingo, 20 de septiembre/);
    fireEvent.dragStart(chip!, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    expect(
      screen.getByLabelText(/^RG Chiquitos, Domingo, 20 de septiembre/).textContent,
    ).toContain("C1");
    // The 13th was VACATED — a duplicate here is the whole failure mode. Asserted
    // on the accessible name, which spells the empty state out ("sin asignar")
    // where the visible cell only shows "+ Asignar".
    expect(
      screen.getByLabelText("RG Chiquitos, Domingo, 13 de septiembre: sin asignar"),
    ).toBeTruthy();
  });

  it("will not drag a pair that holds two Sundays — no single seat to move", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
        { date: "2026-09-27", published: false, seats: { ensenanza: "c1" } },
      ],
    });
    const room = benchRoom("RG Chiquitos");
    expect(room.textContent).toContain("Dom 13 (RG Chiquitos) · Dom 27 (Enseñanza)");
    expect(within(room).getByText("C1").closest("[draggable]")).toBeNull();
  });

  /**
   * The bench got much wider as a drag source when its per-Sunday blocks were
   * dropped, so the refusal has to hold from the OTHER side: the consumer, not the
   * chip. Luis is away on the 6th; the drop is refused, out loud, and nothing moves.
   */
  it("refuses an invalid drop out loud, and moves nothing", () => {
    renderPlanner();
    const chip = within(benchRoom("RG Chiquitos")).getByText("C1").closest("[draggable]");
    const cell = screen.getByLabelText(/^RG Chiquitos, Domingo, 6 de septiembre/);

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chip!, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    expect(screen.getByRole("status").textContent).toContain("no puede tomar RG Chiquitos");
    expect(
      screen.getByLabelText("RG Chiquitos, Domingo, 6 de septiembre: sin asignar"),
    ).toBeTruthy();
    expect(screen.queryByText("Cambios sin guardar")).toBeNull();
  });

  it("does not mark the month dirty when a placed pair lands back on its own cell", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
    });
    const chip = within(benchRoom("RG Chiquitos")).getByText("C1").closest("[draggable]");
    const cell = screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/);

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chip!, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    expect(screen.queryByText("Cambios sin guardar")).toBeNull();
  });

  it("keeps a blocked placed pair's Sunday on screen — that is where the problem is", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
      initialMembers: MEMBERS.map((m) =>
        m._id === "m2"
          ? { ...m, unavailableDates: ["2026-09-06", "2026-09-13", "2026-09-20", "2026-09-27"] }
          : m,
      ),
    });
    const room = benchRoom("RG Chiquitos");
    expect(room.textContent).toContain("No disponible este mes");
    expect(room.textContent).toContain("Dom 13 (RG Chiquitos)");
  });

  it("says so when a room has nobody left to place", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
        { date: "2026-09-20", published: false, seats: { chiquitos: "c2" } },
      ],
    });
    expect(benchRoom("RG Chiquitos").textContent).toContain("Todas colocadas este mes");
  });

  // ─── R6 Task 1: the shared primitives ──────────────────────────────────────

  it("reports a saved month through the toast stack, not an inline paragraph", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    renderPlanner();

    fireEvent.click(seatRow("RG Chiquitos", "Domingo, 13 de septiembre"));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C1/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar borradores" }));

    // The message the planner has always said, now raised through `useToast` —
    // so it lands in the ONE portalled stack rather than in a paragraph wedged
    // between the board and the intro text.
    const message = await screen.findByText("Borradores guardados (1 domingo(s)).");
    expect(message.closest("[data-toast-root]")).not.toBeNull();
  });

  it("keeps the seat picker MOUNTED while nothing is being picked", () => {
    // A CLOSED `CueDialog` renders nothing at all, so "still mounted" leaves no
    // trace in the DOM to assert on. It does leave a behavioural one: `CueDialog`
    // calls `useCueDialogContext()` on every render and that throws without the
    // provider. While the picker was mounted conditionally, a planner with no
    // seat selected rendered no `CueDialog` and needed no provider — this render
    // succeeded. Now it does not, which is exactly the claim: the picker is in
    // the tree, closed, ready to be OPENED rather than created.
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        render(
          <ToastProvider>
            <KidsPlanner
              initialMonth="2026-09"
              initialPairs={PAIRS}
              initialMembers={MEMBERS}
              initialSchedules={[]}
            />
          </ToastProvider>,
        ),
      ).toThrow(/CueDialogProvider/);
    } finally {
      quiet.mockRestore();
      cleanup();
    }

    // …and with the provider it renders, showing no dialog until a seat is tapped.
    renderPlanner();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("makes the month arrows inert while the planner is busy", async () => {
    // `busy` covers load/generate/save/publish. The arrows are the one control
    // that can change WHICH month the answer in flight belongs to, so a live
    // arrow mid-generate lands the old proposal on the new board.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderPlanner();

    fireEvent.click(screen.getByLabelText("Mes siguiente"));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Mes siguiente" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    expect(
      (screen.getByRole("button", { name: "Mes anterior" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByLabelText("Mes") as HTMLInputElement).disabled).toBe(true);
  });

  it("shows Skeleton placeholders while a month loads — never animate-pulse", async () => {
    // A fetch that never settles: the loading state is the whole assertion.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderPlanner();

    fireEvent.click(screen.getByLabelText("Mes siguiente"));

    const region = await screen.findByRole("status", { name: "Cargando el mes" });
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(document.querySelectorAll(".animate-pulse")).toHaveLength(0);
    expect(region.querySelectorAll(".brand-skeleton")).toHaveLength(4);
  });

  it("drops a bench pair into a board cell", () => {
    renderPlanner();
    // The bench is the only place an unassigned pair's name appears.
    const chip = screen.getByText("C2");
    const cell = screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/);

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chip, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    expect(
      screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/).textContent,
    ).toContain("C2");
    expect(screen.getByText("Cambios sin guardar")).toBeTruthy();
  });

  // ─── R6 Task 2: landing pop + crossfade ────────────────────────────────────

  it("pops the chip that just landed in a board cell, via a drop", () => {
    renderPlanner();
    // The bench is the only place an unassigned pair's name appears.
    const chip = screen.getByText("C2");
    const cell = screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/);

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chip, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    // The board's chip alone carries `animate-pop` — the phone card's copy of
    // "C2" only crossfades (`animate-fade-in`), so the selector picks out
    // exactly the wrapper the drop landed in.
    expect(screen.getByText("C2", { selector: ".animate-pop *" })).toBeTruthy();
  });

  it("pops the chip picked from a board cell's own seat picker", () => {
    renderPlanner();
    fireEvent.click(
      screen.getByLabelText("RG Chiquitos, Domingo, 13 de septiembre: sin asignar"),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C1/,
      }),
    );

    expect(screen.getByText("C1", { selector: ".animate-pop *" })).toBeTruthy();
  });

  /**
   * The bug the fresh review caught: `landed` used to arm on the CLICK that
   * opens the picker, so an already-assigned seat popped its own chip the
   * moment the picker was opened — nothing had landed yet, and cancelling
   * proved it. It is armed on the assignment actually CHANGING now, so opening
   * and dismissing a picker with Escape is a no-op.
   */
  it("does not pop an already-assigned cell's chip when its picker is opened and cancelled", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
    });
    fireEvent.click(
      screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/),
    );
    expect(screen.getByRole("dialog", { name: /RG Chiquitos/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    expect(screen.queryByText("C1", { selector: ".animate-pop *" })).toBeNull();
  });

  /** The negative control for a genuine no-op: picking the SAME pair back
   *  leaves `assignedPairId` unchanged, so nothing pops either. */
  it("does not pop when the picker re-confirms the same pair already in the seat", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
    });
    fireEvent.click(
      screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/),
    );
    // With C1 already in the seat, the dialog also has a "Quitar C1 — dejar sin
    // asignar" row, so `/C1/` alone matches two buttons — `current: true` picks
    // the one marked ✓, which is the option row, not the removal row.
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C1/,
        current: true,
      }),
    );

    expect(screen.queryByText("C1", { selector: ".animate-pop *" })).toBeNull();
  });

  /**
   * The regression the second review round caught: a month navigation hands
   * the board a whole new set of cell keys, so the previous snapshot has no
   * entry for any of them — reading `prev[key]` as `undefined` made every
   * pre-filled seat in the freshly loaded month look like it "just changed"
   * from `undefined` to a pair id, and it popped. A key absent from the
   * previous snapshot must be SEEDED, never armed.
   */
  it("does not pop a freshly loaded month's pre-filled seats, but still pops a genuine pick afterward", async () => {
    const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body });
    const fetchMock = vi.fn((url: string) => {
      if (url.startsWith("/api/kids/pairs")) return json(PAIRS);
      if (url.startsWith("/api/kids/members")) return json(MEMBERS);
      if (url === "/api/kids/schedules?month=2026-09") {
        return json([{ date: "2026-09-06", seats: { chiquitos: "c1" }, published: true }]);
      }
      if (url.startsWith("/api/kids/schedules?month=")) return json([]);
      throw new Error(`unstubbed fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    withProviders(
      <KidsPlanner
        initialMonth="2026-08"
        initialPairs={PAIRS}
        initialMembers={MEMBERS}
        initialSchedules={[]}
        initialHistory={[]}
      />,
    );
    fireEvent.click(screen.getByLabelText("Mes siguiente"));
    await waitFor(() => expect(screen.getByLabelText("Domingo, 6 de septiembre")).toBeTruthy());

    // The month arrived already carrying an assignment — nothing here just
    // landed, so nothing should pop.
    expect(document.querySelectorAll(".animate-pop")).toHaveLength(0);

    // A genuine pick, in that SAME loaded month, still pops — the guard above
    // must not have also silenced real landings after a load.
    fireEvent.click(
      screen.getByLabelText("RG Chiquitos, Domingo, 13 de septiembre: sin asignar"),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C2/,
      }),
    );
    expect(screen.getByText("C2", { selector: ".animate-pop *" })).toBeTruthy();
  });

  /**
   * The whole-branch review's finding: the wrapper span's OWN `fade-in`
   * animation ends at 120ms, well before the chip's `pop` (320ms) finishes,
   * and its `onAnimationEnd` used to strip `animate-pop` unconditionally —
   * clearing the pop at ~37% through it. The handler now checks WHICH
   * animation just ended.
   */
  it("keeps the pop through the wrapper's own fade-in, and clears it only on the chip's own pop", () => {
    renderPlanner();
    const chipText = screen.getByText("C2");
    const cell = screen.getByLabelText(/^RG Chiquitos, Domingo, 13 de septiembre/);

    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chipText, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    const wrapper = screen
      .getByText("C2", { selector: ".animate-pop *" })
      .closest(".animate-fade-in")!;
    expect(wrapper.querySelector(".animate-pop")).not.toBeNull();

    // The wrapper's own crossfade ending first — the actual failure mode —
    // must not strip the pop.
    animationEnd(wrapper, "fade-in");
    expect(wrapper.querySelector(".animate-pop")).not.toBeNull();

    // The chip's own `pop` ending (it bubbles up to the wrapper's handler) is
    // what clears it.
    animationEnd(wrapper.querySelector(".animate-pop")!, "pop");
    expect(wrapper.querySelector(".animate-pop")).toBeNull();
  });

  /**
   * The whole-branch review's second finding: «Generar mes» rewrites every
   * cell in one pass, and the effect used to arm `landed` on whichever key
   * it reached last — one arbitrary chip popping out of a whole month that
   * just changed. It now arms only when EXACTLY ONE cell changed.
   */
  it("stays quiet when «Generar mes» changes several cells at once", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        proposal: [
          { date: "2026-09-06", seats: { chiquitos: "c1" } },
          { date: "2026-09-13", seats: { chiquitos: "c2" } },
        ],
        warnings: [],
        diagnostics: [],
        seed: 0,
        fingerprint: "fp-0",
        exhausted: false,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPlanner();

    fireEvent.click(screen.getByRole("button", { name: "Generar mes" }));
    await waitFor(() => expect(screen.getByText("Opción 1")).toBeTruthy());

    expect(document.querySelectorAll(".animate-pop")).toHaveLength(0);
  });

  it("wraps the phone card's chip in the crossfade span whether or not it just changed", () => {
    renderPlanner({
      initialSchedules: [
        { date: "2026-09-13", published: false, seats: { chiquitos: "c1" } },
      ],
    });
    const row = seatRow("RG Chiquitos", "Domingo, 13 de septiembre");
    expect(within(row).getByText("C1").closest(".animate-fade-in")).not.toBeNull();
  });
});

describe("KidsPlanner — publishing a Sunday ends in its own dialog", () => {
  const draft = { date: "2099-09-06", published: false, seats: { chiquitos: "c1", medianos: "d1" } };
  const openPublish = () => {
    withProviders(
      <KidsPlanner initialMonth="2099-09" initialPairs={PAIRS} initialMembers={MEMBERS} initialSchedules={[draft]} />,
    );
    fireEvent.click(within(screen.getByLabelText("Domingo, 6 de septiembre")).getByRole("button", { name: "Publicar" }));
    const dialog = screen.getByRole("dialog", { name: "Publicar domingo" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publicar" }));
    return dialog;
  };

  it("says which Sunday and how many people are assigned, only once the server has it", async () => {
    let land!: () => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => { land = () => resolve({ ok: true, json: async () => ({}) }); })));
    const dialog = openPublish();
    expect(within(dialog).getByRole("button", { name: "Publicando…" })).toBeTruthy();
    expect(within(dialog).queryByText("Domingo publicado")).toBeNull();
    land();
    expect(await within(dialog).findByText("Domingo publicado")).toBeTruthy();
    expect(within(dialog).getByText("Domingo 6 de septiembre")).toBeTruthy();
    expect(within(dialog).getByText("Se avisa a 4 personas")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Listo" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a refusal stays in the dialog, and the Sunday stays a draft", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const dialog = openPublish();
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/^No se publicó\./);
    expect(within(dialog).getByRole("button", { name: "Publicar" })).toBeTruthy();
    expect(within(dialog).queryByText("Domingo publicado")).toBeNull();
  });

  it.each([
    ["the connection drops", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the platform cuts the request", () => Promise.resolve({ ok: false, status: 504 })],
  ])("claims nothing when %s", async (_name, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    const dialog = openPublish();
    expect((await within(dialog).findByRole("alert")).textContent).toBe("No se pudo confirmar si quedó publicado. Recarga y revisa.");
  });

  it("lets go of the dialog when no answer comes", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })));
      const dialog = openPublish();
      await act(async () => { await vi.advanceTimersByTimeAsync(MUTATION_TIMEOUT_MS); });
      expect(within(dialog).getByRole("alert").textContent).toMatch(/^No se pudo confirmar/);
      expect((within(dialog).getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("KidsPlanner — a failed save never reads as success", () => {
  it("surfaces the failure, resets the loading flag and keeps the changes dirty", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal("fetch", fetchMock);
    withProviders(
      <KidsPlanner
        initialMonth="2026-09"
        initialPairs={PAIRS}
        initialMembers={MEMBERS}
        initialSchedules={[]}
      />,
    );

    fireEvent.click(
      within(screen.getByLabelText("Domingo, 13 de septiembre")).getByRole("button", {
        name: /^RG Chiquitos:/,
      }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /RG Chiquitos/ })).getByRole("button", {
        name: /C1/,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Guardar borradores" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/No se guardó Domingo, 13 de septiembre/));
    // ONE Sunday was touched, so exactly one PUT went out — the untouched,
    // seatless Sundays must not mint empty documents.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].method).toBe("PUT");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      date: "2026-09-13",
      seats: { chiquitos: "c1" },
      // What the page read for that Sunday (nothing stored yet): the writer refuses a changed one.
      seen: {},
    });
    // The button came back, still enabled, still announcing unsaved work.
    expect(
      (screen.getByRole("button", { name: "Guardar borradores" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(screen.getByText("Cambios sin guardar")).toBeTruthy();
  });
});

describe("KidsPlanner — «Otra opción»", () => {
  const proposal = (chiquitos: string) => ({
    proposal: [{ date: "2026-09-06", seats: { chiquitos } }],
    warnings: [],
    diagnostics: [],
  });

  const board = () => (
    <KidsPlanner
      initialMonth="2026-09"
      initialPairs={PAIRS}
      initialMembers={MEMBERS}
      initialSchedules={[]}
    />
  );

  it("is hidden until there is a proposal to be dissatisfied with", () => {
    withProviders(board());
    expect(screen.queryByRole("button", { name: "Otra opción" })).toBeNull();
  });

  it("asks for a NEW plan: a seed, and every plan already shown", async () => {
    // The bug this guards is the whole reason the feature exists — a second
    // click that re-runs the same deterministic query and redraws the same month.
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { seed: number };
      return {
        ok: true,
        json: async () => ({
          ...proposal(body.seed === 0 ? "c1" : "c2"),
          seed: body.seed === 0 ? 0 : 4, // the server skipped ahead to find something new
          fingerprint: body.seed === 0 ? "fp-0" : "fp-4",
          exhausted: false,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    withProviders(board());

    fireEvent.click(screen.getByRole("button", { name: "Generar mes" }));
    await waitFor(() => expect(screen.getByText("Opción 1")).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      month: "2026-09",
      seed: 0,
      exclude: [],
    });

    fireEvent.click(screen.getByRole("button", { name: "Otra opción" }));
    await waitFor(() => expect(screen.getByText("Opción 2")).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      month: "2026-09",
      seed: 1,
      exclude: ["fp-0"],
    });

    // Resumes from the seed the server LANDED on, not the one asked for, so the
    // third ask does not retrace seeds 1-4 that produced nothing new.
    fireEvent.click(screen.getByRole("button", { name: "Otra opción" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      month: "2026-09",
      seed: 5,
      exclude: ["fp-0", "fp-4"],
    });
  });

  it("leaves the board alone when there is nothing new, and says so", async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { seed: number };
      return body.seed === 0
        ? {
            ok: true,
            json: async () => ({
              ...proposal("c1"),
              seed: 0,
              fingerprint: "fp-0",
              exhausted: false,
            }),
          }
        : {
            ok: true,
            json: async () => ({
              proposal: [],
              warnings: [],
              diagnostics: [],
              // Where the route says to resume: past the window it just searched.
              seed: body.seed + 12,
              fingerprint: null,
              exhausted: true,
            }),
          };
    });
    vi.stubGlobal("fetch", fetchMock);
    withProviders(board());

    fireEvent.click(screen.getByRole("button", { name: "Generar mes" }));
    await waitFor(() => expect(screen.getByText("Opción 1")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Otra opción" }));
    // Matching the SECOND sentence too, not just "no hay más opciones": this
    // message already shipped once as "Muévela a mano" — a pronoun whose only
    // candidate antecedent was the plural "opciones". A regex that stops at the
    // first sentence would let that back in without a word of complaint.
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(
        /No hay más opciones distintas.*Mueve una pareja a mano/,
      ),
    );
    // An empty proposal must NOT wipe the board: the counter stays where it was
    // and the seated pair is still seated.
    expect(screen.getByText("Opción 1")).toBeTruthy();
    expect(
      within(screen.getByLabelText("Domingo, 6 de septiembre")).getByRole("button", {
        name: /^RG Chiquitos:/,
      }).textContent,
    ).toMatch(/C1/);

    // …and the NEXT ask continues past the exhausted window instead of re-asking
    // it. Without this the button is dead for the rest of the session.
    fireEvent.click(screen.getByRole("button", { name: "Otra opción" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).seed).toBe(1 + 12);
  });

  it("«Generar mes» goes back to the fairest plan and forgets the rejections", async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { seed: number };
      return {
        ok: true,
        json: async () => ({
          ...proposal(body.seed === 0 ? "c1" : "c2"),
          seed: body.seed,
          fingerprint: `fp-${body.seed}`,
          exhausted: false,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    withProviders(board());

    fireEvent.click(screen.getByRole("button", { name: "Generar mes" }));
    await waitFor(() => expect(screen.getByText("Opción 1")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Otra opción" }));
    await waitFor(() => expect(screen.getByText("Opción 2")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Generar mes" }));
    await waitFor(() => expect(screen.getByText("Opción 1")).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      month: "2026-09",
      seed: 0,
      exclude: [],
    });
  });
});
