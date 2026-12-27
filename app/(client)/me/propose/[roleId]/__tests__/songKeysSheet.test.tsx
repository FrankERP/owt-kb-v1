/** @vitest-environment jsdom */
// «Ver tonos» (2026-12-27): the button on a proposal's row, the sheet it opens and the key it puts. The
// answers are the shared fixture's, so the sheet is read with the words both apps write.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import ProposalEditor from "../ProposalEditor";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { ToastProvider } from "@/app/components/ui/Toast";

const { answer } = JSON.parse(readFileSync("native/contract/song-key-history.json", "utf8"));

let offsetParent: PropertyDescriptor | undefined;
beforeAll(() => {
  offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.parentNode; } });
});
afterAll(() => { if (offsetParent) Object.defineProperty(HTMLElement.prototype, "offsetParent", offsetParent); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const roleDoc = { _id: "role-1", _type: "sunday_role", week: "2099-01-10", service_type: "sunday" as const, service_date: "2099-01-10" };
const song = (id: string, title: string, key: string | null) => ({ song_id: id, title, author: "Casa Alba", key, play_key: key });
const SONGS = [song("rio", "Río de gracia", "D"), song("canto", "Tu nombre es mi canto", "G"), song("nueva", "Nueva misericordia", "E")];

type Songs = Parameters<typeof ProposalEditor>[0]["proposal"] extends infer P ? NonNullable<P> extends { songs?: infer S } ? S : never : never;

function open(over: { status?: "draft" | "approved"; keys?: () => Response; songs?: ReturnType<typeof song>[] } = {}) {
  const calls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("/api/me/song-keys")) return over.keys?.() ?? Response.json(answer);
    return Response.json(url.startsWith("/api/me/songs") ? [{ _id: "vieja", title: "Vieja", author: "Lumbre", key: "B", previous_keys: ["B"] }] : {});
  });
  render(
    <ToastProvider><CueDialogProvider>
      <ProposalEditor roleDoc={roleDoc} currentUserId="me" proposal={{ _id: "p", _rev: "r", status: over.status ?? "draft", songs: (over.songs ?? SONGS) as unknown as Songs }} />
    </CueDialogProvider></ToastProvider>,
  );
  return { keyCalls: () => calls.filter((u) => u.startsWith("/api/me/song-keys")) };
}

describe("«Ver tonos» in the proposal editor", () => {
  it("asks once for every song, and a song never played says so instead of a button", async () => {
    const { keyCalls } = open();
    await screen.findByRole("button", { name: "Ver tonos de Río de gracia: 29 veces" });
    expect(keyCalls()).toEqual(["/api/me/song-keys?role=role-1&ids=canto,nueva,rio"]);
    expect(screen.getByText("Aún no se toca aquí")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ver tonos de nueva/i })).toBeNull();
  });

  it("shows the counts, who led and with whom, and a tap puts the key and leaves the sheet open", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /ver tonos de río/i }));
    const sheet = await screen.findByRole("dialog", { name: /río de gracia/i });
    const keys = within(within(sheet).getByRole("list", { name: "Tonos de Río de gracia" })).getAllByRole("button");
    expect(keys.map((b) => b.getAttribute("aria-label"))).toEqual(["C, 21 veces", "D♭, 6 veces, las últimas 3", "D, 2 veces, original"]);
    expect(keys.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
    expect(within(sheet).getByText("15 nov 2098, con Ximena")).toBeTruthy();
    expect(within(sheet).getByRole("heading", { name: "Beto, que dirige contigo" })).toBeTruthy();
    expect(within(sheet).getByText(/^La última vez tú la dirigiste/).textContent).toBe("La última vez tú la dirigiste en D♭ y Beto en C.");

    fireEvent.click(keys[1]);
    expect(within(sheet).getByRole("button", { name: /^D♭/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("dialog")).toBe(sheet);
    fireEvent.click(within(sheet).getByRole("button", { name: "Listo" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Tono de Río de gracia: D♭" })).toBeTruthy();
    // It is an unsaved change like any other key.
    expect(screen.getByText(/sin guardar/i)).toBeTruthy();
  });

  it("does not say «never» to a lead it has no record of", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /ver tonos de tu nombre/i }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("No apareces en las 3 veces que sabemos quién dirigió. De las otras 10 no hay dato.")).toBeTruthy();
    expect(within(sheet).getByText("1 vez no tiene tono guardado.")).toBeTruthy();
    const link = within(sheet).getByRole("link", { name: /últimas veces tocada/i });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/posts/canto-slug#historial", "_blank"]);
  });

  it("a failed read shows no button and is asked again when the list changes", async () => {
    let fails = true;
    const { keyCalls } = open({ keys: () => (fails ? new Response("{}", { status: 500 }) : Response.json(answer)) });
    await waitFor(() => expect(keyCalls()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: /ver tonos/i })).toBeNull();
    fails = false;
    fireEvent.click(screen.getByRole("button", { name: /agregar canción/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Agregar Vieja" }));
    await waitFor(() => expect(keyCalls()).toHaveLength(2));
    expect(keyCalls()[1]).toContain("ids=canto,nueva,rio,vieja");
    fireEvent.click(screen.getByRole("button", { name: "Listo" }));
    expect(await screen.findByRole("button", { name: /ver tonos de río/i })).toBeTruthy();
  });

  it("opens for a song the library keeps with no key", async () => {
    open({ songs: [song("rio", "Río de gracia", null)] });
    fireEvent.click(await screen.findByRole("button", { name: /ver tonos de río/i }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "C, 21 veces" }));
    expect(within(sheet).getByRole("button", { name: "C, 21 veces" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("asks for a setlist of more than fifty in two", async () => {
    const { keyCalls } = open({ songs: Array.from({ length: 60 }, (_, i) => song(`s${i}`, `Canción ${i}`, "C")) });
    await waitFor(() => expect(keyCalls()).toHaveLength(2));
    expect(keyCalls().flatMap((u) => u.split("ids=")[1].split(","))).toHaveLength(60);
  });

  it("an approved proposal asks for nothing and offers nothing", async () => {
    const { keyCalls } = open({ status: "approved" });
    await new Promise((r) => setTimeout(r, 0));
    expect(keyCalls()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /ver tonos/i })).toBeNull();
  });
});
