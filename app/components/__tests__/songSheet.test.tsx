/** @vitest-environment jsdom */
//
// The song sheet now gets its head from `CueDialog` itself (a real `title`
// prop) instead of drawing its own "Canción" eyebrow + <h2> + close button.
// This pins that there is exactly one heading, that CueDialog's own head
// (`[data-cue-head]`) carries it, and that the dialog's accessible name
// resolves to it.
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import SongSheet from "../SongSheet";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import { StageProvider } from "@/app/context/StageContext";
import { forgetPicked } from "@/app/utils/songKeys";
import { saveRun } from "@/app/utils/stage";
import StageMode from "../song/StageMode";
import { finger } from "../song/__tests__/touch";

const closeSheet = vi.fn();
const openSheet = vi.fn();
const closePlayer = vi.fn();
const playTrack = vi.fn();
const togglePlay = vi.fn();
const retrySheet = vi.fn();
const seek = vi.fn();
const getAudio = vi.fn(() => null);

type Sheet = {
  _id: string;
  title: string;
  author?: string;
  slug: string;
  key?: string;
  bpm?: string;
  timeSig?: string;
  cover?: string | null;
  rehearsalMixes?: unknown[];
  chords?: { key: string; content: string }[];
  history?: unknown[];
};

const BASE: Sheet = {
  _id: "song-1",
  title: "Canción de Prueba",
  author: "Autor de Prueba",
  slug: "cancion-de-prueba",
  key: "G",
};

// Mutable, because the mocked `usePlayer` reads it at render: each test sets the
// sheet it needs (and `null` is the CLOSED sheet, which is how the sheet shuts).
let sheet: Sheet | null = BASE;
let sheetPlayKey: string | null = null;
let sheetPlace: number | null = null;
let sheetError = false;
let sheetLoading = false;

// jsdom ships no Web Audio API and the meta row now holds a real `TempoPill`.
// Same fake as `tempoPill.test.tsx` — the smallest context the scheduler touches.
const contexts: FakeAudioContext[] = [];

class FakeAudioContext {
  constructor() {
    contexts.push(this);
  }
  currentTime = 0;
  state = "suspended";
  destination = {};
  resume = vi.fn(() => Promise.resolve());
  suspend = vi.fn(() => Promise.resolve());
  createOscillator() {
    return {
      type: "sine",
      frequency: { value: 0 },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
  }
  createGain() {
    return {
      gain: { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    };
  }
}

vi.mock("@/app/context/PlayerContext", () => ({
  usePlayer: () => ({
    sheet,
    sheetLoading,
    sheetError,
    sheetPlayKey,
    sheetPlace,
    retrySheet,
    rate: 1,
    loop: null,
    closeSheet,
    openSheet,
    playTrack,
    togglePlay,
    closePlayer,
    seek,
    getAudio,
    audioReady: false,
    player: { track: null, isPlaying: false },
  }),
}));

beforeEach(() => {
  sheet = BASE;
  sheetPlayKey = null;
  sheetPlace = null;
  sheetError = false;
  sheetLoading = false;
  forgetPicked();
  contexts.length = 0;
  vi.stubGlobal("AudioContext", FakeAudioContext);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SongSheet head", () => {
  it("is a dialog named after the song, with one heading drawn by CueDialog's own head", () => {
    render(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );

    const dialog = screen.getByRole("dialog", { name: /Canción/ });
    expect(dialog).toBeTruthy();

    const headings = document.querySelectorAll("h2");
    expect(headings.length).toBe(1);
    expect(headings[0].textContent).toBe(BASE.title);

    const head = document.querySelector("[data-cue-head]");
    expect(head).toBeTruthy();
    expect(head!.textContent).toContain(BASE.title);
  });

  it("heads with the Spanish name alone; the original joins the line under it", () => {
    sheet = { ...BASE, title: "Cordero y León (Lion and The Lamb)" };
    render(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );
    const headings = document.querySelectorAll("h2");
    expect(headings.length).toBe(1);
    expect(headings[0].textContent).toBe("Cordero y León");
    expect(screen.getByText(/Lion and The Lamb/).textContent).toContain(BASE.author!);
  });
});

describe("SongSheet from a service", () => {
  const show = () => render(<CueDialogProvider><SongSheet /></CueDialogProvider>);
  const pageLink = () => screen.getByRole("link", { name: "Ver la página completa" }).getAttribute("href");
  const mix = (tone: string) => ({ _key: tone, kind: "full", tone, sourceHash: "x" });

  it("the page link carries the service's key; from the library it does not", () => {
    show();
    expect(pageLink()).toBe("/posts/cancion-de-prueba");
    cleanup();
    sheetPlayKey = "F#";
    show();
    expect(pageLink()).toBe("/posts/cancion-de-prueba?tono=F%23");
  });

  it("lists the mixes in the key being played; from the library, every one", () => {
    sheet = { ...BASE, rehearsalMixes: [mix("G"), mix("A")] };
    show();
    expect(screen.getAllByRole("button", { name: /^Reproducir/ })).toHaveLength(2);
    cleanup();
    sheetPlayKey = "A";
    show();
    expect(screen.getAllByRole("button", { name: /^Reproducir/ })).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "A" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("SongSheet's menu of parts", () => {
  installMotionTestEnv();
  const show = () => render(<StageProvider><CueDialogProvider><MotionProvider><SongSheet /></MotionProvider></CueDialogProvider></StageProvider>);
  const names = () => Array.from(screen.queryByRole("navigation", { name: "Partes de la canción" })?.querySelectorAll("button") ?? [], (b) => b.getAttribute("aria-current") ? `[${b.textContent}]` : b.textContent);

  it("lists only what the song has, marks the one tapped, and moves the sheet to it", () => {
    sheet = { ...BASE, chords: [{ key: "G", content: "[G]Santo" }], rehearsalMixes: [{ _key: "a", kind: "full", tone: "G", sourceHash: "x" }] };
    show();
    expect(names()).toEqual(["[Letra]", "Ensayo"]);
    const box = document.getElementById("hoja-ensayo")!.parentElement!;
    box.scrollTo = vi.fn() as unknown as typeof box.scrollTo;
    fireEvent.click(screen.getByRole("button", { name: "Ensayo" }));
    expect(names()).toEqual(["Letra", "[Ensayo]"]);
    expect(box.scrollTo).toHaveBeenCalledTimes(1);
  });

  it("a song with one part has no menu, and its title says what it is", () => {
    sheet = { ...BASE, chords: [{ key: "G", content: "[G]Santo" }] };
    show();
    expect(names()).toEqual([]);
    expect(screen.getByText("Letra").parentElement!.className).not.toContain("sr-only");
  });
});

describe("SongSheet's chart", () => {
  installMotionTestEnv();
  const charted: Sheet = { ...BASE, chords: [{ key: "G", content: "[G]Santo" }] };
  const set = [
    { id: "song-1", slug: "cancion-de-prueba", title: "Canción de Prueba", key: "A" },
    { id: "song-2", slug: "dos", title: "Dos (Two)", key: null },
  ];
  const tree = () => (
    <StageProvider><CueDialogProvider><MotionProvider><SongSheet /><StageMode /></MotionProvider></CueDialogProvider></StageProvider>
  );
  const pill = () => screen.getByText(/^orig\./).parentElement!.textContent;

  it("the key pill moves with the chart, and says the key it was moved from only while it is another", () => {
    sheet = charted;
    render(tree());
    expect(screen.queryByText(/^orig\./)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Subir medio tono" }));
    expect(pill()).toBe("A♭orig. G");
    fireEvent.click(screen.getByRole("button", { name: /Volver al original/ }));
    expect(screen.queryByText(/^orig\./)).toBeNull();
    cleanup();
    sheetPlayKey = "A";
    render(tree());
    expect(pill()).toBe("Aorig. G");
    fireEvent.click(screen.getByRole("button", { name: "Subir medio tono" }));
    expect(pill()).toBe("B♭orig. G");
  });

  it("«Sigue» opens the next song at its place and the focus lands on its title", () => {
    saveRun({ songs: set });
    sheet = charted;
    sheetPlayKey = "A";
    sheetPlace = 0;
    const view = render(tree());
    fireEvent.click(screen.getByRole("button", { name: /Sigue:\s*Dos/ }));
    expect(openSheet).toHaveBeenLastCalledWith("song-2", undefined, 1);
    sheet = { ...charted, _id: "song-2", title: "Dos (Two)", slug: "dos" };
    sheetPlayKey = null;
    sheetPlace = 1;
    view.rerender(tree());
    expect(document.activeElement?.textContent).toBe("Dos");
    expect(document.activeElement?.closest("h2")).toBeTruthy();
    // Back in the Biblioteca the same song, with no key either, has nothing after it.
    cleanup();
    saveRun({ songs: [set[1], set[0]] });
    sheetPlace = null;
    render(tree());
    expect(screen.queryByText(/Sigue/)).toBeNull();
  });

  it("an arrow opens the song beside this one, which is named before it loads, and keeps the focus", async () => {
    saveRun({ songs: set });
    sheet = charted;
    sheetPlayKey = "A";
    sheetPlace = 0;
    const view = render(tree());
    expect(screen.getByText("Canción 1 de 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Es la primera canción" }).getAttribute("aria-disabled")).toBe("true");
    const next = screen.getByRole("button", { name: "Canción siguiente: Dos" });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(openSheet).toHaveBeenLastCalledWith("song-2", undefined, 1));
    sheet = null;
    sheetLoading = true;
    sheetPlayKey = null;
    sheetPlace = 1;
    view.rerender(tree());
    expect(document.querySelector("h2")!.textContent).toBe("Dos");
    expect(screen.getByText("Canción 2 de 2")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Es la última canción" }));
    expect(screen.getByText("Dos, canción 2 de 2").getAttribute("aria-live")).toBe("polite");
    sheetLoading = false;
    sheet = { ...charted, _id: "song-2", title: "Dos (Two)", slug: "dos" };
    view.rerender(tree());
    expect(document.activeElement?.getAttribute("data-step")).toBe("1");
  });

  it("a swipe over the words opens it too; one over the head does not", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
    openSheet.mockClear();
    saveRun({ songs: set });
    sheet = charted;
    sheetPlayKey = "A";
    sheetPlace = 0;
    render(tree());
    finger(document.querySelector("h2")!, [[300, 60], [290, 60], [100, 60]]);
    expect(openSheet).not.toHaveBeenCalled();
    const letra = document.getElementById("hoja-letra")!;
    finger(letra, [[300, 400], [290, 400], [100, 400]], { lift: false });
    // The new name takes the old one's place in the head, which does not move.
    const [old, next] = Array.from(document.querySelectorAll<HTMLElement>("h2 > span > span"));
    expect([old.textContent, old.style.opacity, next.textContent, next.style.opacity]).toEqual(["Canción de Prueba", "0", "Dos", "1"]);
    act(() => { letra.dispatchEvent(new Event("touchend", { bubbles: true })); });
    await waitFor(() => expect(openSheet).toHaveBeenCalledWith("song-2", undefined, 1));
    vi.restoreAllMocks();
  });

  it("opens on the close button, with arrows in the head or without", () => {
    saveRun({ songs: set });
    sheet = charted;
    sheetPlayKey = "A";
    sheetPlace = 0;
    render(tree());
    expect(document.activeElement?.hasAttribute("data-cue-close")).toBe(true);
    cleanup();
    sheetPlace = null;
    render(tree());
    expect(screen.queryByText(/^Canción \d de/)).toBeNull();
    expect(document.activeElement?.hasAttribute("data-cue-close")).toBe(true);
  });

  it("closing Atril gives the focus back to its button on the sheet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => charted })));
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
    sheet = charted;
    render(tree());
    const button = screen.getByRole("button", { name: "Atril" });
    fireEvent.click(button);
    const close = await screen.findByRole("button", { name: "Cerrar Atril" });
    await act(async () => { fireEvent.click(close); });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cerrar Atril" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("a song that did not load can be asked for again", () => {
    sheet = null;
    sheetError = true;
    render(tree());
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    expect(retrySheet).toHaveBeenCalledTimes(1);
  });
});

describe("SongSheet history", () => {
  it("says who led each past service, and only the date when nobody is recorded", () => {
    sheet = {
      ...BASE,
      history: [
        { week: "2026-12-20", _type: "featuredSongs", play_key: "G", leaders: [{ name: "Gali" }, { name: "Hans" }] },
        { week: "2026-12-12", _type: "saturdarSongs", play_key: "A", leaders: [{ name: "Lia" }] },
        { week: "2026-11-01", _type: "featuredSongs", play_key: "A", leaders: [] },
      ],
    };
    render(<CueDialogProvider><SongSheet /></CueDialogProvider>);
    const rows = screen.getAllByRole("button", { name: /de 2026/ }).map((b) => b.textContent);
    expect(rows[0]).toContain("Domingo 20 de diciembre de 2026Dirigieron");
    expect(rows[1]).toContain("Sábado 12 de diciembre de 2026Dirigió");
    expect(rows[2]).toBe("Domingo 1 de noviembre de 2026A");
  });
});

describe("SongSheet cover", () => {
  it("stands the album's cover beside the artist line, as a JPEG at the shelf's size (ADR-0088)", () => {
    sheet = { ...BASE, cover: "https://cdn.sanity.io/images/p/d/abc-600x600.webp" };
    render(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );
    const img = screen.getByRole("dialog").querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://cdn.sanity.io/images/p/d/abc-600x600.webp?w=400&h=400&fit=crop&fm=jpg");
    expect(img?.getAttribute("alt")).toBe("");
    // Beside the artist, NOT beside the pills: next to a 76 px cover they wrapped to three rows.
    const artistRow = screen.getByText(/Autor de Prueba/).parentElement!;
    expect(artistRow.contains(img!)).toBe(true);
    expect(artistRow.textContent).not.toContain("BPM");
  });

  it("a song with no cover gets no tile at all — a sheet is not a list, an empty square would be a hole", () => {
    for (const cover of [undefined, null, "https://img.youtube.com/vi/x/hqdefault.jpg"]) {
      sheet = { ...BASE, cover };
      const { unmount } = render(
        <CueDialogProvider>
          <SongSheet />
        </CueDialogProvider>,
      );
      const dialog = screen.getByRole("dialog");
      expect(dialog.querySelector("img")).toBeNull();
      expect(dialog.querySelector(".h-\\[76px\\]")).toBeNull();
      unmount();
    }
  });
});

describe("SongSheet tempo", () => {
  it("clicks the tempo from the meta row, with the sheet's own chrome", () => {
    sheet = { ...BASE, bpm: "120", timeSig: "4/4" };
    render(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );

    const pill = screen.getByRole("button", { name: "Marcar tempo con clic, 120 BPM, compás 4/4" });
    expect(pill.className).toContain("brand-tempo-pill");
    expect(pill.className).toContain("rounded-full");
    expect(pill.style.getPropertyValue("--tempo-period")).toBe("500ms");

    fireEvent.click(pill);
    expect(pill.getAttribute("aria-pressed")).toBe("true");
    expect(pill.getAttribute("aria-label")).toBe("Detener el clic, 120 BPM, compás 4/4");
  });

  it("keeps the static span for a tempo nobody can beat", () => {
    sheet = { ...BASE, bpm: "libre" };
    render(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );

    expect(screen.queryByRole("button", { name: /tempo/i })).toBeNull();
    const span = screen.getByText("libre BPM");
    // The same 48 px ring the key and the compás wear (ADR-0070's Biblioteca pass).
    expect(span.className).toContain("min-h-[48px]");
  });

  it("stops the click when the sheet closes", () => {
    vi.useFakeTimers();
    sheet = { ...BASE, bpm: "120", timeSig: "4/4" };
    const { rerender } = render(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );

    // The open dialog keeps timers of its own (its reveal), so what is pinned is
    // the DELTA: the click adds a loop, and closing the sheet must give it back.
    const baseline = vi.getTimerCount();
    fireEvent.click(screen.getByRole("button", { name: "Marcar tempo con clic, 120 BPM, compás 4/4" }));
    expect(vi.getTimerCount()).toBe(baseline + 1);

    // The sheet shuts: `usePlayer` hands back no song at all.
    sheet = null;
    rerender(
      <CueDialogProvider>
        <SongSheet />
      </CueDialogProvider>,
    );

    expect(screen.queryByRole("button", { name: /BPM/ })).toBeNull();
    expect(vi.getTimerCount()).toBe(baseline);
    // And the sound stopped with the loop, not just the scheduling.
    expect(contexts).toHaveLength(1);
    expect(contexts[0].suspend).toHaveBeenCalledTimes(1);
  });
});
