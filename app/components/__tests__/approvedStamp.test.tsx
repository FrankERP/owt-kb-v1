/** @vitest-environment jsdom */
// «Aprobada» («Los momentos» E): one shine the first time this device shows it, still afterwards.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ApprovedStamp from "../ApprovedStamp";

const shine = (id: string | null) =>
  render(<ApprovedStamp proposalId={id} label="Aprobada" />).container.querySelector("[data-shine]");

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shines once per proposal on this device", () => {
  expect(shine("p1")).not.toBeNull();
  cleanup();
  expect(shine("p1")).toBeNull();
  expect(shine("p2")).not.toBeNull();
});

it("is a still stamp when the device keeps nothing", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  const { container } = render(<ApprovedStamp proposalId="p1" label="Aprobada" />);
  expect(container.textContent).toBe("Aprobada");
  expect(container.querySelector("[data-shine]")).toBeNull();
});
