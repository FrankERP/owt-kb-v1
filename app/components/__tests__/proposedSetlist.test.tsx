/** @vitest-environment jsdom */
// «Setlist propuesto» in Inicio's service card (Frank, 2026-12-30): where it goes with and without
// a setlist, who sees it, that «Aprobar» never approves in one touch, that it sends the revision
// on screen, and what the card says for each answer.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import type { SetlistSong } from "@/app/utils/interface";
import type { HomePendingProposal } from "@/app/utils/homePendingProposal";

installMotionTestEnv();

vi.mock("@/app/context/PlayerContext", () => ({ usePlayer: () => ({ openSheet: vi.fn() }) }));
let mockUser: { name?: string; alias?: string; role?: string } = { name: "Darío", role: "admin" };
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: mockUser } }) }));
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

import { DayCard, type DayCardProps } from "../DayCard";

const song = (id: string): SetlistSong =>
  ({ _id: id, title: `Actual ${id}`, author: "Oasis", slug: { current: id }, timeSig: "4/4", bpm: "", key: "G", play_key: "G" }) as SetlistSong;

const proposal: HomePendingProposal = {
  id: "setlistProposal.demo",
  rev: "rev-on-screen",
  lead: "Anel",
  songs: 4,
  list: [
    { title: "Luz de la mañana", key: "A", medley: null },
    { title: "Casa abierta", key: "C", medley: null },
    { title: "Río", key: "E", medley: "x" },
    { title: "Monte", key: "Bb", medley: "x" },
  ],
  pastorMessage: true,
  teamNotes: false,
};

function mount(props: Partial<DayCardProps> = {}) {
  return render(
    <MotionProvider>
      <ToastProvider>
        <CueDialogProvider>
          <DayCard day="Domingo" date="2099-01-04" leads={["Anel"]} hero layout="wide" viewerIsAdmin pendingProposal={proposal} {...props} />
        </CueDialogProvider>
      </ToastProvider>
    </MotionProvider>,
  );
}

const fetchMock = vi.fn();
const answer = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const block = () => document.querySelector("[data-proposed-setlist]") as HTMLElement | null;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  refresh.mockClear();
  push.mockClear();
  vi.unstubAllGlobals();
  mockUser = { name: "Darío", role: "admin" };
});

describe("«Setlist propuesto» on Inicio's card", () => {
  it("takes the place of «Setlist pendiente» when the service has no setlist", () => {
    mount();
    const b = block()!;
    expect(b).not.toBeNull();
    expect(screen.queryByText("Setlist pendiente")).toBeNull();
    expect(within(b).getByRole("heading", { level: 4 }).textContent).toBe("Setlist");
    expect(within(b).getByText("Por revisar")).toBeTruthy();
    expect(within(b).getByText("De Anel · 4 canciones")).toBeTruthy();
    const rows = within(b).getAllByRole("listitem").slice(0, 4).map((li) => li.textContent);
    expect(rows[0]).toContain("Luz de la mañana");
    expect(rows[0]).toContain("A");
    expect(rows[1]).not.toContain("Medley");
    expect(rows[2]).toContain("Medley, van seguidas");
    expect(rows[3]).not.toContain("Medley");
    expect(rows[3]).toContain("B♭");
    expect(within(b).getByText("Incluye un mensaje del pastor.")).toBeTruthy();
    expect(within(b).queryByText("Incluye un mensaje para el equipo.")).toBeNull();
    expect(within(b).queryByText(/reemplaza al setlist de arriba/)).toBeNull();
    // Not the setlist: nothing to play, no covers.
    expect(b.querySelector("img")).toBeNull();
    // The old link under the head is gone.
    expect(screen.queryByText("Propuesta de setlist por revisar")).toBeNull();
  });

  it("sits under the current setlist and says that approving replaces it", () => {
    mount({ setlist: { week: "2099-01-04", songs: [song("s1"), song("s2")] } });
    const b = block()!;
    expect(screen.getByText("Actual s1")).toBeTruthy();
    expect(within(b).queryByRole("heading", { level: 4 })).toBeNull();
    expect(within(b).getByText("Si la apruebas, reemplaza al setlist de arriba.")).toBeTruthy();
    const current = screen.getByText("Actual s1");
    expect(current.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is not shown to an admin who views as a member, who sees what a member sees", () => {
    mockUser = { name: "Darío", role: "member" };
    mount();
    expect(block()).toBeNull();
    expect(screen.getByText("Setlist pendiente")).toBeTruthy();
  });

  it("is not drawn by the other surfaces that use the card", () => {
    mount({ hero: false, layout: "card", setlist: { week: "2099-01-04", songs: [song("s1")] } });
    expect(block()).toBeNull();
  });

  it("offers only «Ver propuesta» when the proposal has no songs", () => {
    mount({ pendingProposal: { ...proposal, songs: 0, list: [] } });
    const b = block()!;
    expect(within(b).queryByRole("button", { name: "Aprobar" })).toBeNull();
    expect(within(b).getByRole("link", { name: "Ver propuesta" }).getAttribute("href")).toBe("/admin?tab=proposals&proposal=setlistProposal.demo");
  });

  it("never approves in one touch: «Aprobar» opens the confirmation, which lists the songs", async () => {
    mount();
    fireEvent.click(within(block()!).getByRole("button", { name: "Aprobar" }));
    const dialog = await screen.findByRole("dialog");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(within(dialog).getByText("Luz de la mañana")).toBeTruthy();
    expect(within(dialog).getByText("Queda como el setlist de este servicio.")).toBeTruthy();
    expect(within(dialog).getByText(/mensaje del pastor pasa al servicio/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the revision that was on screen, says the result and reads the page again", async () => {
    fetchMock.mockResolvedValue(answer(200, { servicePublished: true, teamToNotify: true, pastorMessage: "copied" }));
    mount();
    fireEvent.click(within(block()!).getByRole("button", { name: "Aprobar" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Aprobar setlist" })); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/proposals/setlistProposal.demo");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ action: "approve", rev: "rev-on-screen" });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Setlist publicado. En unos minutos se avisa al equipo qué cambió. El mensaje del pastor quedó en el servicio.")).toBeTruthy();
  });

  it("writes nothing when the proposal changed: says so on the card and loads the new one", async () => {
    fetchMock.mockResolvedValue(answer(409, { error: "stale" }));
    mount();
    fireEvent.click(within(block()!).getByRole("button", { name: "Aprobar" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Aprobar setlist" })); });
    await waitFor(() => expect(within(block()!).getByRole("status").textContent).toBe("La propuesta cambió. Revísala de nuevo."));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Setlist publicado/)).toBeNull();
  });

  it.each([
    [403, "Error al procesar"],
    [500, "Error al procesar"],
  ])("keeps the confirmation open on a %i and says «%s»", async (status, words) => {
    fetchMock.mockResolvedValue(answer(status));
    mount();
    fireEvent.click(within(block()!).getByRole("button", { name: "Aprobar" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Aprobar setlist" })); });
    expect(within(dialog).getByRole("alert").textContent).toBe(words);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says «Error de conexión» when the request never lands", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    mount();
    fireEvent.click(within(block()!).getByRole("button", { name: "Aprobar" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Aprobar setlist" })); });
    expect(within(dialog).getByRole("alert").textContent).toBe("Error de conexión");
  });
});
