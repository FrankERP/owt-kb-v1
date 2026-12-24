/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TextSizeControl from "../TextSizeControl";

const pointer = (fine: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: fine && query === "(pointer: fine)", media: query, addEventListener() {}, removeEventListener() {} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TextSizeControl", () => {
  it("on a phone offers the sizes, and never promises to follow the phone's own setting", () => {
    pointer(false);
    render(<TextSizeControl />);
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(screen.queryByText(/ajuste de tu teléfono/)).toBeNull();
  });

  it("on a computer, where the sizes do nothing, says how to zoom instead", () => {
    pointer(true);
    const { container } = render(<TextSizeControl />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(container.textContent).toContain("usa Ctrl y + para agrandar");
    expect(container.textContent).toContain("en Mac, Cmd y +");
  });
});
