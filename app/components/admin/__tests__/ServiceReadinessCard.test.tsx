/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ServiceReadinessCard, { type CardGates } from "../ServiceReadinessCard";
import { deriveServiceReadiness } from "../serviceReadiness";
import { buildSetlistRead } from "@/app/utils/setlistReadContract";
import type { ServiceCardModel, ServiceRole } from "../serviceCardModel";
import type { ServiceSourceStates } from "../serviceReadiness";

afterEach(cleanup);

const SOURCES: ServiceSourceStates = {
  roles: "ready",
  members: "ready",
  proposals: "ready",
  roleTargets: "ready",
  setlistTargets: "ready",
};

const ROLE: ServiceRole = {
  _id: "role-1",
  _rev: "rev-1",
  _type: "sunday_role",
  date: "2026-09-13",
  published: false,
  leads: [],
  bgvs: [],
  chorus: [],
  instruments: [],
  foh: [],
  songs: [],
};

function buildCard(): ServiceCardModel {
  const readiness = deriveServiceReadiness({
    sources: SOURCES,
    published: false,
    recordValid: true,
    roleTarget: "single",
    team: { assignedRefs: [], danglingRefs: [] },
    setlistResponse: null,
    proposal: null,
    serviceDate: "2026-09-13",
    members: [],
    integrityIssues: [],
  });
  return {
    role: ROLE,
    cardId: "role-1",
    day: "2026-09-13",
    isPast: false,
    readiness,
    observation: {
      recordValid: true,
      roleTarget: "single",
      roleTargetIds: [],
      roleTargetKey: null,
      setlistTargetKey: null,
      team: { assignedRefs: [], danglingRefs: [] },
      setlistResponse: null,
      proposal: null,
    },
    integrityEntries: [],
  };
}

const ENABLED = { enabled: true, reason: null };

function buildGates(overrides: Partial<CardGates> = {}): CardGates {
  return {
    editTeam: ENABLED,
    editSetlist: ENABLED,
    copyInstruments: ENABLED,
    deleteService: ENABLED,
    publish: ENABLED,
    unpublish: ENABLED,
    swap: ENABLED,
    proposalHandoff: ENABLED,
    ...overrides,
  };
}

function renderCard(gates: CardGates, card: ServiceCardModel = buildCard(), extra: { views?: Record<string, string>; swapMode?: boolean } = {}) {
  return render(
    <ServiceReadinessCard
      card={card}
      views={extra.views}
      sources={SOURCES}
      todayIso="2026-09-08"
      gates={gates}
      onPrimaryAction={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onSetlist={vi.fn()}
      onPublish={vi.fn()}
      onUnpublish={vi.fn()}
      swapMode={extra.swapMode ?? false}
      swapSource={null}
      onCardSwapSelect={vi.fn()}
      onMemberChipClick={vi.fn()}
      copyMode={false}
      isCopySource={false}
      onCopyStart={vi.fn()}
      onCopyPick={vi.fn()}
    />,
  );
}

describe("ServiceReadinessCard — kebab gate reasons", () => {
  it("shows a blocked Publicar item's reason visibly, not screen-reader-only", () => {
    const reason = "Faltan datos de disponibilidad.";
    renderCard(buildGates({ publish: { enabled: false, reason } }));

    fireEvent.click(screen.getByRole("button", { name: "Más acciones" }));

    const item = screen.getByRole("menuitem", { name: /Publicar/ });
    expect(item.getAttribute("aria-disabled")).toBe("true");

    // Visible to sighted users — not `sr-only` — so a keyboard user who can
    // never reach this disabled item still sees why on the trigger itself.
    const line = screen.getByText(reason);
    expect(line.className).not.toContain("sr-only");
    expect(line.className).toContain("text-warning-fg");
  });
});

// ── The compact card (2026-10-22) ────────────────────────────────────────────

/** A stored, valid setlist read — so the ladder gets past its data rules. */
const SETLIST_OK = buildSetlistRead(
  [{ id: "sl1", rev: "r1", songs: [{ _key: "k1", play_key: "G", songRef: "song1", song: { _id: "song1", title: "Uno" } }] }],
  [],
  {},
);

function cardWith(over: Partial<ServiceRole>, published = false): ServiceCardModel {
  const base = buildCard();
  const role: ServiceRole = { ...ROLE, ...over, published };
  const readiness = deriveServiceReadiness({
    sources: SOURCES,
    published,
    recordValid: true,
    roleTarget: "single",
    team: { assignedRefs: [...(role.leads ?? []), ...(role.bgvs ?? [])].map((m) => m._id), danglingRefs: [] },
    setlistResponse: SETLIST_OK,
    proposal: { validated: [], conflicts: [], recordIssues: [], draftIds: [] },
    serviceDate: role.date,
    members: [...(role.leads ?? []), ...(role.bgvs ?? [])].map((m) => ({
      _id: m._id,
      member_name: m.member_name,
      memberType: "vocalist",
      ministries: ["worship"],
    })) as never,
    integrityIssues: [],
  });
  return { ...base, role, readiness };
}

describe("ServiceReadinessCard — the compact card", () => {
  it("takes its day colour on the block under its date, and no rail (ADR-0111)", () => {
    const { container } = renderCard(buildGates());
    const root = container.firstElementChild as HTMLElement;
    const block = root.querySelector("[data-card-day]") as HTMLElement;

    expect(block.className).toContain("bg-day-sun-fill");
    expect(block.className).toContain("text-on-day");
    expect(root.querySelector("[data-card-rail]")).toBeNull();
    expect(root.innerHTML).not.toContain("w-[3px]");
    // The root is the neutral card surface: no day-coloured border or header ground.
    expect(root.className).toContain("bg-surface-card");
    expect(root.className).toContain("border-ink/[0.08]");
    expect(root.className).not.toMatch(/border-(accent|warning-fg|info-fg)\b/);
    expect(root.querySelector("[data-card-header]")!.className).not.toMatch(/bg-(surface-sunken|warning-surface-deep|info-surface-deep)/);
  });

  it("leads with one line — `Dom 13 sep`, the countdown and the state — and no type chip", () => {
    renderCard(buildGates());
    const h3 = screen.getByRole("heading", { level: 3 });
    // es-ES abbreviates September as «sept».
    expect(h3.textContent).toBe("Dom 13 sept");
    // The long date survives as the heading's tooltip, first letter up only.
    expect(h3.getAttribute("title")).toBe("Domingo, 13 de septiembre de 2026");
    expect(h3.className).not.toContain("capitalize");
    expect(screen.getByText("En 5 días")).toBeTruthy();
    expect(screen.getByText("Borrador")).toBeTruthy();
    expect(screen.queryByText("Domingo")).toBeNull();
  });

  it("keeps the ONE primary action, inside the header row, as a ≥44px house Button", () => {
    // A valid setlist and an empty team → rule 12 «Editar equipo»: an ACTION, so
    // it is the button.
    const card = cardWith({});
    const { container } = renderCard(buildGates(), card);
    const header = container.querySelector("[data-card-header]") as HTMLElement;
    const button = header.querySelector("[data-action-kind]") as HTMLButtonElement;

    expect(button).toBeTruthy();
    expect(button.getAttribute("data-action-kind")).toBe(card.readiness.primaryAction.kind);
    expect(button.getAttribute("data-tone")).toBe("primary");
    expect(button.className).toContain("min-h-[44px]");
    // Full-width on a phone, its own width from `sm`.
    expect(button.className).toContain("w-full");
    expect(button.className).toContain("sm:w-auto");
    const wrap = button.closest("[data-card-primary-action]") as HTMLElement;
    expect(wrap.className).toContain("basis-full");
    expect(wrap.className).toContain("order-last");
    expect(wrap.className).toContain("sm:basis-auto");
    expect(container.querySelectorAll("[data-action-kind]").length).toBe(1);
  });

  it("shows a BLOCKER as a small flag beside the icons, never a button across the card", () => {
    // The bare fixture (no setlist record, no team) resolves to a review kind.
    // Since phase 5 of the «millones» pass that is `ServiceReviewFlag`: a 44 px
    // icon control in the header's cluster, named by the ladder's label, still
    // carrying the ladder's trace — and no full-width line under the date.
    const card = buildCard();
    const kind = card.readiness.primaryAction.kind;
    expect(["review_data", "review_duplicate_roles", "review_setlist_data", "resolve_conflict"]).toContain(kind);
    const { container } = renderCard(buildGates(), card);
    const header = container.querySelector("[data-card-header]") as HTMLElement;
    const flag = header.querySelector("[data-action-kind]") as HTMLButtonElement;

    expect(flag).toBeTruthy();
    expect(flag.getAttribute("aria-label")).toBe(card.readiness.primaryAction.label);
    expect(flag.getAttribute("data-action-kind")).toBe(kind);
    expect(flag.getAttribute("data-tone")).toBe("danger");
    expect(flag.className).toContain("min-h-[44px]");
    expect(flag.className).not.toContain("w-full");
    expect(flag.closest("[data-card-primary-action]")).toBe(flag);
    // It sits in the icon cluster, right before «Editar equipo».
    expect(flag.nextElementSibling?.getAttribute("aria-label")).toBe("Editar equipo");
    expect(container.querySelectorAll("[data-action-kind]").length).toBe(1);
  });

  it("hides the icon whose flow the primary action already opens, never the other", () => {
    // A valid setlist and an empty team → rule 12 «Editar equipo», which routes
    // to the service modal, so the «Editar equipo» icon would be the same
    // control twice.
    renderCard(buildGates(), cardWith({}));
    expect(screen.getAllByRole("button", { name: "Editar equipo" }).length).toBe(1);
    expect(screen.getByRole("button", { name: "Editar equipo" }).getAttribute("data-action-route")).toBe("service_modal");
    expect(screen.getByRole("button", { name: "Editar setlist" }).getAttribute("data-action-kind")).toBeNull();
  });

  it("lays the team beside the setlist in the container-queried body", () => {
    const { container } = renderCard(
      buildGates(),
      cardWith({
        leads: [{ _id: "m1", member_name: "Anel" }],
        bgvs: [{ _id: "m2", member_name: "Luis" }],
        instruments: [{ _key: "i1", instrument: "Bajo", person: { _id: "m3", member_name: "Mau" } }],
        foh: [{ _key: "f1", role: "Audio", person: { _id: "m4", member_name: "Rox" } }],
        songs: [
          { play_key: "D", song: { _id: "song-1", title: "Nadie", author: "Elevation", key: "C", slug: "nadie" } },
          { play_key: "", song: { _id: "song-2", title: "Lavado", author: "Elevation Rhythm", key: "B", slug: "lavado" } },
        ],
      }),
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("brand-service-card");
    const body = container.querySelector(".brand-service-card-body") as HTMLElement;
    expect(body.querySelector("[data-card-team]")).toBeTruthy();
    expect(body.querySelector("[data-card-setlist]")).toBeTruthy();

    // All three vocal columns, an empty one as «—», and one band of neutral chips.
    expect(screen.getByText("Lead")).toBeTruthy();
    expect(screen.getByText("Coro")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    const band = body.querySelector("[data-card-band]") as HTMLElement;
    expect(band.textContent).toContain("Bajo");
    expect(band.textContent).toContain("Audio");
    expect(band.querySelector("[style]")).toBeNull();

    // The setlist: the count in the label, the key at the end of each row, «orig.» only when transposed.
    expect(screen.getByText("Setlist · 2 canciones")).toBeTruthy();
    expect(screen.getByText("orig. C")).toBeTruthy();
    expect(screen.queryByText("orig. B")).toBeNull();
  });

  it("says so when there is no team and no setlist yet", () => {
    renderCard(buildGates());
    expect(screen.getByText("Sin miembros asignados")).toBeTruthy();
    expect(screen.getByText("Sin canciones todavía.")).toBeTruthy();
  });
});

describe("ServiceReadinessCard — «Visto por servicio» (MA1 D7)", () => {
  function staffedCard(): ServiceCardModel {
    const card = buildCard();
    return {
      ...card,
      role: {
        ...card.role,
        leads: [{ _id: "m-anel", member_name: "Anel Torres", alias: "Anel" }],
        instruments: [{ _key: "k1", instrument: "Bajo", person: { _id: "m-dan", member_name: "Dan Ruiz" } }],
      },
    };
  }

  it("counts who of the seat holders opened it, and lists each with the date on tap", () => {
    renderCard(buildGates(), staffedCard(), { views: { "m-anel": "2026-09-09T18:30:00.000Z" } });
    const line = screen.getByRole("button", { name: /Lo vieron 1 de 2/ });
    expect(line.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(line);
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Lo abrió el/)).toBeTruthy();
    expect(screen.getByText("Aún no lo abre")).toBeTruthy();
  });

  it("shows no line without an answer, and none while swapping", () => {
    renderCard(buildGates(), staffedCard());
    expect(screen.queryByText(/Lo vieron/)).toBeNull();
    cleanup();
    renderCard(buildGates(), staffedCard(), { views: {}, swapMode: true });
    expect(screen.queryByText(/Lo vieron/)).toBeNull();
  });
});
