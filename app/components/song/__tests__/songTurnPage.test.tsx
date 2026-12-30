/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StageProvider } from "@/app/context/StageContext";
import { arrived, arrivingAt } from "@/app/utils/arrivingSong";
import { saveRun, type PlacedSong } from "@/app/utils/stage";
import { NavbarSongSteps, SongTurnPages, SongTurnProvider } from "../SongTurnPage";
import { finger } from "./touch";

const router = { replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/posts/rio" }));

const songs = [
  { id: "a", slug: "luz", title: "Luz de la tarde", key: "G" },
  { id: "b", slug: "rio", title: "Río claro", key: "Bb" },
  { id: "c", slug: "puerta", title: "Puerta abierta", key: "D" },
];
const page = (place: number | null) => {
  const { id, slug, key } = songs[place ?? 1];
  const song: PlacedSong = { id, slug, key, at: place };
  return (
    <StageProvider>
      <SongTurnProvider song={song}>
        <NavbarSongSteps><p>Autora de Prueba</p></NavbarSongSteps>
        <SongTurnPages>
          <p>La letra</p>
          <button type="button">Atril</button>
          <div data-keeps-swipe="">La línea del mix</div>
          <div data-testid="tira" style={{ overflowX: "auto" }}><span>Ensayo</span></div>
        </SongTurnPages>
      </SongTurnProvider>
    </StageProvider>
  );
};
const words = () => screen.getByText("La letra");
const front = () => words().parentElement!;
const coming = () => document.querySelector<HTMLElement>("[data-coming]");

let calm = false;

beforeEach(() => {
  calm = false;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: calm && query.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  vi.stubGlobal("innerWidth", 390);
  sessionStorage.clear();
  arrived();
  saveRun({ songs });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a song's page inside its set", () => {
  it("has the arrows in place of what the bar says, and only for a song that came from the set", () => {
    render(page(1));
    expect(screen.getByText("2 de 3")).toBeTruthy();
    expect(screen.queryByText("Autora de Prueba")).toBeNull();
    cleanup();
    render(page(null));
    expect(screen.queryByText("2 de 3")).toBeNull();
    expect(screen.getByText("Autora de Prueba")).toBeTruthy();
    expect(finger(words(), [[300, 400], [200, 400], [100, 400]])).toEqual([false, false]);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("follows the finger with the next song's name and key beside it, and opens it in the place of this one", async () => {
    render(page(1));
    expect(finger(words(), [[300, 400], [290, 401], [150, 402]], { lift: false })).toEqual([true, true]);
    // From where the page took the finger, and 16 px apart.
    expect(front().style.transform).toBe("translate3d(-140px, 0, 0)");
    expect(coming()!.style.transform).toBe("translate3d(236px, 0, 0)");
    expect(coming()!.textContent).toBe("Puerta abiertaD");
    act(() => { words().dispatchEvent(new Event("touchend", { bubbles: true })); });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/posts/puerta?tono=D&lugar=3"));
    expect(router.push).not.toHaveBeenCalled();
    expect(arrivingAt("puerta", 2)?.arrow).toBeNull();
  });

  it("goes back to its place after a short drag, with no transform left on it", async () => {
    render(page(1));
    finger(words(), [[200, 400], [210, 400], [240, 400]], { lift: false });
    expect(coming()!.textContent).toContain("Luz de la tarde");
    // Held still before it lifts: near, and no flick.
    await act(() => new Promise((r) => setTimeout(r, 130)));
    act(() => { words().dispatchEvent(new Event("touchend", { bubbles: true })); });
    await waitFor(() => expect(coming()).toBeNull());
    expect(front().style.transform).toBe("");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("gives a little past the last song, with nothing beside it", () => {
    render(page(2));
    finger(words(), [[300, 400], [290, 400], [190, 400]], { lift: false });
    expect(front().style.transform).toBe("translate3d(-30px, 0, 0)");
    expect(coming()).toBeNull();
  });

  it("leaves alone the scroll, the screen's edges, a mix's timeline and what slides inside until its end", () => {
    render(page(1));
    expect(finger(words(), [[300, 400], [290, 380], [100, 300]])).toEqual([false, false]);
    expect(finger(words(), [[20, 400], [120, 400], [300, 400]])).toEqual([false, false]);
    expect(finger(screen.getByText("La línea del mix"), [[300, 400], [100, 400]])).toEqual([false]);
    const strip = screen.getByTestId("tira");
    Object.defineProperty(strip, "scrollWidth", { value: 500 });
    expect(finger(screen.getByText("Ensayo"), [[300, 400], [100, 400]])).toEqual([false]);
    strip.scrollLeft = 140;
    expect(finger(screen.getByText("Ensayo"), [[300, 400], [100, 400]], { lift: false })).toEqual([true]);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("a second finger is a pinch: nothing changes", () => {
    render(page(1));
    finger(words(), [[300, 400], [290, 400], [100, 400]], { lift: false });
    const two = new Event("touchstart", { bubbles: true });
    Object.defineProperty(two, "touches", { value: [{ clientX: 100, clientY: 400 }, { clientX: 200, clientY: 400 }] });
    act(() => { words().dispatchEvent(two); });
    act(() => { words().dispatchEvent(new Event("touchend", { bubbles: true })); });
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("with reduced motion nothing moves, and 60 px change the song", async () => {
    calm = true;
    render(page(1));
    finger(words(), [[300, 400], [290, 400], [240, 400]]);
    expect(router.replace).not.toHaveBeenCalled();
    finger(words(), [[300, 400], [290, 400], [230, 400]], { lift: false });
    expect(front().style.transform).toBe("");
    expect(coming()).toBeNull();
    act(() => { words().dispatchEvent(new Event("touchend", { bubbles: true })); });
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1));
  });

  it("an arrow opens its song, and the page that comes gives it the focus back and says which song it is", async () => {
    // jsdom lays nothing out: every arrow is «on screen».
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
    render(page(1));
    const next = screen.getByRole("button", { name: "Canción siguiente: Puerta abierta, tono re" });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/posts/puerta?tono=D&lugar=3"));
    cleanup();
    render(page(2));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Es la última canción" }));
    await waitFor(() => expect(screen.getByText("Puerta abierta, canción 3 de 3").getAttribute("aria-live")).toBe("polite"));
    // Said once: opened again some other way, it is a page like any other.
    expect(arrivingAt("puerta", 2)).toBeNull();
  });
});
