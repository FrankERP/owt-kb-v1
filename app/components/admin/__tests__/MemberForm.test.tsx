/** @vitest-environment jsdom */
// The defect this file exists to prevent: an admin editing only a member's
// name (or any other identity field) silently restores email preferences the
// member has since turned off in their own profile. The admin's member list
// can be stale relative to that change, so the form must submit ONLY the
// preference fields actually toggled during this editing session — never the
// full resolved snapshot it started from.

import { fireEvent, render, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberForm } from "../MembersPanel";

afterEach(() => cleanup());

const baseMember = {
  _id: "m1",
  member_name: "Anel Torres",
  alias: "",
  email: "anel@example.com",
  role: "member" as const,
  memberType: [],
  hasPassword: true,
  // Unset: resolves to all five ON, same as a member who never touched a
  // preference.
  notifPrefs: {},
};

describe("MemberForm — edit mode preference submission", () => {
  it("sends no preference fields when only the name changes", () => {
    const onSubmit = vi.fn();
    const { getByPlaceholderText, getByRole } = render(
      <MemberForm initial={baseMember} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );

    fireEvent.change(getByPlaceholderText("Nombre completo"), { target: { value: "Anel T. Torres" } });
    fireEvent.click(getByRole("button", { name: "Guardar" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.member_name).toBe("Anel T. Torres");
    expect(submitted.emailPrefs).toBeUndefined();
    expect("emailPrefs" in submitted).toBe(false);
  });

  it("sends only the toggled field when one switch is flipped", () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <MemberForm initial={baseMember} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );

    fireEvent.click(getByRole("switch", { name: "Setlist" }));
    fireEvent.click(getByRole("button", { name: "Guardar" }));

    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.emailPrefs).toEqual({ emailSetlist: false });
  });

  it("does not widen to the other four fields when the name also changes", () => {
    const onSubmit = vi.fn();
    // An ADMIN, because "Propuestas" is the admin-only row: both emails it gates
    // are addressed to `role in ["super-admin","admin"]`, so it is not rendered
    // for a plain member (see the visibility test below).
    const { getByPlaceholderText, getByRole } = render(
      <MemberForm initial={{ ...baseMember, role: "admin" }} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );

    fireEvent.change(getByPlaceholderText("Nombre completo"), { target: { value: "Anel T. Torres" } });
    fireEvent.click(getByRole("switch", { name: "Propuestas" }));
    fireEvent.click(getByRole("button", { name: "Guardar" }));

    const submitted = onSubmit.mock.calls[0][0];
    expect(submitted.member_name).toBe("Anel T. Torres");
    expect(submitted.emailPrefs).toEqual({ emailProposals: false });
  });

  it("hides the admin-only row for a member, and reveals it when the form promotes them", () => {
    const { getAllByRole, queryByRole, getByRole, getByDisplayValue } = render(
      <MemberForm initial={baseMember} onSubmit={() => {}} onClose={() => {}} loading={false} />,
    );

    expect(getAllByRole("switch")).toHaveLength(4);
    expect(queryByRole("switch", { name: "Propuestas" })).toBeNull();

    // The row follows the role selected in THIS form, not the stored one.
    fireEvent.change(getByDisplayValue("Miembro"), { target: { value: "admin" } });
    expect(getAllByRole("switch")).toHaveLength(5);
    expect(getByRole("switch", { name: "Propuestas" })).toBeTruthy();
  });

  it("a brand-new member (no `initial`) never carries a preferences key", () => {
    const onSubmit = vi.fn();
    const { getByPlaceholderText, getByRole } = render(
      <MemberForm onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );

    fireEvent.change(getByPlaceholderText("Nombre completo"), { target: { value: "Nuevo Miembro" } });
    fireEvent.change(getByPlaceholderText("correo@ejemplo.com"), { target: { value: "nuevo@example.com" } });
    fireEvent.click(getByRole("button", { name: "Guardar" }));

    const submitted = onSubmit.mock.calls[0][0];
    expect("emailPrefs" in submitted).toBe(false);
  });
});

describe("MemberForm — declared instruments", () => {
  const instrumentalist = { ...baseMember, memberType: ["instrumento"], instruments: ["Keys"] };

  it("hides the Instrumentos grid unless Tipo includes instrumento", () => {
    const { queryByRole } = render(
      <MemberForm initial={baseMember} onSubmit={() => {}} onClose={() => {}} loading={false} />,
    );
    expect(queryByRole("button", { name: "Keys" })).toBeNull();
  });

  it("shows the grid with the stored declaration ticked", () => {
    const { getByRole } = render(
      <MemberForm initial={instrumentalist} onSubmit={() => {}} onClose={() => {}} loading={false} />,
    );
    expect(getByRole("button", { name: "Keys" }).getAttribute("aria-pressed")).toBe("true");
    expect(getByRole("button", { name: "Drums" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("omits instruments from an edit that never touched the grid", () => {
    const onSubmit = vi.fn();
    const { getByPlaceholderText, getByRole } = render(
      <MemberForm initial={instrumentalist} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );
    fireEvent.change(getByPlaceholderText("Nombre completo"), { target: { value: "Anel T." } });
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect("instruments" in onSubmit.mock.calls[0][0]).toBe(false);
  });

  it("sends the full list when a chip is toggled on edit", () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <MemberForm initial={instrumentalist} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );
    fireEvent.click(getByRole("button", { name: "Drums" }));
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect(onSubmit.mock.calls[0][0].instruments).toEqual(["Keys", "Drums"]);
  });

  it("keeps the local declaration when instrumento is unticked and re-ticked", () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <MemberForm initial={instrumentalist} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );
    fireEvent.click(getByRole("button", { name: "Instrumento" }));
    fireEvent.click(getByRole("button", { name: "Instrumento" }));
    expect(getByRole("button", { name: "Keys" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("on CREATE, omits instruments unless touched and non-empty", () => {
    const onSubmit = vi.fn();
    const { getByPlaceholderText, getByRole } = render(
      <MemberForm onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );
    fireEvent.change(getByPlaceholderText("Nombre completo"), { target: { value: "Nuevo" } });
    fireEvent.change(getByPlaceholderText("correo@ejemplo.com"), { target: { value: "n@x.com" } });
    fireEvent.click(getByRole("button", { name: "Instrumento" }));
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect("instruments" in onSubmit.mock.calls[0][0]).toBe(false);

    fireEvent.click(getByRole("button", { name: "Bass" }));
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect(onSubmit.mock.calls[1][0].instruments).toEqual(["Bass"]);
  });
});

describe("MemberForm — «Canta y toca a la vez» (ADR-0078)", () => {
  const singer = { ...baseMember, memberType: ["voz", "instrumento"], instruments: ["EG"] };

  it("shows the box only when Tipo has both Voz and Instrumento", () => {
    const { queryByRole, getByRole } = render(
      <MemberForm initial={{ ...baseMember, memberType: ["instrumento"] }} onSubmit={() => {}} onClose={() => {}} loading={false} />,
    );
    expect(queryByRole("checkbox", { name: "Canta y toca a la vez" })).toBeNull();
    fireEvent.click(getByRole("button", { name: "Voz" }));
    expect(getByRole("checkbox", { name: "Canta y toca a la vez" })).toBeTruthy();
  });

  it("omits the flag from an edit that never touched it, and sends it when ticked", () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <MemberForm initial={singer} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect("singsAndPlays" in onSubmit.mock.calls[0][0]).toBe(false);
    fireEvent.click(getByRole("checkbox", { name: "Canta y toca a la vez" }));
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect(onSubmit.mock.calls[1][0].singsAndPlays).toBe(true);
  });

  it("sends false when a stored mark is cleared", () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <MemberForm initial={{ ...singer, singsAndPlays: true }} onSubmit={onSubmit} onClose={() => {}} loading={false} />,
    );
    const box = getByRole("checkbox", { name: "Canta y toca a la vez" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(getByRole("button", { name: "Guardar" }));
    expect(onSubmit.mock.calls[0][0].singsAndPlays).toBe(false);
  });
});
