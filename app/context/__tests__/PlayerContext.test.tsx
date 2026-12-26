/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AudioPlayer from "@/app/components/AudioPlayer";
import { ToastProvider } from "@/app/components/ui/Toast";
import { PlayerProvider, usePlayer } from "../PlayerContext";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

class MockAudio extends EventTarget {
  src = "";
  duration = 0;
  currentTime = 0;
  pause = vi.fn();
  play = vi.fn(async () => {});
}

beforeEach(() => {
  vi.stubGlobal("Audio", MockAudio);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness() {
  const { openSheet, closeSheet, sheet, sheetLoading, sheetError } = usePlayer();
  return (
    <div>
      <button onClick={() => openSheet("song-a")}>open a</button>
      <button onClick={() => openSheet("song-b")}>open b</button>
      <button onClick={closeSheet}>close</button>
      <span data-testid="state">
        {sheetLoading ? "loading" : sheetError ? "error" : sheet?.title ?? "none"}
      </span>
    </div>
  );
}

function renderHarness() {
  return render(
    <PlayerProvider>
      <Harness />
    </PlayerProvider>,
  );
}

describe("PlayerContext sheet requests", () => {
  it("ignores stale out-of-order sheet responses", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", fetchMock);

    const { getByRole, getByTestId } = renderHarness();

    fireEvent.click(getByRole("button", { name: "open a" }));
    fireEvent.click(getByRole("button", { name: "open b" }));

    await act(async () => {
      second.resolve({ ok: true, json: async () => ({ _id: "song-b", title: "Song B" }) } as Response);
      await second.promise;
    });
    expect(getByTestId("state").textContent).toBe("Song B");

    await act(async () => {
      first.resolve({ ok: true, json: async () => ({ _id: "song-a", title: "Song A" }) } as Response);
      await first.promise;
    });
    expect(getByTestId("state").textContent).toBe("Song B");
  });

  it("does not reopen the sheet after closing during load", async () => {
    const pending = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => pending.promise));

    const { getByRole, getByTestId } = renderHarness();

    fireEvent.click(getByRole("button", { name: "open a" }));
    expect(getByTestId("state").textContent).toBe("loading");
    fireEvent.click(getByRole("button", { name: "close" }));

    await act(async () => {
      pending.resolve({ ok: true, json: async () => ({ _id: "song-a", title: "Song A" }) } as Response);
      await pending.promise;
    });

    expect(getByTestId("state").textContent).toBe("none");
  });
});

describe("a mix that is loading, or fails", () => {
  const track = { url: "/api/audio/s1/k1", title: "Banda completa", songTitle: "Santo", songSlug: "santo" };
  const other = { ...track, url: "/api/audio/s2/k2", songTitle: "Digno" };
  let audio: (MockAudio & { error?: unknown }) | null = null;

  beforeEach(() => {
    vi.stubGlobal("Audio", class extends MockAudio {
      constructor() {
        super();
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the test holds the provider's one element
        audio = this;
      }
    });
  });

  function Buttons() {
    const { playTrack, playQueue, togglePlay, closePlayer } = usePlayer();
    return (
      <>
        <button onClick={() => playTrack(track)}>one</button>
        <button onClick={() => playQueue([track, other])}>run</button>
        <button onClick={togglePlay}>toggle</button>
        <button onClick={() => closePlayer()}>close</button>
      </>
    );
  }
  const show = () => render(<PlayerProvider><ToastProvider><Buttons /><AudioPlayer /></ToastProvider></PlayerProvider>);
  const fire = (name: string) => act(() => { audio!.dispatchEvent(new Event(name)); });
  const FAILED = "No se pudo cargar la mezcla. Revisa tu señal e intenta de nuevo.";
  const said = (root: HTMLElement) => root.ownerDocument.body.textContent!.includes(FAILED);

  it("says «Cargando…» until there is sound, and again when it runs dry mid-song", () => {
    const { getByText, container } = show();
    fireEvent.click(getByText("one"));
    expect(container.textContent).toContain("Cargando…");
    fire("playing");
    expect(container.textContent).not.toContain("Cargando…");
    fire("waiting");
    expect(container.textContent).toContain("Cargando…");
    fireEvent.click(getByText("toggle"));
    expect(container.textContent).not.toContain("Cargando…");
  });

  it("a failed track stops, says so once, and the next tap loads it again", () => {
    const { getByText, getByRole, container } = show();
    fireEvent.click(getByText("one"));
    audio!.error = { code: 4 };
    fire("error");
    expect(said(container)).toBe(true);
    expect(container.textContent).not.toContain("Cargando…");
    audio!.src = "gone";
    fireEvent.click(getByRole("button", { name: /^Reproducir Santo/ }));
    expect(audio!.src).toBe(track.url);
    expect(container.textContent).toContain("Cargando…");
  });

  it("in a run the failure moves on in silence, and only the last one is told", () => {
    const { getByText, container } = show();
    fireEvent.click(getByText("run"));
    fire("error");
    expect(audio!.src).toBe(other.url);
    expect(said(container)).toBe(false);
    fire("error");
    expect(said(container)).toBe(true);
  });

  it("closing the player is never a failure", () => {
    const { getByText, container } = show();
    fireEvent.click(getByText("one"));
    fireEvent.click(getByText("close"));
    fire("error");
    expect(said(container)).toBe(false);
  });
});

describe("PlayerContext runs («Ensayar el setlist»)", () => {
  const track = (n: number) => ({ url: `/api/audio/s${n}/k${n}`, title: "Banda completa", songTitle: `Song ${n}`, songSlug: `s${n}` });
  let audio: MockAudio | null = null;

  beforeEach(() => {
    vi.stubGlobal("Audio", class extends MockAudio {
      constructor() {
        super();
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the test holds the provider's one element
        audio = this;
      }
    });
  });

  function RunHarness() {
    const { playQueue, playTrack, skip, closePlayer, queue, player } = usePlayer();
    return (
      <div>
        <button onClick={() => playQueue([track(1), track(2), track(3)])}>run</button>
        <button onClick={() => playTrack(track(9))}>single</button>
        <button onClick={() => skip(1)}>next</button>
        <button onClick={() => skip(-1)}>prev</button>
        <button onClick={() => closePlayer()}>close</button>
        <span data-testid="state">
          {player.track?.songTitle ?? "none"}|{queue ? `${queue.index + 1}/${queue.tracks.length}` : "single"}|{player.isPlaying ? "playing" : "paused"}
        </span>
      </div>
    );
  }

  function renderRun() {
    return render(<PlayerProvider><RunHarness /></PlayerProvider>);
  }

  it("advances by itself on `ended` through the SAME audio element, and stops after the last", async () => {
    const { getByRole, getByTestId } = renderRun();
    fireEvent.click(getByRole("button", { name: "run" }));
    const el = audio!;
    expect(getByTestId("state").textContent).toBe("Song 1|1/3|playing");
    expect(el.src).toBe("/api/audio/s1/k1");

    act(() => { el.dispatchEvent(new Event("ended")); });
    expect(getByTestId("state").textContent).toBe("Song 2|2/3|playing");
    expect(audio).toBe(el);
    expect(el.src).toBe("/api/audio/s2/k2");

    act(() => { el.dispatchEvent(new Event("ended")); });
    act(() => { el.dispatchEvent(new Event("ended")); });
    expect(getByTestId("state").textContent).toBe("Song 3|3/3|paused");
  });

  it("moves on when a mix fails to load mid-run, and closing never advances", () => {
    const { getByRole, getByTestId } = renderRun();
    fireEvent.click(getByRole("button", { name: "run" }));
    act(() => { audio!.dispatchEvent(new Event("error")); });
    expect(getByTestId("state").textContent).toBe("Song 2|2/3|playing");

    fireEvent.click(getByRole("button", { name: "close" }));
    act(() => { audio!.dispatchEvent(new Event("error")); });
    expect(getByTestId("state").textContent).toBe("none|single|paused");
  });

  it("skips forward and back; back restarts a track that has played more than 3 s", () => {
    const { getByRole, getByTestId } = renderRun();
    fireEvent.click(getByRole("button", { name: "run" }));
    fireEvent.click(getByRole("button", { name: "next" }));
    expect(getByTestId("state").textContent).toBe("Song 2|2/3|playing");

    audio!.currentTime = 42;
    fireEvent.click(getByRole("button", { name: "prev" }));
    expect(audio!.currentTime).toBe(0);
    expect(getByTestId("state").textContent).toBe("Song 2|2/3|playing");

    fireEvent.click(getByRole("button", { name: "prev" }));
    expect(getByTestId("state").textContent).toBe("Song 1|1/3|playing");
    fireEvent.click(getByRole("button", { name: "prev" }));
    expect(getByTestId("state").textContent).toBe("Song 1|1/3|playing");
  });

  it("a single track from a song's own list ends the run, and so does closing", () => {
    const { getByRole, getByTestId } = renderRun();
    fireEvent.click(getByRole("button", { name: "run" }));
    fireEvent.click(getByRole("button", { name: "single" }));
    expect(getByTestId("state").textContent).toBe("Song 9|single|playing");
    act(() => { audio!.dispatchEvent(new Event("ended")); });
    expect(getByTestId("state").textContent).toBe("Song 9|single|paused");

    fireEvent.click(getByRole("button", { name: "run" }));
    fireEvent.click(getByRole("button", { name: "close" }));
    expect(getByTestId("state").textContent).toBe("none|single|paused");
  });

  it("shows ▶, not ‖, when the browser refuses to start the audio", async () => {
    const { getByRole, getByTestId } = renderRun();
    audio!.play.mockImplementationOnce(() => Promise.reject(new Error("NotAllowedError")));
    await act(async () => { fireEvent.click(getByRole("button", { name: "run" })); });
    expect(getByTestId("state").textContent).toBe("Song 1|1/3|paused");
  });
});

describe("practising a part: slower, and again", () => {
  const track = { url: "/api/audio/s1/k1", title: "Bajo", songTitle: "Santo", songSlug: "santo" };
  const next = { ...track, url: "/api/audio/s1/k2" };
  const another = { ...track, url: "/api/audio/s2/k1", songTitle: "Digno", songSlug: "digno" };
  let audio!: MockAudio & { playbackRate: number; defaultPlaybackRate: number };

  beforeEach(() => {
    vi.stubGlobal("Audio", class extends MockAudio {
      playbackRate = 1;
      defaultPlaybackRate = 1;
      constructor() {
        super();
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the test holds the provider's one element
        audio = this;
      }
    });
  });

  function Practice() {
    const p = usePlayer();
    return (
      <div>
        <button onClick={() => p.playTrack(track)}>play</button>
        <button onClick={() => p.playTrack(next)}>other</button>
        <button onClick={() => p.playTrack(another)}>song</button>
        <button onClick={() => p.playQueue([track, another])}>run</button>
        <button onClick={() => p.skip(1)}>skip</button>
        <button onClick={() => p.skip(-1)}>back</button>
        <button onClick={() => p.seek(0.05)}>early</button>
        <button onClick={() => p.setRate(0.75)}>slow</button>
        <button onClick={p.markLoop}>mark</button>
        <button onClick={() => p.seek(0.9)}>far</button>
        <button onClick={() => p.seek(0.15)}>inside</button>
        <button onClick={() => p.closePlayer()}>close</button>
        <span data-testid="loop">{p.loop ? `${p.loop.a}-${p.loop.b}` : "none"}</span>
        <span data-testid="rate">{p.rate}</span>
      </div>
    );
  }
  const mount = () => {
    const view = render(<PlayerProvider><Practice /></PlayerProvider>);
    const press = (name: string) => fireEvent.click(view.getByRole("button", { name }));
    const loop = () => view.getByTestId("loop").textContent;
    press("play");
    audio.duration = 100;
    return { ...view, press, loop };
  };
  const heard = (seconds: number) => act(() => { audio.currentTime = seconds; audio.dispatchEvent(new Event("timeupdate")); });

  it("marks where the part starts and ends, goes back to its start and repeats it", () => {
    const { press, loop } = mount();
    heard(10);
    press("mark");
    expect(loop()).toBe("10-null");
    heard(20);
    press("mark");
    expect(loop()).toBe("10-20");
    expect(audio.currentTime).toBe(10);
    heard(19);
    expect(audio.currentTime).toBe(19);
    heard(20.2);
    expect(audio.currentTime).toBe(10);
  });

  it("takes the two marks in either order, and a double tap marks no part", () => {
    const { press, loop } = mount();
    heard(20);
    press("mark");
    press("mark");
    expect(loop()).toBe("20-null");
    heard(12);
    press("mark");
    expect(loop()).toBe("12-20");
  });

  it("keeps the first mark when the listener goes back to look for the other end", () => {
    const { press, loop } = mount();
    heard(20);
    press("mark");
    // The bar itself, dragged to second 5: with one end marked there is no part to leave.
    press("early");
    expect(audio.currentTime).toBe(5);
    expect(loop()).toBe("20-null");
    press("mark");
    expect(loop()).toBe("5-20");
  });

  it("going back to the top of the song ends the part, and leaves a lone mark alone", () => {
    const { press, loop } = mount();
    heard(10); press("mark"); press("back");
    expect(audio.currentTime).toBe(0);
    expect(loop()).toBe("10-null");
    heard(20); press("mark");
    expect(loop()).toBe("10-20");
    press("back");
    expect(audio.currentTime).toBe(0);
    expect(loop()).toBe("none");
  });

  it("repeats a part that ends with the mix, instead of stopping", () => {
    const { press } = mount();
    heard(90);
    press("mark");
    heard(100);
    press("mark");
    audio.play.mockClear();
    act(() => { audio.dispatchEvent(new Event("ended")); });
    expect(audio.currentTime).toBe(90);
    expect(audio.play).toHaveBeenCalledTimes(1);
  });

  it("ends the part when the listener goes elsewhere or changes mix, not when they move inside it", () => {
    const { press, loop } = mount();
    heard(10); press("mark"); heard(20); press("mark");
    press("inside");
    expect(loop()).toBe("10-20");
    press("far");
    expect(loop()).toBe("none");
    heard(10); press("mark");
    press("other");
    expect(loop()).toBe("none");
  });

  it("keeps the speed across the mixes of a song and forgets it when the player closes", () => {
    const { press, getByTestId } = mount();
    press("slow");
    press("other");
    expect([audio.playbackRate, audio.defaultPlaybackRate]).toEqual([0.75, 0.75]);
    press("close");
    expect(audio.playbackRate).toBe(1);
    expect(getByTestId("rate").textContent).toBe("1");
  });

  it("the next song starts at its own speed, tapped or reached by a run", () => {
    const { press, getByTestId } = mount();
    const speeds = () => [audio.playbackRate, audio.defaultPlaybackRate, Number(getByTestId("rate").textContent)];
    press("slow");
    press("song");
    expect(speeds()).toEqual([1, 1, 1]);
    press("run");
    press("slow");
    expect(speeds()).toEqual([0.75, 0.75, 0.75]);
    press("skip");
    expect(speeds()).toEqual([1, 1, 1]);
  });
});
