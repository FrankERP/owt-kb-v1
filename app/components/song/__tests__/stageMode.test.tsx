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
import ChordChart from "../../ChordChart";
import { TransposeProvider, useTransposeOptional } from "../TransposeProvider";
import { forgetPicked, keyPlace } from "@/app/utils/songKeys";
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
  largo: { _id: "largo", title: "Largo", key: "G", chords: [{ key: "G", content: Array.from({ length: 12 }, (_, i) => `[G]Línea ${i}`).join("\n") }] },
  dibujo: { _id: "dibujo", title: "Dibujo", body: [
    { _type: "block", _key: "h", style: "h4", markDefs: [], children: [{ _type: "span", _key: "s", text: "Puente", marks: [] }] },
    { _type: "image", _key: "i", url: "https://cdn.sanity.io/images/p/d/a-10x10.png", alt: "Un cifrado" },
  ] },
  dos: { _id: "dos", title: "Dos", key: "Db", body: [{ _type: "block", _key: "a", style: "normal", markDefs: [], children: [{ _type: "span", _key: "s", text: "Solo letra", marks: [] }] }] },
};

let failing = false;
const release = vi.fn(async () => {});
const request = vi.fn(async () => ({ released: false, release }));

function Open() {
  const { openStage, rememberRun } = useStage();
  return <button type="button" onClick={(e) => { rememberRun(run); openStage(run, 0, e.currentTarget); }}>abrir</button>;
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
  forgetPicked();
  // A device that already knows where to tap.
  localStorage.setItem("owt-stage-hints", "2");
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

/** The quiet line under the title: the place in the set and the key that sounds. */
const head = () => screen.getByRole("heading", { level: 2 }).nextElementSibling?.textContent;
const chords = () => Array.from(document.querySelectorAll("[data-chord]"), (n) => n.textContent!.trim());

describe("Atril", () => {
  it("reads the whole set at once and shows the song in the set's key, screen on", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(chords()).toEqual(["E", "G♯m"]));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(head()).toBe("1 de 2 · E");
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
    expect(head()).toBe("1 de 2 · E");
  });

  it("moves the key of the song on the stand and brings it back to the one the service plays it in", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(chords()).toEqual(["E", "G♯m"]));
    fireEvent.click(screen.getByRole("button", { name: "Subir medio tono" }));
    expect(chords()).toEqual(["F", "Am"]);
    expect(head()).toBe("1 de 2 · F");
    fireEvent.click(screen.getByRole("button", { name: /Volver al tono del servicio, E/ }));
    expect(chords()).toEqual(["E", "G♯m"]);
    expect(screen.queryByRole("button", { name: /Volver al/ })).toBeNull();
  });

  it("remembers its own letter size", async () => {
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await screen.findByRole("region");
    fireEvent.click(screen.getByRole("button", { name: "Letra más grande" }));
    // jsdom's window is 1024 wide, so it opened at the wide screen's 1.75.
    expect(localStorage.getItem("owt-stage-text")).toBe("2.1");
    expect(screen.getByRole("region").style.getPropertyValue("--song-text")).toBe("2.1");
  });

  it("says a song did not load and reads it again on request", async () => {
    failing = true;
    mount();
    fireEvent.click(screen.getByText("abrir"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    failing = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" })); });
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
    mount(<><NextInSet song={{ slug: "uno", key: "E", at: 0 }} /><NextInSet song={{ slug: "dos", key: "Db" }} /></>);
    expect(screen.queryByText(/Sigue/)).toBeNull();
    fireEvent.click(screen.getByText("abrir"));
    const link = screen.getByRole("link", { hidden: true, name: /Sigue:\s*Dos/ });
    expect(link.getAttribute("href")).toBe("/posts/dos?tono=Db&lugar=2");
  });

  it("opens the next song in place on the sheet", () => {
    const onPick = vi.fn();
    mount(<NextInSet song={{ id: "uno", key: "E", at: 0 }} onPick={onPick} />);
    fireEvent.click(screen.getByText("abrir"));
    fireEvent.click(screen.getAllByRole("button", { hidden: true, name: /Sigue:\s*Dos/ })[0]);
    expect(onPick).toHaveBeenCalledWith(run.songs[1], 1);
  });
});

describe("the «Atril» button", () => {
  it("opens the song alone when it was not opened from a set", async () => {
    mount(<StageButton song={{ id: "dos", slug: "dos", title: "Dos", key: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Atril" }));
    expect(await screen.findByText("Solo letra")).toBeTruthy();
    expect(head()).toBe("D♭");
  });

  it("starts at the place the song was opened from, when the set repeats it", async () => {
    const twice: SetRun = { songs: [run.songs[1], run.songs[0], run.songs[1]] };
    function Remember() {
      const { rememberRun } = useStage();
      return <button type="button" onClick={() => rememberRun(twice)}>set</button>;
    }
    mount(<><Remember /><StageButton song={{ ...run.songs[1], at: 2 }} /></>);
    fireEvent.click(screen.getByText("set"));
    fireEvent.click(screen.getByRole("button", { name: "Atril" }));
    await screen.findByText("Solo letra");
    expect(head()).toBe("3 de 3 · D♭");
  });
});

describe("Atril and the page share one key", () => {
  const song = SONGS.uno as { key: string; chords: { key: string; content: string }[] };
  const two = { ...song, chords: [...song.chords, { key: "A", content: "[A]Otra [E]versión" }] };
  const Hero = () => <p data-testid="hero">{useTransposeOptional()?.soundingKey}</p>;
  const page = () => (
    <TransposeProvider nativeKey="G" initialSemitones={9} place={keyPlace("uno", "E")}>
      <Hero />
      <ChordChart charts={two.chords} defaultKey="E" songKey="G" place={keyPlace("uno", "E")} toolbarEnd={<StageButton song={run.songs[0]} />} />
    </TransposeProvider>
  );
  const inside = (root: Element | null, name: string) =>
    Array.from(root!.querySelectorAll("button")).find((b) => b.getAttribute("aria-label") === name)!;
  const chordsOf = (root: Element | null) => Array.from(root!.querySelectorAll("[data-chord]"), (n) => n.textContent!.trim());
  const pageRoot = () => document.querySelector("[data-cue-app-root]");
  const stand = () => document.querySelector("[data-cue-layer]");

  it("opens in the key and version on screen, and leaves the page in its own", async () => {
    SONGS.uno = two;
    try {
      mount(page());
      expect(screen.getByTestId("hero").textContent).toBe("E");
      fireEvent.click(inside(pageRoot(), "Subir medio tono"));
      expect(screen.getByTestId("hero").textContent).toBe("F");
      fireEvent.click(screen.getByRole("button", { name: "Atril" }));
      await waitFor(() => expect(chordsOf(stand())).toEqual(["F", "Am"]));
      fireEvent.click(inside(stand(), "Subir medio tono"));
      expect(head()).toBe("F♯");
      expect(screen.getByTestId("hero").textContent).toBe("F#");
      expect(chordsOf(pageRoot())).toEqual(["F♯", "A♯m"]);
      await act(async () => { fireEvent.click(inside(stand(), "Cerrar Atril")); });
      await waitFor(() => expect(stand()).toBeNull());
      // The other version, in the key it is written in.
      fireEvent.click(screen.getByRole("radio", { name: /versión 2 de 2/ }));
      fireEvent.click(screen.getByRole("button", { name: "Atril" }));
      await waitFor(() => expect(chordsOf(stand())).toEqual(["A", "E"]));
      expect(head()).toBe("A");
    } finally {
      SONGS.uno = song;
    }
  });
});

describe("closing Atril", () => {
  const openIt = async () => {
    mount();
    const button = screen.getByText("abrir");
    // Safari leaves the focus on the page when a button is clicked: nothing here focuses it.
    fireEvent.click(button);
    await screen.findByRole("region");
    return button;
  };
  const closed = () => waitFor(() => expect(screen.queryByRole("region")).toBeNull());

  it("gives the focus back to the button that opened it", async () => {
    const button = await openIt();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar Atril" }));
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("the browser's Back closes it and stays on the page", async () => {
    window.history.replaceState({ page: "aquí" }, "");
    const push = vi.spyOn(window.history, "pushState");
    await openIt();
    fireEvent.keyDown(window, { key: "PageDown" });
    expect(push).toHaveBeenCalledTimes(1);
    push.mockRestore();
    expect(window.history.state).toMatchObject({ page: "aquí", owtStage: true });
    act(() => window.history.back());
    await closed();
    expect(window.history.state).toEqual({ page: "aquí" });
  });

  it("its entry is never a stop of its own once it is closed", async () => {
    window.history.replaceState({ page: "aquí" }, "");
    await openIt();
    act(() => window.history.back());
    await closed();
    const landed: unknown[] = [];
    const note = () => landed.push(window.history.state?.owtStage ?? false);
    window.addEventListener("popstate", note);
    act(() => window.history.forward());
    await waitFor(() => expect(landed).toEqual([true, false]));
    window.removeEventListener("popstate", note);
    expect(window.history.state).toEqual({ page: "aquí" });
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("reloaded on its entry, it opens again without a second one", async () => {
    window.history.replaceState({ page: "aquí", owtStage: true }, "");
    const push = vi.spyOn(window.history, "pushState");
    await openIt();
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });

  it("closed, it is stepped over the way the person was going", async () => {
    const nav = Object.assign(new EventTarget(), { currentEntry: { index: 1 }, canGoForward: true });
    vi.stubGlobal("navigation", nav);
    mount();
    window.history.replaceState({ owtStage: true }, "");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const forward = vi.spyOn(window.history, "forward").mockImplementation(() => {});
    const land = (from: number) => {
      nav.dispatchEvent(Object.assign(new Event("currententrychange"), { from: { index: from } }));
      window.dispatchEvent(new PopStateEvent("popstate"));
      const went = [back.mock.calls.length, forward.mock.calls.length];
      back.mockClear();
      forward.mockClear();
      return went;
    };
    expect(land(0)).toEqual([0, 1]);
    expect(land(2)).toEqual([1, 0]);
    nav.canGoForward = false;
    expect(land(0)).toEqual([1, 0]);
    back.mockRestore();
    forward.mockRestore();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "");
  });

  it("closing it by hand takes its entry back out", async () => {
    window.history.replaceState({ page: "aquí" }, "");
    await openIt();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar Atril" }));
    await waitFor(() => expect(window.history.state).toEqual({ page: "aquí" }));
    await closed();
  });
});

describe("the first times on a device", () => {
  it("says where to tap, twice, until the first tap, key or three seconds", async () => {
    localStorage.removeItem("owt-stage-hints");
    const hint = () => document.querySelector("[data-stage-hint]");
    mount();
    fireEvent.click(screen.getByText("abrir"));
    await waitFor(() => expect(chords()).toHaveLength(2));
    expect(hint()!.textContent).toBe("AtrásToca para avanzarTambién con pedal o teclado");
    // It is a picture over the words, not a control: taps go through and nothing is read aloud.
    expect(hint()!.getAttribute("aria-hidden")).toBe("true");
    expect(hint()!.className).toContain("pointer-events-none");
    fireEvent.pointerDown(screen.getByRole("region"));
    expect(hint()).toBeNull();
    for (const shows of [true, false]) {
      fireEvent.click(screen.getByRole("button", { name: "Cerrar Atril" }));
      await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
      fireEvent.click(screen.getByText("abrir"));
      await screen.findByRole("region");
      expect(!!hint()).toBe(shows);
    }
  });

  it("goes away by itself", async () => {
    localStorage.removeItem("owt-stage-hints");
    vi.useFakeTimers();
    try {
      mount();
      fireEvent.click(screen.getByText("abrir"));
      await act(async () => { await vi.advanceTimersByTimeAsync(2900); });
      expect(document.querySelector("[data-stage-hint]")).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(document.querySelector("[data-stage-hint]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what Atril draws", () => {
  it("draws a fourth-level heading and a picture as the page does, each a line to page by", async () => {
    mount(<StageButton song={{ id: "dibujo", slug: null, title: "Dibujo", key: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "Atril" }));
    const picture = await screen.findByRole("img", { name: "Un cifrado" });
    expect(picture.getAttribute("src")).toContain("https://cdn.sanity.io/images/p/d/a-10x10.png?");
    expect(picture.hasAttribute("data-line")).toBe(true);
    expect(screen.getByText("Puente").dataset.line).toBe("heading");
  });

  it("says the chords are hidden, and brings them back", async () => {
    localStorage.setItem("owt-song-chords", "0");
    mount();
    fireEvent.click(screen.getByText("abrir"));
    expect(await screen.findByText(/Acordes ocultos/)).toBeTruthy();
    expect(chords()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar acordes" }));
    expect(chords()).toEqual(["E", "G♯m"]);
    expect(screen.queryByText(/Acordes ocultos/)).toBeNull();
  });

  it("a read that never answers becomes a message after twelve seconds", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_: string, init: RequestInit) => new Promise((_ok, fail) => {
      init.signal!.addEventListener("abort", () => fail(new Error("AbortError")));
    })));
    try {
      mount();
      fireEvent.click(screen.getByText("abrir"));
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Intentar de nuevo" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

// jsdom lays nothing out. This stands in for the browser: lines of one height down a scroller of 165, which
// stops at the end of what it holds, the room at the song's end included.
describe("Atril's pages on a laid out screen", () => {
  const SCREEN = 165;
  let line = 30;
  let observers: Array<() => void> = [];
  const proto = Element.prototype;
  const kept = ["clientHeight", "scrollTop"].map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)!] as const);
  const rect = proto.getBoundingClientRect;
  let scrolled = 0;

  const scroller = () => screen.getByRole("region");
  const lineCount = () => scroller().querySelectorAll("[data-line]").length;
  const room = () => parseFloat(document.querySelector<HTMLElement>("[data-stage-room]")!.style.height) || 0;
  const limit = () => Math.max(0, lineCount() * line + room() - SCREEN);
  const isScroller = (el: Element) => el.getAttribute("role") === "region";

  beforeEach(() => {
    line = 30;
    scrolled = 0;
    observers = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(private cb: () => void) { observers.push(cb); }
      observe() {}
      unobserve() {}
      disconnect() { observers = observers.filter((o) => o !== this.cb); }
    });
    Object.defineProperty(proto, "clientHeight", { configurable: true, get() { return isScroller(this) ? SCREEN : 0; } });
    Object.defineProperty(proto, "scrollTop", {
      configurable: true,
      get() { return isScroller(this) ? scrolled : 0; },
      set(v: number) { if (isScroller(this)) scrolled = Math.min(Math.max(0, v), limit()); },
    });
    proto.scrollTo = function (this: Element, o: ScrollToOptions) { this.scrollTop = o.top!; } as typeof proto.scrollTo;
    proto.getBoundingClientRect = function (this: Element) {
      const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 300, width: 300, height, x: 0, y: top }) as DOMRect;
      if (this.hasAttribute("data-line")) {
        const i = Array.from(scroller().querySelectorAll("[data-line]")).indexOf(this);
        return box(i * line - scrolled, line);
      }
      if (this.classList.contains("flow-root")) return box(-scrolled, lineCount() * line);
      return box(0, isScroller(this) ? SCREEN : 0);
    };
  });
  afterEach(() => {
    for (const [k, d] of kept) Object.defineProperty(proto, k, d);
    proto.getBoundingClientRect = rect;
  });

  const set: SetRun = { songs: [{ id: "largo", slug: "largo", title: "Largo", key: "G" }, run.songs[1]] };
  const openLong = async () => {
    function OpenLong() {
      const { openStage } = useStage();
      return <button type="button" onClick={() => openStage(set)}>largo</button>;
    }
    mount(<OpenLong />);
    fireEvent.click(screen.getByText("largo"));
    await waitFor(() => expect(lineCount()).toBe(12));
  };
  const next = () => fireEvent.keyDown(window, { key: "PageDown" });

  it("the last page starts on its own first line, not where the browser would stop", async () => {
    await openLong();
    next(); next();
    // Twelve lines of 30 on 165: without the room the browser stops at 195, in the middle of a line.
    expect(scrolled).toBe(300);
    next();
    expect(await screen.findByText("Solo letra")).toBeTruthy();
    expect(scrolled).toBe(0);
  });

  it("going back from a song's first page lands on the last page of the one before", async () => {
    await openLong();
    fireEvent.click(screen.getByRole("button", { name: /Sigue/ }));
    await screen.findByText("Solo letra");
    fireEvent.keyDown(window, { key: "PageUp" });
    await waitFor(() => expect(lineCount()).toBe(12));
    expect(scrolled).toBe(300);
    // The arrow of the foot opens it from its top.
    fireEvent.click(screen.getByRole("button", { name: /Sigue/ }));
    await screen.findByText("Solo letra");
    fireEvent.click(screen.getByRole("button", { name: /Canción anterior/ }));
    await waitFor(() => expect(lineCount()).toBe(12));
    expect(scrolled).toBe(0);
  });

  it("keeps the line at the top when the letters grow or the screen turns", async () => {
    await openLong();
    next();
    expect(scrolled).toBe(150);
    line = 40;
    fireEvent.click(screen.getByRole("button", { name: "Letra más grande" }));
    expect(scrolled).toBe(200);
    line = 25;
    act(() => observers.forEach((o) => o()));
    expect(scrolled).toBe(125);
  });

  it("stays at the top of the song, over its key, when the letters grow there", async () => {
    await openLong();
    line = 40;
    fireEvent.click(screen.getByRole("button", { name: "Letra más grande" }));
    expect(scrolled).toBe(0);
  });
});
