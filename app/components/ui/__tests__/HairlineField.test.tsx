/** @vitest-environment jsdom */
// The floating label and the drawn rule are CSS that reads the input's own state, so what a unit test can hold is the
// markup that CSS needs and the rules themselves, read as text. How it moves was looked at in a real browser.
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import HairlineField from "../HairlineField";
import { HAIRLINE_FIELD_CLASS, HAIRLINE_INPUT_CLASS } from "../hairlineField";

afterEach(cleanup);
const css = readFileSync(path.resolve(__dirname, "../../../brand.css"), "utf8");

describe("HairlineField", () => {
  it("is named by a real label, and keeps the example for whoever is about to write", () => {
    render(<HairlineField id="c" label="Correo" placeholder="tu@correo.com" type="email" defaultValue="" />);
    const field = screen.getByLabelText("Correo") as HTMLInputElement;
    expect(field.type).toBe("email");
    expect(field.placeholder).toBe("tu@correo.com");
    expect(field.className).toContain(HAIRLINE_FIELD_CLASS);
  });

  it("always has a placeholder: with none, `:placeholder-shown` never matches and an empty field keeps its label up", () => {
    render(<HairlineField id="a" label="Alias" />);
    expect((screen.getByLabelText("Alias") as HTMLInputElement).placeholder).toBe(" ");
  });

  it("puts the input before the label and the rule, which read its state, and a control outside the label", () => {
    const { container } = render(<HairlineField id="p" label="Contraseña"><button type="button">Mostrar</button></HairlineField>);
    const kids = Array.from(container.querySelector(".brand-field")!.children).map((n) => n.tagName);
    expect(kids).toEqual(["INPUT", "LABEL", "SPAN", "BUTTON"]);
    expect(container.querySelector("label")!.textContent).toBe("Contraseña");
  });

  it("says the focus once: the drawn rule, not a change of colour under it", () => {
    expect(HAIRLINE_FIELD_CLASS).not.toMatch(/focus:border/);
    expect(HAIRLINE_INPUT_CLASS).toMatch(/focus:border-accent/);
  });
});

describe("brand.css: the label and the rule", () => {
  it("pushes the label down only while the field is empty, without the cursor and not filled in by the browser", () => {
    expect(css).toMatch(/\.brand-field > input:placeholder-shown:not\(:focus\):not\(:-webkit-autofill\) ~ \.brand-field-label \{\s*transform:/);
  });

  it("draws the rule from the left on focus, and leaves by fading before it goes back", () => {
    const rest = css.match(/\n\.brand-sweep \{([^}]*)\}/)![1];
    expect(rest).toMatch(/transform-origin: left/);
    expect(rest).toMatch(/transform 0s linear var\(--motion-fast\)/);
    expect(css).toMatch(/input:focus ~ \.brand-sweep \{[^}]*transform var\(--motion-slow\) var\(--ease-out\)/);
  });
});
