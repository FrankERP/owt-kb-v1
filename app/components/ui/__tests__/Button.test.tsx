/** @vitest-environment jsdom */
// app/components/ui/__tests__/Button.test.tsx
import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Button, { buttonClass } from "../Button";

afterEach(cleanup);

describe("Button", () => {
  it("ends the press it was given: the focus never leaves it, and it is deaf until it is back", () => {
    const onClick = vi.fn();
    const label = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
    const { rerender } = render(<Button onClick={onClick} done={false}>Guardar</Button>);
    const b = label("Guardar");
    b.focus();
    fireEvent.click(b);
    // As the callers pass it: `disabled` too while the save is in flight.
    rerender(<Button onClick={onClick} disabled busy busyLabel="Guardando…" done={false}>Guardar</Button>);
    expect(label("Guardando…").disabled).toBe(false); // jsdom keeps a disabled control's focus; a browser does not
    expect(b.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(b);
    rerender(<Button onClick={onClick} disabled done>Guardar</Button>);
    expect(label("Guardado").querySelector("svg")).toBeTruthy();
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<Button onClick={onClick} done={false}>Guardar</Button>);
    expect(document.activeElement).toBe(label("Guardar"));
    expect(b.hasAttribute("aria-disabled")).toBe(false);
  });

  it("while it works it submits no form", () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(<form onSubmit={onSubmit}><Button type="submit" busy done={false}>Guardar</Button></form>);
    fireEvent.click(screen.getByRole("button"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("defaults to a secondary, medium, type=button control with a visible focus ring", () => {
    render(<Button>Guardar</Button>);
    const b = screen.getByRole("button", { name: "Guardar" });
    expect(b.getAttribute("type")).toBe("button");
    expect(b.className).toContain("focus-visible:ring-2");
    expect(b.className).toContain("border-surface-accent-30");
  });

  it("is sentence case in the body face, never a label-styled control (2026-10-27)", () => {
    // Frank: «cambialos». The three sizes grew with the case; `leading-tight`
    // keeps the box the height it was, so no adopter's row changed.
    for (const size of ["sm", "md", "lg"] as const) {
      const cls = buttonClass("secondary", size);
      expect(cls).toContain("font-body");
      expect(cls).toContain("font-semibold");
      expect(cls).toContain("leading-tight");
      expect(cls).not.toMatch(/\buppercase\b/);
      expect(cls).not.toContain("tracking-widest");
      expect(cls).not.toContain("font-label");
    }
    // The theme's own steps (xs = 13 px, sm = 15 px), never a pixel literal.
    expect(buttonClass("secondary", "sm")).toContain("text-xs");
    expect(buttonClass("secondary", "md")).toContain("text-sm");
    expect(buttonClass("secondary", "lg")).toContain("text-sm");
  });

  it.each([
    ["primary", "bg-brand"],
    ["ghost", "text-mono-500"],
    ["danger", "bg-negative-surface/60"],
    ["icon", "w-9 h-9"],
    ["pill", "rounded-full"],
  ] as const)("variant %s carries its signature class", (variant, cls) => {
    render(<Button variant={variant} aria-label="x">x</Button>);
    expect(screen.getByRole("button").className).toContain(cls);
  });

  it("primary carries the hover sheen class; no other variant does", () => {
    expect(buttonClass("primary", "md")).toContain("brand-btn-sheen");
    expect(buttonClass("secondary", "md")).not.toContain("brand-btn-sheen");
  });

  it("round / roundCta are a fixed 44 px circle that takes no size padding", () => {
    for (const v of ["round", "roundCta"] as const) {
      for (const size of ["sm", "md", "lg"] as const) {
        const cls = buttonClass(v, size);
        expect(cls).toContain("rounded-full");
        expect(cls).toContain("h-11 w-11");
        expect(cls).toContain("p-0");
        expect(cls).not.toMatch(/\bpx-\d/);
      }
    }
    expect(buttonClass("roundCta", "lg")).toContain("bg-brand");
    expect(buttonClass("round", "lg")).toContain("border-ink/[0.28]");
    expect(buttonClass("round", "lg")).not.toContain("bg-brand");
  });

  it("disclosure is a round ink pill that arms through data-active, never aria-pressed", () => {
    render(
      <Button variant="disclosure" active aria-haspopup="dialog" aria-expanded={false}>
        Filtros · 2
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Filtros · 2" });
    expect(b.className).toContain("rounded-full");
    expect(b.className).toContain("border-ink/[0.18]");
    expect(b.className).toContain("data-[active=true]:border-accent");
    expect(b.getAttribute("data-active")).toBe("true");
    // A disclosure is not a toggle: `aria-pressed` beside `aria-expanded` would
    // announce «pressed, collapsed».
    expect(b.hasAttribute("aria-pressed")).toBe(false);
    cleanup();
    render(<Button variant="disclosure" active={false}>Filtros</Button>);
    expect(screen.getByRole("button").hasAttribute("data-active")).toBe(false);
  });

  it("a full-width one sinks like a card, a narrow one like a button", () => {
    render(<><Button className="w-full">Ancho</Button><Button className="max-w-full">Angosto</Button></>);
    expect(screen.getByRole("button", { name: "Ancho" }).className).toContain("press-wide");
    expect(screen.getByRole("button", { name: "Angosto" }).className).not.toContain("press-wide");
  });

  it("size lg is the 44 px touch target", () => {
    render(<Button size="lg">Publicar</Button>);
    expect(screen.getByRole("button").className).toContain("min-h-[44px]");
  });

  it("busy sets aria-busy, swaps the label, and disables the control", () => {
    render(<Button busy busyLabel="Guardando…">Guardar</Button>);
    const b = screen.getByRole("button");
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b).toHaveProperty("disabled", true);
    expect(b.textContent).toContain("Guardando…");
  });

  it("href renders a link with the same classes", () => {
    render(<Button href="/" variant="primary">Ir al inicio</Button>);
    const a = screen.getByRole("link", { name: "Ir al inicio" });
    expect(a.getAttribute("href")).toBe("/");
    expect(a.className).toContain("bg-brand");
    expect(a.getAttribute("aria-pressed")).toBeNull();
  });

  it("takes no pointer events while disabled — unless a title carries the reason", () => {
    render(
      <>
        <Button disabled>Sin razón</Button>
        <Button disabled title="Faltan propuestas.">Con razón</Button>
        <Button disabled title="">Título vacío</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Sin razón" }).className).toContain("disabled:pointer-events-none");
    // `pointer-events: none` is exactly what stops the browser showing the title.
    expect(screen.getByRole("button", { name: "Con razón" }).className).not.toContain("pointer-events-none");
    expect(screen.getByRole("button", { name: "Título vacío" }).className).toContain("disabled:pointer-events-none");
    expect(buttonClass("primary", "md", "", "accent", true)).not.toContain("pointer-events-none");
  });

  it("pill exposes aria-pressed from `active`", () => {
    render(<Button variant="pill" active>Oscuro</Button>);
    expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("true");
  });

  it("pill tone=\"availability\" carries the availability pressed triplet, text soft not strong", () => {
    // The tone has had no consumer since design pass C (2026-10-22) turned the
    // grid's «Seleccionar fechas» pill into `MarkDaysButton`, a primary; the
    // triplet and its contrast rule stay for the next availability toggle.
    render(<Button variant="pill" tone="availability" active>Listo</Button>);
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("aria-pressed:border-availability-strong");
    expect(cls).toContain("aria-pressed:text-availability-soft");
    expect(cls).toContain("aria-pressed:bg-availability-fg/20");
    expect(cls).not.toContain("aria-pressed:text-availability-strong");
  });

  it("pill defaults to the accent tone, unaffected by tone on any other variant", () => {
    expect(buttonClass("pill", "md")).toContain("aria-pressed:text-accent");
    expect(buttonClass("secondary", "md", "", "availability")).not.toContain("availability");
  });

  it("busy is a type error on the link branch", () => {
    // @ts-expect-error busy is not representable on a link
    render(<Button href="/" busy>x</Button>);
    const a = screen.getByRole("link");
    expect(a.getAttribute("aria-busy")).toBeNull();
  });

  it("forwards onClick", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Ok</Button>);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("forwards a ref to the underlying button", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<Button ref={ref}>Abrir</Button>);
    expect(ref.current?.tagName).toBe("BUTTON");
  });

  it("forwards a ref to the underlying link", () => {
    const ref = createRef<HTMLAnchorElement>();
    render(<Button ref={ref} href="/">Inicio</Button>);
    expect(ref.current?.tagName).toBe("A");
  });
});
