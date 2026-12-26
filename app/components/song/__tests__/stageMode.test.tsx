/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StageMode from "../StageMode";
import NextInSet from "../NextInSet";
import StageButton from "../StageButton";
import { StageProvider, useStage } from "@/app/context/StageContext";
import { CueDialogProvider } from "../../ui/CueDialogProvider";
import { MotionProvider } from "../../ui/MotionProvider";
import { installMotionTestEnv } from "../../ui/__tests__/motionTestSetup";
import type { SetRun } from "@/app/utils/stage";

installMotionTestEnv();

const run: SetRun = {
  songs: [
    { id: "uno", slug: "uno", title: "Uno (One)", key: "E" },
    { id: "dos", slug: "dos", title: "Dos", key: "Db" },
  ],
};
const SONGS: Record<string, unknown> = {
  uno: { _id: "uno", title: "Uno (One)", key: "G", chords: [{ key: "G", content: "# Coro\n[G]Santo, [Bm]santo" }] },
  dos: { _id: "dos", title: "Dos", key: "Db", body: [{ _type: "block", _key: "a", style: "normal", markDefs: [], children: [{ _type: "span", _key: "s", text: "Solo letra", marks: [] }] }] },
};

let failing = false;
const release = vi.fn(async () => {});
const request = vi.fn(async () => ({ released: false, release }));

function Open() {
  const { openStage, rememberRun } = useStage();
  return <button type="button" onClick={() => { rememberRun(run); openStage(run); }}>abrir</button>;
}

const mount = (extra?: React.ReactNode) =>
  render(
    <StageProvider>
      <CueDialogProvider>
        <MotionProvider>
          <Open />
          {extra}
          <StageMode />
        </MotionProvider>
      </CueDialogProvider>
    </StageProvider>,
  );

beforeEach(() => {
  failing = false;
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (failing) return { ok: false };
    return { ok: true, json: async () => SONGS[decodeURIComponent(url.split("/").pop()!)] };
  }));
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).wakeLock;
  request.mockClear();
  release.mockClear();
});

const chords = () => Array.from(document.querySelectorAll("[data-chord]"), (n) => n.textContent!.trim());

describe("Atril", () => {
  it("reads the whole set at once and shows the song in the set's key, screen on", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(chords()).toEqual(["E", "G♯m"]));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Canción 1 de 2")).toBeTruthy();
    expect(request).toHaveBeenCalledWith("screen");
  });

  it("a pedal turns to the next song after the last page, and back", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(chords()).toHaveLength(2));
    // jsdom lays nothing out: every line is on screen, so the next page is the next song.
    fireEvent.keyDown(window, { key: "PageDown" });
    expect(await screen.findByText("Solo letra")).toBeTruthy();
    expect(screen.getByText("Última canción")).toBeTruthy();
    // Nothing after the last song: the pedal does nothing.
    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByText("Solo letra")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await waitFor(() => expect(chords()).toHaveLength(2));
  });

  it("keeps the focus on the words, so a pedal that sends Space never presses «Cerrar»", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    const words = await screen.findByRole("region", { name: /Toca a la derecha/ });
    await waitFor(() => expect(document.activeElement).toBe(words));
    // A held key is one press, and a control reached with Tab keeps its own Space.
    fireEvent.keyDown(words, { key: "PageDown", repeat: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Letra más grande" }), { key: " " });
    expect(screen.getByText("Canción 1 de 2")).toBeTruthy();
  });

  it("moves the key of the song on the stand and brings it back to the written one", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(chords()).toEqual(["E", "G♯m"]));
    fireEvent.click(screen.getByRole("button", { name: "Subir medio tono" }));
    expect(chords()).toEqual(["F", "Am"]);
    fireEvent.click(screen.getByRole("button", { name: /Volver al original, G/ }));
    expect(chords()).toEqual(["G", "Bm"]);
  });

  it("remembers its own letter size", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await screen.findByRole("region");
    fireEvent.click(screen.getByRole("button", { name: "Letra más grande" }));
    expect(localStorage.getItem("owt-stage-text")).toBe("1.5");
    expect(screen.getByRole("region").style.getPropertyValue("--song-text")).toBe("1.5");
  });

  it("says a song did not load and reads it again on request", async () => {
    failing = true;
    mount();
    fireEvent.click(screen.getByText("abrir"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    failing = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reintentar" })); });
    await waitFor(() => expect(chords()).toHaveLength(2));
  });

  it("lets the screen go when it closes", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(request).toHaveBeenCalled());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cerrar Atril" })); });
    await waitFor(() => expect(release).toHaveBeenCalled());
  });
});

describe("«Sigue»", () => {
  it("links to the next song's page in the set's key, and stays out where there is no set", () => {
    mount(<NextInSet song={{ slug: "uno", key: "E" }} />);
    expect(screen.queryByText(/Sigue/)).toBeNull();
    fireEvent.click(screen.getByText("abrir"));
    const link = screen.getByRole("link", { hidden: true, name: /Sigue:\s*Dos/ });
    expect(link.getAttribute("href")).toBe("/posts/dos?tono=Db");
  });

  it("opens the next song in place on the sheet", () => {
    const onPick = vi.fn();
    mount(<NextInSet song={{ id: "uno", key: "E" }} onPick={onPick} />);
    fireEvent.click(screen.getByText("abrir"));
    fireEvent.click(screen.getAllByRole("button", { hidden: true, name: /Sigue:\s*Dos/ })[0]);
    expect(onPick).toHaveBeenCalledWith(run.songs[1]);
  });
});

describe("the «Atril» button", () => {
  it("opens the song alone when it was not opened from a set", async () => {
    mount(<StageButton song={{ id: "dos", slug: "dos", title: "Dos", key: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Atril" }));
    expect(await screen.findByText("Solo letra")).toBeTruthy();
    expect(screen.queryByText(/Canción 1 de/)).toBeNull();
  });
});
