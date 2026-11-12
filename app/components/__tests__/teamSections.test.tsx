/** @vitest-environment jsdom */
// The service card's team as folding sections of faces (the Inicio redesign,
// 2026-10-21). The pure rules — what each section holds, which ones open — are
// `app/utils/__tests__/teamSections.test.ts`; this asserts what the member sees:
// a closed section still names everyone, a tap overrides the default, a face
// falls back to initials, and «+ foto» is offered only on your own face.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import type { TeamInput } from "@/app/utils/teamSections";

installMotionTestEnv();

// next/image needs Next's loader config; the contract here is the URL and the
// fallback, so a plain <img> that forwards onError is enough (precedent: meHeader).
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element -- a test double for next/image itself
  default: ({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) => <img src={src} alt={alt} onError={onError} />,
}));

import TeamSections from "../TeamSections";

beforeAll(async () => {
  await import("@/app/components/ui/motionFeatures");
});
afterEach(cleanup);

const team: TeamInput = {
  leads: ["Gali"],
  bgvs: [{ member_name: "Pilar", alias: "Pau" }],
  instruments: [{ label: "Bajo", person: "Frank" }, { label: "Batería", person: "Ramón" }],
  fohTeam: [{ label: "Audio", person: "Toño" }],
};

const mount = (props: Partial<Parameters<typeof TeamSections>[0]> = {}) =>
  render(
    <MotionProvider>
      <TeamSections team={team} myName="" {...props} />
    </MotionProvider>,
  );

const header = (label: RegExp) => screen.getByRole("button", { name: label });

describe("TeamSections", () => {
  it("opens the section you serve in and lists the rest by name while closed", () => {
    mount({ myName: "frank", viewerTypes: ["voz"] });
    expect(header(/Banda/).getAttribute("aria-expanded")).toBe("true");
    const voces = header(/Voces/);
    expect(voces.getAttribute("aria-expanded")).toBe("false");
    expect(voces.textContent).toContain("Gali · Pau");
    expect(header(/Cabina/).textContent).toContain("Toño");
  });

  it("falls back to the Tipo when you hold no seat, and a tap overrides either way", () => {
    mount({ myName: "lupe", viewerTypes: ["voz"] });
    expect(header(/Voces/).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header(/Cabina/));
    expect(header(/Cabina/).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header(/Voces/));
    expect(header(/Voces/).getAttribute("aria-expanded")).toBe("false");
  });

  it("shows a photo when the map has one, initials when it does not or the photo fails", () => {
    const { container } = mount({ myName: "frank", photos: { ramón: "https://lh3.googleusercontent.com/r" } });
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://lh3.googleusercontent.com/r");
    expect(screen.getByText("FR")).toBeTruthy();
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("RA")).toBeTruthy();
  });

  it("offers «+ foto» only on your own face, only where the surface knows photos", () => {
    mount({ myName: "frank", photos: {} });
    expect(screen.getByRole("link", { name: /^\+\sfoto$/ }).getAttribute("href")).toBe("/me/ajustes");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    cleanup();
    mount({ myName: "frank" });
    expect(screen.queryByRole("link", { name: /^\+\sfoto$/ })).toBeNull();
    cleanup();
    mount({ myName: "frank", photos: { frank: "https://lh3.googleusercontent.com/f" } });
    expect(screen.queryByRole("link", { name: /^\+\sfoto$/ })).toBeNull();
  });

  it("flags a person seated twice in one section, never as «tú»", () => {
    mount({ myName: "frank", team: { ...team, instruments: [{ label: "Bajo", person: "Frank" }, { label: "Guitarra", person: "frank " }] } });
    expect(header(/Banda/).getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelectorAll('[data-icon="warning"]').length).toBeGreaterThan(0);
    expect(screen.queryByText(/· tú/)).toBeNull();
  });

  it("opens a section with a double booking even for a viewer with no seat or Tipo, and keeps the ⚠ in its header when closed", () => {
    mount({ team: { ...team, fohTeam: [{ label: "Audio", person: "Toño" }, { label: "Luces", person: "Toño" }] } });
    const cabina = header(/Cabina/);
    expect(cabina.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(cabina);
    expect(header(/Cabina/).getAttribute("aria-expanded")).toBe("false");
    expect(header(/Cabina/).textContent).toContain("repetido");
    expect(header(/Cabina/).querySelector('[data-icon="warning"]')).not.toBeNull();
  });

  it("splits an open Voces into Lead, BGV and Coro panels whose label is the seat", () => {
    mount({ myName: "pau", team: { ...team, chorus: [{ member_name: "Lupe" }] } });
    expect(header(/Voces/).getAttribute("aria-expanded")).toBe("true");
    for (const label of ["Lead", "BGV", "Coro"]) expect(screen.getByText(`${label} · 1`, { selector: "p" })).toBeTruthy();
    // The seat is the panel's label, so only «tú» sits under a name there.
    expect(screen.getByText("tú").className).toContain("text-positive-fg");
    expect(screen.queryByText("Lead", { selector: "p.text-xs" })).toBeNull();
  });

  it("opens every section for an admin, whatever their seat or Tipo, and a tap still closes one", () => {
    mount({ myName: "frank", viewerTypes: ["instrumento"], openAll: true });
    for (const s of [/Voces/, /Banda/, /Cabina/]) expect(header(s).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header(/Cabina/));
    expect(header(/Cabina/).getAttribute("aria-expanded")).toBe("false");
  });

  it("lays the team out open from `lg` on the run sheet (`openAllFrom`) beside the folding sections a phone keeps", () => {
    const { container } = mount({ myName: "", viewerTypes: null, openAllFrom: "lg" });
    // The open rendering: no disclosures, every face, hidden below `lg` by CSS.
    const open = container.querySelector("[data-team-open]") as HTMLElement;
    expect(open.className).toContain("hidden");
    expect(open.className).toContain("lg:block");
    expect(open.querySelector("button[aria-expanded]")).toBeNull();
    expect(open.textContent).toContain("Voces");
    expect(open.textContent).toContain("Banda");
    expect(open.textContent).toContain("Cabina");
    // The folding rendering is the one a phone shows, and still folds as before.
    expect(open.previousElementSibling?.className).toContain("lg:hidden");
    expect(header(/Voces/).getAttribute("aria-expanded")).toBe("false");
  });

  it("ADR-0088 — on the service card (`sheet`) a section is found by its glyph and, closed, shows who is in it as faces", () => {
    mount({ myName: "", viewerTypes: null, sheet: true, photos: { gali: "https://lh3.googleusercontent.com/a/gali" } });
    // Microphone, guitar, sliders — one tile per section header.
    expect(header(/Voces/).querySelector('[data-icon="mic"]')).not.toBeNull();
    expect(header(/Banda/).querySelector('[data-icon="guitar"]')).not.toBeNull();
    expect(header(/Cabina/).querySelector('[data-icon="sliders"]')).not.toBeNull();
    // Closed: the names line stays (it is what a screen reader hears) and the faces join it.
    const voces = header(/Voces/);
    expect(voces.getAttribute("aria-expanded")).toBe("false");
    expect(voces.textContent).toContain("Gali");
    expect(voces.querySelectorAll(".animate-scale-in")).toHaveLength(2);
    expect(voces.querySelector("img")?.getAttribute("src")).toContain("gali");
    // Open, the stack leaves the header: the faces are in the body now.
    fireEvent.click(voces);
    expect(header(/Voces/).querySelector(".animate-scale-in")).toBeNull();
  });

  it("ADR-0088 — on the service card a band or booth face wears its seat's glyph; an ordinary card's does not", () => {
    const { container } = mount({ myName: "frank", viewerTypes: ["instrumento"], sheet: true, team: { ...team, instruments: [{ label: "Bass", person: "Frank" }, { label: "Drums", person: "Ramón" }] } });
    const banda = document.getElementById(header(/Banda/).getAttribute("aria-controls")!)!;
    expect(banda.querySelector('[data-icon="guitar"]')).not.toBeNull();
    expect(banda.querySelector('[data-icon="drum"]')).not.toBeNull();
    expect(container.querySelector('[data-icon="keys"]')).toBeNull();
    cleanup();
    mount({ myName: "frank", viewerTypes: ["instrumento"], team: { ...team, instruments: [{ label: "Bass", person: "Frank" }] } });
    expect(document.querySelector('[data-icon="guitar"]')).toBeNull();
    expect(document.querySelector('[data-icon="mic"]')).toBeNull();
  });

  it("renders ONE folding rendering, shown at every width, without `openAllFrom`", () => {
    const { container } = mount({ myName: "" });
    expect(container.querySelector("[data-team-open]")).toBeNull();
    expect(container.querySelector(".lg\\:hidden")).toBeNull();
  });

  it("renders nothing for a service with no one seated", () => {
    const { container } = mount({ team: {} });
    expect(container.textContent).toBe("");
  });
});
