/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";

installMotionTestEnv();

let pathname = "/";
let session: { user: Record<string, unknown> } | null = null;
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: session, status: session ? "authenticated" : "unauthenticated" }),
}));

import NavLinks from "../NavLinks";

function mount() {
  return render(
    <MotionProvider>
      <NavLinks />
    </MotionProvider>,
  );
}

const adminUser = { name: "Anel", email: "ana@x", role: "admin", ministries: ["worship"] };
const kidsUser = { name: "Kiko", email: "kiko@x", role: "member", ministries: ["kids"] };
const kidsManagerUser = { name: "Marta", email: "marta@x", role: "member", ministries: ["kids"], managesMinistries: ["kids"] };

beforeEach(() => { pathname = "/"; session = null; });
afterEach(() => { cleanup(); });

describe("NavLinks", () => {
  it("renders the worship links for an admin at /schedule with aria-current on Calendario", () => {
    pathname = "/schedule";
    session = { user: adminUser };
    mount();
    const nav = screen.getByLabelText("Secciones");
    const links = Array.from(nav.querySelectorAll("a")).map((n) => n.textContent?.trim());
    expect(links).toEqual(["Calendario", "Biblioteca", "Admin"]);
    expect(screen.getByRole("link", { name: "Calendario" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Biblioteca" }).getAttribute("href")).toBe("/biblioteca");
    expect(nav.querySelectorAll("[data-sliding-indicator]")).toHaveLength(1);
  });

  it("shows Calendario and Biblioteca to every worship member, on every page", () => {
    // R5 ruling 9: the `schedule`/`tags` props are gone. They were passed
    // inconsistently — the row changed shape between pages, and dropped both
    // links entirely on /kids — for a pair of links whose real gate is
    // ministry membership, which `inWorship` already carries.
    pathname = "/kids";
    session = { user: { name: "Bea", email: "bea@x", role: "member", ministries: ["worship"] } };
    mount();
    const nav = screen.getByLabelText("Secciones");
    const links = Array.from(nav.querySelectorAll("a")).map((n) => n.textContent?.trim());
    expect(links).toEqual(["Calendario", "Biblioteca"]);
  });

  // One ministry at a time (Frank, 2026-10-29: «no me gusta estar en lo de
  // Worship y ver lo de Kids»).
  it("in worship, a super-admin sees only worship's links behind an «Alabanza» switcher", () => {
    session = { user: { ...adminUser, role: "super-admin" } };
    mount();
    const nav = screen.getByLabelText("Secciones");
    expect(Array.from(nav.querySelectorAll("a")).map((n) => n.textContent?.trim())).toEqual(["Calendario", "Biblioteca", "Admin"]);
    expect(screen.getByRole("button", { name: /Alabanza/ })).toBeTruthy();
  });

  it("in Kids, the same super-admin sees only Kids' links", () => {
    pathname = "/kids/admin";
    session = { user: { ...adminUser, role: "super-admin" } };
    mount();
    const nav = screen.getByLabelText("Secciones");
    expect(Array.from(nav.querySelectorAll("a")).map((n) => n.textContent?.trim())).toEqual(["Kids", "Planear Kids"]);
    expect(screen.getByRole("button", { name: /Oasis Kids/ })).toBeTruthy();
  });

  it("a member of ONE ministry gets no switcher", () => {
    session = { user: adminUser };
    mount();
    expect(screen.queryByRole("button", { name: /Alabanza/ })).toBeNull();
  });

  it("in Jóvenes, the links are its two pages: Inicio and Calendario, one lit at a time", () => {
    // 2026-11-17: `/jovenes` became Inicio and the whole horizon moved to `/jovenes/calendario`.
    session = { user: { name: "Noe", email: "noe@x", role: "member", ministries: ["jovenes"] } };
    pathname = "/jovenes";
    const first = mount();
    const row = () => Array.from(screen.getByLabelText("Secciones").querySelectorAll("a")).map((n) => [n.textContent?.trim(), n.getAttribute("href"), n.getAttribute("aria-current")]);
    expect(row()).toEqual([["Inicio", "/jovenes", "page"], ["Calendario", "/jovenes/calendario", null]]);
    first.unmount();
    pathname = "/jovenes/calendario";
    const second = mount();
    expect(row()).toEqual([["Inicio", "/jovenes", null], ["Calendario", "/jovenes/calendario", "page"]]);
    second.unmount();
    // The planner belongs to neither: nothing is lit, as on worship's /admin for a non-link page.
    pathname = "/jovenes/admin";
    mount();
    expect(row().map((r) => r[2])).toEqual([null, null]);
  });

  it("renders nothing signed out", () => {
    session = null;
    mount();
    expect(screen.queryByLabelText("Secciones")).toBeNull();
  });

  it("hides Calendario/Biblioteca for a kids-only member and shows Kids", () => {
    session = { user: kidsUser };
    mount();
    const nav = screen.getByLabelText("Secciones");
    const links = Array.from(nav.querySelectorAll("a")).map((n) => n.textContent?.trim());
    expect(links).toEqual(["Kids"]);
  });

  it("shows Planear Kids for a kids manager but not for a plain kids member", () => {
    session = { user: kidsManagerUser };
    mount();
    const nav = screen.getByLabelText("Secciones");
    const links = Array.from(nav.querySelectorAll("a")).map((n) => n.textContent?.trim());
    expect(links).toEqual(["Kids", "Planear Kids"]);

    cleanup();
    session = { user: kidsUser };
    mount();
    const nav2 = screen.getByLabelText("Secciones");
    const links2 = Array.from(nav2.querySelectorAll("a")).map((n) => n.textContent?.trim());
    expect(links2).not.toContain("Planear Kids");
  });
});
