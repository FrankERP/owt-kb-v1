/** @vitest-environment jsdom */
// Nothing yet, no match and a failed read are the SAME block: a small icon, one sentence, one action.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import Button from "../Button";
import QuietState from "../QuietState";
import { CalendarIcon } from "../icons";

afterEach(cleanup);

describe("QuietState", () => {
  it("draws the same layout for an empty list and a failed read", () => {
    const { container: empty } = render(<QuietState text="Aún no hay domingos publicados." icon={<CalendarIcon size={24} />} />);
    const { container: failed } = render(<QuietState failed text="No pudimos leer las reuniones." />);
    expect(failed.firstElementChild!.className).toBe(empty.firstElementChild!.className);
    for (const c of [empty, failed]) {
      expect(c.querySelectorAll("svg")).toHaveLength(1);
      expect(c.querySelector("svg")!.closest("[aria-hidden=true]")).toBeTruthy();
      expect(c.innerHTML).not.toMatch(/uppercase|text-negative/);
    }
  });

  it("carries its action, and is the page's heading where it is the whole page", () => {
    render(<QuietState as="h1" failed text="No pudimos cargar esta página."><Button>Intentar de nuevo</Button></QuietState>);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No pudimos cargar esta página.");
    expect(screen.getByRole("button", { name: "Intentar de nuevo" })).toBeTruthy();
  });
});
