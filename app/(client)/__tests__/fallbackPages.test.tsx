/** @vitest-environment jsdom */
// R6 Task 5 + StatusScreen pass: the four dead-end screens — not-a-member, the
// client error boundary and the two 404s — share one presentational shell
// (`StatusScreen`), reveal like every other route, and offer full-width house
// `Button` actions rather than bespoke links or hand-spelled controls.
//
// These pages are the ones nobody looks at until something has already gone
// wrong, which is exactly why a guard is worth more here than a screenshot: a
// class string that drifts on `/biblioteca` is noticed in a day, one that drifts
// on `posts/not-found` is noticed by a member who followed a dead link.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("next/image", () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => (
    <img src={src} alt={alt} className={className} />
  ),
}));

import NotAMemberPage from "../auth/not-a-member/page";
import ClientError from "../error";
import PageNotFound from "../not-found";
import SongNotFound from "../posts/not-found";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The revealed block, and the action inside it. */
const revealed = (container: HTMLElement) => container.querySelector("[data-reveal]") as HTMLElement | null;

describe("fallback pages", () => {
  it("reveals the not-a-member screen through StatusScreen and signs out through a Button", () => {
    const { container } = render(<NotAMemberPage />);
    const block = revealed(container);
    expect(block).not.toBeNull();
    expect(block!.style.getPropertyValue("--reveal-i")).toBe("0");

    expect(container.querySelector("img.brand-lockup-mark")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("Acceso no autorizado");

    const action = container.querySelector("button");
    expect(action?.textContent).toContain("Salir y entrar con otra cuenta");
    expect(action?.className).toMatch(/rounded-lg/);
    expect(action?.className).toMatch(/\bw-full\b/);
  });

  it("reveals the error boundary and keeps both full-width Buttons", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("x");
    const { container } = render(<ClientError error={err} reset={() => {}} />);
    const block = revealed(container);
    expect(block).not.toBeNull();
    expect(block!.style.getPropertyValue("--reveal-i")).toBe("0");

    expect(container.querySelector("img.brand-lockup-mark")).not.toBeNull();
    expect(errorSpy).toHaveBeenCalledWith("[client] page error:", err);

    const actions = [...container.querySelectorAll("button, a")];
    expect(actions.map((el) => el.textContent?.trim())).toEqual(["Reintentar", "Ir al inicio"]);
    for (const el of actions) {
      expect(el.className).toMatch(/rounded-lg/);
      expect(el.className).toMatch(/\bw-full\b/);
    }
  });

  it("calls reset when «Reintentar» is clicked on the error boundary", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reset = vi.fn();
    render(<ClientError error={new Error("boom")} reset={reset} />);

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("reveals the group 404 and links home through a full-width Button", () => {
    const { container } = render(<PageNotFound />);
    const block = revealed(container);
    expect(block).not.toBeNull();
    expect(block!.style.getPropertyValue("--reveal-i")).toBe("0");

    expect(container.querySelector("img.brand-lockup-mark")).not.toBeNull();
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/");
    expect(link?.textContent).toContain("Ir al inicio");
    expect(link?.className).toMatch(/rounded-lg/);
    expect(link?.className).toMatch(/\bw-full\b/);
  });

  it("reveals the song 404, names the song, and links to the library through a full-width Button", () => {
    const { container } = render(<SongNotFound />);
    const block = revealed(container);
    expect(block).not.toBeNull();
    expect(block!.style.getPropertyValue("--reveal-i")).toBe("0");

    expect(container.querySelector("img.brand-lockup-mark")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("Canción no encontrada");

    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/biblioteca");
    expect(link?.textContent).toContain("Ir a la biblioteca");
    expect(link?.className).toMatch(/rounded-lg/);
    expect(link?.className).toMatch(/\bw-full\b/);
  });
});
