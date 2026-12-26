/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// A refresh that never lands, so the transition stays pending.
const never = new Promise<void>(() => {});
const refresh = vi.fn(() => never);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import RetryRead from "../RetryRead";

afterEach(cleanup);

it("keeps the focus on the button while the page loads again", async () => {
  render(<RetryRead />);
  const button = screen.getByRole("button", { name: "Intentar de nuevo" }) as HTMLButtonElement;
  button.focus();
  await act(async () => { button.click(); });
  expect(button.textContent).toBe("Cargando…");
  expect(button.disabled).toBe(false); // a browser drops the focus of one that becomes disabled
  expect(document.activeElement).toBe(button);
  button.click();
  expect(refresh).toHaveBeenCalledTimes(1);
});
