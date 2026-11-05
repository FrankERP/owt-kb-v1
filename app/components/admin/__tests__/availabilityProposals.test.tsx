/** @vitest-environment jsdom */
//
// «Disponibilidad › Conflictos» — the availability proposals (ADR-0079). The server judges and
// this card only shows: these tests pin what the card SENDS (the exact replacement set the server
// proposed, the record's revision on «Deshacer»), that a 409 reloads with «El servicio cambió»
// instead of retrying, and that a read it cannot use falls back to the parent's own list — a
// failure here never reads as «sin conflictos».

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AvailabilityProposals from "../AvailabilityProposals";
import type { PanelConflict, PanelRead } from "@/app/utils/availabilityFixCommit";

const ok = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

const CONFLICT: PanelConflict = {
  recordId: "availabilityConflict.abc",
  recordRev: null,
  roleId: "role-nov29",
  roleRev: "rev-7",
  memberId: "tito",
  date: "2026-11-29",
  serviceKind: "sunday_role",
  published: true,
  service: "dom 29 nov",
  person: "Tito",
  options: [
    { seats: [{ rowId: "chorus", seat: "Coro", to: "anel", toName: "Anel" }] },
    { seats: [{ rowId: "chorus", seat: "Coro", to: "vane", toName: "Vane" }] },
  ],
};

const read = (over: Partial<PanelRead> = {}): PanelRead => ({ ok: true, blocked: null, open: [], applied: [], kept: [], ...over });

/** Routes the panel's GET and records every POST body by path. */
function serve(get: () => unknown, post: (path: string, body: unknown) => ReturnType<typeof ok> = () => ok({ ok: true })) {
  const posts: Array<{ path: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      posts.push({ path: url, body });
      return post(url, body);
    }
    return ok(get());
  });
  vi.stubGlobal("fetch", fetchMock);
  return { posts, fetchMock };
}

const FALLBACK = <p>lista del cliente</p>;

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe("AvailabilityProposals", () => {
  it("shows the proposal and «Aplicar» sends exactly its replacement set and the role revision", async () => {
    const onChanged = vi.fn();
    const { posts } = serve(() => read({ open: [CONFLICT] }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={onChanged} />);

    await waitFor(() => expect(screen.getByText("Coro → Anel")).not.toBeNull());
    expect(screen.getByText(/no puede el dom 29 nov/)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      path: "/api/admin/availability-conflicts/apply",
      body: { roleId: "role-nov29", rev: "rev-7", memberId: "tito", replacements: [{ rowId: "chorus", to: "anel" }] },
    });
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Aplicado: Coro → Anel/));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("a seat nobody can take reads «queda vacío», and «Aplicar» sends it as null", async () => {
    const lead = { rowId: "lead", seat: "Lead", to: "naye", toName: "Naye" };
    const { posts } = serve(() => read({ open: [{ ...CONFLICT, options: [{ seats: [lead, { rowId: "instrumento:Bass", seat: "Bass", to: null, toName: null }] }] }] }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Lead → Naye, Bass → queda vacío")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect((posts[0].body as { replacements: unknown }).replacements).toEqual([{ rowId: "lead", to: "naye" }, { rowId: "instrumento:Bass", to: null }]);
  });

  it("a singer who moves up reads «(pasa de BGV)», and «Aplicar» sends both seats", async () => {
    const { posts } = serve(() => read({ open: [{ ...CONFLICT, options: [{ seats: [
      { rowId: "lead", seat: "Lead", to: "marisela", toName: "Marisela", movedFrom: "BGV" },
      { rowId: "bgv", seat: "BGV", to: "lia", toName: "Lia" },
    ] }] }] }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Lead → Marisela (pasa de BGV), BGV → Lia")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect((posts[0].body as { replacements: unknown }).replacements).toEqual([{ rowId: "lead", to: "marisela" }, { rowId: "bgv", to: "lia" }]);
  });

  it("a 409 reloads with «El servicio cambió» and reports nothing as saved", async () => {
    const onChanged = vi.fn();
    const { fetchMock } = serve(() => read({ open: [CONFLICT] }), () => ok({ error: "stale_revision" }, 409));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={onChanged} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Aplicar" })).not.toBeNull());
    const readsBefore = fetchMock.mock.calls.filter(([, init]) => !init?.method).length;
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/El servicio cambió; vuelve a revisar/));
    expect(onChanged).not.toHaveBeenCalled();
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => !init?.method).length).toBe(readsBefore + 1));
  });

  it("a seat clash the save would add shows the guard's sentence", async () => {
    const sentence = "Tito no puede estar en Coro y Drums el mismo servicio.";
    serve(() => read({ open: [CONFLICT] }), () => ok({ error: "invalid_request", details: { seatClashes: [{ sentence }] } }, 400));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Aplicar" })).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain(sentence));
  });

  it("says why there is no proposal, and offers no «Aplicar»", async () => {
    serve(() => read({ open: [{ ...CONFLICT, options: [], none: { reason: "no_candidate", seats: [{ rowId: "bass", seat: "Bajo" }] } }] }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/Nadie disponible pasa las reglas/)).not.toBeNull());
    expect(screen.getByText(/Bajo:/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
  });

  it("nobody passes every rule: each option lists what it breaks, and «Aplicar de todos modos» sends those keys", async () => {
    const fallbacks: PanelConflict["fallbacks"] = [
      { seats: [{ rowId: "lead", seat: "Lead", to: "jaime", toName: "Jaime" }], breaks: [{ key: "m:cap|jaime", line: "Jaime dirige 2 domingos en noviembre; lo normal es uno." }] },
      { seats: [{ rowId: "lead", seat: "Lead", to: "luli", toName: "Luli", movedFrom: "Coro" }, { rowId: "coro", seat: "Coro", to: "pau", toName: "Pau" }],
        breaks: [{ key: "m:cap|luli", line: "Luli dirige 2 domingos en noviembre; lo normal es uno." }, { key: "s:x", line: "Pau: su regla «No coro en domingo»." }] },
    ];
    const { posts } = serve(() => read({ open: [{ ...CONFLICT, options: [], none: { reason: "no_candidate", seats: [{ rowId: "lead", seat: "Lead" }] }, fallbacks }] }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/Nadie pasa todas las reglas/)).not.toBeNull());
    expect(screen.queryByText(/Reasígnalo a mano/)).toBeNull();
    expect(screen.getByText("Lead → Jaime")).not.toBeNull();
    expect(screen.getByText("Jaime dirige 2 domingos en noviembre; lo normal es uno.")).not.toBeNull();
    expect(screen.getByText("Lead → Luli (pasa de Coro), Coro → Pau")).not.toBeNull();
    expect(screen.getByText("Pau: su regla «No coro en domingo».")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: "Aplicar de todos modos" })[1]);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({
      roleId: "role-nov29", rev: "rev-7", memberId: "tito",
      replacements: [{ rowId: "lead", to: "luli" }, { rowId: "coro", to: "pau" }],
      waive: ["m:cap|luli", "s:x"],
    });
  });

  it("falls back to the parent's list when the read fails — never an all-clear", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ error: "unavailable" }, 503)));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/No se pudo revisar/));
    expect(screen.getByText("lista del cliente")).not.toBeNull();
    expect(screen.queryByText(/Nadie asignado tiene marcada/)).toBeNull();
  });

  it("falls back too when the server answers that it cannot judge (blocked)", async () => {
    serve(() => read({ blocked: "incoherent" }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/duplicados o incompletos/));
    expect(screen.getByText("lista del cliente")).not.toBeNull();
  });

  it("«Deshacer» on a kept conflict sends kept: false under the record's revision", async () => {
    const { posts } = serve(() => read({
      kept: [{ recordId: "availabilityConflict.k", recordRev: "rk-3", roleId: "role-dec27", memberId: "mau", date: "2026-12-27", serviceKind: "sunday_role", published: false, person: "Mau", service: "dom 27 dic" }],
    }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Deshacer" })).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Deshacer" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      path: "/api/admin/availability-conflicts/keep",
      body: { roleId: "role-dec27", memberId: "mau", date: "2026-12-27", serviceKind: "sunday_role", published: false, kept: false, rev: "rk-3" },
    });
  });

  it("«Revisar ahora» says when it ran dry (outside production)", async () => {
    const { posts } = serve(() => read(), () => ok({ ok: true, mode: "dry", proposed: [], none: [], kept: [], gone: [], skipped: [], emailed: 0 }));
    render(<AvailabilityProposals fallback={FALLBACK} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Revisar ahora" })).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Revisar ahora" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Fuera de producción/));
    expect(posts[0].path).toBe("/api/admin/availability-conflicts/sweep");
  });
});
